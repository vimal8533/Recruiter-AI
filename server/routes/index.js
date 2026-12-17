import { Router } from 'express'
import { createActivityLogRoutes } from './activityLogRoutes.js'
import { createCandidateRoutes } from './candidateRoutes.js'
import { createDashboardRoutes } from './dashboardRoutes.js'
import { createGoogleAuthRoutes } from './googleAuthRoutes.js'
import { createHealthRoutes } from './healthRoutes.js'
import { createLinkedInAuthRoutes } from './linkedinAuthRoutes.js'
import { createOutreachRoutes } from './outreachRoutes.js'
import { createPostRoutes } from './postRoutes.js'
import { createRecruiterRoutes } from './recruiterRoutes.js'
import { createSearchRoutes } from './searchRoutes.js'

export function createApiRouter(db, options = {}) {
  const router = Router()

  router.use('/health', createHealthRoutes(db))
  router.use('/auth/linkedin', createLinkedInAuthRoutes(db, options.linkedInAuth))
  router.use('/auth/google', createGoogleAuthRoutes(db, options.googleAuth || options.gmail))
  router.use('/dashboard', createDashboardRoutes(db))
  router.use(
    '/posts',
    createPostRoutes(db, {
      gemini: options.gemini,
      discovery: options.discovery,
    }),
  )
  router.use('/recruiters', createRecruiterRoutes(db))
  router.use(
    '/candidates',
    createCandidateRoutes(db, {
      gemini: options.gemini,
      ...(options.candidates || {}),
    }),
  )
  router.use(
    '/outreach',
    createOutreachRoutes(db, {
      gemini: options.gemini,
      gmail: options.gmail,
      uploadDir: options.candidates?.uploadDir,
    }),
  )
  router.use('/search', createSearchRoutes(db))
  router.use('/activity-logs', createActivityLogRoutes(db))

  return router
}
