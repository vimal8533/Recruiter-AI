import {
  generateDashboardHtmlReport,
  getDashboardStats,
} from '../services/dashboardService.js'

export function createDashboardController(db) {
  return {
    getStats(_req, res) {
      const stats = getDashboardStats(db)
      res.status(200).json(stats)
    },

    downloadReport(_req, res) {
      const html = generateDashboardHtmlReport(db)
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="recruiter-ai-analytics-report.html"',
      )
      res.status(200).send(html)
    },
  }
}
