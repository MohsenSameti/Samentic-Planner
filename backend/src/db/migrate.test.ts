import { describe, expect, it } from 'vitest'
import { openDb } from './client.js'
import { runMigrations } from './migrate.js'
import { tasks } from './schema.js'

describe('task order migration', () => {
  it('backfills existing tasks without changing creation-time and ID order and is safe to rerun', () => {
    const db = openDb(':memory:')
    try {
      db.$client.exec(`
        CREATE TABLE "__drizzle_migrations" (
          id INTEGER PRIMARY KEY,
          hash TEXT NOT NULL,
          created_at NUMERIC
        );
        INSERT INTO "__drizzle_migrations" (id, hash, created_at)
          VALUES (2, 'legacy', 1787192360725);
        CREATE TABLE tasks (
          id TEXT PRIMARY KEY NOT NULL,
          project_id TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          date TEXT NOT NULL,
          status TEXT NOT NULL,
          notes TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO tasks VALUES
          ('z-task', 'p1', 'Z', '', '2024-01-01', 'active', '', 100, 100),
          ('a-task', 'p1', 'A', '', '2024-01-01', 'active', '', 100, 100),
          ('older', 'p1', 'Older', '', '2024-01-01', 'active', '', 50, 50);
      `)

      runMigrations(db)
      const firstRun = db.select().from(tasks).all()
      expect(firstRun.map(task => [task.id, task.sortOrder])).toEqual([
        ['z-task', 100], ['a-task', 100], ['older', 50],
      ])
      expect([...firstRun].sort((left, right) =>
        left.sortOrder - right.sortOrder || left.createdAt - right.createdAt || left.id.localeCompare(right.id),
      ).map(task => task.id)).toEqual(['older', 'a-task', 'z-task'])

      runMigrations(db)
      expect(db.select().from(tasks).all()).toEqual(firstRun)
    } finally {
      db.$client.close()
    }
  })

  it('adds an index for bounded date reads without changing existing task rows', () => {
    const db = openDb(':memory:')
    try {
      db.$client.exec(`
        CREATE TABLE "__drizzle_migrations" (
          id INTEGER PRIMARY KEY,
          hash TEXT NOT NULL,
          created_at NUMERIC
        );
        INSERT INTO "__drizzle_migrations" (id, hash, created_at)
          VALUES (2, 'legacy', 1796322247400);
        CREATE TABLE tasks (
          id TEXT PRIMARY KEY NOT NULL,
          date TEXT NOT NULL
        );
        INSERT INTO tasks VALUES ('kept-task', '2024-02-29');
      `)

      runMigrations(db)

      const rows = db.$client.prepare('SELECT id, date FROM tasks').all()
      const indexes = db.$client.pragma('index_list(tasks)') as { name: string }[]
      expect(rows).toEqual([{ id: 'kept-task', date: '2024-02-29' }])
      expect(indexes.map(index => index.name)).toContain('tasks_date_idx')
    } finally {
      db.$client.close()
    }
  })
})
