import { env } from '../config/env.js'
import {
  createGoogleOAuthAuthorization,
  disconnectGoogleGmail,
  getGoogleGmailStatus,
  handleGoogleOAuthCallback,
} from '../services/googleGmailAuthService.js'
import {
  parseCookies,
  serializeCookie,
  signValue,
  verifySignedValue,
} from '../utils/cookies.js'

const GOOGLE_OAUTH_STATE_COOKIE = 'recruiter_ai_google_oauth_state'

function getCookieSecurityOptions(req) {
  const isHttps =
    req.secure || req.headers['x-forwarded-proto'] === 'https'

  return {
    httpOnly: true,
    sameSite: isHttps ? 'None' : 'Lax',
    secure: isHttps,
    path: '/',
  }
}

function buildFrontendRedirect(config, params = {}) {
  const base = (config.frontendUrl || 'http://localhost:5173').replace(/\/$/, '')
  const search = new URLSearchParams(params)
  return `${base}/settings?${search.toString()}`
}

function wantsJsonResponse(req) {
  const accept = req.headers.accept || ''
  return req.query.mode === 'json' || accept.includes('application/json')
}

export function createGoogleAuthController(db, options = {}) {
  const config = {
    sessionSecret: options.sessionSecret || env.sessionSecret,
    frontendUrl: options.frontendUrl || env.frontendUrl,
  }

  return {
    connect(req, res) {
      const auth = createGoogleOAuthAuthorization(db, options)
      const signedState = signValue(auth.state, config.sessionSecret)
      const cookieOpts = getCookieSecurityOptions(req)

      res.setHeader(
        'Set-Cookie',
        serializeCookie(GOOGLE_OAUTH_STATE_COOKIE, signedState, {
          ...cookieOpts,
          maxAge: 600,
        }),
      )

      if (wantsJsonResponse(req)) {
        res.status(200).json({
          authUrl: auth.authUrl,
          redirectUri: auth.redirectUri,
          scopes: auth.scopes,
        })
        return
      }

      res.redirect(auth.authUrl)
    },

    async callback(req, res) {
      const cookies = parseCookies(req.headers.cookie || '')
      const rawStateCookie = cookies[GOOGLE_OAUTH_STATE_COOKIE]
      const verifiedCookieState = rawStateCookie
        ? verifySignedValue(rawStateCookie, config.sessionSecret)
        : ''

      const cookieOpts = getCookieSecurityOptions(req)
      res.setHeader(
        'Set-Cookie',
        serializeCookie(GOOGLE_OAUTH_STATE_COOKIE, '', {
          ...cookieOpts,
          maxAge: 0,
        }),
      )

      try {
        if (!verifiedCookieState) {
          throw new Error('Missing or invalid Google OAuth state cookie.')
        }

        const gmail = await handleGoogleOAuthCallback(
          db,
          {
            code: req.query.code,
            state: req.query.state,
            error: req.query.error,
            errorDescription: req.query.error_description,
            cookieState: verifiedCookieState,
          },
          options,
        )

        if (wantsJsonResponse(req)) {
          res.status(200).json({ connected: true, gmail })
          return
        }

        res.redirect(
          buildFrontendRedirect(config, {
            google_oauth: 'connected',
          }),
        )
      } catch (err) {
        if (wantsJsonResponse(req)) {
          res.status(err.statusCode || 400).json({
            error: {
              message: err.message || 'Google Gmail OAuth callback failed.',
            },
          })
          return
        }

        res.redirect(
          buildFrontendRedirect(config, {
            google_oauth: 'error',
            message: err.message || 'Google Gmail OAuth failed.',
          }),
        )
      }
    },

    status(_req, res) {
      const gmail = getGoogleGmailStatus(db, options)
      res.status(200).json({ gmail })
    },

    async disconnect(_req, res) {
      const gmail = await disconnectGoogleGmail(db, options)
      res.status(200).json({ disconnected: true, gmail })
    },
  }
}
