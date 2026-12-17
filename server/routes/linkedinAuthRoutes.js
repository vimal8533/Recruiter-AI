import { Router } from 'express'
import { createLinkedInAuthController } from '../controllers/linkedinAuthController.js'

export function createLinkedInAuthRoutes(db, options = {}) {
  const router = Router()
  const controller = createLinkedInAuthController(db, options)

  router.get('/login', controller.login)
  router.get('/callback', controller.callback)
  router.get('/status', controller.status)
  router.post('/disconnect', controller.disconnect)

  return router
}
