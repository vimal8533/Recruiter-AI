import crypto from 'node:crypto'
import { ImapFlow } from 'imapflow'
import nodemailer from 'nodemailer'
import { env } from '../config/env.js'
import { AppError } from '../middleware/errorHandler.js'
import { recordActivity } from './activityLogService.js'
import { assessEmailDeliverability } from './testDataClassifier.js'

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
  }
}

export function computeCredentialFingerprint(gmailUser, gmailAppPassword) {
  if (!gmailUser || !gmailAppPassword) return ''
  return crypto
    .createHash('sha256')
    .update(`${gmailUser}:${gmailAppPassword}`)
    .digest('hex')
}

function sanitizeGmailErrorMessage(err, cfg) {
  let msg = String(err?.message || 'Gmail connection error')
  if (cfg?.gmailAppPassword) {
    msg = msg.split(cfg.gmailAppPassword).join('[REDACTED]')
  }
  return msg.replace(/AUTH\s+[A-Za-z0-9+/=]+/gi, 'AUTH [REDACTED]')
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
  const configured = Boolean(cfg.gmailUser && cfg.gmailAppPassword)
  const currentHash = computeCredentialFingerprint(
    cfg.gmailUser,
    cfg.gmailAppPassword,
  )

  const row = db
    .prepare('SELECT * FROM gmail_settings WHERE id = 1')
    .get()

  const verified = Boolean(
    configured &&
      row?.is_verified &&
      row?.credential_hash &&
      row.credential_hash === currentHash,
  )

  const defaultCcList = row?.default_cc ?? cfg.emailDefaultCc
  const defaultBccList = row?.default_bcc ?? cfg.emailDefaultBcc

  return {
    configured,
    verified,
    sendingEnabled: verified,
    ownerEmail: cfg.gmailUser || '',
    smtpHost: cfg.gmailSmtpHost,
    smtpPort: cfg.gmailSmtpPort,
    imapHost: cfg.gmailImapHost,
    imapPort: cfg.gmailImapPort,
    defaultCc: defaultCcList || '',
    defaultBcc: defaultBccList || '',
    followUpDays: cfg.followUpDays,
    lastTestedAt: row?.last_tested_at || null,
    lastTestStatus:
      configured && row?.credential_hash === currentHash
        ? row?.last_test_status || 'untested'
        : configured
          ? 'reverification_required'
          : 'unconfigured',
    lastTestMessage:
      configured && row?.credential_hash === currentHash
        ? row?.last_test_message || ''
        : configured
          ? 'Credentials updated in .env — run Test Connection to verify.'
          : 'Set GMAIL_USER and GMAIL_APP_PASSWORD in backend .env.',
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
  if (!cfg.gmailUser || !cfg.gmailAppPassword) {
    throw new AppError(
      'Gmail SMTP credentials (GMAIL_USER and GMAIL_APP_PASSWORD) are not configured in backend .env.',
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
      'Gmail credentials are not configured in backend .env.',
      503,
    )
  }
  if (!status.verified) {
    throw new AppError(
      'Run Test Connection to verify Gmail SMTP before sending a test email.',
      400,
    )
  }

  const cfg = getEffectiveGmailConfig(options)
  const target = (recipient || cfg.gmailUser).trim().toLowerCase()
  if (target !== cfg.gmailUser) {
    throw new AppError(
      'Safety restriction: test emails can only be sent to the account owner Gmail address.',
      403,
    )
  }

  const transporter = createSmtpTransporter(cfg, options)
  const info = await transporter.sendMail({
    from: cfg.gmailUser,
    to: cfg.gmailUser,
    subject: 'Recruiter AI — Gmail SMTP Verification Test',
    text: `Your Recruiter AI Gmail SMTP configuration (${cfg.gmailUser}) is verified and ready for manual-approval outreach.`,
  })

  recordActivity(db, {
    category: 'Gmail',
    action: 'gmail_test_email_sent',
    message: `Sent verification test email to owner address ${cfg.gmailUser}.`,
    status: 'info',
    metadata: { messageId: info?.messageId || null },
  })

  return {
    sent: true,
    recipient: cfg.gmailUser,
    messageId: info?.messageId || null,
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
      'Live sending is disabled until Gmail SMTP credentials are configured and verified.',
      403,
    )
  }

  const cfg = getEffectiveGmailConfig(options)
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

export async function fetchGmailInboxReplies(options = {}) {
  const cfg = getEffectiveGmailConfig(options)
  if (typeof options.fetchInboxReplies === 'function') {
    return options.fetchInboxReplies({ cfg })
  }

  if (!cfg.gmailUser || !cfg.gmailAppPassword) {
    throw new AppError(
      'Gmail credentials (GMAIL_USER and GMAIL_APP_PASSWORD) are not configured in backend .env.',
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
