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

const intent = {
  task: { title: 'Routine', description: 'Intent', projectId: 'default', date: '2024-01-01', notes: 'Progress' },
  recurrence: { rule: { kind: 'daily' }, localEnableDate: '2024-01-01' },
}
const operationId = 'source-operation-1'
function appFor(store: DbStore) {
  const app = express()
  app.use(express.json())
  app.use('/api', createRouter(store))
  app.use(errorHandler)
  return app
}

describe('durable recurrence-source receipts', () => {
  let store: DbStore
  let directory: string
  beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'recurrence-source-')); store = new DbStore({ dbPath: join(directory, 'fixture.db') }) })
  afterEach(() => { store.getUnderlyingClient().close(); rmSync(directory, { recursive: true, force: true }) })
  const create = (app: express.Express, body: object = intent, key = operationId) => request(app).post(`/api/recurrence-sources/${key}`).send(body)
  const enable = (app: express.Express, body: object = intent, key = operationId) => request(app).post(`/api/recurrence-sources/${key}/enable`).send(body)

  it('replays the same source after reopen without resetting content, lifecycle, order, or recurrence', async () => {
    let app = appFor(store)
    const first = await create(app)
    expect(first.status).toBe(200)
    const source: Task = first.body.task
    expect(first.body.taskCounts.totalTaskCount).toBe(1)
    store.updateTask(source.id, { title: 'Edited', notes: 'Independent', status: 'completed', sortOrder: 17 })
    expect((await enable(app)).status).toBe(200)
    store.getUnderlyingClient().close()
    store = new DbStore({ dbPath: join(directory, 'fixture.db') })
    app = appFor(store)
    const replay = await create(app)
    expect(replay.status).toBe(200)
    expect(replay.body.task).toMatchObject({ id: source.id, title: 'Edited', notes: 'Independent', status: 'completed', sortOrder: 17, recurrence: { rule: { kind: 'daily' } } })
    const converted = await enable(app)
    expect(converted.status).toBe(200)
    expect(converted.body.id).toBe(source.id)
    expect(converted.body.recurrence.seriesId).toBe(replay.body.task.recurrence.seriesId)
    expect(store.getTasks()).toHaveLength(1)
    expect(store.getUnderlyingClient().prepare('SELECT id FROM recurrence_series').all()).toHaveLength(1)
  })

  it('conflicts on changed source or conversion intent, never overwriting a receipt', async () => {
    const app = appFor(store)
    expect((await create(app)).status).toBe(200)
    for (const changed of [
      { ...intent, task: { ...intent.task, title: 'Other' } },
      { ...intent, recurrence: { ...intent.recurrence, rule: { kind: 'weekdays' } } },
      { ...intent, recurrence: { ...intent.recurrence, localEnableDate: '2024-01-02' } },
    ]) {
      expect((await create(app, changed)).status).toBe(409)
      expect((await enable(app, changed)).status).toBe(409)
    }
    expect((await enable(app)).status).toBe(200)
    expect(store.getTasks()).toHaveLength(1)
    expect((await create(app, intent, 'new-intent')).status).toBe(200)
    expect(store.getTasks()).toHaveLength(2)
  })

  it('never adopts an arbitrary task or resurrects a deleted receipt source', async () => {
    const app = appFor(store)
    const ordinary = await request(app).post('/api/tasks').send({ ...intent.task, status: 'active' })
    expect((await enable(app, intent, ordinary.body.id as string)).status).toBe(404)
    const first = await create(app)
    expect(first.status).toBe(200)
    await request(app).delete(`/api/tasks/${first.body.task.id as string}`)
    expect((await create(app)).status).toBe(410)
    expect((await enable(app)).status).toBe(410)
    expect(store.getTasks()).toHaveLength(1)
    expect(store.getTasks()[0]?.recurrence).toBeUndefined()
  })

  it('rolls source and receipt back together and rejects forged fields and invalid dates', async () => {
    const app = appFor(store)
    for (const task of [{ ...intent.task, id: 'adopt-me' }, { ...intent.task, date: '2024-02-30' }, { ...intent.task, recurrence: {} }]) {
      expect((await create(app, { ...intent, task })).status).toBe(400)
    }
    store.getUnderlyingClient().exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON recurrence_source_receipts BEGIN SELECT RAISE(ABORT, 'receipt failure'); END")
    expect((await create(app)).status).toBe(500)
    expect(store.getTasks()).toHaveLength(0)
    store.getUnderlyingClient().exec('DROP TRIGGER fail_receipt')
    expect((await create(app)).status).toBe(200)
    expect(store.getTasks()).toHaveLength(1)
  })
})
