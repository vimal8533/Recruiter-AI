import { Router } from 'express'
import { createActivityLogController } from '../controllers/activityLogController.js'

export function createActivityLogRoutes(db) {
  const router = Router()
  const controller = createActivityLogController(db)

  router.get('/', controller.list)

  return router
}
