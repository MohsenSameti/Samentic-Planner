// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, apiError } from '../api'
import { useTasks } from './useTasks'
import type { RecurrenceSourceIntent, Task } from '../types'
interface RecurrenceFixture {
  origin: string
  store: {
    getTasks: () => Task[]
    getUnderlyingClient: () => { prepare: (sql: string) => { all: () => unknown[] } }
  }
  close: () => Promise<void>
}
// Vitest loads current backend source without applying frontend compiler options to it.
async function startRecurrenceFixture(): Promise<RecurrenceFixture> {
  const path = new URL('../../../backend/src/recurrence-sources.fixture.ts', import.meta.url).href
  const module: unknown = await import(/* @vite-ignore */ path)
  if (typeof module !== 'object' || module === null || !('startRecurrenceFixture' in module) || typeof module.startRecurrenceFixture !== 'function') {
    throw new Error('Missing real recurrence HTTP fixture')
  }
  const start = module.startRecurrenceFixture as () => Promise<RecurrenceFixture>
  return start()
}
const intent: RecurrenceSourceIntent = { task: { title: 'Routine', description: 'Template', projectId: 'default', date: '2024-01-01', notes: 'Progress' }, recurrence: { rule: { kind: 'daily' }, localEnableDate: '2024-01-01' } }
const week = { start: '2024-01-01', end: '2024-01-07' }
let fixture: Awaited<ReturnType<typeof startRecurrenceFixture>>
const realFetch = globalThis.fetch
beforeEach(async () => {
  fixture = await startRecurrenceFixture()
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation((input, init) => realFetch(new URL(String(input), fixture.origin), init)))
})
afterEach(async () => { await fixture.close() })
describe('useTasks recurrence real HTTP/fetch recovery', () => {
  it.each(['source', 'enable'] as const)('survives a committed %s response lost before receipt, without duplicate sources or series', async step => {
    let lost = false
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const response = await realFetch(new URL(String(input), fixture.origin), init)
      const path = String(input)
      const matches = step === 'source' ? path.endsWith('/recurrence-sources/stable-operation') : path.endsWith('/stable-operation/enable')
      if (!lost && matches) { lost = true; throw new TypeError('Failed to fetch') }
      return response
    })
    const store = useTasks()
    await store.selectRange(week)
    const saved = await store.addRecurringTask('stable-operation', intent)
    expect(lost).toBe(true)
    expect(saved.recurrence?.seriesId).toBeTruthy()
    expect(fixture.store.getTasks()).toHaveLength(7)
    expect(fixture.store.getUnderlyingClient().prepare('SELECT id FROM recurrence_series').all()).toHaveLength(1)
    expect(store.selectedTasks.value).toHaveLength(7)
    expect(store.taskCounts.value?.totalTaskCount).toBe(7)
    await store.addRecurringTask('stable-operation', intent)
    expect(fixture.store.getTasks()).toHaveLength(7)
    expect(fixture.store.getUnderlyingClient().prepare('SELECT id FROM recurrence_series').all()).toHaveLength(1)
    expect(vi.mocked(fetch).mock.calls.every(([input]) => String(input) !== '/api/tasks' && String(input) !== '/api/state')).toBe(true)
  })
  it.each(['navigation', 'committed-reconciliation'] as const)('recovers authoritative counts after a failed generation-producing %s read', async flow => {
    const store = useTasks()
    if (flow === 'committed-reconciliation') await store.selectRange(week)
    const source = await api.createTask({
      id: 'count-recovery-source', title: 'Daily routine', description: '', projectId: 'default',
      date: week.start, status: 'active', notes: '',
    })
    const config = { rule: { kind: 'daily' as const }, localEnableDate: week.start }
    if (flow === 'navigation') {
      const enabled = await api.enableRecurrence(source.id, config)
      store.setTaskCounts(enabled.taskCounts)
    }

    let rangeReads = 0
    let countsReads = 0
    let generatedCountInDiscardedResponse = 0
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = new URL(String(input), fixture.origin)
      if (url.pathname === '/api/tasks' && init?.method !== 'POST' && url.searchParams.has('start')) {
        rangeReads += 1
        if (rangeReads === 1) {
          const response = await realFetch(url, init)
          const payload: unknown = await response.json()
          if (typeof payload === 'object' && payload !== null && 'tasks' in payload && Array.isArray(payload.tasks)) {
            generatedCountInDiscardedResponse = payload.tasks.length
          }
        }
        throw new TypeError('Failed to fetch')
      }
      if (url.pathname === '/api/task-counts') countsReads += 1
      return realFetch(url, init)
    })

    if (flow === 'navigation') await store.selectRange(week)
    else await expect(store.enableRecurrence(source.id, config)).resolves.toMatchObject({ id: source.id })

    expect(rangeReads).toBe(4)
    expect(generatedCountInDiscardedResponse).toBe(7)
    expect(fixture.store.getTasks()).toHaveLength(7)
    expect(countsReads).toBe(1)
    expect(store.rangeStatus.value).toBe('error')
    expect(store.taskCounts.value?.totalTaskCount).toBe(7)
    expect(apiError.value).toBeNull()
  })
  it('refreshes counts after an abandoned HTTP read generates occurrences while the destination reuses a cached week', async () => {
    const nextWeek = { start: '2024-01-08', end: '2024-01-14' }
    const store = useTasks()
    await api.createRecurrenceSource('abandoned-read-source', intent)
    await api.enableRecurrenceSource('abandoned-read-source', intent)
    await store.selectRange(week)
    expect(store.taskCounts.value?.projectTaskCounts.default).toBe(7)

    let releaseResponse!: () => void
    let markGenerated!: () => void
    const heldResponse = new Promise<void>(resolve => { releaseResponse = resolve })
    const generated = new Promise<void>(resolve => { markGenerated = resolve })
    let countReads = 0
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = new URL(String(input), fixture.origin)
      const response = await realFetch(url, init)
      if (url.pathname === '/api/tasks' && url.searchParams.get('start') === nextWeek.start) {
        await response.clone().json()
        markGenerated()
        await heldResponse
      }
      if (url.pathname === '/api/task-counts') countReads += 1
      return response
    })
    const oldNavigation = store.selectRange(nextWeek)
    try {
      await generated
      expect(fixture.store.getTasks()).toHaveLength(14)
      await store.selectRange(week)
      expect(store.rangeStatus.value).toBe('ready')
      expect(store.selectedTasks.value).toHaveLength(7)
      await vi.waitFor(() => expect(store.taskCounts.value?.projectTaskCounts.default).toBe(14))
      expect(store.taskCounts.value?.totalActiveTaskCount).toBe(14)
      expect(countReads).toBe(1)
    } finally {
      releaseResponse()
      await oldNavigation
    }
    expect(store.selectedRange.value).toEqual(week)
    expect(store.selectedTasks.value.every(task => task.date <= week.end)).toBe(true)
    expect(store.taskCounts.value?.projectTaskCounts.default).toBe(14)
  })

  it('keeps partial source save recoverable across explicit UI retries and rejects changed intent', async () => {
    let failEnable = true
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input).endsWith('/stable-operation/enable') && failEnable) return new Response(JSON.stringify({ error: 'Conversion denied' }), { status: 400 })
      return realFetch(new URL(String(input), fixture.origin), init)
    })
    const store = useTasks()
    await store.selectRange(week)
    await expect(store.addRecurringTask('stable-operation', intent)).rejects.toThrow('Conversion denied')
    expect(fixture.store.getTasks()).toHaveLength(1)
    expect(store.mutationError.value).toBe('Save failed')
    failEnable = false
    const saved = await store.addRecurringTask('stable-operation', intent)
    expect(saved.notes).toBe('Progress')
    expect(fixture.store.getTasks()).toHaveLength(7)
    await expect(store.addRecurringTask('stable-operation', { ...intent, task: { ...intent.task, title: 'Other intent' } })).rejects.toMatchObject({ status: 409 })
    expect(fixture.store.getTasks()).toHaveLength(7)
  })
  it('propagates actual backend validation, missing/ordinary anchor conflicts, and movement guards', async () => {
    const store = useTasks()
    await store.selectRange(week)
    const source = await api.createRecurrenceSource('stable-operation', intent)
    await expect(api.enableRecurrence(source.task.id, { rule: { kind: 'monthly', day: 32 }, localEnableDate: week.start })).rejects.toMatchObject({ status: 400 })
    await expect(store.editRecurrence(source.task.id, { scope: 'future', changes: { title: 'Invalid' } })).rejects.toMatchObject({ status: 409 })
    await expect(api.stopRecurrence('missing')).rejects.toMatchObject({ status: 404 })
    const saved = await store.addRecurringTask('stable-operation', intent)
    await expect(api.updateTask(saved.id, { date: '2024-01-02' })).rejects.toMatchObject({ status: 409 })
    await expect(store.moveTask(saved, '2024-01-02')).rejects.toThrow('Recurring occurrences cannot change date')
    expect(apiError.value).toBeTruthy()
  })
})
