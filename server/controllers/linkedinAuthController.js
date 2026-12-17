import { env } from '../config/env.js'
import { recordActivity } from '../services/activityLogService.js'
import {
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE,
  createOAuthAuthorization,
  disconnectLinkedInSession,
  exchangeCodeForAccessToken,
  fetchLinkedInUserInfo,
  getLinkedInConnectionStatus,
  saveConnectionAndCreateSession,
  validateAndConsumeOAuthState,
} from '../services/linkedinAuthService.js'
import {
  parseCookies,
  serializeCookie,
  signValue,
  verifySignedValue,
} from '../utils/cookies.js'

const OAUTH_STATE_MAX_AGE = 600
const SESSION_MAX_AGE = 7 * 24 * 60 * 60

function buildFrontendRedirect(frontendUrl, params) {
  const url = new URL('/linkedin', frontendUrl)
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value)
  }
  return url.toString()
}

function wantsJsonResponse(req) {
  if (req.query.format === 'json') return true
  const accept = req.headers.accept || ''
  return accept.includes('application/json') && !accept.includes('text/html')
}

function getCookieSecurityOptions(req, config) {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
  const isProdOrHttps =
    config.nodeEnv === 'production' ||
    Boolean(req.secure) ||
    forwardedProto.split(',')[0].trim() === 'https'

  let crossSite = false
  try {
    const reqHost = req.get?.('host') || req.headers.host || ''
    const feHost = new URL(config.frontendUrl).host
    if (reqHost && feHost && reqHost !== feHost) {
      crossSite = true
    }
  } catch {
    crossSite = false
  }

  return {
    httpOnly: true,
    sameSite: isProdOrHttps && crossSite ? 'None' : 'Lax',
    secure: isProdOrHttps,
  }
}

export function createLinkedInAuthController(db, options = {}) {
  const getConfig = () => options.config || env
  const fetchImpl = options.fetchImpl || fetch

  return {
    login(req, res) {
      const config = getConfig()
      try {
        const { state, authUrl } = createOAuthAuthorization(db, config)
        const signedState = signValue(state, config.sessionSecret)
        res.setHeader(
          'Set-Cookie',
          serializeCookie(OAUTH_STATE_COOKIE, signedState, {
            ...getCookieSecurityOptions(req, config),
            maxAge: OAUTH_STATE_MAX_AGE,
          }),
        )

        if (wantsJsonResponse(req)) {
          return res.status(200).json({ authUrl, state })
        }
        return res.redirect(302, authUrl)
      } catch (err) {
        if (wantsJsonResponse(req)) {
          throw err
        }
        return res.redirect(
          302,
          buildFrontendRedirect(config.frontendUrl, {
            oauth: 'error',
            message: err.message,
          }),
        )
      }
    },

    async callback(req, res) {
      const config = getConfig()
      const cookieSecurity = getCookieSecurityOptions(req, config)
      const clearStateCookie = serializeCookie(OAUTH_STATE_COOKIE, '', {
        ...cookieSecurity,
        maxAge: 0,
      })

      const { code, state, error, error_description: errorDescription } =
        req.query

      if (error) {
        res.setHeader('Set-Cookie', clearStateCookie)
        if (wantsJsonResponse(req)) {
          return res.status(400).json({
            error: {
              message: errorDescription || error,
              status: 400,
            },
          })
        }
        return res.redirect(
          302,
          buildFrontendRedirect(config.frontendUrl, {
            oauth: error === 'user_cancelled_authorize' ? 'cancelled' : 'error',
            message: errorDescription || 'LinkedIn authorization was cancelled.',
          }),
        )
      }

      try {
        const cookies = parseCookies(req.headers.cookie)
        const cookieState = verifySignedValue(
          cookies[OAUTH_STATE_COOKIE],
          config.sessionSecret,
        )

        validateAndConsumeOAuthState(db, state, cookieState)

        if (!code || typeof code !== 'string') {
          throw new Error('Missing authorization code from LinkedIn.')
        }

        const tokenData = await exchangeCodeForAccessToken(
          code,
          config,
          fetchImpl,
        )
        const userInfo = await fetchLinkedInUserInfo(
          tokenData.access_token,
          fetchImpl,
        )
        const { sessionId, user, scopes } = saveConnectionAndCreateSession(db, {
          userInfo,
          tokenData,
        })

        recordActivity(db, {
          category: 'LinkedIn OAuth',
          action: 'connected',
          message: `LinkedIn OpenID Connect authenticated for ${user.name}.`,
          status: 'success',
          metadata: { scopes },
        })

        const signedSession = signValue(sessionId, config.sessionSecret)
        const sessionCookie = serializeCookie(SESSION_COOKIE, signedSession, {
          ...cookieSecurity,
          maxAge: SESSION_MAX_AGE,
        })

        res.setHeader('Set-Cookie', [clearStateCookie, sessionCookie])

        if (wantsJsonResponse(req)) {
          return res.status(200).json({
            connected: true,
            scopes,
            user,
          })
        }

        return res.redirect(
          302,
          buildFrontendRedirect(config.frontendUrl, { oauth: 'connected' }),
        )
      } catch (err) {
        res.setHeader('Set-Cookie', clearStateCookie)
        if (wantsJsonResponse(req)) {
          return res.status(err.statusCode || 400).json({
            error: {
              message: err.message,
              status: err.statusCode || 400,
            },
          })
        }
        return res.redirect(
          302,
          buildFrontendRedirect(config.frontendUrl, {
            oauth: 'error',
            message: err.message,
          }),
        )
      }
    },

    status(req, res) {
      const config = getConfig()
      const cookies = parseCookies(req.headers.cookie)
      const sessionId = verifySignedValue(
        cookies[SESSION_COOKIE],
        config.sessionSecret,
      )
      const result = getLinkedInConnectionStatus(db, sessionId, config)
      res.status(200).json(result)
    },

    disconnect(req, res) {
      const config = getConfig()
      const cookies = parseCookies(req.headers.cookie)
      const sessionId = verifySignedValue(
        cookies[SESSION_COOKIE],
        config.sessionSecret,
      )
      const result = disconnectLinkedInSession(db, sessionId)
      recordActivity(db, {
        category: 'LinkedIn OAuth',
        action: 'disconnected',
        message: 'Disconnected LinkedIn OAuth session.',
        status: 'info',
      })

      res.setHeader(
        'Set-Cookie',
        serializeCookie(SESSION_COOKIE, '', {
          ...getCookieSecurityOptions(req, config),
          maxAge: 0,
        }),
      )
      res.status(200).json(result)
    },
  }
}
