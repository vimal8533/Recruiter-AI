import crypto from 'node:crypto'
import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer/index.js'
import { env } from '../config/env.js'
import { AppError } from '../middleware/errorHandler.js'
import { recordActivity } from './activityLogService.js'
import {
  getGoogleGmailStatus,
  getValidGoogleAccessToken,
} from './googleGmailAuthService.js'
import { assessEmailDeliverability } from './testDataClassifier.js'

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me'

const EMAIL_LIST_ITEM_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function normalizeMessageId(value) {
  if (!value || typeof value !== 'string') return ''
  return value.trim().replace(/^<+|>+$/g, '').toLowerCase()
}

export function extractReferencesList(rawReferences) {
  if (!rawReferences) return []
  const text = Array.isArray(rawReferences)
    ? rawReferences.join(' ')
    : String(rawReferences)
  const matches = text.match(/<[^>]+>|[^\s,]+@[^\s,]+/g) || []
  return Array.from(
    new Set(matches.map((item) => normalizeMessageId(item)).filter(Boolean)),
  )
}

export function parseAndValidateEmailList(rawValue, fieldLabel = 'Email list') {
  if (rawValue === undefined || rawValue === null) return []
  const items = Array.isArray(rawValue)
    ? rawValue
    : String(rawValue)
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter(Boolean)

  const validated = []
  const seen = new Set()

  for (const item of items) {
    const normalized = String(item).trim().toLowerCase()
    if (!normalized) continue
    if (!EMAIL_LIST_ITEM_REGEX.test(normalized)) {
      throw new AppError(`${fieldLabel} contains invalid email "${item}".`, 400)
    }
    const deliverability = assessEmailDeliverability(normalized)
    if (!deliverability.deliverable) {
      throw new AppError(
        `${fieldLabel} blocks "${normalized}": ${deliverability.reason}.`,
        400,
      )
    }
    if (!seen.has(normalized)) {
      seen.add(normalized)
      validated.push(normalized)
    }
  }

  return validated
}

function getEffectiveGmailConfig(options = {}) {
  const cfg = options.config || env
  return {
    gmailUser: (cfg.gmailUser || '').trim().toLowerCase(),
    gmailAppPassword: (cfg.gmailAppPassword || '').trim(),
    gmailSmtpHost: (cfg.gmailSmtpHost || 'smtp.gmail.com').trim(),
    gmailSmtpPort: Number(cfg.gmailSmtpPort) || 465,
    gmailSmtpSecure:
      cfg.gmailSmtpSecure === undefined ? true : Boolean(cfg.gmailSmtpSecure),
    gmailImapHost: (cfg.gmailImapHost || 'imap.gmail.com').trim(),
    gmailImapPort: Number(cfg.gmailImapPort) || 993,
    gmailImapSecure:
      cfg.gmailImapSecure === undefined ? true : Boolean(cfg.gmailImapSecure),
    emailDefaultCc: (cfg.emailDefaultCc || '').trim(),
    emailDefaultBcc: (cfg.emailDefaultBcc || '').trim(),
    followUpDays: Math.max(1, Number(cfg.followUpDays) || 7),
    nodeEnv: (cfg.nodeEnv || env.nodeEnv || 'development').trim(),
  }
}

function toGoogleAuthOptions(options = {}) {
  const cfg = options.config || {}
  return {
    ...cfg,
    ...options,
    fetchImpl: options.fetchImpl || globalThis.fetch,
  }
}

function sanitizeGmailErrorMessage(err, cfg) {
  let msg = String(err?.message || 'Gmail connection error')
  if (cfg?.gmailAppPassword) {
    msg = msg.split(cfg.gmailAppPassword).join('[REDACTED]')
  }
  return msg.replace(/AUTH\s+[A-Za-z0-9+/=]+/gi, 'AUTH [REDACTED]')
}

async function callGmailRestApi(db, path, init = {}, options = {}) {
  const googleOpts = toGoogleAuthOptions(options)
  const fetchImpl = googleOpts.fetchImpl

  let { accessToken, ownerEmail } = await getValidGoogleAccessToken(
    db,
    googleOpts,
  )

  const doFetch = (token) =>
    fetchImpl(`${GMAIL_API_BASE}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(init.headers || {}),
      },
    })

  let response = await doFetch(accessToken)
  if (response.status === 401) {
    db.prepare(
      "UPDATE google_gmail_connections SET token_expires_at = '1970-01-01T00:00:00.000Z' WHERE id = 1",
    ).run()
    const refreshed = await getValidGoogleAccessToken(db, googleOpts)
    accessToken = refreshed.accessToken
    ownerEmail = refreshed.ownerEmail
    response = await doFetch(accessToken)
  }

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const apiErr =
      data?.error?.message ||
      data?.error_description ||
      `Gmail API HTTP ${response.status}`
    throw new AppError(
      `Gmail API request failed: ${sanitizeGmailErrorMessage({ message: apiErr }, options.config || env)}`,
      response.status === 401 || response.status === 403 ? response.status : 502,
    )
  }

  return { data, ownerEmail }
}

async function buildRawMimeMessage(mailOptions) {
  const composer = new MailComposer(mailOptions)
  const compiled = composer.compile()
  // Gmail REST API reads Bcc from raw MIME and strips it before delivery
  compiled.keepBcc = true
  const rawBuffer = await compiled.build()
  return rawBuffer.toString('base64url')
}

async function sendMimeViaGmailApi(
  db,
  { to, cc = [], bcc = [], subject, body, headers = {}, attachments = [] },
  options = {},
) {
  const googleOpts = toGoogleAuthOptions(options)
  const { ownerEmail } = await getValidGoogleAccessToken(db, googleOpts)
  const generatedMessageId =
    normalizeMessageId(headers['Message-ID'] || headers['message-id'] || '') ||
    `recruiter-ai-${crypto.randomUUID()}@mail.gmail.com`

  const composedHeaders = {
    ...headers,
    'Message-ID': `<${generatedMessageId}>`,
  }

  const raw = await buildRawMimeMessage({
    from: ownerEmail,
    to,
    ...(cc.length > 0 ? { cc: cc.join(', ') } : {}),
    ...(bcc.length > 0 ? { bcc: bcc.join(', ') } : {}),
    subject,
    text: body,
    headers: composedHeaders,
    attachments,
  })

  const { data } = await callGmailRestApi(
    db,
    '/messages/send',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw }),
    },
    options,
  )

  let resolvedMessageId = generatedMessageId
  if (data?.id) {
    try {
      const meta = await callGmailRestApi(
        db,
        `/messages/${encodeURIComponent(data.id)}?format=metadata&metadataHeaders=Message-ID`,
        { method: 'GET' },
        options,
      )
      const headerEntry = (meta.data?.payload?.headers || []).find(
        (h) => String(h.name || '').toLowerCase() === 'message-id',
      )
      if (headerEntry?.value) {
        resolvedMessageId = normalizeMessageId(headerEntry.value)
      }
    } catch {
      // Keep generated RFC Message-ID if metadata lookup fails
    }
  }

  return {
    messageId: `<${resolvedMessageId}>`,
    gmailMessageId: data?.id || null,
    threadId: data?.threadId || null,
    accepted: [to],
    rejected: [],
  }
}

export function computeCredentialFingerprint(gmailUser, gmailAppPassword) {
  if (!gmailUser || !gmailAppPassword) return ''
  return crypto
    .createHash('sha256')
    .update(`${gmailUser}:${gmailAppPassword}`)
    .digest('hex')
}

function createSmtpTransporter(cfg, options = {}) {
  if (typeof options.createTransport === 'function') {
    return options.createTransport({
      host: cfg.gmailSmtpHost,
      port: cfg.gmailSmtpPort,
      secure: cfg.gmailSmtpSecure,
      auth: {
        user: cfg.gmailUser,
        pass: cfg.gmailAppPassword,
      },
    })
  }

  return nodemailer.createTransport({
    host: cfg.gmailSmtpHost,
    port: cfg.gmailSmtpPort,
    secure: cfg.gmailSmtpSecure,
    auth: {
      user: cfg.gmailUser,
      pass: cfg.gmailAppPassword,
    },
  })
}

export function getGmailConnectionStatus(db, options = {}) {
  const cfg = getEffectiveGmailConfig(options)
  const googleOpts = toGoogleAuthOptions(options)
  const oauthStatus = getGoogleGmailStatus(db, googleOpts)
  const isProduction = cfg.nodeEnv === 'production'
  const hasMockSmtp = typeof options.createTransport === 'function'

  const smtpConfigured = Boolean(cfg.gmailUser && cfg.gmailAppPassword)
  const currentHash = computeCredentialFingerprint(
    cfg.gmailUser,
    cfg.gmailAppPassword,
  )

  const row = db
    .prepare('SELECT * FROM gmail_settings WHERE id = 1')
    .get()

  const smtpVerified = Boolean(
    smtpConfigured &&
      row?.is_verified &&
      row?.credential_hash &&
      row.credential_hash === currentHash,
  )

  const oauthConnected = oauthStatus.connected
  const useOAuthMode =
    oauthConnected || (!hasMockSmtp && (isProduction || oauthStatus.configured))

  const configured = useOAuthMode ? oauthStatus.configured : smtpConfigured
  const verified = oauthConnected
    ? true
    : !isProduction || hasMockSmtp
      ? smtpVerified
      : false

  const defaultCcList = row?.default_cc ?? cfg.emailDefaultCc
  const defaultBccList = row?.default_bcc ?? cfg.emailDefaultBcc

  let lastTestStatus = 'unconfigured'
  let lastTestMessage =
    'Connect Gmail OAuth (recommended) or configure backend credentials.'

  if (oauthConnected) {
    lastTestStatus = 'connected'
    lastTestMessage = `Connected via Gmail API OAuth 2.0 (${oauthStatus.ownerEmail}) over HTTPS.`
  } else if (useOAuthMode) {
    lastTestStatus = oauthStatus.configured ? 'disconnected' : 'unconfigured'
    lastTestMessage = oauthStatus.configured
      ? 'Google OAuth configured — click Connect Gmail to authorize HTTPS delivery.'
      : 'Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, and GMAIL_USER.'
  } else if (smtpConfigured) {
    lastTestStatus =
      row?.credential_hash === currentHash
        ? row?.last_test_status || 'untested'
        : 'reverification_required'
    lastTestMessage =
      row?.credential_hash === currentHash
        ? row?.last_test_message || ''
        : 'Credentials updated in .env — run Test Connection to verify.'
  } else {
    lastTestMessage = 'Set GMAIL_USER and GMAIL_APP_PASSWORD in backend .env.'
  }

  return {
    configured,
    verified,
    sendingEnabled: verified,
    authMode: useOAuthMode ? 'gmail_api_oauth' : 'smtp',
    ownerEmail: oauthStatus.ownerEmail || cfg.gmailUser || '',
    smtpHost: cfg.gmailSmtpHost,
    smtpPort: cfg.gmailSmtpPort,
    imapHost: cfg.gmailImapHost,
    imapPort: cfg.gmailImapPort,
    defaultCc: defaultCcList || '',
    defaultBcc: defaultBccList || '',
    followUpDays: cfg.followUpDays,
    lastTestedAt: row?.last_tested_at || oauthStatus.connectedAt || null,
    lastTestStatus,
    lastTestMessage,
    oauth: oauthStatus,
  }
}

export function updateGmailPreferences(
  db,
  { defaultCc = '', defaultBcc = '' },
  options = {},
) {
  const ccNormalized = parseAndValidateEmailList(defaultCc, 'Default CC').join(', ')
  const bccNormalized = parseAndValidateEmailList(defaultBcc, 'Default BCC').join(', ')
  const cfg = getEffectiveGmailConfig(options)

  const existing = db.prepare('SELECT id FROM gmail_settings WHERE id = 1').get()
  if (existing) {
    db.prepare(`
      UPDATE gmail_settings
      SET default_cc = ?,
          default_bcc = ?,
          updated_at = datetime('now')
      WHERE id = 1
    `).run(ccNormalized, bccNormalized)
  } else {
    db.prepare(`
      INSERT INTO gmail_settings (
        id, gmail_user, credential_hash, is_verified, default_cc, default_bcc, updated_at
      ) VALUES (1, ?, '', 0, ?, ?, datetime('now'))
    `).run(cfg.gmailUser, ccNormalized, bccNormalized)
  }

  return getGmailConnectionStatus(db, options)
}

export async function testGmailConnection(db, options = {}) {
  const cfg = getEffectiveGmailConfig(options)
  const googleOpts = toGoogleAuthOptions(options)
  const oauthStatus = getGoogleGmailStatus(db, googleOpts)
  const isProduction = cfg.nodeEnv === 'production'
  const hasMockSmtp = typeof options.createTransport === 'function'

  if (oauthStatus.connected) {
    const { data, ownerEmail } = await callGmailRestApi(
      db,
      '/profile',
      { method: 'GET' },
      options,
    )
    const verifiedEmail = (data?.emailAddress || ownerEmail || '').toLowerCase()
    const nowIso = new Date().toISOString()
    const successMsg = `Verified Gmail API OAuth HTTPS connection for ${verifiedEmail}.`

    db.prepare(`
      INSERT INTO gmail_settings (
        id, gmail_user, credential_hash, is_verified,
        last_tested_at, last_test_status, last_test_message,
        default_cc, default_bcc, updated_at
      ) VALUES (
        1, @gmail_user, '', 1,
        @last_tested_at, 'verified', @last_test_message,
        @default_cc, @default_bcc, datetime('now')
      )
      ON CONFLICT(id) DO UPDATE SET
        gmail_user = excluded.gmail_user,
        last_tested_at = excluded.last_tested_at,
        last_test_status = 'verified',
        last_test_message = excluded.last_test_message,
        updated_at = datetime('now')
    `).run({
      gmail_user: verifiedEmail,
      last_tested_at: nowIso,
      last_test_message: successMsg,
      default_cc: cfg.emailDefaultCc,
      default_bcc: cfg.emailDefaultBcc,
    })

    recordActivity(db, {
      category: 'Gmail',
      action: 'gmail_api_connection_verified',
      message: successMsg,
      status: 'success',
      metadata: { ownerEmail: verifiedEmail, transport: 'https_gmail_api' },
    })

    return getGmailConnectionStatus(db, options)
  }

  if (isProduction && !hasMockSmtp) {
    throw new AppError(
      'Gmail API OAuth is not connected. Click Connect Gmail in Settings (SMTP is disabled in production).',
      503,
    )
  }

  if (!cfg.gmailUser || !cfg.gmailAppPassword) {
    throw new AppError(
      'Gmail credentials are not configured. Connect Gmail OAuth or set GMAIL_USER and GMAIL_APP_PASSWORD.',
      503,
    )
  }

  const credHash = computeCredentialFingerprint(
    cfg.gmailUser,
    cfg.gmailAppPassword,
  )

  try {
    const transporter = createSmtpTransporter(cfg, options)
    await transporter.verify()

    const nowIso = new Date().toISOString()
    const successMsg = `Verified Gmail SMTP connection for ${cfg.gmailUser}.`

    db.prepare(`
      INSERT INTO gmail_settings (
        id, gmail_user, credential_hash, is_verified,
        last_tested_at, last_test_status, last_test_message,
        default_cc, default_bcc, updated_at
      ) VALUES (
        1, @gmail_user, @credential_hash, 1,
        @last_tested_at, 'verified', @last_test_message,
        @default_cc, @default_bcc, datetime('now')
      )
      ON CONFLICT(id) DO UPDATE SET
        gmail_user = excluded.gmail_user,
        credential_hash = excluded.credential_hash,
        is_verified = 1,
        last_tested_at = excluded.last_tested_at,
        last_test_status = 'verified',
        last_test_message = excluded.last_test_message,
        updated_at = datetime('now')
    `).run({
      gmail_user: cfg.gmailUser,
      credential_hash: credHash,
      last_tested_at: nowIso,
      last_test_message: successMsg,
      default_cc: cfg.emailDefaultCc,
      default_bcc: cfg.emailDefaultBcc,
    })

    recordActivity(db, {
      category: 'Gmail',
      action: 'gmail_connection_verified',
      message: successMsg,
      status: 'success',
      metadata: { ownerEmail: cfg.gmailUser, smtpHost: cfg.gmailSmtpHost },
    })

    return getGmailConnectionStatus(db, options)
  } catch (err) {
    const safeMsg = sanitizeGmailErrorMessage(err, cfg)
    const nowIso = new Date().toISOString()
    db.prepare(`
      INSERT INTO gmail_settings (
        id, gmail_user, credential_hash, is_verified,
        last_tested_at, last_test_status, last_test_message, updated_at
      ) VALUES (1, @gmail_user, @credential_hash, 0, @last_tested_at, 'failed', @last_test_message, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET
        gmail_user = excluded.gmail_user,
        credential_hash = excluded.credential_hash,
        is_verified = 0,
        last_tested_at = excluded.last_tested_at,
        last_test_status = 'failed',
        last_test_message = excluded.last_test_message,
        updated_at = datetime('now')
    `).run({
      gmail_user: cfg.gmailUser,
      credential_hash: credHash,
      last_tested_at: nowIso,
      last_test_message: safeMsg.slice(0, 300),
    })

    recordActivity(db, {
      category: 'Gmail',
      action: 'gmail_connection_failed',
      message: `Gmail SMTP connection test failed: ${safeMsg}`,
      status: 'error',
    })

    throw new AppError(
      `Gmail SMTP connection test failed: ${safeMsg}`,
      502,
    )
  }
}

export async function sendOwnerTestEmail(db, { recipient = '' } = {}, options = {}) {
  const status = getGmailConnectionStatus(db, options)
  if (!status.configured) {
    throw new AppError(
      'Gmail credentials are not configured in backend environment.',
      503,
    )
  }
  if (!status.verified) {
    throw new AppError(
      'Connect Gmail OAuth or verify Gmail credentials before sending a test email.',
      400,
    )
  }

  const cfg = getEffectiveGmailConfig(options)
  const ownerEmail = (status.ownerEmail || cfg.gmailUser || '').trim().toLowerCase()
  const target = (recipient || ownerEmail).trim().toLowerCase()
  if (!ownerEmail || target !== ownerEmail) {
    throw new AppError(
      'Safety restriction: test emails can only be sent to the account owner Gmail address.',
      403,
    )
  }

  const useOAuthApi =
    Boolean(status.oauth?.connected) ||
    (cfg.nodeEnv === 'production' && typeof options.createTransport !== 'function')

  const info = useOAuthApi
    ? await sendMimeViaGmailApi(
        db,
        {
          to: ownerEmail,
          subject: 'Recruiter AI — Gmail API OAuth Verification Test',
          body: `Your Recruiter AI Gmail API OAuth 2.0 integration (${ownerEmail}) is connected over HTTPS and ready for manual-approval outreach.`,
        },
        options,
      )
    : await createSmtpTransporter(cfg, options).sendMail({
        from: cfg.gmailUser,
        to: cfg.gmailUser,
        subject: 'Recruiter AI — Gmail SMTP Verification Test',
        text: `Your Recruiter AI Gmail SMTP configuration (${cfg.gmailUser}) is verified and ready for manual-approval outreach.`,
      })

  recordActivity(db, {
    category: 'Gmail',
    action: 'gmail_test_email_sent',
    message: `Sent verification test email to owner address ${ownerEmail}.`,
    status: 'info',
    metadata: {
      messageId: info?.messageId || null,
      transport: useOAuthApi ? 'https_gmail_api' : 'smtp',
    },
  })

  return {
    sent: true,
    recipient: ownerEmail,
    messageId: info?.messageId || null,
    transport: useOAuthApi ? 'gmail_api_oauth' : 'smtp',
  }
}

export async function sendEmailViaGmailSmtp(
  db,
  { to, cc = [], bcc = [], subject, body, headers = {}, attachments = [] },
  options = {},
) {
  const status = getGmailConnectionStatus(db, options)
  if (!status.configured || !status.verified) {
    throw new AppError(
      'Live sending is disabled until Gmail OAuth is connected (or SMTP is verified locally).',
      403,
    )
  }

  const cfg = getEffectiveGmailConfig(options)
  const useOAuthApi =
    Boolean(status.oauth?.connected) ||
    (cfg.nodeEnv === 'production' && typeof options.createTransport !== 'function')

  if (useOAuthApi) {
    return sendMimeViaGmailApi(
      db,
      { to, cc, bcc, subject, body, headers, attachments },
      options,
    )
  }

  const transporter = createSmtpTransporter(cfg, options)

  try {
    const info = await transporter.sendMail({
      from: cfg.gmailUser,
      to,
      ...(cc.length > 0 ? { cc: cc.join(', ') } : {}),
      ...(bcc.length > 0 ? { bcc: bcc.join(', ') } : {}),
      subject,
      text: body,
      headers,
      attachments,
    })

    return {
      messageId: info?.messageId || `<recruiter-ai-${Date.now()}@${cfg.gmailSmtpHost}>`,
      accepted: info?.accepted || [to],
      rejected: info?.rejected || [],
    }
  } catch (err) {
    const safeMsg = sanitizeGmailErrorMessage(err, cfg)
    throw new AppError(`Gmail SMTP delivery failed: ${safeMsg}`, 502)
  }
}

function parseHeaderAddress(rawFrom = '') {
  const text = String(rawFrom || '').trim()
  const angleMatch = text.match(/^(.*?)<([^<>]+@[^<>]+)>$/)
  if (angleMatch) {
    return {
      name: angleMatch[1].trim().replace(/^["']|["']$/g, '') || angleMatch[2].trim(),
      email: angleMatch[2].trim().toLowerCase(),
    }
  }
  const emailMatch = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
  return {
    name: text,
    email: emailMatch ? emailMatch[0].toLowerCase() : '',
  }
}

function getHeaderValue(headersList = [], targetName) {
  const lower = targetName.toLowerCase()
  const found = headersList.find(
    (h) => String(h?.name || '').toLowerCase() === lower,
  )
  return found?.value || ''
}

export async function fetchGmailInboxReplies(dbOrOptions = {}, maybeOptions = {}) {
  const hasDb = Boolean(
    dbOrOptions && typeof dbOrOptions.prepare === 'function',
  )
  const db = hasDb ? dbOrOptions : null
  const options = hasDb ? maybeOptions : dbOrOptions
  const cfg = getEffectiveGmailConfig(options)

  if (typeof options.fetchInboxReplies === 'function') {
    return options.fetchInboxReplies({ cfg })
  }

  const oauthStatus = db
    ? getGoogleGmailStatus(db, toGoogleAuthOptions(options))
    : { connected: false }

  if (oauthStatus.connected) {
    const query = encodeURIComponent('in:inbox newer_than:30d')
    const listRes = await callGmailRestApi(
      db,
      `/messages?q=${query}&maxResults=50`,
      { method: 'GET' },
      options,
    )

    const messageRefs = Array.isArray(listRes.data?.messages)
      ? listRes.data.messages.slice(0, 50)
      : []

    const messages = []
    for (const ref of messageRefs) {
      if (!ref?.id) continue
      const msgRes = await callGmailRestApi(
        db,
        `/messages/${encodeURIComponent(ref.id)}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=In-Reply-To&metadataHeaders=References&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
        { method: 'GET' },
        options,
      )
      const headersList = msgRes.data?.payload?.headers || []
      const parsedFrom = parseHeaderAddress(getHeaderValue(headersList, 'From'))
      if (!parsedFrom.email || parsedFrom.email === listRes.ownerEmail) {
        continue
      }

      const rawDate = getHeaderValue(headersList, 'Date')
      const internalDate = msgRes.data?.internalDate
        ? new Date(Number(msgRes.data.internalDate))
        : null
      const parsedDate = rawDate ? new Date(rawDate) : internalDate
      const receivedAt =
        parsedDate && !Number.isNaN(parsedDate.getTime())
          ? parsedDate.toISOString()
          : new Date().toISOString()

      messages.push({
        messageId: normalizeMessageId(getHeaderValue(headersList, 'Message-ID')),
        inReplyTo: normalizeMessageId(getHeaderValue(headersList, 'In-Reply-To')),
        references: extractReferencesList(getHeaderValue(headersList, 'References')),
        fromEmail: parsedFrom.email,
        fromName: parsedFrom.name || parsedFrom.email,
        subject: getHeaderValue(headersList, 'Subject'),
        snippet: msgRes.data?.snippet || getHeaderValue(headersList, 'Subject') || '',
        receivedAt,
      })
    }

    return messages
  }

  if (cfg.nodeEnv === 'production') {
    throw new AppError(
      'Gmail API OAuth is not connected. Connect Gmail in Settings to sync replies over HTTPS (IMAP is disabled in production).',
      503,
    )
  }

  if (!cfg.gmailUser || !cfg.gmailAppPassword) {
    throw new AppError(
      'Gmail credentials are not configured. Connect Gmail OAuth or set GMAIL_USER and GMAIL_APP_PASSWORD.',
      503,
    )
  }

  const client = new ImapFlow({
    host: cfg.gmailImapHost,
    port: cfg.gmailImapPort,
    secure: cfg.gmailImapSecure,
    auth: {
      user: cfg.gmailUser,
      pass: cfg.gmailAppPassword,
    },
    logger: false,
  })

  try {
    await client.connect()
    const lock = await client.getMailboxLock('INBOX', { readOnly: true })
    try {
      const sinceDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      const uids = await client.search({ since: sinceDate }, { uid: true })
      const recentUids = uids.slice(-100)
      const messages = []

      if (recentUids.length > 0) {
        for await (const msg of client.fetch(
          recentUids,
          {
            envelope: true,
            headers: ['message-id', 'in-reply-to', 'references'],
          },
          { uid: true },
        )) {
          const rawHeaders = msg.headers ? msg.headers.toString('utf8') : ''
          const inReplyToMatch = rawHeaders.match(/^in-reply-to:\s*(.+)$/im)
          const referencesMatch = rawHeaders.match(/^references:\s*(.+)$/im)
          const fromEntry = msg.envelope?.from?.[0]
          const fromEmail = (fromEntry?.address || '').trim().toLowerCase()
          if (!fromEmail || fromEmail === cfg.gmailUser) continue

          messages.push({
            messageId: normalizeMessageId(msg.envelope?.messageId || ''),
            inReplyTo: normalizeMessageId(
              msg.envelope?.inReplyTo || inReplyToMatch?.[1] || '',
            ),
            references: extractReferencesList(referencesMatch?.[1] || ''),
            fromEmail,
            fromName: fromEntry?.name || fromEmail,
            subject: msg.envelope?.subject || '',
            receivedAt: msg.envelope?.date
              ? new Date(msg.envelope.date).toISOString()
              : new Date().toISOString(),
          })
        }
      }

      return messages
    } finally {
      lock.release()
    }
  } catch (err) {
    if (err instanceof AppError) throw err
    const safeMsg = sanitizeGmailErrorMessage(err, cfg)
    throw new AppError(`Gmail IMAP reply sync failed: ${safeMsg}`, 502)
  } finally {
    await client.logout().catch(() => {})
  }
}
