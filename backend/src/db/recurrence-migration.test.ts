import { describe, expect, it } from 'vitest'
import { openDb } from './client.js'
import { runMigrations } from './migrate.js'

describe('recurrence migration', () => {
  it('preserves legacy task data and adds constrained durable recurrence storage idempotently', () => {
    const db = openDb(':memory:')
    try {
      db.$client.exec(`
        CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, created_at NUMERIC);
        INSERT INTO __drizzle_migrations VALUES (3, 'legacy', 1796405212285);
        CREATE TABLE tasks (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL, title TEXT NOT NULL,
          description TEXT NOT NULL, date TEXT NOT NULL, status TEXT NOT NULL, notes TEXT NOT NULL,
          created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, sort_order REAL NOT NULL DEFAULT 0);
        INSERT INTO tasks VALUES ('kept', 'p', 'Title', 'Body', '2024-02-29', 'skipped', 'Progress', 1, 2, 4.5);
      `)
      runMigrations(db)
      const rows = db.$client.prepare('SELECT * FROM tasks').all()
      expect(rows).toEqual([{ id: 'kept', project_id: 'p', title: 'Title', description: 'Body', date: '2024-02-29', status: 'skipped', notes: 'Progress', created_at: 1, updated_at: 2, sort_order: 4.5, series_id: null, scheduled_date: null }])
      const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
      expect(tables.map(row => row.name)).toEqual(expect.arrayContaining(['recurrence_series', 'recurrence_intervals', 'recurrence_exceptions']))
      const indexes = db.$client.pragma('index_list(tasks)') as { name: string; unique: number }[]
      expect(indexes).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'tasks_series_scheduled_idx', unique: 1 })]))
      runMigrations(db)
      expect(db.$client.prepare('SELECT * FROM tasks').all()).toEqual(rows)
    } finally { db.$client.close() }
  })
})
