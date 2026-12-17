import { parseKeywordsColumn } from './constants.js'
import {
  classifyOutreachStatus,
  detectTestDataMarker,
} from './testDataClassifier.js'

function formatRecruiter(row) {
  const isSample = Boolean(row.is_sample) || row.status === 'Sample Lead'
  const isTestData =
    Boolean(row.is_test_data) ||
    row.status === 'Test Data' ||
    detectTestDataMarker([row.name, row.role, row.company])

  const outreach = classifyOutreachStatus({
    isSample,
    isTestData,
    email: row.email,
  })

  const outreachBlocked = Boolean(row.outreach_blocked) || outreach.outreachBlocked
  const emailDeliverable =
    Boolean(row.email_deliverable) && outreach.emailDeliverable
  const outreachEligible = Boolean(
    !isSample && !isTestData && emailDeliverable && !outreachBlocked,
  )

  return {
    id: row.id,
    name: row.name,
    role: row.role,
    company: row.company,
    email: row.email,
    location: row.location,
    isUsBased: Boolean(row.is_us_based),
    keywords: parseKeywordsColumn(row.keywords),
    status: isTestData ? 'Test Data' : row.status,
    isSample,
    isTestData,
    emailDeliverable,
    outreachBlocked,
    outreachEligible,
    outreachBlockReason:
      row.outreach_block_reason || outreach.outreachBlockReason || null,
    createdAt: row.created_at,
  }
}

export function listRecruiters(db, filters = {}) {
  const {
    q = '',
    keyword = '',
    keywords = [],
    usOnly = false,
    includeSample = true,
  } = filters

  const conditions = []
  const params = {}

  if (!includeSample) {
    conditions.push('is_sample = 0 AND is_test_data = 0')
  }

  if (usOnly) {
    conditions.push('is_us_based = 1')
  }

  const trimmedQuery = q.trim().toLowerCase()
  if (trimmedQuery) {
    conditions.push(
      '(LOWER(name) LIKE @q OR LOWER(role) LIKE @q OR LOWER(company) LIKE @q OR LOWER(email) LIKE @q OR LOWER(location) LIKE @q OR LOWER(keywords) LIKE @q)',
    )
    params.q = `%${trimmedQuery}%`
  }

  const keywordList = [
    ...(keyword ? [keyword] : []),
    ...(Array.isArray(keywords) ? keywords : []),
  ]
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)

  if (keywordList.length > 0) {
    const keywordClauses = keywordList.map((kw, index) => {
      const key = `kw_${index}`
      params[key] = `%${kw}%`
      return `(LOWER(keywords) LIKE @${key} OR LOWER(role) LIKE @${key})`
    })
    conditions.push(`(${keywordClauses.join(' OR ')})`)
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

  const rows = db
    .prepare(`SELECT * FROM recruiters ${whereClause} ORDER BY id DESC`)
    .all(params)

  return rows.map(formatRecruiter)
}

export function getRecruiterById(db, id) {
  const row = db.prepare('SELECT * FROM recruiters WHERE id = ?').get(id)
  return row ? formatRecruiter(row) : null
}

export function createRecruiter(db, payload) {
  const isSample = Boolean(payload.isSample)
  const isTestData =
    Boolean(payload.isTestData) ||
    detectTestDataMarker([payload.name, payload.role, payload.company])

  const outreach = classifyOutreachStatus({
    isSample,
    isTestData,
    email: payload.email,
  })

  let status = (payload.status || 'New').trim()
  if (isTestData) {
    status = 'Test Data'
  } else if (!isSample && !outreach.emailDeliverable && status === 'New') {
    status = 'Non-Deliverable'
  }

  const stmt = db.prepare(`
    INSERT INTO recruiters (
      name, role, company, email, location, is_us_based, keywords,
      status, is_sample, is_test_data, email_deliverable,
      outreach_blocked, outreach_block_reason
    ) VALUES (
      @name, @role, @company, @email, @location, @is_us_based, @keywords,
      @status, @is_sample, @is_test_data, @email_deliverable,
      @outreach_blocked, @outreach_block_reason
    )
  `)

  const result = stmt.run({
    name: payload.name.trim(),
    role: payload.role.trim(),
    company: payload.company.trim(),
    email: payload.email.trim().toLowerCase(),
    location: payload.location.trim(),
    is_us_based: payload.isUsBased === false ? 0 : 1,
    keywords: JSON.stringify(payload.keywords || []),
    status,
    is_sample: isSample ? 1 : 0,
    is_test_data: isTestData ? 1 : 0,
    email_deliverable: outreach.emailDeliverable ? 1 : 0,
    outreach_blocked: outreach.outreachBlocked ? 1 : 0,
    outreach_block_reason: outreach.outreachBlockReason,
  })

  return getRecruiterById(db, Number(result.lastInsertRowid))
}

export function deleteRecruiter(db, id) {
  const result = db.prepare('DELETE FROM recruiters WHERE id = ?').run(id)
  return result.changes > 0
}
