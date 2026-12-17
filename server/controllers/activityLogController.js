import { listActivityLogs } from '../services/activityLogService.js'

export function createActivityLogController(db) {
  return {
    list(req, res) {
      const limit = req.query.limit ? Number(req.query.limit) : 50
      const result = listActivityLogs(db, { limit })
      res.status(200).json(result)
    },
  }
}
