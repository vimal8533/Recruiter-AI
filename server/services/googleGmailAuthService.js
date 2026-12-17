import crypto from 'node:crypto'
import { env } from '../config/env.js'
import { AppError } from '../middleware/errorHandler.js'
import { decryptToken, encryptToken } from '../utils/tokenCrypto.js'
import { recordActivity } from './activityLogService.js'

export const GOOGLE_GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly',
]

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke'
const GMAIL_PROFILE_ENDPOINT =
  'https://gmail.googleapis.com/gmail/v1/users/me/profile'

function getGoogleOAuthConfig(options = {}) {
  const src = options.config ? { ...options.config, ...options } : options
  return {
    googleClientId: (src.googleClientId ?? env.googleClientId ?? '').trim(),
    googleClientSecret: (
      src.googleClientSecret ??
      env.googleClientSecret ??
      ''
    ).trim(),
    googleRedirectUri: (
      src.googleRedirectUri ??
      env.googleRedirectUri ??
      'http://localhost:5000/api/auth/google/callback'
    ).trim(),
    gmailUser: (src.gmailUser ?? env.gmailUser ?? '').trim().toLowerCase(),
    tokenEncryptionKey: (
      src.tokenEncryptionKey ??
      env.tokenEncryptionKey ??
      ''
    ).trim(),
    sessionSecret: (src.sessionSecret ?? env.sessionSecret ?? '').trim(),
    fetchImpl: src.fetchImpl || globalThis.fetch,
  }
}

function getCryptoSecret(cfg) {
  return cfg.tokenEncryptionKey || cfg.googleClientSecret || cfg.sessionSecret
}

function timingSafeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function sanitizeGoogleError(err, cfg) {
  let msg = err?.message || 'Google OAuth request failed.'
  if (cfg?.googleClientSecret) {
    msg = msg.split(cfg.googleClientSecret).join('[REDACTED]')
  }
  return msg
}

export function isGoogleOAuthConfigured(options = {}) {
  const cfg = getGoogleOAuthConfig(options)
  return Boolean(
    cfg.googleClientId && cfg.googleClientSecret && cfg.googleRedirectUri,
  )
}

export function getGoogleGmailConnectionRow(db) {
  try {
    return (
      db
        .prepare('SELECT * FROM google_gmail_connections WHERE id = 1')
        .get() || null
    )
  } catch {
    return null
  }
}

export function getGoogleGmailStatus(db, options = {}) {
  const cfg = getGoogleOAuthConfig(options)
  const configured = Boolean(
    cfg.googleClientId && cfg.googleClientSecret && cfg.googleRedirectUri,
  )
  const row = getGoogleGmailConnectionRow(db)
  const hasRefreshToken = Boolean(row?.refresh_token_enc)
  const hasAccessToken = Boolean(row?.access_token_enc)
  const connected = Boolean(
    configured && row?.is_active && row?.gmail_email && (hasRefreshToken || hasAccessToken),
  )

  return {
    configured,
    connected,
    authMode: 'gmail_api_oauth',
    ownerEmail: connected ? row.gmail_email : cfg.gmailUser || '',
    configuredOwnerEmail: cfg.gmailUser || '',
    scopes: row?.scopes
      ? row.scopes
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [...GOOGLE_GMAIL_SCOPES],
    redirectUri: cfg.googleRedirectUri,
    hasRefreshToken,
    connectedAt: row?.connected_at || null,
    tokenExpiresAt: row?.token_expires_at || null,
  }
}

export function createGoogleOAuthAuthorization(db, options = {}) {
  const cfg = getGoogleOAuthConfig(options)
  if (!cfg.googleClientId || !cfg.googleClientSecret || !cfg.googleRedirectUri) {
    throw new AppError(
      'Google Gmail OAuth is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI.',
      503,
    )
  }

  db.prepare(
    "DELETE FROM oauth_states WHERE expires_at <= datetime('now')",
  ).run()

  const state = `goog_${crypto.randomBytes(24).toString('hex')}`
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

  db.prepare(
    'INSERT INTO oauth_states (state, expires_at) VALUES (?, ?)',
  ).run(state, expiresAt)

  const params = new URLSearchParams({
    client_id: cfg.googleClientId,
    redirect_uri: cfg.googleRedirectUri,
    response_type: 'code',
    scope: GOOGLE_GMAIL_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
  })

  if (cfg.gmailUser) {
    params.set('login_hint', cfg.gmailUser)
  }

  return {
    authUrl: `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`,
    state,
    redirectUri: cfg.googleRedirectUri,
    scopes: [...GOOGLE_GMAIL_SCOPES],
  }
}

function consumeOAuthState(db, state, cookieState = '') {
  if (!state || typeof state !== 'string' || !state.startsWith('goog_')) {
    throw new AppError('Invalid or missing Google OAuth state.', 400)
  }

  if (cookieState && !timingSafeEqualString(state, cookieState)) {
    throw new AppError('Google OAuth state cookie mismatch.', 400)
  }

  const row = db
    .prepare('SELECT state, expires_at FROM oauth_states WHERE state = ?')
    .get(state)

  if (!row) {
    throw new AppError('Expired or unknown Google OAuth state.', 400)
  }

  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state)

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new AppError('Google OAuth state has expired. Please retry.', 400)
  }
}

async function revokeGoogleTokenBestEffort(token, cfg) {
  if (!token || typeof cfg.fetchImpl !== 'function') return
  try {
    await cfg.fetchImpl(GOOGLE_REVOKE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
    })
  } catch {
    // Ignore best-effort revocation errors
  }
}

export async function handleGoogleOAuthCallback(
  db,
  { code, state, error, errorDescription, cookieState = '' },
  options = {},
) {
  const cfg = getGoogleOAuthConfig(options)

  if (error) {
    const safeDesc = sanitizeGoogleError(
      { message: errorDescription || error },
      cfg,
    )
    recordActivity(db, {
      category: 'Gmail',
      action: 'google_oauth_denied',
      message: `Google Gmail authorization was declined or failed: ${safeDesc}`,
      status: 'warning',
    })
    throw new AppError(
      `Google Gmail authorization failed: ${safeDesc}`,
      400,
    )
  }

  consumeOAuthState(db, state, cookieState)

  if (!code || typeof code !== 'string') {
    throw new AppError('Authorization code is missing from Google callback.', 400)
  }

  if (!cfg.googleClientId || !cfg.googleClientSecret || !cfg.googleRedirectUri) {
    throw new AppError(
      'Google Gmail OAuth credentials are not configured.',
      503,
    )
  }

  const tokenRes = await cfg.fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: code.trim(),
      client_id: cfg.googleClientId,
      client_secret: cfg.googleClientSecret,
      redirect_uri: cfg.googleRedirectUri,
      grant_type: 'authorization_code',
    }).toString(),
  })

  const tokenPayload = await tokenRes.json().catch(() => ({}))
  if (!tokenRes.ok || !tokenPayload.access_token) {
    const errMsg =
      tokenPayload.error_description ||
      tokenPayload.error ||
      `HTTP ${tokenRes.status}`
    throw new AppError(
      `Failed to exchange Google authorization code: ${sanitizeGoogleError({ message: errMsg }, cfg)}`,
      502,
    )
  }

  const profileRes = await cfg.fetchImpl(GMAIL_PROFILE_ENDPOINT, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${tokenPayload.access_token}`,
      Accept: 'application/json',
    },
  })
  const profilePayload = await profileRes.json().catch(() => ({}))
  const gmailEmail = (profilePayload.emailAddress || '').trim().toLowerCase()

  if (!profileRes.ok || !gmailEmail) {
    await revokeGoogleTokenBestEffort(
      tokenPayload.refresh_token || tokenPayload.access_token,
      cfg,
    )
    throw new AppError(
      'Unable to verify Gmail account owner address from Google profile.',
      502,
    )
  }

  if (cfg.gmailUser && gmailEmail !== cfg.gmailUser) {
    await revokeGoogleTokenBestEffort(
      tokenPayload.refresh_token || tokenPayload.access_token,
      cfg,
    )
    recordActivity(db, {
      category: 'Gmail',
      action: 'google_oauth_owner_mismatch',
      message: `Blocked Gmail OAuth connection for unauthorized account ${gmailEmail}.`,
      status: 'warning',
    })
    throw new AppError(
      `Gmail connection is restricted to the configured owner account (${cfg.gmailUser}).`,
      403,
    )
  }

  const secret = getCryptoSecret(cfg)
  const existing = getGoogleGmailConnectionRow(db)
  const accessTokenEnc = encryptToken(tokenPayload.access_token, secret)
  const refreshTokenEnc = tokenPayload.refresh_token
    ? encryptToken(tokenPayload.refresh_token, secret)
    : existing?.refresh_token_enc || ''

  const expiresInSec = Math.max(60, Number(tokenPayload.expires_in) || 3600)
  const tokenExpiresAt = new Date(
    Date.now() + expiresInSec * 1000,
  ).toISOString()

  const grantedScopes = (tokenPayload.scope || GOOGLE_GMAIL_SCOPES.join(' '))
    .trim()

  db.prepare(`
    INSERT INTO google_gmail_connections (
      id, gmail_email, scopes, access_token_enc, refresh_token_enc,
      token_expires_at, is_active, connected_at, updated_at
    ) VALUES (
      1, @gmail_email, @scopes, @access_token_enc, @refresh_token_enc,
      @token_expires_at, 1, datetime('now'), datetime('now')
    )
    ON CONFLICT(id) DO UPDATE SET
      gmail_email = excluded.gmail_email,
      scopes = excluded.scopes,
      access_token_enc = excluded.access_token_enc,
      refresh_token_enc = CASE
        WHEN excluded.refresh_token_enc != '' THEN excluded.refresh_token_enc
        ELSE google_gmail_connections.refresh_token_enc
      END,
      token_expires_at = excluded.token_expires_at,
      is_active = 1,
      connected_at = datetime('now'),
      updated_at = datetime('now')
  `).run({
    gmail_email: gmailEmail,
    scopes: grantedScopes,
    access_token_enc: accessTokenEnc,
    refresh_token_enc: refreshTokenEnc,
    token_expires_at: tokenExpiresAt,
  })

  recordActivity(db, {
    category: 'Gmail',
    action: 'google_gmail_connected',
    message: `Connected Gmail API OAuth 2.0 for owner account ${gmailEmail}.`,
    status: 'success',
    metadata: {
      ownerEmail: gmailEmail,
      scopes: grantedScopes.split(/\s+/).filter(Boolean),
    },
  })

  return getGoogleGmailStatus(db, options)
}

export async function getValidGoogleAccessToken(db, options = {}) {
  const cfg = getGoogleOAuthConfig(options)
  if (!cfg.googleClientId || !cfg.googleClientSecret) {
    throw new AppError(
      'Google Gmail OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured.',
      503,
    )
  }

  const row = getGoogleGmailConnectionRow(db)
  if (!row || !row.is_active || !row.gmail_email) {
    throw new AppError(
      'Gmail API is not connected. Click Connect Gmail on the Settings page first.',
      403,
    )
  }

  if (cfg.gmailUser && row.gmail_email.toLowerCase() !== cfg.gmailUser) {
    throw new AppError(
      `Connected Gmail account (${row.gmail_email}) does not match configured owner (${cfg.gmailUser}).`,
      403,
    )
  }

  const secret = getCryptoSecret(cfg)
  const existingAccessToken = decryptToken(row.access_token_enc, secret)
  const expiresMs = row.token_expires_at
    ? new Date(row.token_expires_at).getTime()
    : 0

  if (existingAccessToken && expiresMs > Date.now() + 60_000) {
    return {
      accessToken: existingAccessToken,
      ownerEmail: row.gmail_email.toLowerCase(),
    }
  }

  const refreshToken = decryptToken(row.refresh_token_enc, secret)
  if (!refreshToken) {
    throw new AppError(
      'Gmail OAuth refresh token is missing or unreadable. Reconnect Gmail in Settings.',
      401,
    )
  }

  const refreshRes = await cfg.fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: cfg.googleClientId,
      client_secret: cfg.googleClientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  })

  const refreshPayload = await refreshRes.json().catch(() => ({}))
  if (!refreshRes.ok || !refreshPayload.access_token) {
    if (
      refreshPayload.error === 'invalid_grant' ||
      refreshRes.status === 400 ||
      refreshRes.status === 401
    ) {
      db.prepare(
        "UPDATE google_gmail_connections SET is_active = 0, updated_at = datetime('now') WHERE id = 1",
      ).run()
    }
    const errMsg =
      refreshPayload.error_description ||
      refreshPayload.error ||
      `HTTP ${refreshRes.status}`
    throw new AppError(
      `Gmail OAuth token refresh failed (${sanitizeGoogleError({ message: errMsg }, cfg)}). Please reconnect Gmail in Settings.`,
      401,
    )
  }

  const newAccessToken = refreshPayload.access_token
  const nextAccessEnc = encryptToken(newAccessToken, secret)
  const nextRefreshEnc = refreshPayload.refresh_token
    ? encryptToken(refreshPayload.refresh_token, secret)
    : row.refresh_token_enc
  const nextExpiresAt = new Date(
    Date.now() + Math.max(60, Number(refreshPayload.expires_in) || 3600) * 1000,
  ).toISOString()

  db.prepare(`
    UPDATE google_gmail_connections
    SET access_token_enc = ?,
        refresh_token_enc = ?,
        token_expires_at = ?,
        is_active = 1,
        updated_at = datetime('now')
    WHERE id = 1
  `).run(nextAccessEnc, nextRefreshEnc, nextExpiresAt)

  return {
    accessToken: newAccessToken,
    ownerEmail: row.gmail_email.toLowerCase(),
  }
}

export async function disconnectGoogleGmail(db, options = {}) {
  const cfg = getGoogleOAuthConfig(options)
  const row = getGoogleGmailConnectionRow(db)
  if (row) {
    const secret = getCryptoSecret(cfg)
    const tokenToRevoke =
      decryptToken(row.refresh_token_enc, secret) ||
      decryptToken(row.access_token_enc, secret)
    await revokeGoogleTokenBestEffort(tokenToRevoke, cfg)
  }

  db.prepare('DELETE FROM google_gmail_connections WHERE id = 1').run()

  recordActivity(db, {
    category: 'Gmail',
    action: 'google_gmail_disconnected',
    message: 'Disconnected Gmail API OAuth 2.0 session and cleared stored tokens.',
    status: 'info',
  })

  return getGoogleGmailStatus(db, options)
}
