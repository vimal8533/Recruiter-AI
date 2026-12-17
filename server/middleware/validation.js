import { ALLOWED_CONTRACT_TYPES } from '../services/constants.js'
import { AppError } from './errorHandler.js'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function parseBooleanParam(value, fieldName, defaultValue, errors) {
  if (value === undefined || value === '') return defaultValue
  if (value === 'true' || value === true) return true
  if (value === 'false' || value === false) return false
  errors.push(`${fieldName} must be 'true' or 'false'.`)
  return defaultValue
}

export function validateIdParam(idParam) {
  const id = Number(idParam)
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('ID parameter must be a positive integer.', 400)
  }
  return id
}

export function validateSearchFilters(query = {}) {
  const errors = []
  const q = typeof query.q === 'string' ? query.q.trim() : ''
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''

  if (q.length > 120) {
    errors.push('Search query (q) must be 120 characters or fewer.')
  }
  if (keyword.length > 60) {
    errors.push('Keyword filter must be 60 characters or fewer.')
  }

  let keywords = []
  if (query.keywords !== undefined && query.keywords !== '') {
    if (Array.isArray(query.keywords)) {
      keywords = query.keywords.map((k) => String(k).trim()).filter(Boolean)
    } else if (typeof query.keywords === 'string') {
      keywords = query.keywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean)
    } else {
      errors.push('keywords must be a comma-separated string or array.')
    }
  }

  const last24Hours = parseBooleanParam(
    query.last24Hours,
    'last24Hours',
    false,
    errors,
  )
  const usOnly = parseBooleanParam(query.usOnly, 'usOnly', false, errors)
  const c2cOnly = parseBooleanParam(query.c2cOnly, 'c2cOnly', false, errors)
  const includeSample = parseBooleanParam(
    query.includeSample,
    'includeSample',
    true,
    errors,
  )

  if (errors.length > 0) {
    throw new AppError('Invalid query parameters.', 400, errors)
  }

  return {
    q,
    keyword,
    keywords,
    last24Hours,
    usOnly,
    c2cOnly,
    includeSample,
  }
}

export function validateCreatePostPayload(body = {}) {
  const errors = []

  const requiredFields = [
    ['title', 'Title'],
    ['authorName', 'Author name'],
    ['agency', 'Agency'],
    ['contractType', 'Contract type'],
    ['location', 'Location'],
  ]

  for (const [field, label] of requiredFields) {
    if (typeof body[field] !== 'string' || !body[field].trim()) {
      errors.push(`${label} is required.`)
    }
  }

  if (
    typeof body.contractType === 'string' &&
    body.contractType.trim() &&
    !ALLOWED_CONTRACT_TYPES.includes(body.contractType.trim())
  ) {
    errors.push(
      `Contract type must be one of: ${ALLOWED_CONTRACT_TYPES.join(', ')}.`,
    )
  }

  if (
    body.keywords !== undefined &&
    (!Array.isArray(body.keywords) ||
      body.keywords.some((kw) => typeof kw !== 'string' || !kw.trim()))
  ) {
    errors.push('keywords must be an array of non-empty strings.')
  }

  if (body.postedAt !== undefined) {
    const parsedDate = Date.parse(body.postedAt)
    if (Number.isNaN(parsedDate)) {
      errors.push('postedAt must be a valid ISO-8601 date string.')
    }
  }

  if (errors.length > 0) {
    throw new AppError('Validation failed for job post.', 400, errors)
  }

  return {
    title: body.title,
    description: typeof body.description === 'string' ? body.description : '',
    authorName: body.authorName,
    agency: body.agency,
    contractType: body.contractType,
    keywords: body.keywords ? body.keywords.map((k) => k.trim()) : [],
    location: body.location,
    isUsBased: body.isUsBased !== false,
    source: typeof body.source === 'string' ? body.source : 'manual',
    isSample: Boolean(body.isSample),
    postedAt: body.postedAt || new Date().toISOString(),
  }
}

export function validateCreateRecruiterPayload(body = {}) {
  const errors = []

  const requiredFields = [
    ['name', 'Name'],
    ['role', 'Role'],
    ['company', 'Company'],
    ['email', 'Email'],
    ['location', 'Location'],
  ]

  for (const [field, label] of requiredFields) {
    if (typeof body[field] !== 'string' || !body[field].trim()) {
      errors.push(`${label} is required.`)
    }
  }

  if (typeof body.email === 'string' && body.email.trim()) {
    if (!EMAIL_REGEX.test(body.email.trim())) {
      errors.push('A valid email address is required.')
    }
  }

  if (
    body.keywords !== undefined &&
    (!Array.isArray(body.keywords) ||
      body.keywords.some((kw) => typeof kw !== 'string' || !kw.trim()))
  ) {
    errors.push('keywords must be an array of non-empty strings.')
  }

  if (errors.length > 0) {
    throw new AppError('Validation failed for recruiter lead.', 400, errors)
  }

  return {
    name: body.name,
    role: body.role,
    company: body.company,
    email: body.email,
    location: body.location,
    isUsBased: body.isUsBased !== false,
    keywords: body.keywords ? body.keywords.map((k) => k.trim()) : [],
    status: typeof body.status === 'string' ? body.status : 'New',
    isSample: Boolean(body.isSample),
  }
}

export function validateImportPostPayload(body = {}) {
  const errors = []
  const postText = typeof body.postText === 'string' ? body.postText.trim() : ''
  const sourceUrl =
    typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : ''

  if (!postText) {
    errors.push('Post text is required.')
  } else if (postText.length < 20) {
    errors.push('Post text must be at least 20 characters long.')
  } else if (postText.length > 10000) {
    errors.push('Post text must be 10,000 characters or fewer.')
  }

  if (sourceUrl) {
    try {
      const parsed = new URL(sourceUrl)
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        errors.push('Source URL must start with http:// or https://.')
      }
    } catch {
      errors.push('Source URL must be a valid URL.')
    }
  }

  if (errors.length > 0) {
    throw new AppError('Validation failed for job post import.', 400, errors)
  }

  return {
    postText,
    sourceUrl,
  }
}

const ALLOWED_ATTACHMENT_TYPES = ['none', 'original_resume', 'customized_resume']

export function validateGenerateDraftPayload(body = {}) {
  const errors = []

  const recruiterId = Number(body.recruiterId)
  if (!Number.isInteger(recruiterId) || recruiterId <= 0) {
    errors.push('A valid eligible recruiterId is required.')
  }

  const jobPostId = Number(body.jobPostId)
  if (!Number.isInteger(jobPostId) || jobPostId <= 0) {
    errors.push('A valid jobPostId is required.')
  }

  const candidateNote =
    typeof body.candidateNote === 'string' ? body.candidateNote.trim() : ''
  if (candidateNote.length > 1000) {
    errors.push('Candidate context must be 1,000 characters or fewer.')
  }

  let candidateId = null
  if (
    body.candidateId !== undefined &&
    body.candidateId !== null &&
    body.candidateId !== ''
  ) {
    const parsedCandidateId = Number(body.candidateId)
    if (!Number.isInteger(parsedCandidateId) || parsedCandidateId <= 0) {
      errors.push('candidateId must be a positive integer.')
    } else {
      candidateId = parsedCandidateId
    }
  }

  let customizedResumeId = null
  if (
    body.customizedResumeId !== undefined &&
    body.customizedResumeId !== null &&
    body.customizedResumeId !== ''
  ) {
    const parsedResumeId = Number(body.customizedResumeId)
    if (!Number.isInteger(parsedResumeId) || parsedResumeId <= 0) {
      errors.push('customizedResumeId must be a positive integer.')
    } else if (!candidateId) {
      errors.push('candidateId is required when customizedResumeId is provided.')
    } else {
      customizedResumeId = parsedResumeId
    }
  }

  let attachmentType = customizedResumeId ? 'customized_resume' : 'none'
  if (
    body.attachmentType !== undefined &&
    body.attachmentType !== null &&
    body.attachmentType !== ''
  ) {
    const requestedType = String(body.attachmentType).trim()
    if (!ALLOWED_ATTACHMENT_TYPES.includes(requestedType)) {
      errors.push(
        `attachmentType must be one of: ${ALLOWED_ATTACHMENT_TYPES.join(', ')}.`,
      )
    } else {
      attachmentType = requestedType
    }
  }

  if (attachmentType === 'original_resume' && !candidateId) {
    errors.push('candidateId is required when attaching the original resume.')
  }
  if (attachmentType === 'customized_resume' && !customizedResumeId) {
    errors.push(
      'customizedResumeId is required when attachmentType is customized_resume.',
    )
  }

  if (!candidateId && !candidateNote) {
    errors.push(
      'Select a candidate profile or provide verified candidate context before generating an outreach draft.',
    )
  }

  if (errors.length > 0) {
    throw new AppError(
      'Validation failed for AI email draft generation.',
      400,
      errors,
    )
  }

  return {
    recruiterId,
    jobPostId,
    candidateId,
    customizedResumeId,
    attachmentType,
    candidateNote,
    regenerate: Boolean(body.regenerate),
  }
}

export function validateSaveDraftPayload(body = {}) {
  const errors = []

  const recruiterId = Number(body.recruiterId)
  if (!Number.isInteger(recruiterId) || recruiterId <= 0) {
    errors.push('A valid eligible recruiterId is required.')
  }

  const jobPostId = Number(body.jobPostId)
  if (!Number.isInteger(jobPostId) || jobPostId <= 0) {
    errors.push('A valid jobPostId is required.')
  }

  let candidateId = null
  if (
    body.candidateId !== undefined &&
    body.candidateId !== null &&
    body.candidateId !== ''
  ) {
    const parsedCandidateId = Number(body.candidateId)
    if (!Number.isInteger(parsedCandidateId) || parsedCandidateId <= 0) {
      errors.push('candidateId must be a positive integer.')
    } else {
      candidateId = parsedCandidateId
    }
  }

  let customizedResumeId = null
  if (
    body.customizedResumeId !== undefined &&
    body.customizedResumeId !== null &&
    body.customizedResumeId !== ''
  ) {
    const parsedResumeId = Number(body.customizedResumeId)
    if (!Number.isInteger(parsedResumeId) || parsedResumeId <= 0) {
      errors.push('customizedResumeId must be a positive integer.')
    } else if (!candidateId) {
      errors.push('candidateId is required when customizedResumeId is provided.')
    } else {
      customizedResumeId = parsedResumeId
    }
  }

  let attachmentType = customizedResumeId ? 'customized_resume' : 'none'
  if (
    body.attachmentType !== undefined &&
    body.attachmentType !== null &&
    body.attachmentType !== ''
  ) {
    const requestedType = String(body.attachmentType).trim()
    if (!ALLOWED_ATTACHMENT_TYPES.includes(requestedType)) {
      errors.push(
        `attachmentType must be one of: ${ALLOWED_ATTACHMENT_TYPES.join(', ')}.`,
      )
    } else {
      attachmentType = requestedType
    }
  }

  if (attachmentType === 'original_resume' && !candidateId) {
    errors.push('candidateId is required when attaching the original resume.')
  }
  if (attachmentType === 'customized_resume' && !customizedResumeId) {
    errors.push(
      'customizedResumeId is required when attachmentType is customized_resume.',
    )
  }

  const subject = typeof body.subject === 'string' ? body.subject.trim() : ''
  if (!subject) {
    errors.push('Email subject is required.')
  } else if (subject.length > 200) {
    errors.push('Email subject must be 200 characters or fewer.')
  }

  const bodyText = typeof body.body === 'string' ? body.body.trim() : ''
  if (!bodyText) {
    errors.push('Email body is required.')
  } else if (bodyText.length > 5000) {
    errors.push('Email body must be 5,000 characters or fewer.')
  }

  const candidateNote =
    typeof body.candidateNote === 'string' ? body.candidateNote.trim() : ''
  if (candidateNote.length > 1000) {
    errors.push('Candidate context must be 1,000 characters or fewer.')
  }

  if (errors.length > 0) {
    throw new AppError('Validation failed for saving email draft.', 400, errors)
  }

  return {
    recruiterId,
    jobPostId,
    candidateId,
    customizedResumeId,
    attachmentType,
    candidateNote,
    subject,
    body: bodyText,
    aiGenerated: Boolean(body.aiGenerated),
    aiModel: typeof body.aiModel === 'string' ? body.aiModel.trim() : null,
  }
}

export function validateRejectDraftPayload(body = {}) {
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
  if (reason.length > 300) {
    throw new AppError('Rejection reason must be 300 characters or fewer.', 400)
  }
  return { reason }
}

export function validateUpdateDraftPayload(body = {}) {
  const errors = []

  const subject = typeof body.subject === 'string' ? body.subject.trim() : ''
  if (!subject) {
    errors.push('Email subject is required.')
  } else if (subject.length > 200) {
    errors.push('Email subject must be 200 characters or fewer.')
  }

  const bodyText = typeof body.body === 'string' ? body.body.trim() : ''
  if (!bodyText) {
    errors.push('Email body is required.')
  } else if (bodyText.length > 5000) {
    errors.push('Email body must be 5,000 characters or fewer.')
  }

  if (errors.length > 0) {
    throw new AppError(
      'Validation failed for updating email draft.',
      400,
      errors,
    )
  }

  return {
    subject,
    body: bodyText,
  }
}

export function validateDiscoverJobsPayload(body = {}) {
  const errors = []

  const keyword = typeof body.keyword === 'string' ? body.keyword.trim() : ''
  if (!keyword) {
    errors.push('A discovery keyword is required (e.g. Java Developer, C2C, Bench Sales, Hotlist).')
  } else if (keyword.length > 80) {
    errors.push('Discovery keyword must be 80 characters or fewer.')
  }

  let limit = 5
  if (body.limit !== undefined) {
    const parsedLimit = Number(body.limit)
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 10) {
      errors.push('limit must be an integer between 1 and 10.')
    } else {
      limit = parsedLimit
    }
  }

  if (errors.length > 0) {
    throw new AppError('Validation failed for job discovery.', 400, errors)
  }

  return {
    keyword,
    last24Hours: Boolean(body.last24Hours),
    usOnly: Boolean(body.usOnly),
    c2cOnly: body.c2cOnly === undefined ? true : Boolean(body.c2cOnly),
    limit,
  }
}

function parseListField(value, fieldName, errors) {
  if (value === undefined || value === null || value === '') return []
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean)
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return []
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) {
          return parsed.map((item) => String(item).trim()).filter(Boolean)
        }
      } catch {
        errors.push(`${fieldName} must be valid JSON array or comma-separated text.`)
        return []
      }
    }
    return trimmed
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  errors.push(`${fieldName} must be a list of strings.`)
  return []
}

export function validateCandidatePayload(body = {}) {
  const errors = []

  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) {
    errors.push('Candidate name is required.')
  } else if (name.length > 120) {
    errors.push('Candidate name must be 120 characters or fewer.')
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!email) {
    errors.push('Candidate email is required.')
  } else if (!EMAIL_REGEX.test(email)) {
    errors.push('A valid candidate email address is required.')
  }

  const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
  if (phone.length > 40) {
    errors.push('Phone number must be 40 characters or fewer.')
  }

  const linkedinUrl =
    typeof body.linkedinUrl === 'string' ? body.linkedinUrl.trim() : ''
  if (linkedinUrl) {
    try {
      const parsedUrl = new URL(linkedinUrl)
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        errors.push('LinkedIn URL must start with http:// or https://.')
      }
    } catch {
      errors.push('LinkedIn URL must be a valid URL.')
    }
  }

  const location = typeof body.location === 'string' ? body.location.trim() : ''
  const experience =
    body.experience !== undefined && body.experience !== null
      ? String(body.experience).trim()
      : ''
  const workAuthorization =
    typeof body.workAuthorization === 'string'
      ? body.workAuthorization.trim()
      : ''
  const relocation =
    typeof body.relocation === 'string' ? body.relocation.trim() : ''
  const availability =
    typeof body.availability === 'string' ? body.availability.trim() : ''

  const skills = parseListField(body.skills, 'skills', errors)
  const targetRoles = parseListField(body.targetRoles, 'targetRoles', errors)

  if (errors.length > 0) {
    throw new AppError('Validation failed for candidate profile.', 400, errors)
  }

  return {
    name,
    email,
    phone,
    linkedinUrl,
    location,
    experience,
    skills,
    targetRoles,
    workAuthorization,
    relocation,
    availability,
  }
}

export function validateCustomizeResumePayload(body = {}) {
  const jobPostId = Number(body.jobPostId)
  if (!Number.isInteger(jobPostId) || jobPostId <= 0) {
    throw new AppError('A valid jobPostId is required.', 400)
  }
  return { jobPostId }
}

export function validateCandidateMatchPayload(idParam, body = {}) {
  const candidateId = validateIdParam(idParam)
  const payload = body === null || body === undefined ? {} : body

  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppError('Validation failed for candidate job matching.', 400, [
      'Request payload must be a JSON object.',
    ])
  }

  const errors = []
  if (
    payload.candidateId !== undefined &&
    payload.candidateId !== null &&
    payload.candidateId !== ''
  ) {
    const bodyCandidateId = Number(payload.candidateId)
    if (!Number.isInteger(bodyCandidateId) || bodyCandidateId <= 0) {
      errors.push('candidateId must be a positive integer.')
    } else if (bodyCandidateId !== candidateId) {
      errors.push('candidateId in request body must match route candidate ID.')
    }
  }

  let limit = 20
  if (
    payload.limit !== undefined &&
    payload.limit !== null &&
    payload.limit !== ''
  ) {
    const parsedLimit = Number(payload.limit)
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
      errors.push('limit must be an integer between 1 and 50.')
    } else {
      limit = parsedLimit
    }
  }

  if (errors.length > 0) {
    throw new AppError(
      'Validation failed for candidate job matching.',
      400,
      errors,
    )
  }

  return {
    candidateId,
    limit,
    c2cOnly: payload.c2cOnly === undefined ? false : Boolean(payload.c2cOnly),
    usOnly: payload.usOnly === undefined ? false : Boolean(payload.usOnly),
  }
}

export function validateUpdateCustomizedResumePayload(body = {}) {
  const errors = []

  const title = typeof body.title === 'string' ? body.title.trim() : ''
  if (!title) {
    errors.push('Resume title is required.')
  } else if (title.length > 160) {
    errors.push('Resume title must be 160 characters or fewer.')
  }

  const content = typeof body.content === 'string' ? body.content.trim() : ''
  if (!content) {
    errors.push('Resume content is required.')
  } else if (content.length > 20000) {
    errors.push('Resume content must be 20,000 characters or fewer.')
  }

  if (errors.length > 0) {
    throw new AppError(
      'Validation failed for updating customized resume.',
      400,
      errors,
    )
  }

  return { title, content }
}
