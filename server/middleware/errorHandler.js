export class AppError extends Error {
  constructor(message, statusCode = 500, details = null) {
    super(message)
    this.name = 'AppError'
    this.statusCode = statusCode
    this.details = details
  }
}

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      message: `Route not found: ${req.method} ${req.originalUrl}`,
      status: 404,
    },
  })
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: {
        message: err.message,
        status: err.statusCode,
        ...(err.details ? { details: err.details } : {}),
      },
    })
  }

  if (err && err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return res.status(409).json({
      error: {
        message: 'A record with that unique value already exists.',
        status: 409,
      },
    })
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      error: {
        message: 'Malformed JSON request body.',
        status: 400,
      },
    })
  }

  const safeMessage = String(err?.message || 'Unknown error').replace(
    /key=[^&\s"']+|AIza[0-9A-Za-z_-]{20,}/gi,
    '[REDACTED]',
  )
  console.error('[Server Error]', safeMessage)
  return res.status(500).json({
    error: {
      message: 'Internal server error.',
      status: 500,
    },
  })
}
