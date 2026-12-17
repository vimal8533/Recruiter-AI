import { Router } from 'express'
import { createGoogleAuthController } from '../controllers/googleAuthController.js'

export function createGoogleAuthRoutes(db, options = {}) {
  const router = Router()
  const controller = createGoogleAuthController(db, options)

  router.get('/connect', controller.connect)
  router.get('/login', controller.connect)
  router.get('/callback', controller.callback)
  router.get('/status', controller.status)
  router.post('/disconnect', controller.disconnect)

  return router
}
