import { Router } from 'express'
import { createCandidateController } from '../controllers/candidateController.js'
import { parseResumeUpload } from '../middleware/upload.js'

export function createCandidateRoutes(db, options = {}) {
  const router = Router()
  const controller = createCandidateController(db, options)

  router.get('/', controller.list)
  router.get('/:id', controller.getById)
  router.get('/:id/resume', controller.downloadResume)
  router.post('/:id/extract-resume', controller.extractResumeAi)
  router.get('/:id/matches', controller.listMatches)
  router.post('/:id/match', controller.runMatch)
  router.get('/:id/resumes', controller.listResumes)
  router.post('/:id/resumes/generate', controller.generateResume)
  router.put('/:id/resumes/:resumeId', controller.updateResume)
  router.get('/:id/resumes/:resumeId/export', controller.exportResume)
  router.post('/', parseResumeUpload, controller.create)
  router.put('/:id', parseResumeUpload, controller.update)
  router.patch('/:id', parseResumeUpload, controller.update)
  router.delete('/:id', controller.remove)

  return router
}
