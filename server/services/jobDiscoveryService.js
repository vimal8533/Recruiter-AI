import { env } from '../config/env.js'
import { AppError } from '../middleware/errorHandler.js'
import { recordActivity } from './activityLogService.js'
import {
  hasExplicitC2CEvidence,
  hasUsLocationEvidence,
  isBenchMarketingOrHotlist,
  isRoleRelevantToKeyword,
} from './classificationRules.js'
import { extractJobPostWithGemini, isGeminiConfigured } from './geminiService.js'
import { importExtractedJobPost, isDuplicatePost } from './postService.js'

export const PERMITTED_JOB_SOURCES = [
  {
    id: 'remotive',
    name: 'Remotive Public Jobs API',
    url: 'https://remotive.com/api/remote-jobs',
  },
  {
    id: 'jobicy',
    name: 'Jobicy Public Remote Jobs API',
    url: 'https://jobicy.com/api/v2/remote-jobs',
  },
  {
    id: 'arbeitnow',
    name: 'Arbeitnow Public Job Board API',
    url: 'https://www.arbeitnow.com/api/job-board-api',
  },
  {
    id: 'hn_algolia',
    name: 'Hacker News Hiring Public API',
    url: 'https://hn.algolia.com/api/v1/search_by_date',
  },
]

export const DISCOVERY_KEYWORDS = [
  'Java Developer',
  'C2C',
  'Bench Sales',
  'Hotlist',
]

const REQUEST_TIMEOUT_MS = 8000
const MAX_CANDIDATES_PER_RUN = 10

export function stripHtml(input = '') {
  if (typeof input !== 'string') return ''
  return input
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>|<\/li>|<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#x2F;/gi, '/')
    .replace(/&nbsp;/gi, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

export function looksUsBased(location = '', text = '') {
  return hasUsLocationEvidence(location, text)
}

async function fetchJsonWithTimeout(url, fetchImpl) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetchImpl(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Recruiter-AI-JobDiscovery/1.0',
      },
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

function buildStructuredCandidateText({
  title,
  company,
  location,
  postedAt,
  tags,
  description,
}) {
  return [
    title ? `Title: ${title}` : '',
    company ? `Company: ${company}` : '',
    location ? `Location: ${location}` : '',
    postedAt ? `Posted At: ${postedAt}` : '',
    tags?.length ? `Tags: ${tags.join(', ')}` : '',
    '',
    description.slice(0, 3000),
  ]
    .filter((line) => line !== '')
    .join('\n')
}

async function fetchRemotiveCandidates(keyword, fetchImpl) {
  const searchTerm =
    keyword.trim().toLowerCase() === 'java developer' ? 'Java' : keyword
  const url = `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(searchTerm)}&limit=20`
  const data = await fetchJsonWithTimeout(url, fetchImpl)
  const jobs = Array.isArray(data?.jobs) ? data.jobs : []

  return jobs.map((job) => {
    const description = stripHtml(job.description || '')
    const postedAt = job.publication_date
      ? new Date(job.publication_date).toISOString()
      : new Date().toISOString()
    return {
      source: 'remotive',
      title: job.title || '',
      company: job.company_name || '',
      location: job.candidate_required_location || '',
      sourceUrl: job.url || '',
      postedAt,
      postText: buildStructuredCandidateText({
        title: job.title,
        company: job.company_name,
        location: job.candidate_required_location,
        postedAt,
        tags: Array.isArray(job.tags) ? job.tags : [],
        description,
      }),
    }
  })
}

async function fetchJobicyCandidates(keyword, usOnly, fetchImpl) {
  const tag = keyword.trim().split(/\s+/)[0].toLowerCase()
  const params = new URLSearchParams({ count: '20', tag })
  if (usOnly) params.set('geo', 'usa')
  const url = `https://jobicy.com/api/v2/remote-jobs?${params.toString()}`
  const data = await fetchJsonWithTimeout(url, fetchImpl)
  const jobs = Array.isArray(data?.jobs) ? data.jobs : []

  return jobs.map((job) => {
    const description = stripHtml(job.jobDescription || job.jobExcerpt || '')
    const postedAt = job.pubDate
      ? new Date(job.pubDate).toISOString()
      : new Date().toISOString()
    return {
      source: 'jobicy',
      title: job.jobTitle || '',
      company: job.companyName || '',
      location: job.jobGeo || '',
      sourceUrl: job.url || '',
      postedAt,
      postText: buildStructuredCandidateText({
        title: job.jobTitle,
        company: job.companyName,
        location: job.jobGeo,
        postedAt,
        tags: Array.isArray(job.jobIndustry) ? job.jobIndustry : [],
        description,
      }),
    }
  })
}

async function fetchArbeitnowCandidates(fetchImpl) {
  const url = 'https://www.arbeitnow.com/api/job-board-api'
  const data = await fetchJsonWithTimeout(url, fetchImpl)
  const jobs = Array.isArray(data?.data) ? data.data : []

  return jobs.slice(0, 60).map((job) => {
    const description = stripHtml(job.description || '')
    const postedAt = job.created_at
      ? new Date(Number(job.created_at) * 1000).toISOString()
      : new Date().toISOString()
    return {
      source: 'arbeitnow',
      title: job.title || '',
      company: job.company_name || '',
      location: job.location || (job.remote ? 'Remote' : ''),
      sourceUrl: job.url || '',
      postedAt,
      postText: buildStructuredCandidateText({
        title: job.title,
        company: job.company_name,
        location: job.location || (job.remote ? 'Remote' : ''),
        postedAt,
        tags: Array.isArray(job.tags) ? job.tags : [],
        description,
      }),
    }
  })
}

async function fetchHnAlgoliaCandidates(keyword, last24Hours, fetchImpl) {
  const params = new URLSearchParams({
    query: keyword,
    tags: 'comment',
    hitsPerPage: '25',
  })
  if (last24Hours) {
    const cutoffSec = Math.floor((Date.now() - 24 * 60 * 60 * 1000) / 1000)
    params.set('numericFilters', `created_at_i>=${cutoffSec}`)
  }
  const url = `https://hn.algolia.com/api/v1/search_by_date?${params.toString()}`
  const data = await fetchJsonWithTimeout(url, fetchImpl)
  const hits = Array.isArray(data?.hits) ? data.hits : []

  return hits
    .filter(
      (hit) =>
        typeof hit.comment_text === 'string' &&
        hit.comment_text.trim().length >= 40,
    )
    .map((hit) => {
      const description = stripHtml(hit.comment_text)
      const postedAt = hit.created_at
        ? new Date(hit.created_at).toISOString()
        : new Date().toISOString()
      const firstLine =
        description.split('\n')[0]?.slice(0, 140) || 'Hiring Post'
      return {
        source: 'hn_algolia',
        title: firstLine,
        company: '',
        location: '',
        sourceUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
        postedAt,
        postText: description.slice(0, 3000),
      }
    })
}

export async function discoverJobsFromPublicSources(
  db,
  {
    keyword,
    last24Hours = false,
    usOnly = false,
    c2cOnly = true,
    limit = 5,
  },
  options = {},
) {
  const fetchImpl = options.fetchImpl || fetch
  const geminiConfig = options.gemini?.config || env

  if (!options.gemini?.generateJson && !isGeminiConfigured(geminiConfig)) {
    const msg = 'GEMINI_API_KEY is not configured in the backend .env file.'
    recordActivity(db, {
      category: 'Discovery',
      action: 'discovery_failed',
      message: msg,
      status: 'error',
    })
    throw new AppError(msg, 503)
  }

  const safeLimit = Math.min(
    Math.max(Number(limit) || 5, 1),
    MAX_CANDIDATES_PER_RUN,
  )

  const sourceFetchers = options.sourceFetchers || [
    { id: 'remotive', fn: () => fetchRemotiveCandidates(keyword, fetchImpl) },
    {
      id: 'jobicy',
      fn: () => fetchJobicyCandidates(keyword, usOnly, fetchImpl),
    },
    { id: 'arbeitnow', fn: () => fetchArbeitnowCandidates(fetchImpl) },
    {
      id: 'hn_algolia',
      fn: () => fetchHnAlgoliaCandidates(keyword, last24Hours, fetchImpl),
    },
  ]

  const settled = await Promise.allSettled(sourceFetchers.map((s) => s.fn()))

  const sourcesQueried = []
  const sourceErrors = []
  const rawCandidates = []

  settled.forEach((result, index) => {
    const sourceId = sourceFetchers[index].id
    sourcesQueried.push(sourceId)
    if (result.status === 'fulfilled') {
      rawCandidates.push(...(result.value || []))
    } else {
      sourceErrors.push({
        source: sourceId,
        message: result.reason?.message || 'Failed to fetch source',
      })
    }
  })

  if (
    sourceErrors.length === sourceFetchers.length &&
    rawCandidates.length === 0
  ) {
    const errMsg = 'All permitted public job sources failed to respond.'
    recordActivity(db, {
      category: 'Discovery',
      action: 'discovery_failed',
      message: errMsg,
      status: 'error',
      metadata: { keyword, sourceErrors },
    })
    throw new AppError(
      errMsg,
      502,
      sourceErrors.map((e) => `${e.source}: ${e.message}`),
    )
  }

  const cutoffMs = Date.now() - 24 * 60 * 60 * 1000
  const isBenchOrHotlistSearch = /\b(bench[\s-]*sales|hot[\s-]*list|hotlist)\b/i.test(
    keyword,
  )

  const filteredCandidates = rawCandidates.filter((candidate) => {
    if (!candidate.postText || candidate.postText.trim().length < 20) {
      return false
    }
    if (!isRoleRelevantToKeyword(candidate.postText, candidate.title, keyword)) {
      return false
    }
    if (c2cOnly) {
      if (!hasExplicitC2CEvidence(`${candidate.title}\n${candidate.postText}`)) {
        return false
      }
      if (
        !isBenchOrHotlistSearch &&
        isBenchMarketingOrHotlist(candidate.postText, candidate.title)
      ) {
        return false
      }
    }
    if (last24Hours) {
      const ts = Date.parse(candidate.postedAt)
      if (Number.isNaN(ts) || ts < cutoffMs) return false
    }
    if (usOnly && !hasUsLocationEvidence(candidate.location, candidate.postText)) {
      return false
    }
    return true
  })

  const importedPosts = []
  let skippedDuplicates = 0
  let filteredOut = 0
  let recruitersCreated = 0
  let geminiRetriesAttempted = 0
  const geminiModelsUsed = new Set()
  const seenRunKeys = new Set()

  for (const candidate of filteredCandidates) {
    if (importedPosts.length >= safeLimit) break

    const runKey = candidate.sourceUrl || candidate.postText.slice(0, 120)
    if (seenRunKeys.has(runKey)) {
      skippedDuplicates += 1
      continue
    }
    seenRunKeys.add(runKey)

    const dup = isDuplicatePost(db, {
      postText: candidate.postText,
      sourceUrl: candidate.sourceUrl,
    })
    if (dup.duplicate) {
      skippedDuplicates += 1
      continue
    }

    const extracted = await extractJobPostWithGemini(
      { postText: candidate.postText, sourceUrl: candidate.sourceUrl },
      options.gemini,
    )
    if (extracted.aiMeta?.modelUsed) {
      geminiModelsUsed.add(extracted.aiMeta.modelUsed)
    }
    geminiRetriesAttempted += extracted.aiMeta?.retriesAttempted || 0

    const allowsC2cBenchHotlist =
      isBenchOrHotlistSearch &&
      (extracted.classification === 'Bench Sales' ||
        extracted.classification === 'Hotlist') &&
      hasExplicitC2CEvidence(`${candidate.title}\n${candidate.postText}`)

    if (c2cOnly && extracted.classification !== 'C2C' && !allowsC2cBenchHotlist) {
      filteredOut += 1
      continue
    }
    if (
      c2cOnly &&
      !isBenchOrHotlistSearch &&
      isBenchMarketingOrHotlist(
        candidate.postText,
        extracted.jobTitle,
        extracted.classification,
      )
    ) {
      filteredOut += 1
      continue
    }
    if (usOnly && !extracted.isUsBased) {
      filteredOut += 1
      continue
    }
    if (!isRoleRelevantToKeyword(candidate.postText, extracted.jobTitle, keyword)) {
      filteredOut += 1
      continue
    }

    try {
      const saved = importExtractedJobPost(db, {
        postText: candidate.postText,
        sourceUrl: candidate.sourceUrl,
        extracted,
        source: candidate.source,
        postedAt: candidate.postedAt,
        skipActivityLog: true,
      })
      importedPosts.push(saved.post)
      if (saved.recruiterCreated) recruitersCreated += 1
    } catch (err) {
      if (err instanceof AppError && err.statusCode === 409) {
        skippedDuplicates += 1
      } else {
        throw err
      }
    }
  }

  const summaryMessage =
    importedPosts.length > 0
      ? `Discovered and imported ${importedPosts.length} relevant post(s) for "${keyword}" from permitted public sources.`
      : `Searched permitted public sources for "${keyword}"${c2cOnly ? ' (C2C-only)' : ''} (${filteredCandidates.length} matched, ${skippedDuplicates} duplicates skipped, 0 new posts imported).`

  recordActivity(db, {
    category: 'Discovery',
    action: 'jobs_discovered',
    message: summaryMessage,
    status: importedPosts.length > 0 ? 'success' : 'info',
    metadata: {
      keyword,
      c2cOnly,
      usOnly,
      last24Hours,
      sourcesQueried,
      candidatesMatched: filteredCandidates.length,
      importedCount: importedPosts.length,
      skippedDuplicates,
      filteredOut,
      recruitersCreated,
    },
  })

  return {
    keyword,
    filters: {
      c2cOnly: Boolean(c2cOnly),
      usOnly: Boolean(usOnly),
      last24Hours: Boolean(last24Hours),
      limit: safeLimit,
    },
    sourcesQueried,
    sourceErrors,
    candidatesFound: filteredCandidates.length,
    importedCount: importedPosts.length,
    skippedDuplicates,
    filteredOut,
    recruitersCreated,
    posts: importedPosts,
    aiMeta: {
      modelsUsed: Array.from(geminiModelsUsed),
      retriesAttempted: geminiRetriesAttempted,
    },
    message: summaryMessage,
  }
}
