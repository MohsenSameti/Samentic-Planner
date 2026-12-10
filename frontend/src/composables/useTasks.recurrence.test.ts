import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { api } from '../api'
import { useTasks } from './useTasks'
import type { RecurrenceMutationResponse, Task, TaskCounts } from '../types'
vi.mock('../api', async () => ({
  resetApiSession: vi.fn(), apiError: (await import('vue')).ref<string | null>(null),
  api: { getTasks: vi.fn(), getTaskRange: vi.fn(), getTaskCounts: vi.fn(), updateTask: vi.fn(), createTask: vi.fn(), enableRecurrence: vi.fn(), editRecurrence: vi.fn(), deleteRecurrence: vi.fn(), stopRecurrence: vi.fn(), createRecurrenceSource: vi.fn(), enableRecurrenceSource: vi.fn() },
}))
const week = { start: '2024-01-01', end: '2024-01-07' }
const future = { start: '2024-01-08', end: '2024-01-14' }
const before = { start: '2023-12-25', end: '2023-12-31' }
const counts: TaskCounts = { totalTaskCount: 100, totalActiveTaskCount: 80, projectTaskCounts: { p: 100 }, projectActiveTaskCounts: { p: 80 } }
const task = (date = week.start, patch: Partial<Task> = {}): Task => ({ id: date, date, title: 'Routine', description: '', notes: '', projectId: 'p', status: 'active', sortOrder: 0, createdAt: 1, updatedAt: 1, recurrence: { seriesId: 'series', scheduledDate: date, rule: { kind: 'daily' } }, ...patch })
const result = (saved: Task | null = task(), from = week.start, through?: string): RecurrenceMutationResponse => ({ task: saved, taskCounts: counts, invalidation: { seriesId: 'series', from, through } })
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(res => { resolve = res }); return { promise, resolve } }
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.getTaskRange).mockImplementation(async range => ({ ...range, tasks: [task(range.start)], taskCounts: counts }))
  vi.mocked(api.getTaskCounts).mockResolvedValue(counts)
})
async function cached() {
  const store = useTasks()
  await store.selectRange(before); await store.selectRange(future); await store.selectRange(week)
  vi.mocked(api.getTaskRange).mockClear()
  return store
}
describe('useTasks recurrence reconciliation', () => {
  it.each(['enable', 'edit', 'delete', 'stop'] as const)('reconciles %s, invalidates later caches, keeps earlier caches, and reads only the selection', async command => {
    const store = await cached()
    const selected = command === 'delete' ? null : task()
    const response = result(selected)
    vi.mocked(api.enableRecurrence).mockResolvedValue({ ...task(), taskCounts: counts, invalidation: response.invalidation })
    vi.mocked(api.editRecurrence).mockResolvedValue(response)
    vi.mocked(api.deleteRecurrence).mockResolvedValue(response)
    vi.mocked(api.stopRecurrence).mockResolvedValue(response)
    if (command === 'enable') await store.enableRecurrence(week.start, { rule: { kind: 'daily' }, localEnableDate: week.start })
    if (command === 'edit') await store.editRecurrence(week.start, { scope: 'future', changes: { title: 'Changed' }, rule: { kind: 'weekdays' } })
    if (command === 'delete') await store.deleteRecurrence(task(), { scope: 'future' })
    if (command === 'stop') await store.stopRecurrence(task())
    expect(store.getRangeState(future).status).toBe('idle')
    expect(store.getRangeState(before).status).toBe('ready')
    expect(store.tasks.value.some(row => row.date === future.start)).toBe(false)
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.taskCounts.value).toEqual(counts)
    expect(api.getTaskRange).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.getTaskRange).mock.calls[0]?.[0]).toEqual(week)
    expect(api.getTasks).not.toHaveBeenCalled()
    await store.selectRange(future)
    expect(api.getTaskRange).toHaveBeenCalledTimes(2)
  })
  it('keeps occurrence invalidation bounded and installs counts after lazy generation', async () => {
    const store = await cached()
    vi.mocked(api.editRecurrence).mockResolvedValue(result(task(), week.start, week.start))
    const generated = { ...counts, totalTaskCount: 107 }
    vi.mocked(api.getTaskRange).mockResolvedValueOnce({ ...week, tasks: [task()], taskCounts: generated })
    await store.editRecurrence(week.start, { scope: 'occurrence', changes: { notes: 'Local' } })
    expect(store.getRangeState(future).status).toBe('ready')
    expect(store.taskCounts.value).toEqual(generated)
  })
  it('rejects date changes before optimistic placement or API writes while permitting same-day order', async () => {
    const store = await cached()
    const original = [...store.tasks.value]
    await expect(store.moveTask(task(), future.start)).rejects.toThrow('Recurring occurrences cannot change date')
    await expect(store.updateTask(week.start, { date: future.start })).rejects.toThrow('Recurring occurrences cannot change date')
    await expect(store.reorderTask(task(), [], 0, future.start)).rejects.toThrow('Recurring occurrences cannot change date')
    expect(store.tasks.value).toEqual(original)
    expect(api.updateTask).not.toHaveBeenCalled()
    vi.mocked(api.updateTask).mockResolvedValue(task(week.start, { sortOrder: 3 }))
    await store.updateTask(week.start, { date: week.start, sortOrder: 3 })
    expect(api.updateTask).toHaveBeenCalledOnce()
  })
  it('retires recurrence writes and queued operations on reset without stale counts or feedback', async () => {
    const store = await cached()
    const pending = deferred<RecurrenceMutationResponse>()
    vi.mocked(api.editRecurrence).mockReturnValueOnce(pending.promise)
    const saving = store.editRecurrence(week.start, { scope: 'future', changes: { title: 'Old' } }).catch((error: unknown) => error)
    const queued = store.stopRecurrence(task()).catch((error: unknown) => error)
    await flushPromises()
    store.reset()
    await store.selectRange(future)
    pending.resolve(result())
    expect(await saving).toMatchObject({ name: 'AbortError' })
    expect(await queued).toMatchObject({ name: 'AbortError' })
    expect(api.stopRecurrence).not.toHaveBeenCalled()
    expect(store.selectedRange.value).toEqual(future)
    expect(store.mutationError.value).toBeNull()
    expect(store.taskCounts.value).toEqual(counts)
  })
  it('keeps committed commands successful when the bounded reload fails, with a recoverable range error', async () => {
    const store = await cached()
    vi.mocked(api.deleteRecurrence).mockResolvedValue(result(null))
    vi.mocked(api.getTaskRange).mockRejectedValueOnce(new Error('Read offline'))
    await store.deleteRecurrence(task(), { scope: 'future' })
    expect(store.rangeStatus.value).toBe('error')
    expect(store.selectedTasks.value).toEqual([])
    expect(store.taskCounts.value).toEqual(counts)
    await store.retryRange()
    expect(store.rangeStatus.value).toBe('ready')
  })
  it('leaves counts unavailable when post-generation count recovery also fails', async () => {
    const store = await cached()
    vi.mocked(api.editRecurrence).mockResolvedValue(result())
    vi.mocked(api.getTaskRange).mockRejectedValueOnce(new Error('Read response lost'))
    vi.mocked(api.getTaskCounts).mockRejectedValueOnce(new Error('Counts unavailable'))
    await expect(store.editRecurrence(week.start, { scope: 'future', changes: { title: 'Changed' } })).resolves.toEqual(task())
    expect(store.rangeStatus.value).toBe('error')
    expect(store.taskCounts.value).toBeNull()
  })
  it('does not replace newer counts when count recovery resolves late', async () => {
    const store = await cached()
    const delayedCounts = deferred<TaskCounts>()
    const newerCounts = { ...counts, totalTaskCount: 500 }
    vi.mocked(api.editRecurrence).mockResolvedValue(result())
    vi.mocked(api.getTaskRange).mockRejectedValueOnce(new Error('Read response lost'))
    vi.mocked(api.getTaskCounts).mockReturnValueOnce(delayedCounts.promise)
    const editing = store.editRecurrence(week.start, { scope: 'future', changes: { title: 'Changed' } })
    await vi.waitFor(() => expect(api.getTaskCounts).toHaveBeenCalledOnce())
    store.setTaskCounts(newerCounts)
    delayedCounts.resolve(counts)
    await editing
    expect(store.taskCounts.value).toEqual(newerCounts)
  })
  it('does not publish count recovery across a session reset', async () => {
    const store = await cached()
    const delayedCounts = deferred<TaskCounts>()
    vi.mocked(api.editRecurrence).mockResolvedValue(result())
    vi.mocked(api.getTaskRange).mockRejectedValueOnce(new Error('Read response lost'))
    vi.mocked(api.getTaskCounts).mockReturnValueOnce(delayedCounts.promise)
    const editing = store.editRecurrence(week.start, { scope: 'future', changes: { title: 'Old session' } })
      .catch((error: unknown) => error)
    await vi.waitFor(() => expect(api.getTaskCounts).toHaveBeenCalledOnce())
    store.reset()
    delayedCounts.resolve(counts)
    expect(await editing).toMatchObject({ name: 'AbortError' })
    expect(store.selectedRange.value).toBeNull()
    expect(store.taskCounts.value).toBeNull()
    expect(store.tasks.value).toEqual([])
  })
  it('invalidates every affected cached week on uncertain server failure and rejects for recoverable UI', async () => {

    const store = await cached()
    vi.mocked(api.editRecurrence).mockRejectedValueOnce(new Error('Save offline'))
    await expect(store.editRecurrence(week.start, { scope: 'future', changes: { title: 'Maybe committed' } })).rejects.toThrow('Save offline')
    expect(store.getRangeState(future).status).toBe('idle')
    expect(store.mutationError.value).toBe('Save failed')
    expect(api.getTasks).not.toHaveBeenCalled()
  })
  it('invalidates empty future caches if conversion may have committed before its response failed', async () => {
    const store = await cached()
    store.tasks.value = store.tasks.value.map(row => row.id === week.start ? { ...row, recurrence: undefined } : row)
    vi.mocked(api.enableRecurrence).mockRejectedValueOnce(new Error('Lost conversion response'))
    await expect(store.enableRecurrence(week.start, { rule: { kind: 'daily' }, localEnableDate: week.start })).rejects.toThrow('Lost conversion response')
    expect(store.getRangeState(future).status).toBe('idle')
    expect(store.getRangeState(before).status).toBe('ready')
  })
  it('guards detached recurring movement as well as cached rows', async () => {
    const store = useTasks()
    await expect(store.moveTask(task(), future.start)).rejects.toThrow('Recurring occurrences cannot change date')
    await expect(store.reorderTask(task(), [], 0, future.start)).rejects.toThrow('Recurring occurrences cannot change date')
    expect(api.updateTask).not.toHaveBeenCalled()
  })

})
