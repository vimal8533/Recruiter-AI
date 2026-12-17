import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Opens a SQLite database connection (file-backed or :memory:).
 */
export function createConnection(dbPath) {
  if (dbPath !== ':memory:') {
    const resolved = path.resolve(dbPath)
    fs.mkdirSync(path.dirname(resolved), { recursive: true })
    const db = new Database(resolved)
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    return db
  }

  const db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  return db
}
