import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import express from 'express'
import request from 'supertest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DbStore } from './db/store.js'
import { createRouter } from './routes.js'
import { errorHandler } from './middleware.js'
import type { Task } from './types.js'

const source = (patch: Partial<Task> = {}): Task => ({
  id: 'source', projectId: 'default', title: 'Routine', description: 'Template',
  date: '2024-01-01', status: 'active', notes: 'Private progress', sortOrder: 7,
  createdAt: 1, updatedAt: 2, ...patch,
})
function appFor(store: DbStore): express.Express {
  const app = express()
  app.use(express.json())
  app.use('/api', createRouter(store))
  app.use(errorHandler)
  return app
}

describe('recurrence persistence and requested-week generation', () => {
  let store: DbStore
  let app: express.Express
  beforeEach(() => { store = new DbStore({ dbPath: ':memory:' }); app = appFor(store) })
  afterEach(() => { store.getUnderlyingClient().close() })
  const enable = (app: express.Express, rule: unknown, localEnableDate = '2024-01-01', id = 'source') =>
    request(app).post(`/api/tasks/${id}/recurrence`).send({ rule, localEnableDate })
  const range = (app: express.Express, start: string, end: string) =>
    request(app).get('/api/tasks').query({ start, end })

  it.each(['active', 'completed', 'skipped', 'cancelled'] as const)('preserves the %s source and prevents historical backfill', async status => {
    const saved = store.addTask(source({ status }))
    const converted = await enable(app, { kind: 'daily' }, '2024-01-10')
    expect(converted.status).toBe(200)
    expect(converted.body).toMatchObject(saved)
    expect(converted.body.recurrence).toMatchObject({ scheduledDate: saved.date, rule: { kind: 'daily' } })
    const earlier = await range(app, '2024-01-01', '2024-01-07')
    expect(earlier.body.tasks).toHaveLength(1)
    const later = await range(app, '2024-01-08', '2024-01-14')
    expect(later.body.tasks.map((task: Task) => task.date)).toEqual(['2024-01-10', '2024-01-11', '2024-01-12', '2024-01-13', '2024-01-14'])
    expect(store.getTasks()).toHaveLength(6)
  })

  it.each([
    [{ kind: 'daily' }, '2024-02-26', '2024-03-03', ['2024-02-26', '2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-02', '2024-03-03']],
    [{ kind: 'weekdays' }, '2024-02-26', '2024-03-03', ['2024-02-26', '2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01']],
    [{ kind: 'weekly', weekday: 0 }, '2024-12-30', '2025-01-05', ['2025-01-05']],
    [{ kind: 'weekly', weekday: 6 }, '2024-12-30', '2025-01-05', ['2025-01-04']],
    [{ kind: 'monthly', day: 31 }, '2024-02-26', '2024-03-03', ['2024-02-29']],
    [{ kind: 'monthly', day: 31 }, '2023-02-26', '2023-03-04', ['2023-02-28']],
    [{ kind: 'monthly', day: 31 }, '2024-03-25', '2024-03-31', ['2024-03-31']],
    [{ kind: 'monthly', day: 30 }, '2024-04-29', '2024-05-05', ['2024-04-30']],
  ])('matches Gregorian date-only rule %j in %s', async (rule, start, end, expected) => {
    store.addTask(source({ date: '2023-01-01' }))
    expect((await enable(app, rule, '2023-01-01')).status).toBe(200)
    const result = await range(app, start, end)
    expect(result.status).toBe(200)
    expect(result.body.tasks.map((task: Task) => task.date)).toEqual(expected)
  })

  it('uses future source date, preserves unfinished work, and appends active empty-note rows with fresh counts', async () => {
    store.addTask(source({ date: '2024-01-10' }))
    store.addTask(source({ id: 'existing', date: '2024-01-11', title: 'Existing' }))
    expect((await enable(app, { kind: 'daily' })).status).toBe(200)
    const result = await range(app, '2024-01-08', '2024-01-14')
    const generated: Task = result.body.tasks.find((task: Task) => task.date === '2024-01-11' && task.id !== 'existing')
    expect(generated).toMatchObject({ title: 'Routine', description: 'Template', projectId: 'default', status: 'active', notes: '' })
    expect(generated.sortOrder).toBeGreaterThan(store.getTasks().find(task => task.id === 'existing')!.sortOrder)
    expect(result.body.tasks).toHaveLength(6)
    expect(result.body.taskCounts.totalTaskCount).toBe(6)
    expect(result.body.taskCounts.projectActiveTaskCounts.default).toBe(6)
    expect(store.getTasks().find(task => task.id === 'source')?.notes).toBe('Private progress')
  })

  it('is idempotent for retries and concurrent HTTP loads and tombstones single deletion', async () => {
    store.addTask(source())
    expect((await enable(app, { kind: 'daily' })).status).toBe(200)
    const results = await Promise.all(Array.from({ length: 5 }, () => range(app, '2024-01-01', '2024-01-07')))
    const first: Task[] = results[0]!.body.tasks
    expect(first).toHaveLength(7)
    for (const result of results) expect(result.body.tasks).toEqual(first)
    const deleted = first.find(task => task.date === '2024-01-03')!
    expect((await request(app).delete(`/api/tasks/${deleted.id}`)).status).toBe(200)
    expect((await range(app, '2024-01-01', '2024-01-07')).body.tasks).toHaveLength(6)
    expect(store.getUnderlyingClient().prepare('SELECT scheduled_date FROM recurrence_exceptions').all()).toEqual([{ scheduled_date: '2024-01-03' }])
  })

  it('detaches every template interval with project deletion and rolls back on failure', async () => {
    store.addTask(source())
    expect((await enable(app, { kind: 'daily' })).status).toBe(200)
    store.getUnderlyingClient().exec(`CREATE TRIGGER fail_detach BEFORE UPDATE ON recurrence_intervals BEGIN SELECT RAISE(ABORT, 'fail detach'); END`)
    expect(() => store.deleteProject('default')).toThrow('fail detach')
    expect(store.getProjects()).toHaveLength(1)
    expect(store.getTasks()[0]?.projectId).toBe('default')
    store.getUnderlyingClient().exec('DROP TRIGGER fail_detach')
    expect(store.deleteProject('default')).toBe(true)
    const result = await range(app, '2024-01-01', '2024-01-07')
    expect(result.body.tasks.every((task: Task) => task.projectId === '')).toBe(true)
  })

  it('applies persisted half-open content/rule intervals and inclusive series end dates', async () => {
    store.addTask(source())
    const conversion = await enable(app, { kind: 'daily' })
    expect(conversion.status).toBe(200)
    const seriesId: string = conversion.body.recurrence.seriesId
    const sqlite = store.getUnderlyingClient()
    sqlite.prepare('UPDATE recurrence_intervals SET ends_before = ? WHERE series_id = ?').run('2024-01-04', seriesId)
    sqlite.prepare('INSERT INTO recurrence_intervals (id, series_id, starts_on, ends_before, rule, title, description, project_id) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)')
      .run('changeover', seriesId, '2024-01-04', JSON.stringify({ kind: 'weekdays' }), 'Changed', 'New template', 'default')
    sqlite.prepare('UPDATE recurrence_series SET ends_on = ? WHERE id = ?').run('2024-01-05', seriesId)
    const result = await range(app, '2024-01-01', '2024-01-07')
    expect(result.body.tasks.map((task: Task) => [task.date, task.title])).toEqual([
      ['2024-01-01', 'Routine'], ['2024-01-02', 'Routine'], ['2024-01-03', 'Routine'],
      ['2024-01-04', 'Changed'], ['2024-01-05', 'Changed'],
    ])
    store.deleteProject('default')
    expect(sqlite.prepare('SELECT project_id FROM recurrence_intervals').all()).toEqual([{ project_id: '' }, { project_id: '' }])
  })

  it('rolls back conversion and range generation on database failure', async () => {
    store.addTask(source())
    const sqlite = store.getUnderlyingClient()
    sqlite.exec(`CREATE TRIGGER fail_conversion BEFORE UPDATE ON tasks BEGIN SELECT RAISE(ABORT, 'conversion rollback'); END`)
    expect((await enable(app, { kind: 'daily' })).status).toBe(500)
    expect(sqlite.prepare('SELECT * FROM recurrence_series').all()).toEqual([])
    sqlite.exec('DROP TRIGGER fail_conversion')
    expect((await enable(app, { kind: 'daily' })).status).toBe(200)
    sqlite.exec(`CREATE TRIGGER fail_generation BEFORE INSERT ON tasks WHEN NEW.date = '2024-01-04' BEGIN SELECT RAISE(ABORT, 'generation rollback'); END`)
    expect((await range(app, '2024-01-01', '2024-01-07')).status).toBe(500)
    expect(store.getTasks()).toHaveLength(1)
    sqlite.exec('DROP TRIGGER fail_generation')
    expect((await range(app, '2024-01-01', '2024-01-07')).body.tasks).toHaveLength(7)
  })

  it('persists unique occurrence identities and deletion exceptions across reopen and separate connections', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'planner-recurrence-'))
    const path = join(directory, 'fixture.db')
    const first = new DbStore({ dbPath: path })
    try {
      first.addTask(source())
      expect((await enable(appFor(first), { kind: 'daily' })).status).toBe(200)
      const initial = await range(appFor(first), '2024-01-01', '2024-01-07')
      const deleted: Task = initial.body.tasks.find((task: Task) => task.date === '2024-01-04')
      first.deleteTask(deleted.id)
      first.getUnderlyingClient().close()
      const reopened = new DbStore({ dbPath: path })
      const other = new DbStore({ dbPath: path })
      try {
        const results = await Promise.all([range(appFor(reopened), '2024-01-01', '2024-01-07'), range(appFor(other), '2024-01-01', '2024-01-07')])
        expect(results[0]!.body.tasks).toHaveLength(6)
        expect(results[1]!.body.tasks).toEqual(results[0]!.body.tasks)
        const existing: Task = results[0]!.body.tasks[0]
        expect(() => reopened.getUnderlyingClient().prepare('INSERT INTO tasks SELECT ?, project_id, title, description, date, status, notes, created_at, updated_at, sort_order, series_id, scheduled_date FROM tasks WHERE id = ?').run('duplicate', existing.id)).toThrow()
      } finally { reopened.getUnderlyingClient().close(); other.getUnderlyingClient().close() }
    } finally { if (first.getUnderlyingClient().open) first.getUnderlyingClient().close(); rmSync(directory, { recursive: true, force: true }) }
  })

  it.each([
    { rule: { kind: 'yearly' }, localEnableDate: '2024-01-01' },
    { rule: { kind: 'weekly', weekday: 7 }, localEnableDate: '2024-01-01' },
    { rule: { kind: 'monthly', day: 0 }, localEnableDate: '2024-01-01' },
    { rule: { kind: 'monthly', day: 32 }, localEnableDate: '2024-01-01' },
    { rule: { kind: 'daily', weekday: 1 }, localEnableDate: '2024-01-01' },
    { rule: { kind: 'daily' }, localEnableDate: '2024-02-30' },
    { rule: { kind: 'daily' }, localEnableDate: '2024-01-01T00:00:00Z' },
    { rule: { kind: 'daily' } },
  ])('rejects invalid recurrence payload %j', async payload => {
    store.addTask(source())
    expect((await request(app).post('/api/tasks/source/recurrence').send(payload)).status).toBe(400)
    expect(store.getTasks()).toEqual([store.getTasks()[0]])
  })

  it('returns 404 for missing sources and rejects conversion of an existing occurrence', async () => {
    expect((await enable(app, { kind: 'daily' })).status).toBe(404)
    store.addTask(source())
    expect((await enable(app, { kind: 'daily' })).status).toBe(200)
    expect((await enable(app, { kind: 'daily' })).status).toBe(409)
  })

  it.each(['create', 'update'] as const)('ignores structurally assignable forged storage linkage on generic store %s', operation => {
    const forged = { ...source(), seriesId: 'forged', scheduledDate: '2024-01-01' }
    if (operation === 'create') expect(() => store.addTask(forged)).not.toThrow()
    else {
      store.addTask(source())
      const update = { title: 'Safe content', seriesId: 'forged', scheduledDate: '2024-02-01' }
      expect(() => store.updateTask('source', update)).not.toThrow()
    }
    expect(store.getTasks()[0]?.recurrence).toBeUndefined()
  })

  it('never accepts generic forged linkage on create or update', async () => {
    const forged = { recurrence: { seriesId: 'forged', scheduledDate: '2024-01-01', rule: { kind: 'daily' } }, seriesId: 'forged', scheduledDate: '2024-01-01' }
    const created = await request(app).post('/api/tasks').send({ ...source(), ...forged })
    expect(created.status).toBe(201)
    expect(created.body.recurrence).toBeUndefined()
    store.addTask(source())
    const updated = await request(app).put('/api/tasks/source').send(forged)
    expect(updated.status).toBe(200)
    expect(updated.body.recurrence).toBeUndefined()
  })
})
