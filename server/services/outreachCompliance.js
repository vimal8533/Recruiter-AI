import { AppError } from '../middleware/errorHandler.js'
import { hasExplicitC2CEvidence } from './classificationRules.js'

const UNRESOLVED_PLACEHOLDER_PATTERN =
  /\[[^\]\n]{2,80}\]|\{\{[^}\n]+\}\}|<\s*(?:recruiter|candidate|hiring|your|name|company|skill|experience|years|rate)[^>]*>/i

const MISSING_RECRUITER_GREETING_PATTERN =
  /\b(?:hi|hello|dear)\s+(?:not\s+specified|unknown)\b/i

const C2C_FRAMING_PATTERN = /\b(c2c|corp[\s-]*to[\s-]*corp|corp2corp)\b/i

const WORK_AUTH_TOKENS = [
  ['US Citizen', /\bu\.?\s*s\.?\s*citizen\b/i],
  ['Green Card', /\bgreen\s*card\b|\bpermanent\s+resident\b/i],
  ['GC-EAD', /\bgc[\s-]*ead\b/i],
  ['H1B', /\bh[\s-]*1b\b/i],
  ['STEM OPT', /\bstem\s+opt\b/i],
  ['OPT', /\bopt\b/i],
  ['CPT', /\bcpt\b/i],
  ['TN Visa', /\btn\s+visa\b/i],
]

export function hasKnownRecruiterName(recruiter) {
  const name = typeof recruiter?.name === 'string' ? recruiter.name.trim() : ''
  return Boolean(
    name &&
      !/^(not specified|unknown|n\/a|na|none|unspecified|hiring team|recruiter)$/i.test(
        name,
      ),
  )
}

/**
 * Normalizes greetings when recruiter name is unavailable and strips unresolved template placeholders.
 */
export function normalizeOutreachPlaceholders(
  text = '',
  { recruiter = null, candidate = null } = {},
) {
  if (typeof text !== 'string') return ''
  let normalized = text

  normalized = normalized.replace(
    /\b(?:Hi|Hello|Dear)\s+(?:\[?\s*(?:Recruiter(?:'s)?\s*Name|Recruiter|Hiring\s*Manager(?:\s*Name)?|Recipient(?:\s*Name)?|Contact\s*Name|Name)\s*\]?|\{\{\s*(?:recruiter|recipient|hiring_manager)(?:_name)?\s*\}\}|<\s*(?:recruiter|hiring\s*manager)(?:\s*name)?\s*>|Not\s+specified|Unknown)(?=[,\s!.:]|$)/gi,
    'Hi Hiring Team',
  )

  normalized = normalized.replace(
    /\[\s*(?:Recruiter(?:'s)?\s*Name|Recruiter|Hiring\s*Manager(?:\s*Name)?|Recipient(?:\s*Name)?|Contact\s*Name)\s*\]|\{\{\s*(?:recruiter|recipient|hiring_manager)(?:_name)?\s*\}\}|<\s*(?:recruiter|hiring\s*manager)(?:\s*name)?\s*>/gi,
    hasKnownRecruiterName(recruiter) ? recruiter.name.trim() : 'Hiring Team',
  )

  if (candidate?.name) {
    normalized = normalized.replace(
      /\[\s*(?:Candidate(?:'s)?\s*Name|Consultant(?:'s)?\s*Name)\s*\]|\{\{\s*candidate(?:_name)?\s*\}\}/gi,
      candidate.name.trim(),
    )
  }

  normalized = normalized.replace(
    /\[\s*(?:Your\s*Name\s*\/\s*Consulting\s*Corp|Your\s*Consulting\s*Corp|Consulting\s*Corp|Your\s*Name|Your\s*Signature|Your\s*Company|Sender\s*Name)\s*\]/gi,
    'Bench Sales & Recruiting Team',
  )

  if (!hasKnownRecruiterName(recruiter)) {
    normalized = normalized.replace(
      /^(?:Hi|Hello|Dear)\s+(?:there|Sir\/Madam|Team)?\s*(?=[,\n])/i,
      'Hi Hiring Team',
    )
  }

  return normalized
}

export function isPostC2CConfirmed(post) {
  if (!post) return false
  const sourceEvidence = [
    post.rawText,
    post.description,
    post.title,
    post.classification,
    post.employmentType,
    post.contractType,
  ]
    .filter(Boolean)
    .join('\n')

  return post.classification === 'C2C' && hasExplicitC2CEvidence(sourceEvidence)
}

export function getPostEmploymentTypeLabel(post) {
  if (!post) return 'Unknown'
  if (isPostC2CConfirmed(post)) return 'C2C / Corp-to-Corp'
  return post.classification || post.employmentType || post.contractType || 'Unknown'
}

export function detectUnresolvedPlaceholders(text = '') {
  const issues = []
  const bracketMatch = String(text || '').match(UNRESOLVED_PLACEHOLDER_PATTERN)
  if (bracketMatch) {
    issues.push(`Unresolved placeholder found: ${bracketMatch[0]}`)
  }
  const missingGreetingMatch = String(text || '').match(
    MISSING_RECRUITER_GREETING_PATTERN,
  )
  if (missingGreetingMatch) {
    issues.push(
      `Invalid placeholder greeting "${missingGreetingMatch[0]}"; use "Hi Hiring Team".`,
    )
  }
  return issues
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function buildVerifiedCandidateCorpus({
  candidate = null,
  customizedResume = null,
  candidateNote = '',
}) {
  return [
    candidate?.name || '',
    candidate?.location || '',
    candidate?.experience || '',
    ...(candidate?.skills || []),
    ...(candidate?.targetRoles || []),
    candidate?.workAuthorization || '',
    candidate?.relocation || '',
    candidate?.availability || '',
    candidate?.resumeText || '',
    customizedResume?.content || '',
    candidateNote || '',
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase()
}

/**
 * Validates draft compliance:
 * - No unresolved placeholders or missing recruiter name greetings
 * - No C2C outreach claims unless source post explicitly confirms C2C
 * - No fabricated years of experience, unverified work auth, or job-only skills attributed to candidate
 */
export function validateOutreachDraftCompliance({
  subject = '',
  body = '',
  post = null,
  candidate = null,
  customizedResume = null,
  candidateNote = '',
}) {
  const errors = []
  const combinedText = `${subject}\n${body}`

  errors.push(...detectUnresolvedPlaceholders(combinedText))

  if (post && !isPostC2CConfirmed(post) && C2C_FRAMING_PATTERN.test(combinedText)) {
    const empType = getPostEmploymentTypeLabel(post)
    errors.push(
      `Source post "${post.title}" does not explicitly confirm C2C eligibility (classified as ${empType}). Use "${empType}" framing instead of C2C.`,
    )
  }

  const verifiedCorpus = buildVerifiedCandidateCorpus({
    candidate,
    customizedResume,
    candidateNote,
  })

  // Check unverified numeric experience claims (excluding explicit references to job requirements)
  const expMatches = body.matchAll(
    /\b(\d{1,2})\+?\s*(?:years?|yrs?)\s+(?:of\s+)?experience\b/gi,
  )
  for (const match of expMatches) {
    const prefix = body.slice(Math.max(0, match.index - 45), match.index)
    if (
      /\b(your|require[sd]?|seeking|looking\s+for|minimum|job\s+asks)\b/i.test(
        prefix,
      )
    ) {
      continue
    }
    const yearsNum = match[1]
    if (
      !new RegExp(`\\b${escapeRegex(yearsNum)}\\+?\\s*(?:years?|yrs?)`, 'i').test(
        verifiedCorpus,
      )
    ) {
      errors.push(
        `Draft claims "${match[0]}", which is not present in verified candidate records or context.`,
      )
    }
  }

  // Check unverified US work authorization claims
  for (const [label, pattern] of WORK_AUTH_TOKENS) {
    if (pattern.test(body) && !pattern.test(verifiedCorpus)) {
      errors.push(
        `Draft references work authorization "${label}", which is not verified in candidate records or context.`,
      )
    }
  }

  // Check job-only required skills falsely attributed to candidate in qualification sentences
  const jobRequiredSkills = Array.isArray(post?.requiredSkills)
    ? post.requiredSkills
    : []
  const missingFromCandidate = jobRequiredSkills.filter(
    (skill) => skill && !verifiedCorpus.includes(skill.toLowerCase()),
  )

  if (missingFromCandidate.length > 0) {
    const firstName = candidate?.name
      ? candidate.name.trim().split(/\s+/)[0]
      : ''
    const attributionPattern = new RegExp(
      `\\b(?:candidate|consultant|profile|proficient|experienced|expertise|skilled|strong|background|specializ|hands-on|she|he|they${firstName ? `|${escapeRegex(firstName)}` : ''})\\b`,
      'i',
    )
    const requirementDisclaimerPattern =
      /\b(?:your\s+(?:opening|role|requirement|post|team)|role\s+requires|job\s+requires|regarding\s+your)\b/i

    const sentences = body.split(/(?<=[.!?])\s+|\r?\n/)
    for (const sentence of sentences) {
      if (!attributionPattern.test(sentence)) continue
      if (requirementDisclaimerPattern.test(sentence)) continue
      for (const skill of missingFromCandidate) {
        const skillRe = new RegExp(`\\b${escapeRegex(skill)}\\b`, 'i')
        if (skillRe.test(sentence)) {
          errors.push(
            `Draft attributes unverified skill "${skill}" (from job requirements) to the candidate.`,
          )
        }
      }
    }
  }

  if (errors.length > 0) {
    throw new AppError(
      'Email draft failed compliance and truthfulness validation.',
      400,
      Array.from(new Set(errors)),
    )
  }
}
