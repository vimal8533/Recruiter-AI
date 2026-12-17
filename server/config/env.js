import crypto from 'node:crypto'
import path from 'node:path'
import dotenv from 'dotenv'

dotenv.config()

const fallbackSessionSecret = crypto.randomBytes(32).toString('hex')

export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  serveFrontend: process.env.SERVE_FRONTEND !== 'false',
  dbPath: process.env.DB_PATH || './server/data/recruiter-ai.db',
  resumeUploadDir: path.resolve(
    process.env.RESUME_UPLOAD_DIR || 'server/uploads/resumes',
  ),
  linkedInClientId: (process.env.LINKEDIN_CLIENT_ID || '').trim(),
  linkedInClientSecret: (process.env.LINKEDIN_CLIENT_SECRET || '').trim(),
  linkedInRedirectUri: (
    process.env.LINKEDIN_REDIRECT_URI ||
    'http://localhost:5000/api/auth/linkedin/callback'
  ).trim(),
  googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
  googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET || '').trim(),
  googleRedirectUri: (
    process.env.GOOGLE_REDIRECT_URI ||
    'http://localhost:5000/api/auth/google/callback'
  ).trim(),
  tokenEncryptionKey: (process.env.TOKEN_ENCRYPTION_KEY || '').trim(),
  sessionSecret: (process.env.SESSION_SECRET || '').trim() || fallbackSessionSecret,
  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
  geminiFallbackModels: (
    process.env.GEMINI_FALLBACK_MODELS ?? 'gemini-2.5-flash-lite,gemini-2.5-flash'
  )
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean),
  aiFallbackProvider: (process.env.AI_FALLBACK_PROVIDER || '').trim().toLowerCase(),
  aiFallbackApiUrl: (process.env.AI_FALLBACK_API_URL || '').trim(),
  aiFallbackApiKey: (process.env.AI_FALLBACK_API_KEY || '').trim(),
  aiFallbackModel: (process.env.AI_FALLBACK_MODEL || '').trim(),
  gmailUser: (process.env.GMAIL_USER || '').trim().toLowerCase(),
  gmailAppPassword: (process.env.GMAIL_APP_PASSWORD || '').trim(),
  gmailSmtpHost: (process.env.GMAIL_SMTP_HOST || 'smtp.gmail.com').trim(),
  gmailSmtpPort: Number(process.env.GMAIL_SMTP_PORT) || 465,
  gmailSmtpSecure:
    process.env.GMAIL_SMTP_SECURE === undefined
      ? true
      : process.env.GMAIL_SMTP_SECURE === 'true',
  gmailImapHost: (process.env.GMAIL_IMAP_HOST || 'imap.gmail.com').trim(),
  gmailImapPort: Number(process.env.GMAIL_IMAP_PORT) || 993,
  gmailImapSecure:
    process.env.GMAIL_IMAP_SECURE === undefined
      ? true
      : process.env.GMAIL_IMAP_SECURE === 'true',
  emailDefaultCc: (process.env.EMAIL_DEFAULT_CC || '').trim(),
  emailDefaultBcc: (process.env.EMAIL_DEFAULT_BCC || '').trim(),
  followUpDays: Math.max(1, Number(process.env.FOLLOW_UP_DAYS) || 7),
}
