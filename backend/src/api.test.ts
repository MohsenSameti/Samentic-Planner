/**
 * End-to-end tests for the Express API surface.
 *
 * Each test mounts a fresh `DbStore` (backed by an in-memory
 * SQLite DB) and a fresh Express app wired up with the
 * production middleware stack (CORS, JSON parsing, error
 * handler). `supertest` drives HTTP requests in-process — no
 * real socket, no port binding, no temp file cleanup.
 *
 * The store is shut down in `afterEach` for API symmetry with
 * the pre-refactor test harness.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import express from 'express'
import cors from 'cors'
import request from 'supertest'
import { DbStore } from './db/store.js'
import { createRouter } from './routes.js'
import { errorHandler, notFoundHandler } from './middleware.js'

/**
 * Build a fresh `DbStore` (in-memory) and an Express app wired
 * to it. Caller owns the returned values; `cleanupApp` releases
 * them.
 */
function buildApp(): { app: express.Express; store: DbStore } {
  // `:memory:` gives a fresh DB per test. `DbStore` runs
  // migrations on construction so the schema is in place
  // before the seed runs.
  const store = new DbStore({ dbPath: ':memory:' })

  const app = express()
  app.use(cors())
  app.use(express.json())
  app.use('/api', createRouter(store))
  app.use(notFoundHandler)
  app.use(errorHandler)

  return { app, store }
}

function cleanupApp(store: DbStore): void {
  store.shutdown()
}

describe('API: projects', () => {
  let app: express.Express
  let store: DbStore

  beforeEach(() => {
    ;({ app, store } = buildApp())
  })

  afterEach(() => {
    cleanupApp(store)
  })

  it('GET /api/projects returns the seeded default project', async () => {
    const res = await request(app).get('/api/projects')
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(1)
    expect(res.body[0].name).toBe('General')
  })

  it('POST /api/projects creates a project', async () => {
    const res = await request(app)
      .post('/api/projects')
      .send({ name: 'Work', color: '#E74C3C' })
    expect(res.status).toBe(201)
    expect(res.body.id).toBeTruthy()
    expect(res.body.name).toBe('Work')
    expect(res.body.color).toBe('#E74C3C')
  })

  it('POST /api/projects rejects an invalid color with 400', async () => {
    const res = await request(app)
      .post('/api/projects')
      .send({ name: 'X', color: 'red' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Validation failed')
  })

  it('POST /api/projects rejects an empty name with 400', async () => {
    const res = await request(app)
      .post('/api/projects')
      .send({ name: '', color: '#000' })
    expect(res.status).toBe(400)
  })

  it('PUT /api/projects/:id updates an existing project', async () => {
    const created = await request(app)
      .post('/api/projects')
      .send({ name: 'Old', color: '#000000' })
    const updated = await request(app)
      .put(`/api/projects/${created.body.id}`)
      .send({ name: 'New' })
    expect(updated.status).toBe(200)
    expect(updated.body.name).toBe('New')
    expect(updated.body.color).toBe('#000000')
  })

  it('PUT /api/projects/:id returns 404 for missing id', async () => {
    const res = await request(app)
      .put('/api/projects/missing')
      .send({ name: 'X' })
    expect(res.status).toBe(404)
  })

  it('DELETE /api/projects/:id returns 404 for missing id', async () => {
    const res = await request(app).delete('/api/projects/missing')
    expect(res.status).toBe(404)
  })

  it('DELETE /api/projects/:id removes an existing project', async () => {
    const created = await request(app)
      .post('/api/projects')
      .send({ name: 'Tmp', color: '#FFF' })
    const del = await request(app).delete(`/api/projects/${created.body.id}`)
    expect(del.status).toBe(200)
    expect(del.body.success).toBe(true)
  })
})

describe('API: tasks', () => {
  let app: express.Express
  let store: DbStore

  beforeEach(() => {
    ;({ app, store } = buildApp())
  })

  afterEach(() => {
    cleanupApp(store)
  })

  const validTask = {
    projectId: 'default',
    title: 'Test',
    description: 'Desc',
    date: '2024-01-01',
    status: 'active' as const,
    notes: '',
  }

  it('GET /api/tasks filters an inclusive seven-day range while preserving the unbounded legacy read', async () => {
    const dates = ['2024-02-25', '2024-02-26', '2024-03-03', '2024-03-04']
    const created = await Promise.all(dates.map(date =>
      request(app).post('/api/tasks').send({ ...validTask, date }),
    ))

    const range = await request(app).get('/api/tasks?start=2024-02-26&end=2024-03-03')
    expect(range.status).toBe(200)
    expect(range.body.start).toBe('2024-02-26')
    expect(range.body.end).toBe('2024-03-03')
    expect(range.body.tasks.map((task: { id: string }) => task.id)).toEqual([
      created[1]?.body.id,
      created[2]?.body.id,
    ])

    const legacy = await request(app).get('/api/tasks')
    expect(legacy.body).toHaveLength(4)
  })

  it.each([
    ['/api/tasks?start=2024-02-26', 'missing end'],
    ['/api/tasks?end=2024-03-03', 'missing start'],
    ['/api/tasks?start=2024-02-30&end=2024-03-07', 'impossible ISO date'],
    ['/api/tasks?start=2024-02-26&end=2024-03-04', 'eight-day range'],
    ['/api/tasks?start=2024-02-26&start=2024-02-27&end=2024-03-03', 'repeated parameter'],
    ['/api/tasks?start=2024-02-26&end=2024-03-03&extra=yes', 'unexpected parameter'],
  ])('GET %s rejects a %s task range', async path => {
    const res = await request(app).get(path)
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Validation failed')
  })

  it.each([
    ['not-a-date', '2024-03-03', 'malformed start'],
    ['', '2024-03-03', 'empty start'],
    ['2024-13-01', '2024-03-03', 'out-of-range start month'],
    ['2024-02-26', 'not-a-date', 'malformed end'],
    ['2024-02-26', '', 'empty end'],
    ['2024-02-26', '2024-13-03', 'out-of-range end month'],
    ['9999-12-26', '9999-12-31', 'range beyond the representable upper date'],
  ])('GET /api/tasks rejects a %s start and %s end (%s) as a client error', async (start, end) => {
    const res = await request(app).get(
      `/api/tasks?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`,
    )
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Validation failed')
  })

  it.each([
    ['2024-02-26', '2024-03-03', 'leap-day week'],
    ['2024-12-29', '2025-01-04', 'year boundary'],
    ['9999-12-25', '9999-12-31', 'last representable ISO week'],
  ])('GET /api/tasks accepts %s through %s (%s)', async (start, end) => {
    const res = await request(app).get(`/api/tasks?start=${start}&end=${end}`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ start, end, tasks: [], taskCounts: { projectTaskCounts: { default: 0 }, totalTaskCount: 0, projectActiveTaskCounts: { default: 0 }, totalActiveTaskCount: 0 } })
  })

  it('GET /api/bootstrap returns metadata and counts without task rows', async () => {
    await request(app).post('/api/tasks').send(validTask)
    const res = await request(app).get('/api/bootstrap')
    expect(res.status).toBe(200)
    expect(res.body).not.toHaveProperty('tasks')
    expect(res.body.projects).toHaveLength(1)
    expect(res.body.settings).toEqual({ weekStart: 6, calendar: 'gregorian' })
    expect(res.body.properties).toEqual([])
    expect(res.body.propertyValues).toEqual([])
    expect(res.body.dayNotes).toEqual([])
    expect(res.body.weekNotes).toEqual([])
    expect(res.body.projectTaskCounts).toEqual({ default: 1 })
    expect(res.body.totalTaskCount).toBe(1)
  })

  it('GET /api/task-counts reports authoritative counts after create, move, and delete', async () => {
    const otherProject = await request(app).post('/api/projects').send({ name: 'Other', color: '#FFF' })
    const created = await request(app).post('/api/tasks').send(validTask)
    const initial = await request(app).get('/api/task-counts')
    expect(initial.body).toEqual({ projectTaskCounts: { default: 1, [otherProject.body.id as string]: 0 }, totalTaskCount: 1, projectActiveTaskCounts: { default: 1, [otherProject.body.id as string]: 0 }, totalActiveTaskCount: 1 })

    await request(app).put(`/api/tasks/${created.body.id}`).send({ projectId: otherProject.body.id })
    const moved = await request(app).get('/api/task-counts')
    expect(moved.body.projectTaskCounts).toEqual({ default: 0, [otherProject.body.id as string]: 1 })
    expect(moved.body.totalTaskCount).toBe(1)

    await request(app).delete(`/api/tasks/${created.body.id}`)
    const deleted = await request(app).get('/api/task-counts')
    expect(deleted.body.projectTaskCounts).toEqual({ default: 0, [otherProject.body.id as string]: 0 })
    expect(deleted.body.totalTaskCount).toBe(0)
  })

  it('serves global non-cancelled badge counts including completed/skipped and off-range dates', async () => {
    for (const status of ['active', 'completed', 'skipped', 'cancelled']) {
      await request(app).post('/api/tasks').send({ ...validTask, title: status, status, date: '2030-01-01' })
    }
    for (const endpoint of ['/api/bootstrap', '/api/task-counts']) {
      const response = await request(app).get(endpoint)
      expect(response.status).toBe(200)
      expect(response.body).toMatchObject({
        projectTaskCounts: { default: 4 }, totalTaskCount: 4,
        projectActiveTaskCounts: { default: 3 }, totalActiveTaskCount: 3,
      })
    }
  })

  it('keeps GET /api/state as a full-history compatibility endpoint', async () => {
    await request(app).post('/api/tasks').send(validTask)
    const res = await request(app).get('/api/state')
    expect(res.status).toBe(200)
    expect(res.body.tasks).toHaveLength(1)
  })

  it('assigns server-owned order to active task creation and returns it in tasks and state', async () => {
    const first = await request(app).post('/api/tasks').send(validTask)
    const second = await request(app).post('/api/tasks').send({
      ...validTask, projectId: 'another-project', title: 'Second',
    })
    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
    expect(first.body.sortOrder).toEqual(expect.any(Number))
    expect(second.body.sortOrder).toBeGreaterThan(first.body.sortOrder as number)

    const tasks = await request(app).get('/api/tasks')
    const state = await request(app).get('/api/state')
    expect(tasks.body.find((task: { id: string }) => task.id === second.body.id).sortOrder)
      .toBe(second.body.sortOrder)
    expect(state.body.tasks.find((task: { id: string }) => task.id === first.body.id).sortOrder)
      .toBe(first.body.sortOrder)
  })

  it('appends active date moves and reactivations across all target-day projects', async () => {
    const targetOne = await request(app).post('/api/tasks').send({ ...validTask, title: 'Target one' })
    const targetTwo = await request(app).post('/api/tasks').send({
      ...validTask, projectId: 'other-project', title: 'Target two',
    })
    const source = await request(app).post('/api/tasks').send({
      ...validTask, title: 'Moved', date: '2024-01-02',
    })
    const move = await request(app).put(`/api/tasks/${source.body.id}`).send({ date: validTask.date })
    expect(move.status).toBe(200)
    expect(move.body.sortOrder).toBeGreaterThan(targetTwo.body.sortOrder as number)

    const completed = await request(app).put(`/api/tasks/${targetOne.body.id}`).send({ status: 'completed' })
    expect(completed.status).toBe(200)
    const reactivated = await request(app).put(`/api/tasks/${targetOne.body.id}`).send({ status: 'active' })
    expect(reactivated.status).toBe(200)
    expect(reactivated.body.sortOrder).toBeGreaterThan(move.body.sortOrder as number)

    const skipped = await request(app).post('/api/tasks').send({
      ...validTask, title: 'Skipped source', date: '2024-01-03', status: 'skipped',
    })
    const combined = await request(app).put(`/api/tasks/${skipped.body.id}`).send({
      date: validTask.date, status: 'active',
    })
    expect(combined.status).toBe(200)
    expect(combined.body.sortOrder).toBeGreaterThan(reactivated.body.sortOrder as number)
  })

  it('preserves an active task order on unrelated edits and accepts fractional order updates', async () => {
    const created = await request(app).post('/api/tasks').send(validTask)
    const assigned = created.body.sortOrder as number
    const edited = await request(app).put(`/api/tasks/${created.body.id}`).send({ title: 'Edited' })
    expect(edited.body.sortOrder).toBe(assigned)
    const reordered = await request(app).put(`/api/tasks/${created.body.id}`).send({ sortOrder: 4.5 })
    expect(reordered.status).toBe(200)
    expect(reordered.body.sortOrder).toBe(4.5)
    expect(store.getTasks().find(task => task.id === created.body.id)?.sortOrder).toBe(4.5)
    const reloaded = await request(app).get('/api/tasks')
    expect(reloaded.body.find((task: { id: string; sortOrder: number }) => task.id === created.body.id).sortOrder)
      .toBe(4.5)
  })

  it('rejects non-numeric task order updates', async () => {
    const created = await request(app).post('/api/tasks').send(validTask)
    const result = await request(app).put(`/api/tasks/${created.body.id}`).send({ sortOrder: 'Infinity' })
    expect(result.status).toBe(400)
  })

  it('keeps non-active task status and order when its date changes', async () => {
    const created = await request(app).post('/api/tasks').send({ ...validTask, status: 'completed' })
    const moved = await request(app).put(`/api/tasks/${created.body.id}`).send({ date: '2024-01-02' })
    expect(moved.status).toBe(200)
    expect(moved.body.status).toBe('completed')
    expect(Number.isFinite(created.body.sortOrder)).toBe(true)
    expect(moved.body.sortOrder).toBe(created.body.sortOrder)
  })

  it('POST /api/tasks creates a task', async () => {
    const res = await request(app).post('/api/tasks').send(validTask)
    expect(res.status).toBe(201)
    expect(res.body.title).toBe('Test')
    expect(res.body.id).toBeTruthy()
  })

  it.each([
    ['skipped', 'Skip reason'],
    ['cancelled', 'Cancellation reason'],
  ] as const)('appends a %s reason to the latest persisted notes and safely retries', async (status, label) => {
    const created = await request(app).post('/api/tasks').send({ ...validTask, notes: 'Original' })
    const id = created.body.id as string
    const notes = '  Original\nNew progress\n '
    await request(app).put(`/api/tasks/${id}`).send({ notes })
    const change = () => request(app).put(`/api/tasks/${id}/status`).send({ status, reason: 'Blocked' })
    const result = await change()
    expect(result.status).toBe(200)
    expect(result.body.status).toBe(status)
    expect(result.body.notes).toBe(`${notes}\n${label}: Blocked`)
    const retry = await change()
    expect(retry.status).toBe(200)
    expect(retry.body.notes).toBe(result.body.notes)
    expect(store.getTasks().find(task => task.id === id)?.notes).toBe(result.body.notes)
  })

  it.each(['', '   '])('changes status with an empty reason without changing notes', async reason => {
    const notes = '  Progress\n\n'
    const created = await request(app).post('/api/tasks').send({ ...validTask, notes })
    expect(created.body.notes).toBe(notes)
    const result = await request(app).put(`/api/tasks/${created.body.id}/status`).send({ status: 'skipped', reason })
    expect(result.status).toBe(200)
    expect(result.body.notes).toBe(notes)
    expect(result.body.status).toBe('skipped')
  })

  it('uses no leading newline for the first reason and accepts custom multiline text', async () => {
    const created = await request(app).post('/api/tasks').send(validTask)
    expect(created.body.notes).toBe('')
    const result = await request(app).put(`/api/tasks/${created.body.id}/status`)
      .send({ status: 'cancelled', reason: 'Custom\ncontext' })
    expect(result.status).toBe(200)
    expect(result.body.notes).toBe('Cancellation reason: Custom\ncontext')
  })

  it.each([
    ['cancelled', 'skipped'], ['skipped', 'cancelled'],
  ] as const)('rejects %s to %s without changing notes', async (from, status) => {
    const created = await request(app).post('/api/tasks').send({ ...validTask, status: from, notes: 'Keep' })
    const result = await request(app).put(`/api/tasks/${created.body.id}/status`).send({ status, reason: 'Duplicate' })
    expect(result.status).toBe(409)
    expect(store.getTasks()[0]).toMatchObject({ status: from, notes: 'Keep' })
  })

  it('rejects a competing transition with a different reason instead of claiming it was saved', async () => {
    const created = await request(app).post('/api/tasks').send({ ...validTask, status: 'skipped', notes: 'Skip reason: Other reason' })
    const result = await request(app).put(`/api/tasks/${created.body.id}/status`)
      .send({ status: 'skipped', reason: 'My unsaved reason' })
    expect(result.status).toBe(409)
    expect(store.getTasks()[0]?.notes).toBe('Skip reason: Other reason')
  })

  it.each([
    ['skipped', 'Skip reason'],
    ['cancelled', 'Cancellation reason'],
  ] as const)('rejects %s retries whose reason is only a suffix of another saved reason', async (status, label) => {
    for (const reason of [
      `Ask the reviewer to enter ${label}: Blocked`,
      `Ask the reviewer to enter\n${label}: Blocked`,
    ]) {
      const created = await request(app).post('/api/tasks').send({ ...validTask, notes: 'Existing progress\n ' })
      const endpoint = `/api/tasks/${created.body.id}/status`
      const applied = await request(app).put(endpoint).send({ status, reason })
      expect(applied.status).toBe(200)
      expect(applied.body.notes).toBe(`Existing progress\n \n${label}: ${reason}`)

      const collision = await request(app).put(endpoint).send({ status, reason: 'Blocked' })
      expect(collision.status).toBe(409)
      expect(store.getTasks().find(task => task.id === created.body.id)).toEqual(applied.body)

      // Embedded labels must not prevent a genuine retry of the full reason.
      const retry = await request(app).put(endpoint).send({ status, reason })
      expect(retry.status).toBe(200)
      expect(retry.body).toEqual(applied.body)
    }
  })

  it.each([
    ['skipped', 'Skip reason'],
    ['cancelled', 'Cancellation reason'],
  ] as const)('does not infer a %s retry from saved notes without evidence of the applied request', async (status, label) => {
    const created = await request(app).post('/api/tasks').send({
      ...validTask, status, notes: `${label}: Blocked`,
    })
    const result = await request(app).put(`/api/tasks/${created.body.id}/status`)
      .send({ status, reason: 'Blocked' })
    expect(result.status).toBe(409)
    expect(store.getTasks()[0]).toEqual(created.body)
  })

  it.each(['skipped', 'cancelled'] as const)('invalidates a %s retry after a subsequent task write', async status => {
    const created = await request(app).post('/api/tasks').send(validTask)
    const endpoint = `/api/tasks/${created.body.id}`
    const applied = await request(app).put(`${endpoint}/status`).send({ status, reason: 'Blocked' })
    expect(applied.status).toBe(200)
    const edited = await request(app).put(endpoint).send({ title: 'Edited later' })
    expect(edited.status).toBe(200)
    const retry = await request(app).put(`${endpoint}/status`).send({ status, reason: 'Blocked' })
    expect(retry.status).toBe(409)
    expect(store.getTasks()[0]).toEqual(edited.body)
  })

  it('validates reason requests and returns 404 for a missing task', async () => {
    for (const body of [{ status: 'completed', reason: '' }, { status: 'skipped', reason: 42 }]) {
      const result = await request(app).put('/api/tasks/missing/status').send(body)
      expect(result.status).toBe(400)
    }
    const result = await request(app).put('/api/tasks/missing/status').send({ status: 'skipped', reason: '' })
    expect(result.status).toBe(404)
  })

  it('POST /api/tasks rejects an invalid status', async () => {
    const res = await request(app)
      .post('/api/tasks')
      .send({ ...validTask, status: 'invalid' })
    expect(res.status).toBe(400)
  })

  it('POST /api/tasks rejects a non-ISO date', async () => {
    const res = await request(app)
      .post('/api/tasks')
      .send({ ...validTask, date: '01-01-2024' })
    expect(res.status).toBe(400)
  })

  it('PUT /api/tasks/:id updates a task', async () => {
    const created = await request(app).post('/api/tasks').send(validTask)
    const updated = await request(app)
      .put(`/api/tasks/${created.body.id}`)
      .send({ status: 'completed' })
    expect(updated.status).toBe(200)
    expect(updated.body.status).toBe('completed')
  })

  it('PUT /api/tasks/:id returns 404 for missing id', async () => {
    const res = await request(app)
      .put('/api/tasks/missing')
      .send({ status: 'completed' })
    expect(res.status).toBe(404)
  })

  it('DELETE /api/tasks/:id removes a task', async () => {
    const created = await request(app).post('/api/tasks').send(validTask)
    const del = await request(app).delete(`/api/tasks/${created.body.id}`)
    expect(del.status).toBe(200)
    const list = await request(app).get('/api/tasks')
    expect(list.body).toHaveLength(0)
  })

  it('GET /api/tasks returns all tasks', async () => {
    await request(app).post('/api/tasks').send(validTask)
    await request(app)
      .post('/api/tasks')
      .send({ ...validTask, title: 'B' })
    const res = await request(app).get('/api/tasks')
    expect(res.status).toBe(200)
    expect(res.body).toHaveLength(2)
  })
})

describe('API: properties', () => {
  let app: express.Express
  let store: DbStore

  beforeEach(() => {
    ;({ app, store } = buildApp())
  })

  afterEach(() => {
    cleanupApp(store)
  })

  it('POST /api/properties creates a property', async () => {
    const res = await request(app)
      .post('/api/properties')
      .send({ name: 'Hours', unit: 'h' })
    expect(res.status).toBe(201)
    expect(res.body.name).toBe('Hours')
  })

  it('PUT /api/properties/:id updates a property', async () => {
    const created = await request(app)
      .post('/api/properties')
      .send({ name: 'H', unit: 'h' })
    const updated = await request(app)
      .put(`/api/properties/${created.body.id}`)
      .send({ unit: 'hrs' })
    expect(updated.body.unit).toBe('hrs')
  })

  it('DELETE /api/properties/:id returns 404 for missing id', async () => {
    const res = await request(app).delete('/api/properties/missing')
    expect(res.status).toBe(404)
  })
})

describe('API: property values', () => {
  let app: express.Express
  let store: DbStore
  let propertyId: string

  beforeEach(async () => {
    ;({ app, store } = buildApp())
    const created = await request(app)
      .post('/api/properties')
      .send({ name: 'Hours', unit: 'h' })
    propertyId = created.body.id
  })

  afterEach(() => {
    cleanupApp(store)
  })

  it('POST /api/property-values upserts a value', async () => {
    const res = await request(app)
      .post('/api/property-values')
      .send({ propertyId, date: '2024-01-01', value: 5 })
    expect(res.status).toBe(201)
    expect(res.body.value).toBe(5)
  })

  it('POST /api/property-values returns 404 for unknown propertyId', async () => {
    const res = await request(app)
      .post('/api/property-values')
      .send({ propertyId: 'missing', date: '2024-01-01', value: 5 })
    expect(res.status).toBe(404)
  })

  it('POST /api/property-values with value=0 clears the row', async () => {
    await request(app)
      .post('/api/property-values')
      .send({ propertyId, date: '2024-01-01', value: 5 })
    await request(app)
      .post('/api/property-values')
      .send({ propertyId, date: '2024-01-01', value: 0 })
    const list = await request(app).get('/api/property-values')
    expect(list.body).toHaveLength(0)
  })

  it('POST /api/property-values updates an existing row in place', async () => {
    await request(app)
      .post('/api/property-values')
      .send({ propertyId, date: '2024-01-01', value: 5 })
    await request(app)
      .post('/api/property-values')
      .send({ propertyId, date: '2024-01-01', value: 7 })
    const list = await request(app).get('/api/property-values')
    expect(list.body).toHaveLength(1)
    expect(list.body[0].value).toBe(7)
  })
})

describe('API: notes', () => {
  let app: express.Express
  let store: DbStore

  beforeEach(() => {
    ;({ app, store } = buildApp())
  })

  afterEach(() => {
    cleanupApp(store)
  })

  it('POST /api/day-notes upserts a day note', async () => {
    const res = await request(app)
      .post('/api/day-notes')
      .send({ date: '2024-01-01', note: 'hi' })
    expect(res.status).toBe(200)
    expect(res.body.note).toBe('hi')
  })

  it('POST /api/day-notes with empty note removes the row', async () => {
    await request(app)
      .post('/api/day-notes')
      .send({ date: '2024-01-01', note: 'hi' })
    await request(app)
      .post('/api/day-notes')
      .send({ date: '2024-01-01', note: '' })
    const list = await request(app).get('/api/day-notes')
    expect(list.body).toHaveLength(0)
  })

  it('POST /api/week-notes upserts a week note', async () => {
    const res = await request(app)
      .post('/api/week-notes')
      .send({ weekStart: '2024-01-01', note: 'plan' })
    expect(res.status).toBe(200)
    expect(res.body.note).toBe('plan')
  })

  it('POST /api/week-notes rejects malformed dates', async () => {
    const res = await request(app)
      .post('/api/week-notes')
      .send({ weekStart: 'not-a-date', note: 'plan' })
    expect(res.status).toBe(400)
  })
})

describe('API: full state', () => {
  let app: express.Express
  let store: DbStore

  beforeEach(() => {
    ;({ app, store } = buildApp())
  })

  afterEach(() => {
    cleanupApp(store)
  })

  it('GET /api/state returns all seven collections', async () => {
    const res = await request(app).get('/api/state')
    expect(res.status).toBe(200)
    expect(res.body).toHaveProperty('projects')
    expect(res.body).toHaveProperty('tasks')
    expect(res.body).toHaveProperty('properties')
    expect(res.body).toHaveProperty('propertyValues')
    expect(res.body).toHaveProperty('dayNotes')
    expect(res.body).toHaveProperty('weekNotes')
    expect(res.body).toHaveProperty('settings')
  })

  it('GET /api/state reflects subsequent writes', async () => {
    await request(app)
      .post('/api/projects')
      .send({ name: 'X', color: '#FFF' })
    const res = await request(app).get('/api/state')
    // The default 'General' plus the one we just added.
    expect(res.body.projects).toHaveLength(2)
  })
})

describe('API: settings', () => {
  let app: express.Express
  let store: DbStore

  beforeEach(() => {
    ;({ app, store } = buildApp())
  })

  afterEach(() => {
    cleanupApp(store)
  })

  it('GET /api/settings returns the default weekStart (Saturday)', async () => {
    const res = await request(app).get('/api/settings')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ weekStart: 6, calendar: 'gregorian' })
  })

  it('PUT /api/settings updates the weekStart', async () => {
    const res = await request(app)
      .put('/api/settings')
      .send({ weekStart: 1, calendar: 'gregorian' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ weekStart: 1, calendar: 'gregorian' })

    // Confirm the change is visible to subsequent reads.
    const get = await request(app).get('/api/settings')
    expect(get.body).toEqual({ weekStart: 1, calendar: 'gregorian' })
  })

  it('PUT /api/settings rejects out-of-range weekStart', async () => {
    const res = await request(app)
      .put('/api/settings')
      .send({ weekStart: 7, calendar: 'gregorian' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Validation failed')
  })

  it('PUT /api/settings rejects missing weekStart', async () => {
    const res = await request(app)
      .put('/api/settings')
      .send({ calendar: 'gregorian' })
    expect(res.status).toBe(400)
  })

  it('PUT /api/settings accepts calendar: "jalali"', async () => {
    const res = await request(app)
      .put('/api/settings')
      .send({ weekStart: 6, calendar: 'jalali' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ weekStart: 6, calendar: 'jalali' })
  })

  it('PUT /api/settings rejects an out-of-range calendar value', async () => {
    const res = await request(app)
      .put('/api/settings')
      .send({ weekStart: 6, calendar: 'X' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Validation failed')
  })
})

describe('API: error handling', () => {
  let app: express.Express
  let store: DbStore

  beforeEach(() => {
    ;({ app, store } = buildApp())
  })

  afterEach(() => {
    cleanupApp(store)
  })

  it('returns 400 for malformed JSON body', async () => {
    const res = await request(app)
      .post('/api/projects')
      .set('Content-Type', 'application/json')
      .send('{ not json')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('Invalid JSON in request body')
  })

  it('returns 404 for an unknown API path', async () => {
    const res = await request(app).get('/api/unknown')
    expect(res.status).toBe(404)
    expect(res.body.error).toBe('Not Found')
  })
})
