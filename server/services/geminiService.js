import { GoogleGenAI, Type } from '@google/genai'
import { env } from '../config/env.js'
import { AppError } from '../middleware/errorHandler.js'
import {
  determineClassificationFromSource,
  hasUsLocationEvidence,
} from './classificationRules.js'
import { POST_CLASSIFICATIONS } from './constants.js'
import {
  DEFAULT_GEMINI_MODEL,
  executeWithGeminiResilience,
} from './geminiResilience.js'
import {
  getPostEmploymentTypeLabel,
  hasKnownRecruiterName,
  isPostC2CConfirmed,
  normalizeOutreachPlaceholders,
  validateOutreachDraftCompliance,
} from './outreachCompliance.js'

export { DEFAULT_GEMINI_MODEL }

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const GENERIC_ENTITY_STOPWORDS = new Set([
  'inc',
  'llc',
  'ltd',
  'corp',
  'corporation',
  'company',
  'technologies',
  'technology',
  'tech',
  'systems',
  'solutions',
  'staffing',
  'recruiting',
  'recruitment',
  'services',
  'group',
  'partners',
  'labs',
  'recruiter',
  'manager',
  'team',
  'hiring',
])

const EXTRACTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    jobTitle: {
      type: Type.STRING,
      description:
        'Job role title or concise summary for a bench/hotlist post.',
    },
    requiredSkills: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'Technical or domain skills explicitly stated in the post text. Empty array if none.',
    },
    recruiterName: {
      type: Type.STRING,
      nullable: true,
      description:
        'Recruiter or contact person name ONLY if explicitly stated in the text; otherwise null.',
    },
    company: {
      type: Type.STRING,
      nullable: true,
      description:
        'Staffing agency or hiring company name ONLY if explicitly stated in the text; otherwise null.',
    },
    recruiterEmail: {
      type: Type.STRING,
      nullable: true,
      description:
        'Publicly provided business email address ONLY if explicitly written in the text; otherwise null.',
    },
    location: {
      type: Type.STRING,
      nullable: true,
      description:
        'Job location or remote region ONLY if explicitly stated in the text; otherwise null.',
    },
    employmentType: {
      type: Type.STRING,
      nullable: true,
      description:
        'Employment/engagement type stated in the text (e.g. C2C, W2, Full-Time, Contract, Bench Sales, Hotlist) or null.',
    },
    classification: {
      type: Type.STRING,
      enum: POST_CLASSIFICATIONS,
      description:
        'Primary category: C2C (ONLY when C2C or Corp-to-Corp is explicitly stated), W2, Full-Time, Contract, Bench Sales, Hotlist, or Unknown.',
    },
    isUsBased: {
      type: Type.BOOLEAN,
      description:
        'True ONLY if the source text explicitly references a US state, US city, USA, United States, Remote US, or US-only eligibility; false otherwise.',
    },
  },
  required: [
    'jobTitle',
    'requiredSkills',
    'recruiterName',
    'company',
    'recruiterEmail',
    'location',
    'employmentType',
    'classification',
    'isUsBased',
  ],
}

function buildExtractionPrompt(postText, sourceUrl) {
  return [
    'You are an information extraction parser for a C2C job discovery platform.',
    'Analyze the following job or bench/hotlist post and extract structured JSON.',
    '',
    'STRICT RULES:',
    '1. Do NOT invent, guess, or infer missing recruiter details.',
    '2. Set recruiterName, company, recruiterEmail, location, or employmentType to null if NOT explicitly stated in the post text.',
    '3. Only include recruiterEmail if a literal email address appears in the post text.',
    '4. Classify as C2C ONLY if the text explicitly states "C2C" or "Corp-to-Corp". Otherwise distinguish W2, Full-Time, Contract, Bench Sales, Hotlist, or Unknown.',
    '5. Set isUsBased to true ONLY if the post provides explicit US location evidence (US city/state, USA, United States, Remote US, or US-only). Worldwide/Remote without US evidence must be false.',
    '',
    sourceUrl ? `Source URL: ${sourceUrl}` : 'Source URL: Not provided',
    'Post Text:',
    postText,
  ].join('\n')
}

function containsTokenInSource(value, sourceText) {
  if (!value || typeof value !== 'string') return false
  const sourceLower = sourceText.toLowerCase()
  const trimmed = value.trim().toLowerCase()
  if (!trimmed) return false
  if (sourceLower.includes(trimmed)) return true

  const tokens = trimmed
    .split(/[\s,./()\-|]+/)
    .filter((t) => t.length >= 3 && !GENERIC_ENTITY_STOPWORDS.has(t))
  return tokens.some((token) => sourceLower.includes(token))
}

function sanitizeOptionalString(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Validates Gemini structured JSON output and prevents hallucinated recruiter details.
 */
export function validateExtractedPost(rawPayload, originalPostText) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new AppError(
      'Gemini returned an invalid structured JSON object.',
      502,
    )
  }

  const jobTitle = sanitizeOptionalString(rawPayload.jobTitle)
  if (!jobTitle) {
    throw new AppError(
      'Gemini extraction did not return a valid jobTitle.',
      502,
    )
  }

  if (!POST_CLASSIFICATIONS.includes(rawPayload.classification)) {
    throw new AppError(
      `Gemini returned an unsupported classification: ${String(rawPayload.classification)}.`,
      502,
    )
  }

  if (typeof rawPayload.isUsBased !== 'boolean') {
    throw new AppError(
      'Gemini extraction did not return a boolean isUsBased flag.',
      502,
    )
  }

  const requiredSkills = Array.isArray(rawPayload.requiredSkills)
    ? Array.from(
        new Set(
          rawPayload.requiredSkills
            .filter((skill) => typeof skill === 'string')
            .map((skill) => skill.trim())
            .filter(Boolean),
        ),
      )
    : []

  let recruiterName = sanitizeOptionalString(rawPayload.recruiterName)
  if (recruiterName && !containsTokenInSource(recruiterName, originalPostText)) {
    recruiterName = null
  }

  let company = sanitizeOptionalString(rawPayload.company)
  if (company && !containsTokenInSource(company, originalPostText)) {
    company = null
  }

  let recruiterEmail = sanitizeOptionalString(rawPayload.recruiterEmail)
  if (recruiterEmail) {
    const normalizedEmail = recruiterEmail.toLowerCase()
    const appearsInText = originalPostText
      .toLowerCase()
      .includes(normalizedEmail)
    recruiterEmail =
      EMAIL_REGEX.test(normalizedEmail) && appearsInText
        ? normalizedEmail
        : null
  }

  const location = sanitizeOptionalString(rawPayload.location)
  const { classification, employmentType } = determineClassificationFromSource(
    originalPostText,
    rawPayload.classification,
    sanitizeOptionalString(rawPayload.employmentType),
  )
  const isUsBased =
    Boolean(rawPayload.isUsBased) &&
    hasUsLocationEvidence(location || '', originalPostText)

  return {
    jobTitle,
    requiredSkills,
    recruiterName,
    company,
    recruiterEmail,
    location,
    employmentType,
    classification,
    isUsBased,
  }
}

export function isGeminiConfigured(config = env) {
  return Boolean(config.geminiApiKey)
}

const cachedDiscoveredModels = {
  expiresAt: 0,
  models: [],
}

async function listSupportedGeminiModelsForKey(apiKey) {
  if (!apiKey) return []
  if (Date.now() < cachedDiscoveredModels.expiresAt && cachedDiscoveredModels.models.length > 0) {
    return cachedDiscoveredModels.models
  }

  const ai = new GoogleGenAI({ apiKey })
  const pager = await ai.models.list()
  const discovered = []
  for await (const model of pager) {
    const rawName = String(model?.name || '').replace(/^models\//, '')
    const actions = Array.isArray(model?.supportedActions) ? model.supportedActions : []
    if (
      rawName.startsWith('gemini-') &&
      rawName.includes('flash') &&
      (actions.length === 0 || actions.includes('generateContent'))
    ) {
      discovered.push(rawName)
    }
    if (discovered.length >= 6) break
  }

  cachedDiscoveredModels.models = discovered
  cachedDiscoveredModels.expiresAt = Date.now() + 5 * 60 * 1000
  return discovered
}

async function invokeFallbackAiProvider(
  { prompt, schema, temperature },
  config,
  options = {},
) {
  if (typeof options.fallbackProvider?.generateJson === 'function') {
    const modelLabel =
      options.fallbackProvider.model || 'fallback-provider-model'
    const raw = await options.fallbackProvider.generateJson({
      prompt,
      schema,
      temperature,
      model: modelLabel,
    })
    return {
      rawResult: raw,
      modelLabel: `${options.fallbackProvider.name || 'fallback'}:${modelLabel}`,
    }
  }

  const providerName = (config.aiFallbackProvider || '').trim()
  const apiUrl = (config.aiFallbackApiUrl || '').trim()
  const apiKey = (config.aiFallbackApiKey || '').trim()
  const model = (config.aiFallbackModel || '').trim()
  if (!providerName || !apiUrl || !apiKey || !model) {
    return null
  }

  const fetchImpl = options.fetchImpl || fetch
  const response = await fetchImpl(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: 'Return ONLY a valid JSON object matching the instructions.',
        },
        { role: 'user', content: prompt },
      ],
    }),
  })
  if (!response.ok) {
    throw new AppError(
      `Fallback AI provider (${providerName}) returned HTTP ${response.status}.`,
      502,
    )
  }
  const jsonPayload = await response.json()
  const content = jsonPayload?.choices?.[0]?.message?.content
  if (!content) {
    throw new AppError(
      `Fallback AI provider (${providerName}) returned empty content.`,
      502,
    )
  }
  return {
    rawResult: content,
    modelLabel: `${providerName}:${model}`,
  }
}

async function callGeminiStructuredJson(
  { prompt, schema, temperature = 0.1 },
  options = {},
) {
  const config = options.config || env

  const hasFallbackProvider =
    typeof options.fallbackProvider?.generateJson === 'function' ||
    Boolean(
      config.aiFallbackProvider &&
        config.aiFallbackApiUrl &&
        config.aiFallbackApiKey &&
        config.aiFallbackModel,
    )

  if (!options.generateJson && !isGeminiConfigured(config) && !hasFallbackProvider) {
    throw new AppError(
      'GEMINI_API_KEY is not configured in the backend .env file.',
      503,
    )
  }

  const primaryModel = (config.geminiModel || DEFAULT_GEMINI_MODEL).trim()
  const fallbackModels = Array.isArray(options.fallbackModels)
    ? options.fallbackModels
    : Array.isArray(config.geminiFallbackModels)
      ? config.geminiFallbackModels
      : env.geminiFallbackModels

  let execution = null
  let geminiErr = null

  if (options.generateJson || isGeminiConfigured(config)) {
    const aiClient = options.generateJson
      ? null
      : new GoogleGenAI({ apiKey: config.geminiApiKey })

    try {
      execution = await executeWithGeminiResilience({
        primaryModel,
        fallbackModels,
        maxRetries: options.maxRetries,
        retryConfig: options.retryConfig,
        sleepFn: options.sleepFn,
        onRetry: options.onRetry,
        listSupportedModels: options.generateJson
          ? null
          : () => listSupportedGeminiModelsForKey(config.geminiApiKey),
        invokeModel: async (modelName) => {
          if (options.generateJson) {
            return options.generateJson({
              prompt,
              model: modelName,
              schema,
            })
          }

          const response = await aiClient.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              temperature,
              responseMimeType: 'application/json',
              responseSchema: schema,
            },
          })
          return response.text
        },
      })
    } catch (err) {
      geminiErr = err
    }
  } else {
    geminiErr = new AppError(
      'GEMINI_API_KEY is not configured in the backend .env file.',
      503,
    )
  }

  if (!execution && hasFallbackProvider) {
    try {
      const fallbackResult = await invokeFallbackAiProvider(
        { prompt, schema, temperature },
        config,
        options,
      )
      if (fallbackResult) {
        execution = {
          result: fallbackResult.rawResult,
          modelUsed: fallbackResult.modelLabel,
          fallbackUsed: true,
          fallbackProviderUsed: true,
          modelsTried: [
            primaryModel,
            ...fallbackModels,
            fallbackResult.modelLabel,
          ],
          retriesAttempted: MAX_GEMINI_RETRIES_HINT(geminiErr),
        }
      }
    } catch (fallbackErr) {
      throw geminiErr || fallbackErr
    }
  }

  if (!execution) {
    throw geminiErr
  }

  let parsed
  try {
    parsed =
      typeof execution.result === 'string'
        ? JSON.parse(execution.result)
        : execution.result
  } catch {
    throw new AppError(
      'Gemini AI returned an unexpected response format instead of valid JSON. Please try again.',
      502,
    )
  }

  return {
    parsed,
    modelUsed: execution.modelUsed,
    aiMeta: {
      modelUsed: execution.modelUsed,
      fallbackUsed: execution.fallbackUsed,
      fallbackProviderUsed: Boolean(execution.fallbackProviderUsed),
      modelsTried: execution.modelsTried,
      retriesAttempted: execution.retriesAttempted,
    },
  }
}

function MAX_GEMINI_RETRIES_HINT(err) {
  const details = Array.isArray(err?.details) ? err.details : []
  for (const d of details) {
    const match = String(d).match(/retries attempted:\s*(\d+)/i)
    if (match) return Number(match[1])
  }
  return 0
}

const EMAIL_DRAFT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    subject: {
      type: Type.STRING,
      description:
        'Concise, professional C2C outreach email subject referencing the target role.',
    },
    body: {
      type: Type.STRING,
      description:
        'Personalized professional outreach email body tailored to the job requirements and skills without fabricating candidate qualifications.',
    },
  },
  required: ['subject', 'body'],
}

function buildEmailDraftPrompt({
  recruiter,
  post,
  candidate = null,
  customizedResume = null,
  attachmentName = null,
  candidateNote = '',
  regenerate = false,
}) {
  const skills =
    post.requiredSkills?.length > 0
      ? post.requiredSkills.join(', ')
      : post.keywords?.join(', ') || 'Not specified'

  const candidateLines = candidate
    ? [
        `Candidate Name: ${candidate.name}`,
        candidate.location ? `Candidate Location: ${candidate.location}` : '',
        candidate.experience ? `Experience: ${candidate.experience}` : '',
        candidate.skills?.length
          ? `Verified Candidate Skills: ${candidate.skills.join(', ')}`
          : '',
        candidate.targetRoles?.length
          ? `Target Roles: ${candidate.targetRoles.join(', ')}`
          : '',
        candidate.workAuthorization
          ? `Work Authorization: ${candidate.workAuthorization}`
          : '',
        candidate.relocation ? `Relocation: ${candidate.relocation}` : '',
        candidate.availability ? `Availability: ${candidate.availability}` : '',
        candidate.linkedinUrl
          ? `LinkedIn Profile: ${candidate.linkedinUrl}`
          : '',
      ].filter(Boolean)
    : []

  const knownName = hasKnownRecruiterName(recruiter)
  const c2cConfirmed = isPostC2CConfirmed(post)
  const employmentLabel = getPostEmploymentTypeLabel(post)

  return [
    `You are an assistant drafting a professional ${c2cConfirmed ? 'C2C' : employmentLabel} recruiter outreach email for manual human review.`,
    'Generate a personalized email subject and body as structured JSON.',
    '',
    'STRICT NON-FABRICATION & PLACEHOLDER RULES:',
    '1. NEVER invent candidate years of experience, past employers, certifications, visa status, or unprovided qualifications.',
    '2. NEVER use or copy job post requirements (requiredSkills or required years in Job Details) as candidate qualifications unless they are explicitly present in Verified Candidate Profile, Customized Resume, or Verified Candidate Context below.',
    '3. If Recruiter Name is missing or Not specified, open the email with "Hi Hiring Team," and NEVER output unresolved placeholders such as "[Recruiter Name]", "[Recruiter]", "[Candidate Name]", "[X Years]", "[Your Name]", or "Hi Not specified".',
    '4. Sign off cleanly as "Best regards,\\nRecruiting & Bench Sales Team" without bracketed placeholders.',
    c2cConfirmed
      ? '5. Source post explicitly confirms C2C eligibility. Frame outreach professionally for C2C / Corp-to-Corp submission.'
      : `5. Source C2C Eligibility Confirmed: NO (employment type is "${employmentLabel}"). Do NOT mention or pitch C2C / Corp-to-Corp collaboration—accurately reference "${employmentLabel}" employment instead.`,
    regenerate
      ? '6. Produce a fresh phrasing variation distinct from a generic first draft.'
      : '',
    '',
    'RECRUITER & JOB POST DETAILS (for context only — NOT candidate qualifications):',
    `Recruiter Name: ${knownName ? recruiter.name : 'Not specified (use greeting "Hi Hiring Team,")'}`,
    `Recruiter Role: ${recruiter.role}`,
    `Company / Agency: ${recruiter.company}`,
    `Job Title: ${post.title}`,
    `Employment Type: ${employmentLabel} (C2C Confirmed: ${c2cConfirmed ? 'Yes' : 'No'})`,
    `Location: ${post.location}`,
    `Job Required Skills (Job Requirements ONLY): ${skills}`,
    post.description ? `Job Summary: ${post.description}` : '',
    '',
    'VERIFIED CANDIDATE QUALIFICATIONS (use ONLY these facts):',
    ...candidateLines,
    customizedResume
      ? `Customized Resume (v${customizedResume.versionNumber} — ${customizedResume.title}):\n${customizedResume.content.slice(0, 2000)}`
      : '',
    attachmentName ? `Selected Resume Attachment: ${attachmentName}` : '',
    candidateNote
      ? `Verified Candidate Context (user-provided): ${candidateNote}`
      : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export function validateGeneratedEmailDraft(
  rawPayload,
  {
    recruiter = null,
    post = null,
    candidate = null,
    customizedResume = null,
    candidateNote = '',
  } = {},
) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new AppError('Gemini returned an invalid email draft object.', 502)
  }

  const rawSubject = sanitizeOptionalString(rawPayload.subject)
  const rawBody = sanitizeOptionalString(rawPayload.body)
  const subject = rawSubject
    ? normalizeOutreachPlaceholders(rawSubject, { recruiter, candidate })
    : null
  const body = rawBody
    ? normalizeOutreachPlaceholders(rawBody, { recruiter, candidate })
    : null

  if (!subject || !body) {
    throw new AppError(
      'Gemini email draft must include non-empty subject and body.',
      502,
    )
  }

  const trimmedSubject = subject.slice(0, 200)
  const trimmedBody = body.slice(0, 5000)

  validateOutreachDraftCompliance({
    subject: trimmedSubject,
    body: trimmedBody,
    post,
    candidate,
    customizedResume,
    candidateNote,
  })

  return {
    subject: trimmedSubject,
    body: trimmedBody,
  }
}

export async function generateEmailDraftWithGemini(
  {
    recruiter,
    post,
    candidate = null,
    customizedResume = null,
    attachmentName = null,
    candidateNote = '',
    regenerate = false,
  },
  options = {},
) {
  const prompt = buildEmailDraftPrompt({
    recruiter,
    post,
    candidate,
    customizedResume,
    attachmentName,
    candidateNote,
    regenerate,
  })

  const { parsed, modelUsed, aiMeta } = await callGeminiStructuredJson(
    {
      prompt,
      schema: EMAIL_DRAFT_RESPONSE_SCHEMA,
      temperature: regenerate ? 0.5 : 0.25,
    },
    options,
  )

  const validated = validateGeneratedEmailDraft(parsed, {
    recruiter,
    post,
    candidate,
    customizedResume,
    candidateNote,
  })
  return {
    ...validated,
    aiModel: modelUsed,
    aiMeta,
  }
}

export async function extractJobPostWithGemini(
  { postText, sourceUrl = '' },
  options = {},
) {
  const prompt = buildExtractionPrompt(postText, sourceUrl)
  const { parsed, aiMeta } = await callGeminiStructuredJson(
    {
      prompt,
      schema: EXTRACTION_RESPONSE_SCHEMA,
      temperature: 0.1,
    },
    options,
  )

  const validated = validateExtractedPost(parsed, postText)
  return {
    ...validated,
    aiMeta,
  }
}

export const MATCH_ELIGIBILITY_STATUSES = [
  'Eligible',
  'Partial Match',
  'Needs Review',
  'Not Eligible',
]

const CANDIDATE_MATCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    matches: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          jobPostId: { type: Type.INTEGER },
          matchScore: { type: Type.INTEGER },
          matchedSkills: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          missingSkills: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          eligibilityStatus: {
            type: Type.STRING,
            enum: MATCH_ELIGIBILITY_STATUSES,
          },
          rationale: { type: Type.STRING },
        },
        required: [
          'jobPostId',
          'matchScore',
          'matchedSkills',
          'missingSkills',
          'eligibilityStatus',
          'rationale',
        ],
      },
    },
  },
  required: ['matches'],
}

function buildCandidateFactsBlock(candidate) {
  return [
    `Name: ${candidate.name}`,
    candidate.location ? `Location: ${candidate.location}` : '',
    candidate.experience ? `Experience: ${candidate.experience}` : '',
    candidate.skills?.length
      ? `Skills: ${candidate.skills.join(', ')}`
      : 'Skills: None listed',
    candidate.targetRoles?.length
      ? `Target Roles: ${candidate.targetRoles.join(', ')}`
      : '',
    candidate.workAuthorization
      ? `Work Authorization: ${candidate.workAuthorization}`
      : 'Work Authorization: Not specified',
    candidate.relocation ? `Relocation: ${candidate.relocation}` : '',
    candidate.availability ? `Availability: ${candidate.availability}` : '',
    candidate.resumeText
      ? `Extracted Resume Text:\n${candidate.resumeText.slice(0, 6000)}`
      : 'Extracted Resume Text: Not uploaded or empty',
  ]
    .filter(Boolean)
    .join('\n')
}

export function validateCandidateMatches(rawPayload, candidate, posts) {
  if (
    !rawPayload ||
    typeof rawPayload !== 'object' ||
    !Array.isArray(rawPayload.matches)
  ) {
    throw new AppError(
      'Gemini returned an invalid candidate job match payload.',
      502,
    )
  }

  const validPostIds = new Set(posts.map((p) => Number(p.id)))
  const factualCorpus = [
    ...(candidate.skills || []),
    ...(candidate.targetRoles || []),
    candidate.experience || '',
    candidate.workAuthorization || '',
    candidate.resumeText || '',
  ]
    .join(' ')
    .toLowerCase()

  const seenIds = new Set()
  const validated = []

  for (const item of rawPayload.matches) {
    const jobPostId = Number(item?.jobPostId)
    if (!validPostIds.has(jobPostId) || seenIds.has(jobPostId)) continue
    seenIds.add(jobPostId)

    const rawScore = Number(item.matchScore)
    const matchScore = Number.isFinite(rawScore)
      ? Math.min(100, Math.max(0, Math.round(rawScore)))
      : 0

    const matchedSkills = Array.isArray(item.matchedSkills)
      ? Array.from(
          new Set(
            item.matchedSkills
              .filter((s) => typeof s === 'string')
              .map((s) => s.trim())
              .filter((s) => s && factualCorpus.includes(s.toLowerCase())),
          ),
        )
      : []

    const missingSkills = Array.isArray(item.missingSkills)
      ? Array.from(
          new Set(
            item.missingSkills
              .filter((s) => typeof s === 'string')
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        )
      : []

    const eligibilityStatus = MATCH_ELIGIBILITY_STATUSES.includes(
      item.eligibilityStatus,
    )
      ? item.eligibilityStatus
      : 'Needs Review'

    const rationale =
      typeof item.rationale === 'string' && item.rationale.trim()
        ? item.rationale.trim().slice(0, 500)
        : 'Evaluated against candidate profile and job post requirements.'

    validated.push({
      jobPostId,
      matchScore,
      matchedSkills,
      missingSkills,
      eligibilityStatus,
      rationale,
    })
  }

  return validated.sort((a, b) => b.matchScore - a.matchScore)
}

export async function matchCandidateToJobPostsWithGemini(
  { candidate, posts },
  options = {},
) {
  const jobsBlock = posts
    .map((post) => {
      const reqSkills =
        post.requiredSkills?.length > 0
          ? post.requiredSkills.join(', ')
          : post.keywords?.join(', ') || 'None specified'
      return [
        `Job ID: ${post.id}`,
        `Title: ${post.title}`,
        `Classification: ${post.classification || post.contractType}`,
        `Location: ${post.location} (US-Based: ${post.isUsBased ? 'Yes' : 'No'})`,
        `Required Skills: ${reqSkills}`,
        post.description ? `Summary: ${post.description.slice(0, 1200)}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    })
    .join('\n---\n')

  const prompt = [
    'You are an objective technical recruiting matcher.',
    'Compare the candidate factual profile and extracted resume text against each listed real job post.',
    '',
    'STRICT RULES:',
    '1. NEVER invent or assume candidate skills, experience, work authorization, or job requirements.',
    '2. matchedSkills may ONLY contain skills explicitly present in the candidate profile or extracted resume text.',
    '3. missingSkills should list required job skills absent from the candidate profile/resume.',
    '4. Score from 0 to 100 based on: (a) required technical skills overlap, (b) target roles and job title alignment, (c) years/level of experience fit, and (d) C2C eligibility, work authorization clarity, and US location/relocation fit.',
    '5. Set eligibilityStatus to one of: Eligible (strong skill/experience/role alignment and compatible C2C/work authorization), Partial Match, Needs Review (e.g. missing C2C/work authorization clarity), or Not Eligible.',
    '',
    'CANDIDATE PROFILE:',
    buildCandidateFactsBlock(candidate),
    '',
    'JOB POSTS:',
    jobsBlock,
  ].join('\n')

  const { parsed, modelUsed, aiMeta } = await callGeminiStructuredJson(
    {
      prompt,
      schema: CANDIDATE_MATCH_SCHEMA,
      temperature: 0.1,
    },
    options,
  )

  const matches = validateCandidateMatches(parsed, candidate, posts)
  return { matches, aiModel: modelUsed, aiMeta }
}

const CUSTOMIZED_RESUME_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: 'Concise ATS-friendly resume version title.',
    },
    content: {
      type: Type.STRING,
      description:
        'Full ATS-friendly plain-text resume tailored strictly using factual candidate information.',
    },
  },
  required: ['title', 'content'],
}

export async function generateCustomizedResumeWithGemini(
  { candidate, post, match = null },
  options = {},
) {
  const reqSkills =
    post.requiredSkills?.length > 0
      ? post.requiredSkills.join(', ')
      : post.keywords?.join(', ') || 'Not specified'

  const prompt = [
    'You are an ATS resume tailoring specialist.',
    'Generate a clean, job-specific, ATS-friendly plain-text resume tailored to the target job post.',
    '',
    'STRICT NON-FABRICATION RULES:',
    '1. NEVER invent employers, job titles held, dates, degrees, certifications, years of experience, work authorization, or skills not present in the Candidate Factual Profile or Extracted Resume Text below.',
    '2. Only reorder, emphasize, and clearly format factual skills and experience the candidate genuinely possesses.',
    '3. Use uppercase section headers (e.g. CONTACT, TARGET ROLE, PROFESSIONAL SUMMARY, CORE SKILLS, EXPERIENCE, WORK AUTHORIZATION & AVAILABILITY) and plain ASCII bullets (- ) for maximum ATS compatibility.',
    '4. If work history is not present in Extracted Resume Text, do NOT fabricate past jobs—present only the verified summary, skills, experience level, and authorization.',
    '',
    'CANDIDATE FACTUAL PROFILE:',
    buildCandidateFactsBlock(candidate),
    candidate.email ? `Email: ${candidate.email}` : '',
    candidate.phone ? `Phone: ${candidate.phone}` : '',
    candidate.linkedinUrl ? `LinkedIn: ${candidate.linkedinUrl}` : '',
    '',
    'TARGET JOB POST:',
    `Title: ${post.title}`,
    `Company/Agency: ${post.agency}`,
    `Classification: ${post.classification || post.contractType}`,
    `Location: ${post.location}`,
    `Required Skills: ${reqSkills}`,
    post.description ? `Description: ${post.description.slice(0, 1200)}` : '',
    match
      ? `Matched Skills Identified: ${(match.matchedSkills || []).join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n')

  const { parsed, modelUsed, aiMeta } = await callGeminiStructuredJson(
    {
      prompt,
      schema: CUSTOMIZED_RESUME_SCHEMA,
      temperature: 0.2,
    },
    options,
  )

  if (!parsed || typeof parsed !== 'object') {
    throw new AppError('Gemini returned an invalid customized resume.', 502)
  }

  const title = sanitizeOptionalString(parsed.title)
  const content = sanitizeOptionalString(parsed.content)
  if (!title || !content) {
    throw new AppError(
      'Gemini customized resume must include non-empty title and content.',
      502,
    )
  }

  return {
    title: title.slice(0, 160),
    content: content.slice(0, 20000),
    aiModel: modelUsed,
    aiMeta,
  }
}

const RESUME_PROFILE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    skills: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    experience: {
      type: Type.STRING,
      nullable: true,
    },
    targetRoles: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    workAuthorization: {
      type: Type.STRING,
      nullable: true,
    },
  },
  required: ['skills', 'experience', 'targetRoles', 'workAuthorization'],
}

export async function extractResumeProfileWithGemini(
  { resumeText },
  options = {},
) {
  const sourceText = typeof resumeText === 'string' ? resumeText.trim() : ''
  if (!sourceText) {
    throw new AppError(
      'Cannot extract resume profile because uploaded resume text is empty.',
      400,
    )
  }

  const prompt = [
    'You are an objective resume parser.',
    'Extract only factual technical skills, total years of experience, explicit target roles, and work authorization explicitly written in the resume text below.',
    '',
    'STRICT NON-FABRICATION RULES:',
    '1. NEVER invent or infer skills, years of experience, roles, or visa/work authorization absent from the resume text.',
    '2. If a field is not explicitly stated in the resume text, return empty array [] or null.',
    '',
    'RESUME TEXT:',
    sourceText.slice(0, 8000),
  ].join('\n')

  const { parsed, modelUsed, aiMeta } = await callGeminiStructuredJson(
    {
      prompt,
      schema: RESUME_PROFILE_SCHEMA,
      temperature: 0.1,
    },
    options,
  )

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError('Gemini returned an invalid resume profile object.', 502)
  }

  const lowerSource = sourceText.toLowerCase()
  const filterGroundedList = (items, maxItems) =>
    Array.isArray(items)
      ? Array.from(
          new Set(
            items
              .filter((s) => typeof s === 'string')
              .map((s) => s.trim())
              .filter((s) => s && lowerSource.includes(s.toLowerCase())),
          ),
        ).slice(0, maxItems)
      : []

  const rawExp = sanitizeOptionalString(parsed.experience)
  const experience =
    rawExp && containsTokenInSource(rawExp, sourceText) ? rawExp.slice(0, 80) : ''

  const rawAuth = sanitizeOptionalString(parsed.workAuthorization)
  const workAuthorization =
    rawAuth && containsTokenInSource(rawAuth, sourceText) ? rawAuth.slice(0, 80) : ''

  return {
    skills: filterGroundedList(parsed.skills, 25),
    experience,
    targetRoles: filterGroundedList(parsed.targetRoles, 5),
    workAuthorization,
    aiModel: modelUsed,
    aiMeta,
  }
}
