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
import type { EditRecurrence } from './recurrence-mutations.js'

const source = (): Task => ({
  id: 'source', projectId: 'default', title: 'Routine', description: 'Template',
  date: '2024-01-01', status: 'active', notes: 'Source notes', sortOrder: 7,
  createdAt: 1, updatedAt: 2,
})
function appFor(store: DbStore): express.Express {
  const app = express()
  app.use(express.json())
  app.use('/api', createRouter(store))
  app.use(errorHandler)
  return app
}

describe('scoped recurrence mutations', () => {
  let store: DbStore
  let app: express.Express
  beforeEach(() => { store = new DbStore({ dbPath: ':memory:' }); app = appFor(store) })
  afterEach(() => { store.getUnderlyingClient().close() })
  function seed(target = store): Task[] {
    target.addTask(source())
    target.enableRecurrence('source', { rule: { kind: 'daily' }, localEnableDate: '2024-01-01' })
    return target.getTasksInRange({ start: '2024-01-01', end: '2024-01-07' })
  }
  function on(date: string, target = store): Task {
    const task = target.getTasks().find(item => item.date === date)
    if (!task) throw new Error(`Missing fixture date ${date}`)
    return task
  }
  const edit = (id: string, payload: object) => request(app).put(`/api/tasks/${id}/recurrence`).send(payload)

  it('edits only occurrence content/lifecycle/notes without changing future templates', async () => {
    const rows = seed()
    const anchor = on('2024-01-03')
    const result = await edit(anchor.id, { scope: 'occurrence', changes: { title: 'Individual', description: 'Local', projectId: '', status: 'completed', notes: 'Private' } })
    expect(result.status).toBe(200)
    expect(result.body.task).toMatchObject({ id: anchor.id, title: 'Individual', status: 'completed', notes: 'Private', date: anchor.date })
    expect(result.body.invalidation).toEqual({ seriesId: anchor.recurrence!.seriesId, from: anchor.date, through: anchor.date })
    expect(result.body.taskCounts.totalTaskCount).toBe(7)
    expect(result.body.taskCounts.projectTaskCounts.default).toBe(6)
    expect(store.getTasks().filter(task => task.id !== anchor.id)).toEqual(rows.filter(task => task.id !== anchor.id))
    expect(store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' }).every(task => task.title === 'Routine')).toBe(true)
  })

  it('updates future full content including anchor/overrides while preserving identities, lifecycle, notes and order', async () => {
    seed()
    const anchor = on('2024-01-03')
    const statuses = ['active', 'completed', 'skipped', 'cancelled'] as const
    for (const [index, status] of statuses.entries()) {
      const row = on(`2024-01-0${index + 4}`)
      store.updateTask(row.id, { title: 'Override', description: 'Override description', projectId: '', status, notes: `Notes ${status}`, sortOrder: 23 + index })
    }
    const before = store.getTasks()
    const result = await edit(anchor.id, { scope: 'future', changes: { title: 'New', description: 'New description', projectId: 'default', status: 'completed', notes: 'Anchor only' } })
    expect(result.status).toBe(200)
    expect(result.body.invalidation).toEqual({ seriesId: anchor.recurrence!.seriesId, from: anchor.date })
    expect(result.body.taskCounts.projectTaskCounts.default).toBe(7)
    for (const old of before) {
      const current = on(old.date)
      if (old.date < anchor.date) expect(current).toEqual(old)
      else {
        expect(current).toMatchObject({ id: old.id, date: old.date, title: 'New', description: 'New description', projectId: 'default', sortOrder: old.sortOrder, createdAt: old.createdAt })
        expect(current.status).toBe(old.id === anchor.id ? 'completed' : old.status)
        expect(current.notes).toBe(old.id === anchor.id ? 'Anchor only' : old.notes)
      }
    }
    expect(store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' }).every(task => task.title === 'New' && task.status === 'active' && task.notes === '')).toBe(true)
  })

  it('keeps lifecycle-only future edits local without overwriting content templates', async () => {
    seed()
    const anchor = on('2024-01-03')
    store.updateTask(anchor.id, { title: 'Anchor override' })
    expect((await edit(anchor.id, { scope: 'future', changes: { status: 'completed', notes: 'Only me' } })).status).toBe(200)
    expect(on('2024-01-04')).toMatchObject({ title: 'Routine', status: 'active', notes: '' })
    expect(store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' })[0]?.title).toBe('Routine')
  })

  it('changes schedule strictly after a past anchor, keeps matches/earlier content and generates newly matching dates lazily', async () => {
    seed()
    const anchor = on('2024-01-03') // Wednesday; new schedule is Friday.
    const earlier = store.getTasks().filter(task => task.date < anchor.date)
    const match = on('2024-01-05')
    store.updateTask(match.id, { status: 'skipped', notes: 'Keep notes', sortOrder: 42, title: 'Override' })
    store.deleteTask(on('2024-01-06').id)
    const result = await edit(anchor.id, { scope: 'future', changes: { title: 'Friday routine' }, rule: { kind: 'weekly', weekday: 5 } })
    expect(result.status).toBe(200)
    expect(store.getTasks().filter(task => task.date < anchor.date)).toEqual(earlier)
    expect(on(anchor.date)).toMatchObject({ id: anchor.id, date: anchor.date, title: 'Friday routine', recurrence: { rule: { kind: 'daily' }, followingRule: { kind: 'weekly', weekday: 5 } } })
    expect(on('2024-01-05')).toMatchObject({ id: match.id, status: 'skipped', notes: 'Keep notes', sortOrder: 42, title: 'Friday routine' })
    expect(store.getTasks().map(task => task.date)).toEqual(['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-05'])
    expect(result.body.taskCounts.totalTaskCount).toBe(4)
    expect(store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' }).map(task => task.date)).toEqual(['2024-01-12'])
    // Replacing the rule again must not resurrect an explicit deletion.
    expect((await edit(anchor.id, { scope: 'future', changes: {}, rule: { kind: 'daily' } })).status).toBe(200)
    expect(store.getTasksInRange({ start: '2024-01-01', end: '2024-01-07' }).map(task => task.date)).toEqual(['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-07'])
  })

  it('preserves earlier intervals and later schedules on a content-only edit, including repeated edits', async () => {
    seed()
    const early = on('2024-01-03')
    const late = on('2024-01-05')
    expect((await edit(late.id, { scope: 'future', changes: { title: 'Late' }, rule: { kind: 'weekly', weekday: 0 } })).status).toBe(200)
    for (let retry = 0; retry < 2; retry++) {
      expect((await edit(early.id, { scope: 'future', changes: { title: 'All future' } })).status).toBe(200)
    }
    expect(on('2024-01-02').title).toBe('Routine')
    expect(on('2024-01-04').recurrence?.rule).toEqual({ kind: 'daily' })
    expect(on('2024-01-07').recurrence?.rule).toEqual({ kind: 'weekly', weekday: 0 })
    expect(store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' }).map(task => [task.date, task.title])).toEqual([['2024-01-14', 'All future']])
  })

  it('does not backfill before the effective boundary when editing an older source', async () => {
    store.addTask(source())
    store.enableRecurrence('source', { rule: { kind: 'daily' }, localEnableDate: '2024-01-10' })
    expect((await edit('source', { scope: 'future', changes: { title: 'Changed' }, rule: { kind: 'weekdays' } })).status).toBe(200)
    expect(store.getTasksInRange({ start: '2024-01-01', end: '2024-01-07' }).map(task => task.id)).toEqual(['source'])
    expect(store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' }).map(task => task.date)).toEqual(['2024-01-10', '2024-01-11', '2024-01-12'])
    expect(on('2024-01-10').title).toBe('Changed')
  })

  it.each(['occurrence', 'future'] as const)('deletes %s with durable boundaries and authoritative counts', async scope => {
    seed()
    const anchor = on('2024-01-03')
    for (const [index, status] of (['completed', 'skipped', 'cancelled'] as const).entries()) store.updateTask(on(`2024-01-0${index + 4}`).id, { status, title: 'Override' })
    const before = store.getTasks()
    const result = await request(app).delete(`/api/tasks/${anchor.id}/recurrence`).send({ scope })
    expect(result.status).toBe(200)
    expect(result.body.task).toBeNull()
    expect(result.body.taskCounts.totalTaskCount).toBe(scope === 'future' ? 2 : 6)
    const expected = before.filter(task => scope === 'future' ? task.date < anchor.date : task.id !== anchor.id)
    expect(store.getTasks()).toEqual(expected)
    store.getTasksInRange({ start: '2024-01-01', end: '2024-01-07' })
    expect(store.getTasks()).toEqual(expected)
    expect(store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' })).toHaveLength(scope === 'future' ? 0 : 7)
    // Retrying a delete of the removed identity is a safe 404, never resurrection.
    expect((await request(app).delete(`/api/tasks/${anchor.id}/recurrence`).send({ scope })).status).toBe(404)
  })

  it('stops after an anchor, preserves it byte-for-byte, removes all later statuses and retries safely', async () => {
    seed()
    const anchor = on('2024-01-03')
    for (const [index, status] of (['completed', 'skipped', 'cancelled'] as const).entries()) store.updateTask(on(`2024-01-0${index + 4}`).id, { status })
    const expected = store.getTasks().filter(task => task.date <= anchor.date)
    for (let retry = 0; retry < 2; retry++) {
      const result = await request(app).post(`/api/tasks/${anchor.id}/recurrence/stop`).send({})
      expect(result.status).toBe(200)
      expect(result.body.task).toEqual(anchor)
      expect(result.body.taskCounts.totalTaskCount).toBe(3)
      expect(result.body.invalidation).toEqual({ seriesId: anchor.recurrence!.seriesId, from: '2024-01-04' })
      expect(store.getTasks()).toEqual(expected)
    }
    expect(store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' })).toEqual([])
    // Future edits cannot silently reopen a stopped series.
    expect((await edit('source', { scope: 'future', changes: { title: 'Still stopped' }, rule: { kind: 'daily' } })).status).toBe(200)
    expect(store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' })).toEqual([])
  })

  it('rejects domain and HTTP recurring date changes before placement, allows same-day order and one-off moves', async () => {
    seed()
    const before = store.getTasks()
    expect(() => store.updateTask('source', { date: '2024-01-02', sortOrder: 99 })).toThrow('Recurring occurrences cannot change date')
    expect(store.getTasks()).toEqual(before)
    expect((await request(app).put('/api/tasks/source').send({ date: '2024-01-02' })).status).toBe(409)
    expect((await request(app).put('/api/tasks/source').send({ date: '2024-01-01', sortOrder: 99 })).status).toBe(200)
    expect(on('2024-01-01').sortOrder).toBe(99)
    store.addTask({ ...source(), id: 'one-off' })
    expect((await request(app).put('/api/tasks/one-off').send({ date: '2024-02-01' })).status).toBe(200)
    expect(store.getTasks().find(task => task.id === 'one-off')?.date).toBe('2024-02-01')
  })

  it.each([
    { scope: 'occurrence', changes: {}, rule: { kind: 'daily' } },
    { scope: 'future', changes: {}, rule: { kind: 'monthly', day: 32 } },
    { scope: 'future', changes: { date: '2024-01-04' } },
    { scope: 'future', changes: { seriesId: 'forged' } },
    { scope: 'future', changes: { scheduledDate: '2024-01-04' } },
    { scope: 'future', changes: { recurrence: {} } },
    { scope: 'future', changes: { title: '' } },
    { scope: 'other', changes: {} },
  ])('validates scoped payload %j at domain and HTTP boundaries', async payload => {
    seed()
    const before = store.getTasks()
    expect((await edit('source', payload)).status).toBe(400)
    expect(() => store.editRecurrence('source', payload as EditRecurrence)).toThrow()
    expect(store.getTasks()).toEqual(before)
  })

  it('returns 404/409 for missing/nonrecurring anchors and validates destructive payloads', async () => {
    store.addTask(source())
    for (const id of ['missing', 'source']) {
      const status = id === 'missing' ? 404 : 409
      expect((await edit(id, { scope: 'future', changes: {} })).status).toBe(status)
      expect((await request(app).delete(`/api/tasks/${id}/recurrence`).send({ scope: 'future' })).status).toBe(status)
      expect((await request(app).post(`/api/tasks/${id}/recurrence/stop`).send({})).status).toBe(status)
    }
    seedAfterRemoval()
    expect((await request(app).delete('/api/tasks/source/recurrence').send({ scope: 'other' })).status).toBe(400)
    expect((await request(app).post('/api/tasks/source/recurrence/stop').send({ date: '2024-01-04' })).status).toBe(400)
    function seedAfterRemoval(): void { store.deleteTask('source'); seed() }
  })

  it.each(['edit', 'delete', 'stop'] as const)('rolls back all changes when %s fails and allows a clean retry', async operation => {
    seed()
    const anchor = on('2024-01-03')
    const before = store.getTasks()
    const intervals = store.getUnderlyingClient().prepare('SELECT * FROM recurrence_intervals').all()
    const triggerEvent = operation === 'edit' ? 'UPDATE' : 'DELETE'
    store.getUnderlyingClient().exec(`CREATE TRIGGER fail_scoped BEFORE ${triggerEvent} ON tasks WHEN OLD.date = '2024-01-05' BEGIN SELECT RAISE(ABORT, 'scoped rollback'); END`)
    const apply = () => operation === 'edit'
      ? edit(anchor.id, { scope: 'future', changes: { title: 'New' } })
      : operation === 'delete'
        ? request(app).delete(`/api/tasks/${anchor.id}/recurrence`).send({ scope: 'future' })
        : request(app).post(`/api/tasks/${anchor.id}/recurrence/stop`).send({})
    expect((await apply()).status).toBe(500)
    expect(store.getTasks()).toEqual(before)
    expect(store.getUnderlyingClient().prepare('SELECT * FROM recurrence_intervals').all()).toEqual(intervals)
    expect(store.getUnderlyingClient().prepare('SELECT ends_on FROM recurrence_series').all()).toEqual([{ ends_on: null }])
    store.getUnderlyingClient().exec('DROP TRIGGER fail_scoped')
    expect((await apply()).status).toBe(200)
  })

  it('persists changeovers, tombstones and stopping through reopen and separate connections', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'planner-scoped-'))
    const path = join(directory, 'fixture.db')
    const first = new DbStore({ dbPath: path })
    try {
      seed(first)
      first.deleteTask(on('2024-01-04', first).id)
      const fixture = appFor(first)
      const anchor = on('2024-01-03', first)
      expect((await request(fixture).put(`/api/tasks/${anchor.id}/recurrence`).send({ scope: 'future', changes: { title: 'Persisted' }, rule: { kind: 'weekdays' } })).status).toBe(200)
      first.getUnderlyingClient().close()
      const reopened = new DbStore({ dbPath: path })
      const other = new DbStore({ dbPath: path })
      try {
        expect(reopened.getTasksInRange({ start: '2024-01-01', end: '2024-01-07' }).map(task => task.date)).toEqual(['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-05'])
        const stop = await request(appFor(other)).post(`/api/tasks/${anchor.id}/recurrence/stop`).send({})
        expect(stop.status).toBe(200)
        expect(reopened.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' })).toEqual([])
        expect(reopened.getTasks().map(task => task.date)).toEqual(['2024-01-01', '2024-01-02', '2024-01-03'])
      } finally { reopened.getUnderlyingClient().close(); other.getUnderlyingClient().close() }
    } finally { if (first.getUnderlyingClient().open) first.getUnderlyingClient().close(); rmSync(directory, { recursive: true, force: true }) }
  })

  it('returns conversion invalidation/counts without requiring full history', async () => {
    store.addTask(source())
    const converted = await request(app).post('/api/tasks/source/recurrence').send({ rule: { kind: 'daily' }, localEnableDate: '2024-01-01' })
    expect(converted.status).toBe(200)
    expect(converted.body.id).toBe('source') // Existing conversion wire shape remains compatible.
    expect(converted.body.invalidation).toEqual({ seriesId: converted.body.recurrence.seriesId, from: '2024-01-01' })
    expect(converted.body.taskCounts.totalTaskCount).toBe(1)
  })
})
