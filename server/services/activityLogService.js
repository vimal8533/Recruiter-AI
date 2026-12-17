export function recordActivity(
  db,
  { category, action, message, status = 'info', metadata = {} },
) {
  const result = db
    .prepare(
      `INSERT INTO activity_logs (category, action, message, status, metadata)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(category, action, message, status, JSON.stringify(metadata || {}))

  return getActivityLogById(db, Number(result.lastInsertRowid))
}

export function getActivityLogById(db, id) {
  const row = db.prepare('SELECT * FROM activity_logs WHERE id = ?').get(id)
  if (!row) return null
  return formatActivityLog(row)
}

export function listActivityLogs(db, { limit = 50 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200)
  const rows = db
    .prepare('SELECT * FROM activity_logs ORDER BY id DESC LIMIT ?')
    .all(safeLimit)

  return {
    logs: rows.map(formatActivityLog),
    total: rows.length,
  }
}

function formatActivityLog(row) {
  let parsedMetadata = {}
  try {
    parsedMetadata = JSON.parse(row.metadata || '{}')
  } catch {
    parsedMetadata = {}
  }

  return {
    id: row.id,
    category: row.category,
    action: row.action,
    message: row.message,
    status: row.status,
    metadata: parsedMetadata,
    createdAt: row.created_at,
  }
}
