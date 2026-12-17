import crypto from 'node:crypto'

export function parseCookies(cookieHeader = '') {
  const cookies = {}
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies

  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=')
    if (eqIndex <= 0) continue
    const key = part.slice(0, eqIndex).trim()
    const rawValue = part.slice(eqIndex + 1).trim()
    try {
      cookies[key] = decodeURIComponent(rawValue)
    } catch {
      cookies[key] = rawValue
    }
  }
  return cookies
}

export function signValue(value, secret) {
  const signature = crypto
    .createHmac('sha256', secret)
    .update(value)
    .digest('hex')
  return `${value}.${signature}`
}

export function verifySignedValue(signedValue, secret) {
  if (!signedValue || typeof signedValue !== 'string') return null
  const dotIndex = signedValue.lastIndexOf('.')
  if (dotIndex <= 0) return null

  const value = signedValue.slice(0, dotIndex)
  const providedSig = signedValue.slice(dotIndex + 1)
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(value)
    .digest('hex')

  const providedBuf = Buffer.from(providedSig, 'utf8')
  const expectedBuf = Buffer.from(expectedSig, 'utf8')
  if (providedBuf.length !== expectedBuf.length) return null

  return crypto.timingSafeEqual(providedBuf, expectedBuf) ? value : null
}

export function serializeCookie(name, value, options = {}) {
  const segments = [`${name}=${encodeURIComponent(value)}`]
  segments.push(`Path=${options.path || '/'}`)
  if (options.httpOnly !== false) segments.push('HttpOnly')
  if (options.sameSite) segments.push(`SameSite=${options.sameSite}`)
  if (options.maxAge !== undefined) segments.push(`Max-Age=${options.maxAge}`)
  if (options.secure) segments.push('Secure')
  return segments.join('; ')
}
