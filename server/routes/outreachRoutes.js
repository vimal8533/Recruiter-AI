import { Router } from 'express'
import { createOutreachController } from '../controllers/outreachController.js'

export function createOutreachRoutes(db, options = {}) {
  const router = Router()
  const controller = createOutreachController(db, options)

  router.get('/status', controller.getStatus)
  router.get('/gmail/status', controller.getGmailStatus)
  router.put('/gmail/settings', controller.updateGmailSettings)
  router.post('/gmail/test-connection', controller.testGmailConnection)
  router.post('/gmail/test-email', controller.sendOwnerTestEmail)
  router.post('/validate', controller.validateTarget)
  router.get('/drafts', controller.listDrafts)
  router.post('/drafts/generate', controller.generateDraft)
  router.post('/drafts', controller.saveDraft)
  router.post('/send', controller.sendDirect)
  router.post('/drafts/:id/send', controller.sendDraft)
  router.get('/follow-ups', controller.listFollowUps)
  router.post('/follow-ups/:id/generate', controller.generateFollowUp)
  router.post('/replies/sync', controller.syncReplies)
  router.patch('/drafts/:id', controller.updateDraft)
  router.patch('/drafts/:id/approve', controller.approveDraft)
  router.patch('/drafts/:id/reject', controller.rejectDraft)
  router.delete('/drafts/:id', controller.deleteDraft)

  return router
}
