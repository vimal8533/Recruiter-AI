import { Router } from 'express'
import { createPostController } from '../controllers/postController.js'

export function createPostRoutes(db, options = {}) {
  const router = Router()
  const controller = createPostController(db, options)

  router.get('/', controller.list)
  router.get('/discovery/sources', controller.getDiscoverySources)
  router.post('/discover', controller.discoverJobs)
  router.post('/revalidate', controller.revalidatePosts)
  router.post('/import', controller.importPost)
  router.get('/:id', controller.getById)
  router.post('/', controller.create)
  router.delete('/:id', controller.remove)

  return router
}
