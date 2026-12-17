const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const RESERVED_EXACT_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'localhost',
])

const RESERVED_TLDS = ['.example', '.invalid', '.test', '.localhost', '.local']

const TEST_DATA_PATTERN = /\btest[\s_-]*data\b/i
const NO_REPLY_LOCAL_PATTERN =
  /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|mailer[-_.]?daemon|bounce)$/i

export function assessEmailDeliverability(email) {
  if (!email || typeof email !== 'string' || !email.trim()) {
    return {
      deliverable: false,
      isReservedDomain: false,
      reason: 'No email address provided',
    }
  }

  const normalized = email.trim().toLowerCase()
  if (!EMAIL_REGEX.test(normalized)) {
    return {
      deliverable: false,
      isReservedDomain: false,
      reason: 'Invalid email address format',
    }
  }

  const [localPart, domain] = normalized.split('@')
  if (!domain) {
    return {
      deliverable: false,
      isReservedDomain: false,
      reason: 'Missing email domain',
    }
  }

  if (localPart && NO_REPLY_LOCAL_PATTERN.test(localPart)) {
    return {
      deliverable: false,
      isReservedDomain: false,
      reason: 'Automated no-reply mailbox (non-actionable)',
    }
  }

  const isReservedExactOrSubdomain = Array.from(RESERVED_EXACT_DOMAINS).some(
    (reserved) => domain === reserved || domain.endsWith(`.${reserved}`),
  )

  const isReservedTld = RESERVED_TLDS.some(
    (tld) => domain === tld.slice(1) || domain.endsWith(tld),
  )

  if (isReservedExactOrSubdomain || isReservedTld) {
    return {
      deliverable: false,
      isReservedDomain: true,
      reason: 'Reserved example/test domain (non-deliverable)',
    }
  }

  return {
    deliverable: true,
    isReservedDomain: false,
    reason: null,
  }
}

export function detectTestDataMarker(textParts = []) {
  for (const part of textParts) {
    if (typeof part === 'string' && TEST_DATA_PATTERN.test(part)) {
      return true
    }
  }
  return false
}

export function classifyOutreachStatus({
  isSample = false,
  isTestData = false,
  email = null,
}) {
  const emailCheck = assessEmailDeliverability(email)
  const outreachBlocked = Boolean(
    isSample || isTestData || !emailCheck.deliverable,
  )

  let outreachBlockReason = null
  if (isTestData && !emailCheck.deliverable) {
    outreachBlockReason = `Test Data record; ${emailCheck.reason}`
  } else if (isTestData) {
    outreachBlockReason = 'Marked as Test Data'
  } else if (isSample) {
    outreachBlockReason = 'Sample seed record'
  } else if (!emailCheck.deliverable) {
    outreachBlockReason = emailCheck.reason
  }

  return {
    emailDeliverable: emailCheck.deliverable,
    isReservedDomain: emailCheck.isReservedDomain,
    outreachBlocked,
    outreachBlockReason,
  }
}
