import { Router } from 'express'
import { createDashboardController } from '../controllers/dashboardController.js'

export function createDashboardRoutes(db) {
  const router = Router()
  const controller = createDashboardController(db)

  router.get('/stats', controller.getStats)
  router.get('/report', controller.downloadReport)

  return router
}
