import crypto from 'node:crypto'
import { env } from '../config/env.js'
import { AppError } from '../middleware/errorHandler.js'

export const LINKEDIN_AUTH_URL =
  'https://www.linkedin.com/oauth/v2/authorization'
export const LINKEDIN_TOKEN_URL =
  'https://www.linkedin.com/oauth/v2/accessToken'
export const LINKEDIN_USERINFO_URL = 'https://api.linkedin.com/v2/userinfo'
export const LINKEDIN_SCOPES = ['openid', 'profile', 'email']

export const OAUTH_STATE_COOKIE = 'recruiter_ai_oauth_state'
export const SESSION_COOKIE = 'recruiter_ai_session'

const STATE_TTL_MS = 10 * 60 * 1000
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function isLinkedInConfigured(config = env) {
  return Boolean(
    config.linkedInClientId &&
      config.linkedInClientSecret &&
      config.linkedInRedirectUri,
  )
}

export function createOAuthAuthorization(db, config = env) {
  if (!isLinkedInConfigured(config)) {
    throw new AppError(
      'LinkedIn OAuth credentials are not configured on the server.',
      503,
    )
  }

  const nowIso = new Date().toISOString()
  db.prepare('DELETE FROM oauth_states WHERE expires_at <= ?').run(nowIso)

  const state = crypto.randomBytes(32).toString('hex')
  const expiresAt = new Date(Date.now() + STATE_TTL_MS).toISOString()

  db.prepare(
    'INSERT INTO oauth_states (state, expires_at) VALUES (?, ?)',
  ).run(state, expiresAt)

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: config.linkedInClientId,
    redirect_uri: config.linkedInRedirectUri,
    state,
    scope: LINKEDIN_SCOPES.join(' '),
  })

  return {
    state,
    authUrl: `${LINKEDIN_AUTH_URL}?${params.toString()}`,
    expiresAt,
  }
}

export function validateAndConsumeOAuthState(
  db,
  stateFromQuery,
  stateFromCookie,
) {
  if (
    !stateFromQuery ||
    typeof stateFromQuery !== 'string' ||
    !stateFromCookie ||
    typeof stateFromCookie !== 'string'
  ) {
    throw new AppError('Missing OAuth state parameter or state cookie.', 400)
  }

  const queryBuf = Buffer.from(stateFromQuery, 'utf8')
  const cookieBuf = Buffer.from(stateFromCookie, 'utf8')
  if (
    queryBuf.length !== cookieBuf.length ||
    !crypto.timingSafeEqual(queryBuf, cookieBuf)
  ) {
    throw new AppError('OAuth state mismatch.', 400)
  }

  const row = db
    .prepare('SELECT state, expires_at FROM oauth_states WHERE state = ?')
    .get(stateFromQuery)

  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(stateFromQuery)

  if (!row) {
    throw new AppError('OAuth state was not found or was already used.', 400)
  }

  if (Date.parse(row.expires_at) <= Date.now()) {
    throw new AppError('OAuth state has expired. Please try again.', 400)
  }
}

export async function exchangeCodeForAccessToken(
  code,
  config = env,
  fetchImpl = fetch,
) {
  if (!isLinkedInConfigured(config)) {
    throw new AppError(
      'LinkedIn OAuth credentials are not configured on the server.',
      503,
    )
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: config.linkedInRedirectUri,
    client_id: config.linkedInClientId,
    client_secret: config.linkedInClientSecret,
  })

  const response = await fetchImpl(LINKEDIN_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  })

  const payload = await response.json().catch(() => ({}))
  if (!response.ok || !payload.access_token) {
    throw new AppError(
      payload.error_description ||
        payload.error ||
        'Failed to exchange LinkedIn authorization code for access token.',
      502,
    )
  }

  return payload
}

export async function fetchLinkedInUserInfo(accessToken, fetchImpl = fetch) {
  const response = await fetchImpl(LINKEDIN_USERINFO_URL, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  })

  const profile = await response.json().catch(() => ({}))
  if (!response.ok || !profile.sub) {
    throw new AppError(
      profile.message ||
        'Failed to fetch authenticated LinkedIn OpenID Connect profile.',
      502,
    )
  }

  const fallbackName = [profile.given_name, profile.family_name]
    .filter(Boolean)
    .join(' ')
    .trim()

  return {
    sub: String(profile.sub),
    name: profile.name || fallbackName || 'LinkedIn Member',
    email: profile.email || '',
    picture: profile.picture || '',
  }
}

export function saveConnectionAndCreateSession(db, { userInfo, tokenData }) {
  const expiresInSeconds = Number(tokenData.expires_in) || 60 * 24 * 60 * 60
  const tokenExpiresAt = new Date(
    Date.now() + expiresInSeconds * 1000,
  ).toISOString()

  const scopes =
    typeof tokenData.scope === 'string' && tokenData.scope.trim()
      ? tokenData.scope.trim().split(/[\s,]+/)
      : LINKEDIN_SCOPES

  db.prepare(`
    INSERT INTO linkedin_connections (
      linkedin_sub, name, email, picture, scopes, access_token,
      token_expires_at, is_active, connected_at, updated_at
    ) VALUES (
      @linkedin_sub, @name, @email, @picture, @scopes, @access_token,
      @token_expires_at, 1, datetime('now'), datetime('now')
    )
    ON CONFLICT(linkedin_sub) DO UPDATE SET
      name = excluded.name,
      email = excluded.email,
      picture = excluded.picture,
      scopes = excluded.scopes,
      access_token = excluded.access_token,
      token_expires_at = excluded.token_expires_at,
      is_active = 1,
      updated_at = datetime('now')
  `).run({
    linkedin_sub: userInfo.sub,
    name: userInfo.name,
    email: userInfo.email,
    picture: userInfo.picture,
    scopes: JSON.stringify(scopes),
    access_token: tokenData.access_token,
    token_expires_at: tokenExpiresAt,
  })

  const connection = db
    .prepare(
      `SELECT id, linkedin_sub, name, email, picture, scopes, token_expires_at, connected_at
       FROM linkedin_connections WHERE linkedin_sub = ?`,
    )
    .get(userInfo.sub)

  const sessionId = crypto.randomBytes(32).toString('hex')
  const sessionExpiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString()

  db.prepare(
    'INSERT INTO auth_sessions (session_id, connection_id, expires_at) VALUES (?, ?, ?)',
  ).run(sessionId, connection.id, sessionExpiresAt)

  return {
    sessionId,
    user: {
      sub: connection.linkedin_sub,
      name: connection.name,
      email: connection.email,
      picture: connection.picture,
      connectedAt: connection.connected_at,
      expiresAt: connection.token_expires_at,
    },
    scopes,
  }
}

export function getLinkedInConnectionStatus(db, sessionId, config = env) {
  const configured = isLinkedInConfigured(config)

  if (!sessionId) {
    return {
      connected: false,
      configured,
      scopes: LINKEDIN_SCOPES,
      redirectUri: config.linkedInRedirectUri,
      user: null,
    }
  }

  const row = db
    .prepare(`
      SELECT
        s.session_id,
        s.expires_at AS session_expires_at,
        c.linkedin_sub,
        c.name,
        c.email,
        c.picture,
        c.scopes,
        c.token_expires_at,
        c.connected_at
      FROM auth_sessions s
      INNER JOIN linkedin_connections c ON c.id = s.connection_id
      WHERE s.session_id = ? AND c.is_active = 1
    `)
    .get(sessionId)

  if (!row || Date.parse(row.session_expires_at) <= Date.now()) {
    if (row) {
      db.prepare('DELETE FROM auth_sessions WHERE session_id = ?').run(
        sessionId,
      )
    }
    return {
      connected: false,
      configured,
      scopes: LINKEDIN_SCOPES,
      redirectUri: config.linkedInRedirectUri,
      user: null,
    }
  }

  let parsedScopes = LINKEDIN_SCOPES
  try {
    const parsed = JSON.parse(row.scopes)
    if (Array.isArray(parsed) && parsed.length > 0) parsedScopes = parsed
  } catch {
    parsedScopes = LINKEDIN_SCOPES
  }

  return {
    connected: true,
    configured,
    scopes: parsedScopes,
    redirectUri: config.linkedInRedirectUri,
    user: {
      sub: row.linkedin_sub,
      name: row.name,
      email: row.email,
      picture: row.picture,
      connectedAt: row.connected_at,
      expiresAt: row.token_expires_at,
    },
  }
}

export function disconnectLinkedInSession(db, sessionId) {
  if (!sessionId) {
    return { connected: false, disconnected: true }
  }

  const session = db
    .prepare('SELECT connection_id FROM auth_sessions WHERE session_id = ?')
    .get(sessionId)

  db.prepare('DELETE FROM auth_sessions WHERE session_id = ?').run(sessionId)

  if (session?.connection_id) {
    const remaining = db
      .prepare(
        'SELECT COUNT(*) AS count FROM auth_sessions WHERE connection_id = ?',
      )
      .get(session.connection_id)

    if (remaining.count === 0) {
      db.prepare(
        "UPDATE linkedin_connections SET is_active = 0, access_token = '', updated_at = datetime('now') WHERE id = ?",
      ).run(session.connection_id)
    }
  }

  return { connected: false, disconnected: true }
}
