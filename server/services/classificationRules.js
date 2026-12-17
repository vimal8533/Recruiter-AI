const JAVASCRIPT_PATTERN = /\b(java\s*script|ecma\s*script|jsx|tsx)\b/gi

const EXPLICIT_C2C_PATTERN = /\b(c2c|corp[\s-]*to[\s-]*corp|corp2corp)\b/i
const EXPLICIT_W2_PATTERN = /\b(w2|w-2)\b/i
const EXPLICIT_BENCH_SALES_PATTERN = /\bbench[\s-]*sales\b/i
const EXPLICIT_HOTLIST_PATTERN = /\b(hot[\s-]*list|hotlist)\b/i
const BENCH_MARKETING_OR_HOTLIST_PATTERN =
  /\b(bench[\s-]*(sales|marketing|list|candidates?|consultants?|recruiter)|hot[\s-]*list|hotlist|on\s+our\s+bench|sharing\s+(my|our)\s+bench|available\s+(consultants?|candidates?|resources?)\s+(for|on)\s+(c2c|corp[\s-]*to[\s-]*corp))\b/i
const EXPLICIT_FULLTIME_PATTERN =
  /\b(full[\s-]*time|fulltime|permanent|fte|direct[\s-]*hire)\b/i
const EXPLICIT_CONTRACT_PATTERN =
  /\b(contract|contractor|1099|freelance|consulting)\b/i

const UNRELATED_PRIMARY_TITLE_PATTERN =
  /\b(python|devops|sre|site reliability|data scientist|machine learning|ml engineer|frontend|front-end|react|angular|vue|node\.?js|javascript|typescript|\.net|c#|c\+\+|golang|go developer|ruby|rails|php|ios|swift|kotlin|qa engineer|sdet|salesforce|sap|network engineer|security engineer|build software engineer|build engineer|ui\/ux|product manager)\b/i

const JAVA_ROLE_SUPPORT_PATTERN =
  /\b(java\s+(developer|engineer|architect|programmer|consultant|specialist|lead|backend)|j2ee|jakarta\s*ee|spring\s*boot|spring\s+framework|java\s*\/\s*j2ee|java\s+(8|11|17|21)|microservices\s+with\s+java|experience\s+(with|in)\s+java)\b/i

const NON_US_EXCLUSIVE_PATTERN =
  /\b(europe only|emea only|uk only|canada only|india only|apac only|eu only|latam only|germany only|berlin, germany|london, uk|toronto, canada)\b/i

const US_LOCATION_EVIDENCE_PATTERN =
  /\b(usa|u\.s\.a\.|u\.s\.|united states|remote[\s,/()-]*us|us[\s,/()-]*remote|us[\s-]*only|us[\s-]*based)\b|,\s*(al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy)\b|\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|illinois|indiana|iowa|kansas|kentucky|louisiana|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|austin|dallas|houston|san francisco|los angeles|seattle|chicago|atlanta|boston|denver|charlotte|miami|phoenix)\b/i

const NEGATED_C2C_PATTERN =
  /\b(?:no|not|without|cannot|can't|unable\s+to|won't|never|avoid)\s+(?:open\s+to\s+|accepting\s+|accept\s+|doing\s+|do\s+|supporting\s+|support\s+|for\s+)?(?:c2c|corp[\s-]*to[\s-]*corp|corp2corp)\b|\b(?:c2c|corp[\s-]*to[\s-]*corp|corp2corp)\s+(?:is\s+|are\s+)?(?:not\s+accepted|not\s+available|not\s+allowed|not\s+eligible|not\s+supported|not\s+permitted|unavailable|prohibited)\b/gi

export function stripJavaScriptMentions(text = '') {
  if (typeof text !== 'string') return ''
  return text.replace(JAVASCRIPT_PATTERN, ' ')
}

export function hasExplicitC2CEvidence(text = '') {
  if (typeof text !== 'string' || !text.trim()) return false
  const withoutNegations = text.replace(NEGATED_C2C_PATTERN, ' ')
  return EXPLICIT_C2C_PATTERN.test(withoutNegations)
}

export function isBenchMarketingOrHotlist(
  text = '',
  title = '',
  classification = '',
) {
  if (classification === 'Bench Sales' || classification === 'Hotlist') {
    return true
  }
  return BENCH_MARKETING_OR_HOTLIST_PATTERN.test(`${title}\n${text}`)
}

export function isRoleRelevantToKeyword(candidateText = '', title = '', keyword = '') {
  const normalizedKw = (keyword || '').trim().toLowerCase()
  if (!normalizedKw) return true

  if (normalizedKw === 'c2c') {
    return hasExplicitC2CEvidence(`${title}\n${candidateText}`)
  }

  if (normalizedKw === 'bench sales') {
    const combined = `${title}\n${candidateText}`
    return (
      EXPLICIT_BENCH_SALES_PATTERN.test(combined) ||
      (/\bbench\b/i.test(combined) && /\bsales\b/i.test(combined))
    )
  }

  if (normalizedKw === 'hotlist') {
    return EXPLICIT_HOTLIST_PATTERN.test(`${title}\n${candidateText}`)
  }

  if (normalizedKw === 'java developer' || /\bjava\b/i.test(stripJavaScriptMentions(normalizedKw))) {
    const cleanTitle = stripJavaScriptMentions(title)
    const cleanText = stripJavaScriptMentions(candidateText)

    const titleHasJava = /\bjava\b/i.test(cleanTitle)
    const bodyHasJava = /\bjava\b/i.test(cleanText)

    if (!titleHasJava && !bodyHasJava) {
      return false
    }

    if (titleHasJava) {
      return true
    }

    // If the primary title names an unrelated stack (e.g. Python, DevOps, Build Software Engineer),
    // reject unless the description explicitly supports a Java Developer/Engineer role.
    if (UNRELATED_PRIMARY_TITLE_PATTERN.test(cleanTitle)) {
      return JAVA_ROLE_SUPPORT_PATTERN.test(cleanText)
    }

    return JAVA_ROLE_SUPPORT_PATTERN.test(cleanText)
  }

  const cleanCombined = stripJavaScriptMentions(`${title}\n${candidateText}`).toLowerCase()
  const cleanKw = stripJavaScriptMentions(normalizedKw).trim()
  if (!cleanKw) return false
  if (cleanCombined.includes(cleanKw)) return true

  const tokens = cleanKw.split(/\s+/).filter((t) => t.length >= 2)
  return tokens.length > 0 && tokens.every((t) => cleanCombined.includes(t))
}

export function determineClassificationFromSource(
  sourceText = '',
  suggestedClassification = 'Unknown',
  suggestedEmploymentType = null,
) {
  const hasC2C = hasExplicitC2CEvidence(sourceText)
  const hasW2 = EXPLICIT_W2_PATTERN.test(sourceText)
  const hasBenchSales = EXPLICIT_BENCH_SALES_PATTERN.test(sourceText)
  const hasHotlist = EXPLICIT_HOTLIST_PATTERN.test(sourceText)
  const hasFullTime = EXPLICIT_FULLTIME_PATTERN.test(sourceText)
  const hasContract = EXPLICIT_CONTRACT_PATTERN.test(sourceText)

  const evidenceAllowed = {
    C2C: hasC2C,
    W2: hasW2,
    'Bench Sales': hasBenchSales,
    Hotlist: hasHotlist,
    'Full-Time': hasFullTime,
    Contract: hasContract || hasC2C,
    Unknown: true,
  }

  let classification = suggestedClassification
  if (!evidenceAllowed[classification]) {
    if (hasC2C) classification = 'C2C'
    else if (hasBenchSales) classification = 'Bench Sales'
    else if (hasHotlist) classification = 'Hotlist'
    else if (hasW2) classification = 'W2'
    else if (hasContract) classification = 'Contract'
    else if (hasFullTime) classification = 'Full-Time'
    else classification = 'Unknown'
  }

  let employmentType = suggestedEmploymentType
  if (
    typeof employmentType === 'string' &&
    EXPLICIT_C2C_PATTERN.test(employmentType) &&
    !hasC2C
  ) {
    employmentType = classification
  }
  if (!employmentType || !String(employmentType).trim()) {
    employmentType = classification
  }

  return {
    classification,
    employmentType,
  }
}

export function hasUsLocationEvidence(location = '', sourceText = '') {
  const locationText = typeof location === 'string' ? location : ''
  const combined = `${locationText}\n${sourceText}`

  const locationHasExplicitUS =
    /\bUS\b/.test(locationText) &&
    !/\b(canada|ontario|toronto|uk|europe|india)\b/i.test(locationText)

  if (locationHasExplicitUS || US_LOCATION_EVIDENCE_PATTERN.test(combined)) {
    // Guard against e.g. "Ontario, CA" (Canada) matching ", ca"
    const onlyCanadianCa =
      /\b(canada|ontario|toronto|vancouver|montreal)\b/i.test(combined) &&
      !/\b(usa|u\.s\.|united states|california|remote us|us remote|us only)\b/i.test(
        combined,
      )
    if (!onlyCanadianCa) {
      return true
    }
  }

  if (NON_US_EXCLUSIVE_PATTERN.test(combined)) {
    return false
  }

  return false
}
