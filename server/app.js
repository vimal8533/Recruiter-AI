import cors from 'cors'
import express from 'express'
import { env } from './config/env.js'
import { AppError, errorHandler, notFoundHandler } from './middleware/errorHandler.js'
import { createApiRouter } from './routes/index.js'

const LOCAL_DEV_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/

export function createApp(db, options = {}) {
  const app = express()
  const allowedOrigins = env.corsOrigin
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true)
        if (allowedOrigins.includes(origin)) return callback(null, true)
        if (env.nodeEnv !== 'production' && LOCAL_DEV_ORIGIN_RE.test(origin)) {
          return callback(null, true)
        }
        return callback(new Error(`Origin ${origin} not allowed by CORS`))
      },
      credentials: true,
    }),
  )
  app.use(express.json({ limit: '1mb', strict: false }))
  app.use((req, _res, next) => {
    if (req.body === null || req.body === undefined) {
      req.body = {}
      return next()
    }
    if (typeof req.body !== 'object' || Array.isArray(req.body)) {
      return next(new AppError('JSON request body must be an object.', 400))
    }
    return next()
  })

  app.use('/api', createApiRouter(db, options))

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
