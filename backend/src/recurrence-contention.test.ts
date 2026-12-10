import { expect, it } from 'vitest'
import { fork, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { DbStore } from './db/store.js'
import type { Task } from './types.js'

type WorkerMessage = { type: string; tasks?: unknown; error?: unknown; blocked?: unknown }
function isMessage(value: unknown): value is WorkerMessage {
  return typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
}
function waitFor(child: ChildProcess, type: string): Promise<WorkerMessage> {
  return new Promise((resolve, reject) => {
    let lastMessage = 'none'
    let stderr = ''
    const timer = setTimeout(() => finish(new Error(`Timed out waiting for ${type} from worker ${child.pid} (last message: ${lastMessage}; stderr: ${stderr || 'empty'})`)), 15_000)
    function finish(result: WorkerMessage | Error): void {
      clearTimeout(timer)
      child.off('message', onMessage)
      child.off('error', onError)
      child.off('exit', onExit)
      child.stderr?.off('data', onStderr)
      if (result instanceof Error) reject(result)
      else resolve(result)
    }
    function onMessage(value: unknown): void {
      if (!isMessage(value)) return
      lastMessage = value.type
      if (value.type === 'failed') finish(new Error(String(value.error)))
      else if (value.type === type) finish(value)
    }
    function onStderr(chunk: Buffer): void { stderr = (stderr + chunk.toString()).slice(-4096) }
    function onError(error: Error): void { finish(error) }
    function onExit(code: number | null): void { finish(new Error(`Worker exited ${code} before ${type}`)) }
    child.on('message', onMessage)
    child.once('error', onError)
    child.once('exit', onExit)
    child.stderr?.on('data', onStderr)
  })
}

it('serializes simultaneous generation from independent processes behind a held SQLite write lock', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'recurrence-contention-'))
  const path = join(directory, 'fixture.db')
  const store = new DbStore({ dbPath: path })
  const children: ChildProcess[] = []
  let locked = false
  try {
    store.addTask({ id: 'source', title: 'Contended routine', description: 'Template', notes: 'Source only', date: '2024-01-01', projectId: 'default', status: 'active', sortOrder: 0, createdAt: 1, updatedAt: 1 })
    expect(store.enableRecurrence('source', { rule: { kind: 'daily' }, localEnableDate: '2024-01-01' })).toMatchObject({ id: 'source' })
    // Initialize each independent connection before starting the shared lock barrier.
    // Concurrent migration/seed setup is separate from the generation under test.
    for (let index = 0; index < 2; index++) {
      const child = fork(fileURLToPath(new URL('./recurrence-contention.fixture.ts', import.meta.url)), [path], {
        execArgv: ['--import', 'tsx'],
        env: { ...process.env, DATABASE_URL: ':memory:' },
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      })
      children.push(child)
      await waitFor(child, 'ready')
    }
    store.getUnderlyingClient().exec('BEGIN IMMEDIATE')
    locked = true
    const attempts = children.map(child => waitFor(child, 'attempting'))
    const completions = children.map(child => waitFor(child, 'done'))
    // Observe all rejections immediately, including fixture teardown failures.
    const allCompletions = Promise.all(completions)
    void allCompletions.catch(() => undefined)
    let completed = 0
    for (const completion of completions) void completion.then(() => { completed++ }, () => undefined)
    for (const child of children) child.send('generate')
    const attempting = await Promise.all(attempts)
    expect(attempting.map(message => message.blocked)).toEqual([true, true])
    // Both processes have entered generation while an independent write lock is held.
    // The delay is a deliberate lock-contention window, not an application readiness wait.
    await delay(150)
    expect(completed).toBe(0)
    expect(store.getTasks()).toHaveLength(1)
    store.getUnderlyingClient().exec('COMMIT')
    locked = false
    const results = await allCompletions
    const persisted = store.getTasksInRange({ start: '2024-01-08', end: '2024-01-14' })
    expect(persisted).toHaveLength(7)
    expect(new Set(persisted.map(task => `${task.recurrence?.seriesId}/${task.date}`)).size).toBe(7)
    expect(persisted.every(task => task.status === 'active' && task.notes === '')).toBe(true)
    for (const result of results) expect(result.tasks).toEqual(persisted)
    const identities = persisted.map((task: Task) => task.id)
    expect(new Set(identities).size).toBe(7)
  } finally {
    if (locked) store.getUnderlyingClient().exec('ROLLBACK')
    const exits = children.map(child => new Promise<void>(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) { resolve(); return }
      child.once('exit', () => resolve())
      child.kill('SIGKILL')
    }))
    await Promise.all(exits)
    store.getUnderlyingClient().close()
    rmSync(directory, { recursive: true, force: true })
  }
}, 30_000)
