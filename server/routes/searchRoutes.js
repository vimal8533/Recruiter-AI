import { Router } from 'express'
import { createSearchController } from '../controllers/searchController.js'

export function createSearchRoutes(db) {
  const router = Router()
  const controller = createSearchController(db)

  router.get('/', controller.search)
  router.get('/keywords', controller.getKeywords)

  return router
}
