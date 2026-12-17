import fs from 'node:fs'
import path from 'node:path'

const lockDir = path.resolve('node_modules/.vite/lock')

if (fs.existsSync(lockDir)) {
  for (const entry of fs.readdirSync(lockDir)) {
    const entryPath = path.join(lockDir, entry)
    if (entry.endsWith('.tmp')) {
      fs.rmSync(entryPath, { force: true })
      continue
    }
    if (!entry.endsWith('.json')) continue

    try {
      const parsed = JSON.parse(fs.readFileSync(entryPath, 'utf8'))
      if (typeof parsed?.pid === 'number' && parsed.pid > 0) {
        try {
          process.kill(parsed.pid, 0)
        } catch (err) {
          if (err && err.code === 'ESRCH') {
            fs.rmSync(entryPath, { force: true })
          }
        }
      }
    } catch {
      fs.rmSync(entryPath, { force: true })
    }
  }
}
