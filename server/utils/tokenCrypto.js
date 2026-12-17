import crypto from 'node:crypto'
import { env } from '../config/env.js'

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12

function deriveEncryptionKey(secret) {
  const source =
    (secret || '').trim() ||
    env.tokenEncryptionKey ||
    env.googleClientSecret ||
    env.sessionSecret
  return crypto.createHash('sha256').update(String(source)).digest()
}

export function encryptToken(plaintext, secret = '') {
  if (!plaintext) return ''
  const key = deriveEncryptionKey(secret)
  const iv = crypto.randomBytes(IV_LENGTH)
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv)
  const encrypted = Buffer.concat([
    cipher.update(String(plaintext), 'utf8'),
    cipher.final(),
  ])
  const authTag = cipher.getAuthTag()
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`
}

export function decryptToken(payload, secret = '') {
  if (!payload || typeof payload !== 'string') return ''
  const parts = payload.split('.')
  if (parts.length !== 3) return ''

  try {
    const [ivB64, tagB64, dataB64] = parts
    const iv = Buffer.from(ivB64, 'base64url')
    const authTag = Buffer.from(tagB64, 'base64url')
    const data = Buffer.from(dataB64, 'base64url')
    const key = deriveEncryptionKey(secret)
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv)
    decipher.setAuthTag(authTag)
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()])
    return decrypted.toString('utf8')
  } catch {
    return ''
  }
}
