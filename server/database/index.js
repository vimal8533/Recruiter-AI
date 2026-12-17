import { createConnection } from './connection.js'
import { applySchema } from './schema.js'
import { seedSampleData } from './seed.js'

/**
 * Initializes SQLite connection, creates schema, and seeds clearly labelled sample data.
 */
export function initDatabase(dbPath) {
  const db = createConnection(dbPath)
  applySchema(db)
  seedSampleData(db)
  return db
}
