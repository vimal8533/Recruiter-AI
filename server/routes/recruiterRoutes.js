import { Router } from 'express'
import { createRecruiterController } from '../controllers/recruiterController.js'

export function createRecruiterRoutes(db) {
  const router = Router()
  const controller = createRecruiterController(db)

  router.get('/', controller.list)
  router.get('/:id', controller.getById)
  router.post('/', controller.create)
  router.delete('/:id', controller.remove)

  return router
}
