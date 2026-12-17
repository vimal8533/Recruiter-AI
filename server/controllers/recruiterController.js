import { AppError } from '../middleware/errorHandler.js'
import {
  validateCreateRecruiterPayload,
  validateIdParam,
  validateSearchFilters,
} from '../middleware/validation.js'
import { recordActivity } from '../services/activityLogService.js'
import {
  createRecruiter,
  deleteRecruiter,
  getRecruiterById,
  listRecruiters,
} from '../services/recruiterService.js'

export function createRecruiterController(db) {
  return {
    list(req, res) {
      const filters = validateSearchFilters(req.query)
      const recruiters = listRecruiters(db, filters)
      res.status(200).json({
        recruiters,
        total: recruiters.length,
        filters,
      })
    },

    getById(req, res) {
      const id = validateIdParam(req.params.id)
      const recruiter = getRecruiterById(db, id)
      if (!recruiter) {
        throw new AppError(`Recruiter ${id} not found.`, 404)
      }
      res.status(200).json({ recruiter })
    },

    create(req, res) {
      const payload = validateCreateRecruiterPayload(req.body)
      const recruiter = createRecruiter(db, payload)
      recordActivity(db, {
        category: 'Recruiters',
        action: 'recruiter_created',
        message: `Added recruiter lead "${recruiter.name}" (${recruiter.company}).`,
        status: 'success',
        metadata: { recruiterId: recruiter.id },
      })
      res.status(201).json({ recruiter })
    },

    remove(req, res) {
      const id = validateIdParam(req.params.id)
      const deleted = deleteRecruiter(db, id)
      if (!deleted) {
        throw new AppError(`Recruiter ${id} not found.`, 404)
      }
      res.status(200).json({ deleted: true, id })
    },
  }
}
