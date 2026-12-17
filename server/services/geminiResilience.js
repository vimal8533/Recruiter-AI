import { AppError } from '../middleware/errorHandler.js'

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite'
export const MAX_GEMINI_RETRIES = 3
export const DEFAULT_BASE_DELAY_MS = 1000
export const DEFAULT_MAX_DELAY_MS = 15000
export const DEFAULT_MAX_RETRY_AFTER_MS = 30000

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNREFUSED',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'FETCH_ERROR',
])

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504])

/**
 * Strips any API key query parameters or secret tokens from strings before logging or returning.
 */
export function sanitizeGeminiSecretText(value = '') {
  return String(value || '')
    .replace(/key=[^&\s"'`}]+/gi, 'key=[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
}

function tryExtractEmbeddedApiError(message) {
  if (typeof message !== 'string') return null
  const jsonStart = message.indexOf('{')
  if (jsonStart === -1) return null
  try {
    const parsed = JSON.parse(message.slice(jsonStart))
    if (parsed?.error && typeof parsed.error === 'object') {
      return parsed.error
    }
    return parsed
  } catch {
    return null
  }
}

/**
 * Parses Retry-After HTTP headers (numeric seconds or HTTP-date) or JSON retryDelay fields.
 */
export function parseRetryAfterMs(err, maxRetryAfterMs = DEFAULT_MAX_RETRY_AFTER_MS) {
  const headerContainers = [err?.headers, err?.response?.headers]
  for (const headers of headerContainers) {
    if (!headers) continue
    let rawHeader = null
    if (typeof headers.get === 'function') {
      rawHeader = headers.get('retry-after') || headers.get('Retry-After')
    } else if (typeof headers === 'object') {
      rawHeader = headers['retry-after'] || headers['Retry-After']
    }

    if (rawHeader !== undefined && rawHeader !== null && String(rawHeader).trim()) {
      const trimmed = String(rawHeader).trim()
      const seconds = Number(trimmed)
      if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.min(Math.round(seconds * 1000), maxRetryAfterMs)
      }
      const dateMs = Date.parse(trimmed)
      if (!Number.isNaN(dateMs)) {
        const delta = Math.max(0, dateMs - Date.now())
        return Math.min(delta, maxRetryAfterMs)
      }
    }
  }

  const embedded = tryExtractEmbeddedApiError(err?.message)
  const details = Array.isArray(embedded?.details) ? embedded.details : []
  for (const detail of details) {
    const retryDelay = detail?.retryDelay
    if (typeof retryDelay === 'string') {
      const secMatch = retryDelay.match(/^(\d+(?:\.\d+)?)s$/i)
      if (secMatch) {
        return Math.min(
          Math.round(Number(secMatch[1]) * 1000),
          maxRetryAfterMs,
        )
      }
      const msMatch = retryDelay.match(/^(\d+)ms$/i)
      if (msMatch) {
        return Math.min(Number(msMatch[1]), maxRetryAfterMs)
      }
    }
  }

  return 0
}

/**
 * Classifies Gemini SDK, HTTP, and network errors into retryable, fallback, or fatal categories.
 */
export function classifyGeminiError(err) {
  const embedded = tryExtractEmbeddedApiError(err?.message)
  const rawMessage = sanitizeGeminiSecretText(
    embedded?.message || err?.message || 'Unknown error',
  )
  const networkCode = String(err?.code || err?.cause?.code || '').toUpperCase()

  let statusCode = Number(
    err?.status || err?.statusCode || err?.response?.status || embedded?.code || 0,
  )
  if (!Number.isFinite(statusCode)) statusCode = 0

  if (statusCode === 0) {
    if (/\b503\b|UNAVAILABLE/i.test(String(err?.message || ''))) statusCode = 503
    else if (/\b429\b|RESOURCE_EXHAUSTED/i.test(String(err?.message || ''))) {
      statusCode = 429
    } else if (/\b404\b|NOT_FOUND/i.test(String(err?.message || ''))) {
      statusCode = 404
    } else if (/\b401\b|\b403\b|API_KEY_INVALID|PERMISSION_DENIED/i.test(String(err?.message || ''))) {
      statusCode = 401
    }
  }

  const isAuthError =
    statusCode === 401 ||
    statusCode === 403 ||
    /api[_\s]?key|permission denied|unauthenticated/i.test(rawMessage)

  const isModelNotFound =
    statusCode === 404 ||
    /\bNOT_FOUND\b/i.test(String(embedded?.status || '')) ||
    /model .* is not found|not supported for generateContent/i.test(rawMessage)

  const isNetworkError =
    TRANSIENT_NETWORK_CODES.has(networkCode) ||
    err?.name === 'AbortError' ||
    /fetch failed|network|socket hang up|econnreset|etimedout|timed out|enotfound|eai_again/i.test(
      rawMessage,
    )

  const isRetryableHttp =
    RETRYABLE_HTTP_STATUSES.has(statusCode) ||
    /high demand|temporarily unavailable|overloaded|rate limit|quota|resource exhausted/i.test(
      rawMessage,
    )

  const retryable = !isAuthError && !isModelNotFound && (isRetryableHttp || isNetworkError)

  return {
    statusCode,
    networkCode,
    isAuthError,
    isModelNotFound,
    isNetworkError,
    retryable,
    rawMessage,
  }
}

/**
 * Exponential backoff with bounded random jitter, always honoring Retry-After when present.
 */
export function computeBackoffDelayMs(
  retryIndex,
  retryAfterMs = 0,
  {
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    maxDelayMs = DEFAULT_MAX_DELAY_MS,
    randomFn = Math.random,
  } = {},
) {
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** retryIndex)
  const jitter = Math.floor(Math.max(0, Math.min(1, randomFn())) * Math.max(1, exp * 0.3))
  const backoffWithJitter = Math.min(maxDelayMs, exp + jitter)
  if (retryAfterMs > 0) {
    return Math.min(Math.max(retryAfterMs, backoffWithJitter), DEFAULT_MAX_RETRY_AFTER_MS)
  }
  return backoffWithJitter
}

/**
 * Converts low-level Gemini SDK / HTTP / JSON errors into user-friendly AppError messages
 * with no raw API JSON payloads or credentials.
 */
export function createFriendlyGeminiError(lastErr, metadata = {}) {
  if (lastErr instanceof AppError) {
    return lastErr
  }

  const info = classifyGeminiError(lastErr)
  const modelsTried = Array.isArray(metadata.modelsTried) ? metadata.modelsTried : []
  const retriesAttempted = Number(metadata.retriesAttempted) || 0

  const detailParts = []
  if (modelsTried.length > 0) {
    detailParts.push(`Models tried: ${modelsTried.join(', ')}.`)
  }
  if (retriesAttempted > 0) {
    detailParts.push(`Automatic retries attempted: ${retriesAttempted}.`)
  }

  if (info.isAuthError) {
    return new AppError(
      'Gemini API authentication failed. Please verify your GEMINI_API_KEY in the backend .env file.',
      401,
      detailParts,
    )
  }

  if (info.statusCode === 429) {
    return new AppError(
      'Gemini AI rate limit reached (429). Retry attempts and fallback models did not clear the limit—please wait a moment and try again.',
      429,
      detailParts,
    )
  }

  if (info.statusCode === 503 || info.statusCode === 500 || info.statusCode === 502 || info.statusCode === 504) {
    return new AppError(
      'Gemini AI service is temporarily experiencing high demand (503). All retries and configured fallback models failed—please try again shortly.',
      503,
      detailParts,
    )
  }

  if (info.isNetworkError) {
    return new AppError(
      'Unable to reach Gemini AI due to a temporary network timeout or connection error. Your current data has been preserved—please try again.',
      503,
      detailParts,
    )
  }

  if (info.isModelNotFound) {
    return new AppError(
      'No configured Gemini model is available for your API key. Update GEMINI_MODEL or GEMINI_FALLBACK_MODELS in the backend .env file.',
      502,
      detailParts,
    )
  }

  if (info.statusCode === 400) {
    return new AppError(
      'Gemini AI could not process this request format. Verify the input text is clear and try again.',
      400,
      detailParts,
    )
  }

  return new AppError(
    'Gemini AI request could not be completed after retries. Please try again shortly.',
    502,
    detailParts,
  )
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Deduplicates primary model + configured fallback models in order.
 */
export function buildModelCandidateList(
  primaryModel = DEFAULT_GEMINI_MODEL,
  fallbackModels = [],
) {
  const seen = new Set()
  const ordered = []
  for (const candidate of [primaryModel, ...(fallbackModels || [])]) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : ''
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    ordered.push(trimmed)
  }
  return ordered.length > 0 ? ordered : [DEFAULT_GEMINI_MODEL]
}

/**
 * Executes a Gemini model invocation with:
 * - Maximum 3 retries per model with exponential backoff + jitter
 * - Retry-After header / retryDelay awareness
 * - Automatic fallback across configured supported Gemini models
 * - User-friendly sanitized error reporting and zero fake AI fallbacks
 */
export async function executeWithGeminiResilience({
  invokeModel,
  primaryModel = DEFAULT_GEMINI_MODEL,
  fallbackModels = [],
  maxRetries = MAX_GEMINI_RETRIES,
  retryConfig = {},
  sleepFn = defaultSleep,
  onRetry = null,
  listSupportedModels = null,
}) {
  const safeMaxRetries = Math.min(Math.max(Number(maxRetries) || 0, 0), MAX_GEMINI_RETRIES)
  const queue = buildModelCandidateList(primaryModel, fallbackModels)
  const maxRetryAfterMs =
    Number.isFinite(retryConfig.maxDelayMs) && retryConfig.maxDelayMs > 0
      ? retryConfig.maxDelayMs
      : DEFAULT_MAX_RETRY_AFTER_MS

  const modelsTried = []
  let totalRetriesAttempted = 0
  let discoveredSupported = false
  let lastError = null

  for (let qIndex = 0; qIndex < queue.length; qIndex += 1) {
    const modelName = queue[qIndex]
    modelsTried.push(modelName)

    for (let attempt = 0; attempt <= safeMaxRetries; attempt += 1) {
      try {
        const result = await invokeModel(modelName, {
          attempt,
          retriesUsedSoFar: totalRetriesAttempted,
          fallbackUsed: qIndex > 0,
        })
        return {
          result,
          modelUsed: modelName,
          fallbackUsed: qIndex > 0,
          modelsTried,
          retriesAttempted: totalRetriesAttempted,
        }
      } catch (err) {
        lastError = err
        const classification = classifyGeminiError(err)

        if (classification.isAuthError) {
          throw createFriendlyGeminiError(err, {
            modelsTried,
            retriesAttempted: totalRetriesAttempted,
          })
        }

        if (classification.isModelNotFound) {
          // Skip retries on an unavailable model; discover supported models if this was the last configured entry
          if (qIndex === queue.length - 1 && !discoveredSupported && typeof listSupportedModels === 'function') {
            discoveredSupported = true
            const discovered = await listSupportedModels().catch(() => [])
            for (const m of discovered) {
              if (m && !queue.includes(m)) {
                queue.push(m)
              }
            }
          }
          break
        }

        if (classification.retryable && attempt < safeMaxRetries) {
          totalRetriesAttempted += 1
          const retryAfterMs = parseRetryAfterMs(err, maxRetryAfterMs)
          const delayMs = computeBackoffDelayMs(attempt, retryAfterMs, retryConfig)
          if (typeof onRetry === 'function') {
            onRetry({
              modelName,
              attempt: attempt + 1,
              maxRetries: safeMaxRetries,
              delayMs,
              statusCode: classification.statusCode,
              reason: classification.rawMessage,
            })
          }
          if (delayMs > 0) {
            await sleepFn(delayMs)
          }
          continue
        }

        // Exhausted retries on this model (or non-retryable 400); try next fallback model if available
        if (qIndex < queue.length - 1 && classification.retryable) {
          break
        }

        if (!classification.retryable && qIndex === queue.length - 1) {
          throw createFriendlyGeminiError(err, {
            modelsTried,
            retriesAttempted: totalRetriesAttempted,
          })
        }

        break
      }
    }
  }

  throw createFriendlyGeminiError(lastError, {
    modelsTried,
    retriesAttempted: totalRetriesAttempted,
  })
}
