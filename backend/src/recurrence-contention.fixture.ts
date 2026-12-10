import { DbStore, store as singleton } from './db/store.js'

const dbPath = process.argv[2]
if (!dbPath || !process.send) throw new Error('Requires an isolated database and IPC')
process.send({ type: 'loaded' })
const store = new DbStore({ dbPath })
process.on('message', (message: unknown) => {
  if (message !== 'generate') return
  const sqlite = store.getUnderlyingClient()
  sqlite.pragma('busy_timeout = 0')
  let blocked = false
  try {
    sqlite.exec('BEGIN IMMEDIATE')
    sqlite.exec('ROLLBACK')
  } catch (error: unknown) {
    blocked = typeof error === 'object' && error !== null && 'code' in error && error.code === 'SQLITE_BUSY'
  }
  sqlite.pragma('busy_timeout = 5000')
  process.send?.({ type: 'attempting', blocked }, () => {
    try {
      const tasks = store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' })
      process.send?.({ type: 'done', tasks })
    } catch (error: unknown) {
      process.send?.({ type: 'failed', error: error instanceof Error ? error.message : String(error) })
    } finally {
      store.getUnderlyingClient().close()
      singleton.getUnderlyingClient().close()
      process.disconnect?.()
    }
  })
})
process.send({ type: 'ready' })
