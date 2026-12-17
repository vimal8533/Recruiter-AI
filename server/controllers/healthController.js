import { env } from '../config/env.js'
import { isGeminiConfigured } from '../services/geminiService.js'
import { isLinkedInConfigured } from '../services/linkedinAuthService.js'

export function createHealthController(db) {
  return {
    getHealth(_req, res) {
      db.prepare('SELECT 1').get()
      res.status(200).json({
        status: 'ok',
        service: 'recruiter-ai-backend',
        database: 'connected',
        port: env.port,
        linkedInIntegration: 'oauth2_oidc',
        linkedInOAuthConfigured: isLinkedInConfigured(env),
        geminiConfigured: isGeminiConfigured(env),
        timestamp: new Date().toISOString(),
      })
    },
  }
}
