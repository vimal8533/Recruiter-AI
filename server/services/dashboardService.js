import { env } from '../config/env.js'
import { SUPPORTED_KEYWORDS } from './constants.js'

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Computes live dashboard statistics and email outreach analytics excluding sample and TEST DATA records.
 */
export function getDashboardStats(db, { followUpDays = env.followUpDays } = {}) {
  const livePosts = db
    .prepare(
      "SELECT COUNT(*) AS count FROM job_posts WHERE is_sample = 0 AND is_test_data = 0 AND source != 'sample_seed'",
    )
    .get().count

  const liveRecruiters = db
    .prepare(
      "SELECT COUNT(*) AS count FROM recruiters WHERE is_sample = 0 AND is_test_data = 0 AND status NOT IN ('Sample Lead', 'Test Data')",
    )
    .get().count

  const deliverableRecruiters = db
    .prepare(
      "SELECT COUNT(*) AS count FROM recruiters WHERE is_sample = 0 AND is_test_data = 0 AND email_deliverable = 1 AND outreach_blocked = 0 AND status NOT IN ('Sample Lead', 'Test Data')",
    )
    .get().count

  const emailsSent = db
    .prepare(
      "SELECT COUNT(*) AS count FROM email_outreach_logs WHERE is_sample = 0 AND status IN ('sent', 'replied', 'followed_up')",
    )
    .get().count

  const emailsFailed = db
    .prepare(
      "SELECT COUNT(*) AS count FROM email_outreach_logs WHERE is_sample = 0 AND status = 'failed'",
    )
    .get().count

  const emailsReplied = db
    .prepare(
      "SELECT COUNT(*) AS count FROM email_outreach_logs WHERE is_sample = 0 AND status = 'replied'",
    )
    .get().count

  const emailsFollowedUp = db
    .prepare(
      "SELECT COUNT(*) AS count FROM email_outreach_logs WHERE is_sample = 0 AND status = 'followed_up'",
    )
    .get().count

  const pendingEmails = db
    .prepare(
      "SELECT COUNT(*) AS count FROM email_outreach_logs WHERE is_sample = 0 AND status = 'pending' AND COALESCE(review_status, 'pending_review') != 'rejected'",
    )
    .get().count

  const followUpCutoff = new Date(
    Date.now() - Math.max(1, Number(followUpDays) || 7) * 24 * 60 * 60 * 1000,
  ).toISOString()

  const followUpsEligible = db
    .prepare(`
      SELECT COUNT(*) AS count
      FROM email_outreach_logs e
      WHERE e.is_sample = 0
        AND e.status = 'sent'
        AND e.replied_at IS NULL
        AND e.sent_at IS NOT NULL
        AND e.sent_at <= ?
        AND NOT EXISTS (
          SELECT 1 FROM email_outreach_logs fu
          WHERE fu.parent_log_id = e.id
            AND fu.is_sample = 0
            AND COALESCE(fu.review_status, 'pending_review') != 'rejected'
        )
    `)
    .get(followUpCutoff).count

  const responseRate =
    emailsSent > 0 ? Math.round((emailsReplied / emailsSent) * 1000) / 10 : 0

  const samplePosts = db
    .prepare(
      "SELECT COUNT(*) AS count FROM job_posts WHERE is_sample = 1 OR source = 'sample_seed'",
    )
    .get().count

  const sampleRecruiters = db
    .prepare(
      "SELECT COUNT(*) AS count FROM recruiters WHERE is_sample = 1 OR status = 'Sample Lead'",
    )
    .get().count

  const testPosts = db
    .prepare('SELECT COUNT(*) AS count FROM job_posts WHERE is_test_data = 1')
    .get().count

  const testRecruiters = db
    .prepare(
      "SELECT COUNT(*) AS count FROM recruiters WHERE is_test_data = 1 OR status = 'Test Data'",
    )
    .get().count

  const candidatesCount = db
    .prepare('SELECT COUNT(*) AS count FROM candidates')
    .get().count

  const gmailRow = db
    .prepare(
      'SELECT is_verified, gmail_user FROM gmail_settings WHERE id = 1',
    )
    .get()
  const gmailVerified = Boolean(gmailRow?.is_verified && env.gmailUser && env.gmailAppPassword)

  return {
    postsFound: livePosts,
    recruitersFound: liveRecruiters,
    deliverableRecruiters,
    candidatesCount,
    emailsSent,
    pendingEmails,
    emailsFailed,
    emailsReplied,
    emailsFollowedUp,
    followUpsEligible,
    responseRate,
    sampleCounts: {
      posts: samplePosts,
      recruiters: sampleRecruiters,
    },
    testCounts: {
      posts: testPosts,
      recruiters: testRecruiters,
    },
    supportedKeywords: SUPPORTED_KEYWORDS,
    integrations: {
      linkedIn: 'oauth_only',
      emailAutomation: gmailVerified ? 'verified_manual_approval' : 'disabled',
    },
  }
}

export function generateDashboardHtmlReport(db) {
  const stats = getDashboardStats(db)
  const historyRows = db
    .prepare(`
      SELECT e.id, e.recipient_name, e.recipient_email, e.subject, e.status,
             e.sent_at, e.replied_at, e.follow_up_sent_at, e.created_at,
             c.name AS candidate_name, p.title AS job_title
      FROM email_outreach_logs e
      LEFT JOIN candidates c ON c.id = e.candidate_id
      LEFT JOIN job_posts p ON p.id = e.job_post_id
      WHERE e.is_sample = 0
      ORDER BY e.id DESC
      LIMIT 50
    `)
    .all()

  const recentLogs = db
    .prepare(
      'SELECT category, action, message, status, created_at FROM activity_logs ORDER BY id DESC LIMIT 30',
    )
    .all()

  const generatedAt = new Date().toISOString()
  const historyRowsHtml =
    historyRows.length === 0
      ? '<tr><td colspan="6">No live outreach emails recorded yet.</td></tr>'
      : historyRows
          .map(
            (r) => `<tr>
              <td>${escapeHtml(r.recipient_name)} &lt;${escapeHtml(r.recipient_email)}&gt;</td>
              <td>${escapeHtml(r.candidate_name || '—')}</td>
              <td>${escapeHtml(r.job_title || '—')}</td>
              <td>${escapeHtml(r.subject)}</td>
              <td><strong>${escapeHtml(r.status)}</strong></td>
              <td>${escapeHtml(r.sent_at || r.created_at)}</td>
            </tr>`,
          )
          .join('\n')

  const logsHtml =
    recentLogs.length === 0
      ? '<tr><td colspan="4">No activity logs recorded yet.</td></tr>'
      : recentLogs
          .map(
            (l) => `<tr>
              <td>${escapeHtml(l.created_at)}</td>
              <td>${escapeHtml(l.category)}</td>
              <td>${escapeHtml(l.status)}</td>
              <td>${escapeHtml(l.message)}</td>
            </tr>`,
          )
          .join('\n')

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Recruiter AI — Analytics & Outreach Report</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 32px; color: #0f172a; line-height: 1.5; }
    h1, h2 { color: #0f172a; }
    .meta { color: #475569; font-size: 13px; margin-bottom: 24px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; margin-bottom: 28px; }
    .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; background: #f8fafc; }
    .label { font-size: 12px; color: #475569; text-transform: uppercase; }
    .val { font-size: 24px; font-weight: bold; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 28px; font-size: 13px; }
    th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; }
  </style>
</head>
<body>
  <h1>Recruiter AI — C2C Discovery &amp; Email Outreach Analytics Report</h1>
  <p class="meta">Generated at: ${escapeHtml(generatedAt)} | Sample &amp; Test Data excluded from live counters.</p>

  <div class="grid">
    <div class="card"><div class="label">Posts Found</div><div class="val">${stats.postsFound}</div></div>
    <div class="card"><div class="label">Recruiters Found</div><div class="val">${stats.recruitersFound}</div></div>
    <div class="card"><div class="label">Candidates</div><div class="val">${stats.candidatesCount}</div></div>
    <div class="card"><div class="label">Emails Sent</div><div class="val">${stats.emailsSent}</div></div>
    <div class="card"><div class="label">Pending Drafts</div><div class="val">${stats.pendingEmails}</div></div>
    <div class="card"><div class="label">Failed</div><div class="val">${stats.emailsFailed}</div></div>
    <div class="card"><div class="label">Replied</div><div class="val">${stats.emailsReplied}</div></div>
    <div class="card"><div class="label">Followed Up</div><div class="val">${stats.emailsFollowedUp}</div></div>
    <div class="card"><div class="label">Response Rate</div><div class="val">${stats.responseRate}%</div></div>
  </div>

  <h2>Email Outreach History</h2>
  <table>
    <thead>
      <tr><th>Recipient</th><th>Candidate</th><th>Job Post</th><th>Subject</th><th>Status</th><th>Timestamp</th></tr>
    </thead>
    <tbody>
      ${historyRowsHtml}
    </tbody>
  </table>

  <h2>Recent Activity Logs</h2>
  <table>
    <thead>
      <tr><th>Timestamp</th><th>Category</th><th>Level</th><th>Message</th></tr>
    </thead>
    <tbody>
      ${logsHtml}
    </tbody>
  </table>
</body>
</html>`
}
