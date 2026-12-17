import { AppError } from '../middleware/errorHandler.js'
import {
  validateCreatePostPayload,
  validateDiscoverJobsPayload,
  validateIdParam,
  validateImportPostPayload,
  validateSearchFilters,
} from '../middleware/validation.js'
import { recordActivity } from '../services/activityLogService.js'
import { extractJobPostWithGemini } from '../services/geminiService.js'
import {
  DISCOVERY_KEYWORDS,
  PERMITTED_JOB_SOURCES,
  discoverJobsFromPublicSources,
} from '../services/jobDiscoveryService.js'
import {
  createPost,
  deletePost,
  getPostById,
  importExtractedJobPost,
  listPosts,
  normalizePostHash,
  normalizeSourceUrl,
  revalidateImportedPosts,
} from '../services/postService.js'

export function createPostController(db, options = {}) {
  return {
    list(req, res) {
      const filters = validateSearchFilters(req.query)
      const posts = listPosts(db, filters)
      res.status(200).json({
        posts,
        total: posts.length,
        filters,
      })
    },

    getById(req, res) {
      const id = validateIdParam(req.params.id)
      const post = getPostById(db, id)
      if (!post) {
        throw new AppError(`Job post ${id} not found.`, 404)
      }
      res.status(200).json({ post })
    },

    create(req, res) {
      const payload = validateCreatePostPayload(req.body)
      const post = createPost(db, payload)
      res.status(201).json({ post })
    },

    async importPost(req, res) {
      const { postText, sourceUrl } = validateImportPostPayload(req.body)

      const contentHash = normalizePostHash(postText)
      const normalizedUrl = normalizeSourceUrl(sourceUrl)

      const dupHash = db
        .prepare('SELECT id, title FROM job_posts WHERE content_hash = ?')
        .get(contentHash)
      if (dupHash) {
        recordActivity(db, {
          category: 'Import',
          action: 'duplicate_blocked',
          message: `Blocked duplicate post import matching "${dupHash.title}".`,
          status: 'warning',
          metadata: { existingPostId: dupHash.id },
        })
        throw new AppError(
          'Duplicate job post detected. This post content has already been imported.',
          409,
        )
      }

      if (normalizedUrl) {
        const dupUrl = db
          .prepare('SELECT id, title FROM job_posts WHERE source_url = ?')
          .get(normalizedUrl)
        if (dupUrl) {
          recordActivity(db, {
            category: 'Import',
            action: 'duplicate_blocked',
            message: `Blocked duplicate post import for source URL (${normalizedUrl}).`,
            status: 'warning',
            metadata: { existingPostId: dupUrl.id, sourceUrl: normalizedUrl },
          })
          throw new AppError(
            'Duplicate job post detected. A post with this source URL has already been imported.',
            409,
          )
        }
      }

      let extracted
      try {
        extracted = await extractJobPostWithGemini(
          { postText, sourceUrl: normalizedUrl || '' },
          options.gemini,
        )
      } catch (err) {
        recordActivity(db, {
          category: 'Gemini AI',
          action: 'extraction_failed',
          message: err.message || 'Gemini extraction failed.',
          status: 'error',
        })
        throw err
      }

      const result = importExtractedJobPost(db, {
        postText,
        sourceUrl: normalizedUrl || '',
        extracted,
      })

      res.status(201).json({
        post: result.post,
        extracted,
        recruiterCreated: result.recruiterCreated,
        isTestData: result.isTestData,
        emailDeliverable: result.emailDeliverable,
      })
    },

    async discoverJobs(req, res) {
      const payload = validateDiscoverJobsPayload(req.body)
      const result = await discoverJobsFromPublicSources(db, payload, {
        gemini: options.gemini,
        ...(options.discovery || {}),
      })
      res.status(200).json(result)
    },

    getDiscoverySources(_req, res) {
      res.status(200).json({
        sources: PERMITTED_JOB_SOURCES,
        keywords: DISCOVERY_KEYWORDS,
        linkedInScrapingEnabled: false,
      })
    },

    revalidatePosts(_req, res) {
      const result = revalidateImportedPosts(db)
      res.status(200).json(result)
    },

    remove(req, res) {
      const id = validateIdParam(req.params.id)
      const deleted = deletePost(db, id)
      if (!deleted) {
        throw new AppError(`Job post ${id} not found.`, 404)
      }
      res.status(200).json({ deleted: true, id })
    },
  }
}
