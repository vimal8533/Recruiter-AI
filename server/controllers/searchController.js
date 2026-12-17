import { validateSearchFilters } from '../middleware/validation.js'
import { SUPPORTED_KEYWORDS } from '../services/constants.js'
import { searchPlatform } from '../services/searchService.js'

export function createSearchController(db) {
  return {
    search(req, res) {
      const filters = validateSearchFilters(req.query)
      const results = searchPlatform(db, filters)
      res.status(200).json(results)
    },

    getKeywords(_req, res) {
      res.status(200).json({ keywords: SUPPORTED_KEYWORDS })
    },
  }
}
