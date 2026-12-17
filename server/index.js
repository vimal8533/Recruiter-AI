import { createApp } from './app.js'
import { env } from './config/env.js'
import { initDatabase } from './database/index.js'

const db = initDatabase(env.dbPath)
const app = createApp(db)

const server = app.listen(env.port, () => {
  console.log(
    `[Recruiter AI] Backend server listening on http://localhost:${env.port}`,
  )
})

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `[Recruiter AI] Port ${env.port} is already in use. Stop the conflicting process and retry.`,
    )
    db.close()
    process.exit(1)
  }
  throw error
})

function shutdown() {
  server.close(() => {
    db.close()
    process.exit(0)
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
