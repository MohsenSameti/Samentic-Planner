import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { useTasks } from './useTasks'
import { api, apiError } from '../api'
import type { Task, TaskCounts, TaskDateRange, TaskRangeResponse } from '../types'

vi.mock('../api', async () => ({
  resetApiSession: vi.fn(),
  apiError: (await import('vue')).ref<string | null>(null),
  api: {
    getTasks: vi.fn(), getTaskRange: vi.fn(), getTaskCounts: vi.fn(),
    createTask: vi.fn(), updateTask: vi.fn(), changeTaskStatus: vi.fn(), deleteTask: vi.fn(),
  },
}))

const globalCounts: TaskCounts = { totalTaskCount: 100, projectTaskCounts: { p1: 80 }, projectActiveTaskCounts: { p1: 60 }, totalActiveTaskCount: 75 }
const week = { start: '2024-01-01', end: '2024-01-07' }
const nextWeek = { start: '2024-01-08', end: '2024-01-14' }
const task = (patch: Partial<Task> = {}): Task => ({
  id: 'a', title: 'Original', description: '', projectId: 'p1', date: week.start,
  status: 'active', notes: '', sortOrder: 0, createdAt: 1, updatedAt: 1, ...patch,
})
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
const response = (range: TaskDateRange, tasks: Task[] = []): TaskRangeResponse => ({ ...range, tasks })

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.getTaskRange).mockImplementation(async range => response(range))
  vi.mocked(api.getTaskCounts).mockResolvedValue(globalCounts)
})

describe('useTasks range availability', () => {
  it('installs authoritative counts from a generation-producing range read', async () => {
    const store = useTasks()
    store.setTaskCounts(globalCounts)
    const generatedCounts = { ...globalCounts, totalTaskCount: 107, totalActiveTaskCount: 82 }
    vi.mocked(api.getTaskRange).mockResolvedValueOnce({ ...response(week, [task()]), taskCounts: generatedCounts })
    await store.selectRange(week)
    expect(store.taskCounts.value).toEqual(generatedCounts)
  })

  it('retains newly generated rows discovered during bounded placement reconciliation', async () => {
    const store = useTasks()
    const existing = task({ sortOrder: Number.MAX_VALUE })
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [existing]))
    await store.selectRange(week)
    const created = task({ id: 'created', sortOrder: 1 })
    const generated = task({ id: 'generated', sortOrder: 2, notes: '' })
    vi.mocked(api.createTask).mockResolvedValueOnce(created)
    vi.mocked(api.getTaskRange).mockResolvedValueOnce({ ...response(week, [task({ sortOrder: 0 }), created, generated]), taskCounts: globalCounts })
    await store.addTask({ title: created.title, description: '', projectId: created.projectId, date: created.date })
    expect(store.selectedTasks.value.map(item => item.id)).toEqual(['a', 'created', 'generated'])
  })

  it('selects the destination immediately, hides old rows, and reuses loaded weeks', async () => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
    await store.selectRange(week)
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.selectedTasks.value).toEqual([task()])
    const loading = deferred<TaskRangeResponse>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(loading.promise)
    const load = store.selectRange(nextWeek)
    expect(store.selectedRange.value).toEqual(nextWeek)
    expect(store.rangeStatus.value).toBe('loading')
    expect(store.selectedTasks.value).toEqual([])
    loading.resolve(response(nextWeek, [task({ id: 'b', date: nextWeek.start })]))
    await load
    await store.selectRange(week)
    expect(store.selectedTasks.value).toEqual([task()])
    expect(api.getTaskRange).toHaveBeenCalledTimes(2)
    expect(api.getTasks).not.toHaveBeenCalled()
  })

  it.each(['resolve', 'reject'] as const)('recovers counts independently when an abandoned read will %s after cached navigation', async outcome => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce({ ...response(week, [task()]), taskCounts: globalCounts })
    await store.selectRange(week)
    const abandoned = deferred<TaskRangeResponse>()
    const recovery = deferred<TaskCounts>()
    const generatedCounts = { ...globalCounts, totalTaskCount: 107, projectTaskCounts: { p1: 87 } }
    vi.mocked(api.getTaskRange).mockReturnValueOnce(abandoned.promise)
    vi.mocked(api.getTaskCounts).mockReturnValueOnce(recovery.promise)
    const oldNavigation = store.selectRange(nextWeek)
    const oldSignal = vi.mocked(api.getTaskRange).mock.calls[1]?.[1]

    await store.selectRange(week)
    expect(oldSignal?.aborted).toBe(true)
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.selectedTasks.value).toEqual([task()])
    expect(store.taskCounts.value).toBeNull()
    expect(api.getTaskCounts).toHaveBeenCalledOnce()
    expect(vi.mocked(api.getTaskCounts).mock.calls[0]?.[0]?.aborted).not.toBe(true)
    recovery.resolve(generatedCounts)
    await flushPromises()
    expect(store.taskCounts.value).toEqual(generatedCounts)

    if (outcome === 'resolve') abandoned.resolve({ ...response(nextWeek, [task({ id: 'obsolete', date: nextWeek.start })]), taskCounts: globalCounts })
    else abandoned.reject(new Error('Obsolete read failed'))
    await oldNavigation
    expect(store.taskCounts.value).toEqual(generatedCounts)
    expect(store.selectedTasks.value).toEqual([task()])
    expect(api.getTaskRange).toHaveBeenCalledTimes(2)
    expect(api.getTasks).not.toHaveBeenCalled()
    expect(apiError.value).toBeNull()
  })

  it('leaves counts unavailable when abandoned-read count recovery fails, allowing explicit retry', async () => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce({ ...response(week), taskCounts: globalCounts })
    await store.selectRange(week)
    const abandoned = deferred<TaskRangeResponse>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(abandoned.promise)
    vi.mocked(api.getTaskCounts).mockRejectedValueOnce(new Error('Counts offline'))
    const oldNavigation = store.selectRange(nextWeek)
    await store.selectRange(week)
    await flushPromises()
    expect(api.getTaskCounts).toHaveBeenCalledOnce()
    expect(store.taskCounts.value).toBeNull()
    expect(store.rangeStatus.value).toBe('ready')
    expect(apiError.value).toBeNull()
    await store.refreshTaskCounts()
    expect(store.taskCounts.value).toEqual(globalCounts)
    abandoned.resolve(response(nextWeek))
    await oldNavigation
  })

  it.each(['newer-counts', 'reset'] as const)('does not publish abandoned-read count recovery after %s', async change => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce({ ...response(week), taskCounts: globalCounts })
    await store.selectRange(week)
    const abandoned = deferred<TaskRangeResponse>()
    const recovery = deferred<TaskCounts>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(abandoned.promise)
    vi.mocked(api.getTaskCounts).mockReturnValueOnce(recovery.promise)
    const oldNavigation = store.selectRange(nextWeek)
    await store.selectRange(week)
    expect(api.getTaskCounts).toHaveBeenCalledOnce()
    if (change === 'reset') store.reset()
    const newerCounts = { ...globalCounts, totalTaskCount: 500 }
    store.setTaskCounts(newerCounts)
    recovery.resolve(globalCounts)
    abandoned.resolve(response(nextWeek))
    await oldNavigation
    await flushPromises()
    expect(store.taskCounts.value).toEqual(newerCounts)
    expect(store.selectedRange.value).toEqual(change === 'reset' ? null : week)
  })

  it('cancels count recovery when the failed navigation becomes obsolete', async () => {
    const store = useTasks()
    store.setTaskCounts(globalCounts)
    const failedRead = deferred<TaskRangeResponse>()
    const countRecovery = deferred<TaskCounts>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(failedRead.promise)
      .mockResolvedValueOnce(response(nextWeek))
    vi.mocked(api.getTaskCounts).mockReturnValueOnce(countRecovery.promise)
    const oldNavigation = store.selectRange(week)
    failedRead.reject(new Error('Generation response lost'))
    await vi.waitFor(() => expect(api.getTaskCounts).toHaveBeenCalledOnce())
    await store.selectRange(nextWeek)
    countRecovery.resolve(globalCounts)
    await oldNavigation
    expect(store.selectedRange.value).toEqual(nextWeek)
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.getRangeState(week).status).toBe('idle')
    expect(store.taskCounts.value).toBeNull()
  })

  it('keeps failure on the destination and retries that range without a toast', async () => {

    const store = useTasks()
    vi.mocked(api.getTaskRange).mockRejectedValueOnce(new Error('Offline'))
    await store.selectRange(week)
    expect(store.rangeStatus.value).toBe('error')
    expect(store.rangeError.value).toBe('Offline')
    expect(store.selectedTasks.value).toEqual([])
    expect(apiError.value).toBeNull()
    await store.retryRange()
    expect(store.rangeStatus.value).toBe('ready')
    expect(api.getTaskRange).toHaveBeenLastCalledWith(week, expect.any(AbortSignal))
  })

  it.each(['resolve', 'reject'] as const)('ignores obsolete %s responses and aborts their request', async settle => {
    const store = useTasks()
    const old = deferred<TaskRangeResponse>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(old.promise)
    const first = store.selectRange(week)
    const signal = vi.mocked(api.getTaskRange).mock.calls[0]?.[1]
    await store.selectRange(nextWeek)
    expect(signal?.aborted).toBe(true)
    if (settle === 'resolve') old.resolve(response(week, [task()]))
    else old.reject(new Error('Obsolete failure'))
    await first
    expect(store.selectedRange.value).toEqual(nextWeek)
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.selectedTasks.value).toEqual([])
    expect(store.tasks.value).toEqual([])
    expect(apiError.value).toBeNull()
  })

  it('invalidates cached ranges and explicitly refetches only the requested range', async () => {
    const store = useTasks()
    await store.selectRange(week)
    await store.selectRange(nextWeek)
    store.invalidateRanges([week])
    expect(store.getRangeState(week).status).toBe('idle')
    expect(store.getRangeState(nextWeek).status).toBe('ready')
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task({ title: 'Fresh' })]))
    await store.selectRange(week)
    expect(store.selectedTasks.value[0]?.title).toBe('Fresh')
    expect(api.getTaskRange).toHaveBeenCalledTimes(3)
  })

  it('reset aborts pending requests and prevents prior session data from returning', async () => {
    const store = useTasks()
    const old = deferred<TaskRangeResponse>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(old.promise)
    const loading = store.selectRange(week)
    store.reset()
    old.resolve(response(week, [task()]))
    await loading
    expect(store.selectedRange.value).toBeNull()
    expect(store.tasks.value).toEqual([])
    expect(store.taskCounts.value).toBeNull()
  })
})

describe('useTasks bounded mutation reconciliation', () => {
  it('does not install a read started before an edit and retries after the mutation', async () => {
    const store = useTasks()
    const read = deferred<TaskRangeResponse>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(read.promise)
      .mockResolvedValueOnce(response(week, [task({ title: 'Saved' })]))
    const loading = store.selectRange(week)
    vi.mocked(api.updateTask).mockResolvedValueOnce(task({ title: 'Saved' }))
    await store.updateTask('a', { title: 'Saved' })
    read.resolve(response(week, [task()]))
    await loading
    expect(store.selectedTasks.value[0]?.title).toBe('Saved')
    expect(api.getTaskRange).toHaveBeenCalledTimes(2)
  })

  it('waits for pending mutations before fetching a destination', async () => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
    await store.selectRange(week)
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const edit = store.updateTask('a', { title: 'Saved' })
    const loading = store.selectRange(nextWeek)
    expect(store.rangeStatus.value).toBe('loading')
    expect(api.getTaskRange).toHaveBeenCalledTimes(1)
    save.resolve(task({ title: 'Saved' }))
    await Promise.all([edit, loading])
    expect(api.getTaskRange).toHaveBeenCalledTimes(2)
  })

  it.each([true, false])('reconciles a cross-week move with destination loaded=%s', async loaded => {
    const store = useTasks()
    const destination = task({ id: 'b', date: nextWeek.start, projectId: 'p2', sortOrder: 50 })
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
    await store.selectRange(week)
    if (loaded) {
      vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(nextWeek, [destination]))
      await store.selectRange(nextWeek)
    }
    const moved = task({ date: nextWeek.start, sortOrder: 51 })
    vi.mocked(api.updateTask).mockResolvedValueOnce(moved)
    await store.moveTask(task(), nextWeek.start)
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(nextWeek, [destination, moved]))
    await store.selectRange(nextWeek)
    expect(store.selectedTasks.value.find(row => row.id === 'a')).toEqual(moved)
    await store.selectRange(week)
    expect(store.selectedTasks.value).toEqual([])
    expect(api.getTasks).not.toHaveBeenCalled()
  })

  it('keeps cached create, content, lifecycle and delete results coherent', async () => {
    const store = useTasks()
    await store.selectRange(week)
    vi.mocked(api.createTask).mockResolvedValueOnce(task())
    await store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start })
    vi.mocked(api.updateTask).mockResolvedValueOnce(task({ title: 'Edited', notes: 'Progress' }))
    await store.updateTask('a', { title: 'Edited', notes: 'Progress' })
    vi.mocked(api.changeTaskStatus).mockResolvedValueOnce(task({ title: 'Edited', status: 'skipped', notes: 'Progress\nReason' }))
    await store.skipTask(task(), 'Reason')
    await store.selectRange(nextWeek)
    await store.selectRange(week)
    expect(store.selectedTasks.value).toEqual([task({ title: 'Edited', status: 'skipped', notes: 'Progress\nReason' })])
    vi.mocked(api.deleteTask).mockResolvedValueOnce({ success: true })
    await store.deleteTask(task())
    expect(store.selectedTasks.value).toEqual([])
    expect(store.taskCounts.value).toEqual(globalCounts)
    expect(api.getTasks).not.toHaveBeenCalled()
  })

  it('refreshes global non-cancelled summaries on cancel and restore', async () => {
    const store = useTasks()
    await store.selectRange(week)
    vi.mocked(api.getTaskCounts).mockResolvedValue({ totalTaskCount: 100, projectTaskCounts: { p1: 80 }, projectActiveTaskCounts: { p1: 60 }, totalActiveTaskCount: 75 })
    vi.mocked(api.changeTaskStatus).mockResolvedValueOnce(task({ status: 'cancelled' }))
    await store.cancelTask(task(), 'Duplicate')
    expect(store.taskCounts.value?.totalActiveTaskCount).toBe(75)
    expect(store.taskCounts.value?.projectActiveTaskCounts.p1).toBe(60)
    vi.mocked(api.getTaskCounts).mockResolvedValueOnce({ totalTaskCount: 100, projectTaskCounts: { p1: 80 }, projectActiveTaskCounts: { p1: 61 }, totalActiveTaskCount: 76 })
    vi.mocked(api.updateTask).mockResolvedValueOnce(task())
    await store.restoreTask(task({ status: 'cancelled' }))
    expect(store.taskCounts.value?.totalActiveTaskCount).toBe(76)
    expect(store.taskCounts.value?.projectActiveTaskCounts.p1).toBe(61)
  })

  it('refreshes global counts on create, project edit and delete instead of counting loaded rows', async () => {
    const store = useTasks()
    store.setTaskCounts(globalCounts)
    await store.selectRange(week)
    vi.mocked(api.createTask).mockResolvedValueOnce(task())
    vi.mocked(api.getTaskCounts).mockResolvedValueOnce({ ...globalCounts, totalTaskCount: 101, projectTaskCounts: { p1: 81 } })
    await store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start })
    expect(store.taskCounts.value?.projectTaskCounts.p1).toBe(81)
    vi.mocked(api.updateTask).mockResolvedValueOnce(task({ projectId: 'p2' }))
    vi.mocked(api.getTaskCounts).mockResolvedValueOnce({ ...globalCounts, totalTaskCount: 101, projectTaskCounts: { p1: 80, p2: 1 } })
    await store.updateTask('a', { projectId: 'p2' })
    expect(store.taskCounts.value?.projectTaskCounts).toEqual({ p1: 80, p2: 1 })
    vi.mocked(api.deleteTask).mockResolvedValueOnce({ success: true })
    await store.deleteTask(task({ projectId: 'p2' }))
    expect(store.taskCounts.value?.totalTaskCount).toBe(100)
  })

  it('detaches a deleted project throughout cached weeks through the serialized mutation queue', async () => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
      .mockResolvedValueOnce(response(nextWeek, [task({ id: 'b', date: nextWeek.start })]))
    await store.selectRange(week)
    await store.selectRange(nextWeek)
    const persist = vi.fn<() => Promise<void>>().mockResolvedValue()
    vi.mocked(api.getTaskCounts).mockResolvedValueOnce({ ...globalCounts, projectTaskCounts: {}, projectActiveTaskCounts: {} })
    await store.detachProject('p1', persist)
    expect(persist).toHaveBeenCalledOnce()
    expect(store.tasks.value.map(row => row.projectId)).toEqual(['', ''])
    await store.selectRange(week)
    expect(store.selectedTasks.value[0]?.projectId).toBe('')
    expect(store.taskCounts.value?.projectTaskCounts.p1).toBeUndefined()
  })
})

describe('useTasks range and session race regressions', () => {
  it('retries an obsolete read error after a mutation rather than failing the selected range', async () => {
    const store = useTasks()
    const read = deferred<TaskRangeResponse>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(read.promise)
      .mockResolvedValueOnce(response(week, [task({ title: 'Saved' })]))
    const loading = store.selectRange(week)
    vi.mocked(api.updateTask).mockResolvedValueOnce(task({ title: 'Saved' }))
    await store.updateTask('a', { title: 'Saved' })
    read.reject(new Error('Outdated error'))
    await loading
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.selectedTasks.value[0]?.title).toBe('Saved')
    expect(apiError.value).toBeNull()
  })

  it('uses bounded reads for loadTasks once a range is selected', async () => {
    const store = useTasks()
    await store.selectRange(week)
    await store.loadTasks()
    expect(api.getTaskRange).toHaveBeenCalledTimes(2)
    expect(api.getTasks).not.toHaveBeenCalled()
  })

  it('preserves queued placement intent across a racing range read and bounded recovery', async () => {
    const store = useTasks()
    const originals = [task({ sortOrder: 1 }), task({ id: 'b', sortOrder: 1 }), task({ id: 'c', sortOrder: 2 })]
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, originals))
    await store.selectRange(week)
    const firstWrite = deferred<Task>()
    vi.mocked(api.updateTask).mockImplementation(async (id, patch) => ({ ...originals.find(row => row.id === id)!, ...patch }))
      .mockReturnValueOnce(firstWrite.promise).mockRejectedValueOnce(new Error('Partial failure'))
    vi.mocked(api.getTaskRange).mockResolvedValue(response(week, originals))
    const normalization = store.reorderTask(originals[2]!, originals, 1).catch((error: unknown) => error)
    const moving = store.moveTask(originals[1]!, '2024-01-02')
    expect(store.tasks.value.find(row => row.id === 'b')?.date).toBe('2024-01-02')
    firstWrite.resolve({ ...originals[0]!, sortOrder: 0 })
    expect(await normalization).toEqual(new Error('Partial failure'))
    // The later move rebases on recovered orders and never uses task history.
    await moving
    expect(store.tasks.value.find(row => row.id === 'b')?.date).toBe('2024-01-02')
    expect(api.getTasks).not.toHaveBeenCalled()
    expect(api.getTaskRange).toHaveBeenLastCalledWith(week)
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it.each(['create', 'edit', 'delete', 'status'] as const)('does not install an in-flight %s response or persist queued work after reset', async operation => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
    await store.selectRange(week)
    const save = deferred<Task>()
    const deletion = deferred<{ success: boolean }>()
    vi.mocked(api.createTask).mockReturnValueOnce(save.promise)
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    vi.mocked(api.changeTaskStatus).mockReturnValueOnce(save.promise)
    vi.mocked(api.deleteTask).mockReturnValueOnce(deletion.promise)
    const pending = operation === 'create' ? store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start })
      : operation === 'edit' ? store.updateTask('a', { title: 'Saved' })
      : operation === 'delete' ? store.deleteTask(task()) : store.skipTask(task())
    const outcome = pending.then(() => null, (error: unknown) => error)
    const queued = store.updateTask('a', { title: 'Queued in previous session' }).catch((error: unknown) => error)
    store.reset()
    // A later authenticated session may have loaded a row with the same ID.
    store.tasks.value = [task({ title: 'New session' })]
    save.resolve(task({ title: 'Old session response' }))
    deletion.resolve({ success: true })
    await Promise.all([outcome, queued])
    expect(store.tasks.value).toEqual([task({ title: 'New session' })])
    expect(store.taskCounts.value).toBeNull()
    expect(store.mutationError.value).toBeNull()
    expect(api.updateTask).not.toHaveBeenCalledWith('a', { title: 'Queued in previous session' })
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('makes counts unavailable after a failed count refresh without reporting a committed create as failed', async () => {
    const store = useTasks()
    store.setTaskCounts(globalCounts)
    vi.mocked(api.createTask).mockResolvedValueOnce(task())
    vi.mocked(api.getTaskCounts).mockRejectedValueOnce(new Error('Count read unavailable'))
    await expect(store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start })).resolves.toEqual(task())
    expect(store.tasks.value).toEqual([task()])
    expect(store.taskCounts.value).toBeNull()
    await store.refreshTaskCounts()
    expect(store.taskCounts.value?.totalTaskCount).toBe(100)
  })
})

describe('useTasks invalidation and authoritative counts', () => {
  it('coalesces a pending range read and ignores an invalidated response for the same range', async () => {
    const store = useTasks()
    const old = deferred<TaskRangeResponse>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(old.promise)
    const first = store.selectRange(week)
    const duplicate = store.selectRange(week)
    expect(api.getTaskRange).toHaveBeenCalledOnce()
    store.invalidateRanges([week])
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task({ title: 'Fresh' })]))
    await store.selectRange(week)
    old.resolve(response(week, [task()]))
    await Promise.all([first, duplicate])
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.selectedTasks.value[0]?.title).toBe('Fresh')
  })

  it('does not let an older count success or failure override newer bootstrap counts', async () => {
    const store = useTasks()
    const success = deferred<TaskCounts>()
    const failure = deferred<TaskCounts>()
    vi.mocked(api.getTaskCounts).mockReturnValueOnce(success.promise).mockReturnValueOnce(failure.promise)
    const oldSuccess = store.refreshTaskCounts()
    const oldFailure = store.refreshTaskCounts().catch((error: unknown) => error)
    store.setTaskCounts({ ...globalCounts, totalTaskCount: 500, projectTaskCounts: { p1: 400 } })
    success.resolve({ ...globalCounts, totalTaskCount: 1, projectTaskCounts: {} })
    failure.reject(new Error('Old failure'))
    await Promise.all([oldSuccess, oldFailure])
    expect(store.taskCounts.value).toEqual({ ...globalCounts, totalTaskCount: 500, projectTaskCounts: { p1: 400 } })
  })

  it('refreshes counts after an ambiguous create failure instead of keeping an obsolete total', async () => {
    const store = useTasks()
    store.setTaskCounts(globalCounts)
    vi.mocked(api.createTask).mockRejectedValueOnce(new Error('Response lost after commit'))
    vi.mocked(api.getTaskCounts).mockResolvedValueOnce({ ...globalCounts, totalTaskCount: 101, projectTaskCounts: { p1: 81 } })
    await expect(store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start })).rejects.toThrow('Response lost after commit')
    expect(store.taskCounts.value).toEqual({ ...globalCounts, totalTaskCount: 101, projectTaskCounts: { p1: 81 } })
  })

  it('reloads the affected range after an ambiguous create failure without erasing a later queued move', async () => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
    await store.selectRange(week)
    const create = deferred<Task>()
    const created = task({ id: 'created', sortOrder: 1 })
    vi.mocked(api.createTask).mockReturnValueOnce(create.promise)
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task(), created]))
    vi.mocked(api.updateTask).mockResolvedValueOnce(task({ date: '2024-01-02', sortOrder: 0 }))
    const creation = store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start }).catch((error: unknown) => error)
    const move = store.moveTask(task(), '2024-01-02')
    create.reject(new Error('Response lost after commit'))
    expect(await creation).toEqual(new Error('Response lost after commit'))
    await move
    expect(store.selectedTasks.value.find(row => row.id === 'created')).toEqual(created)
    expect(store.selectedTasks.value.find(row => row.id === 'a')?.date).toBe('2024-01-02')
    expect(api.getTasks).not.toHaveBeenCalled()
  })
})

describe('useTasks retired session queue regressions', () => {
  it.each(['resolve', 'reject'] as const)('loads and saves a fresh session before the retired mutation %s', async settle => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
    await store.selectRange(week)
    const oldSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(oldSave.promise)
    const oldOutcome = store.updateTask('a', { title: 'Old save' }).catch((error: unknown) => error)
    const queuedOutcomes: unknown[] = []
    const retired = store.moveTask(task(), nextWeek.start).catch((error: unknown) => { queuedOutcomes.push(error) })
    // This read is waiting for the old queue, rather than a network response.
    const retiredRead = store.selectRange(nextWeek)
    store.reset()
    const fresh = task({ title: 'Fresh session' })
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [fresh]))
    const loading = store.selectRange(week)
    await flushPromises()
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.selectedTasks.value).toEqual([fresh])
    expect(queuedOutcomes).toEqual([expect.objectContaining({ name: 'AbortError' })])
    await Promise.all([loading, retired, retiredRead])

    vi.mocked(api.updateTask).mockResolvedValueOnce({ ...fresh, title: 'Fresh saved' })
    await store.updateTask('a', { title: 'Fresh saved' })
    store.mutationError.value = 'Save failed'
    apiError.value = 'Fresh feedback'
    const reads = vi.mocked(api.getTaskRange).mock.calls.length
    if (settle === 'resolve') oldSave.resolve(task({ title: 'Obsolete response' }))
    else oldSave.reject(new Error('Obsolete rejection'))
    expect(await oldOutcome).toMatchObject({ name: 'AbortError' })
    await flushPromises()
    expect(store.selectedTasks.value).toEqual([{ ...fresh, title: 'Fresh saved' }])
    expect(store.selectedRange.value).toEqual(week)
    expect(store.getRangeState(nextWeek).status).toBe('idle')
    expect(store.pendingTaskIds.size).toBe(0)
    expect(store.taskCounts.value).toBeNull()
    expect(store.mutationError.value).toBe('Save failed')
    expect(apiError.value).toBe('Fresh feedback')
    expect(api.getTaskRange).toHaveBeenCalledTimes(reads)
    expect(api.getTaskCounts).not.toHaveBeenCalled()
    expect(api.updateTask).toHaveBeenCalledTimes(2)
  })

  it('settles every retired queued promise without waiting for the running request', async () => {
    const store = useTasks()
    store.tasks.value = [task()]
    const oldSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(oldSave.promise)
    const running = store.updateTask('a', { title: 'Running' }).catch((error: unknown) => error)
    const outcomes: unknown[] = []
    const retired = [1, 2].map(sortOrder => store.updateTask('a', { sortOrder })
      .catch((error: unknown) => { outcomes.push(error) }))
    store.reset()
    await flushPromises()
    expect(outcomes).toEqual([
      expect.objectContaining({ name: 'AbortError' }), expect.objectContaining({ name: 'AbortError' }),
    ])
    expect(api.updateTask).toHaveBeenCalledOnce()
    oldSave.resolve(task())
    expect(await running).toMatchObject({ name: 'AbortError' })
    await Promise.all(retired)
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it.each(['resolve', 'reject'] as const)('keeps the new queue serialized when the retired mutation %s while a new save is running', async settle => {
    const store = useTasks()
    store.tasks.value = [task()]
    const oldSave = deferred<Task>()
    const freshSave = deferred<Task>()
    const nextSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(oldSave.promise)
      .mockReturnValueOnce(freshSave.promise).mockReturnValueOnce(nextSave.promise)
      .mockResolvedValueOnce(task({ sortOrder: 30 }))
    const oldOutcome = store.updateTask('a', { sortOrder: 1 }).catch((error: unknown) => error)
    store.reset()
    store.tasks.value = [task({ title: 'Fresh session' })]
    const first = store.updateTask('a', { sortOrder: 10 })
    const second = store.updateTask('a', { sortOrder: 20 })
    expect(api.updateTask).toHaveBeenCalledTimes(2)
    expect(store.tasks.value[0]?.sortOrder).toBe(20)
    expect(store.pendingTaskIds.has('a')).toBe(true)
    store.mutationError.value = 'Save failed'
    apiError.value = 'Fresh feedback'
    if (settle === 'resolve') oldSave.resolve(task({ sortOrder: 1 }))
    else oldSave.reject(new Error('Obsolete rejection'))
    expect(await oldOutcome).toMatchObject({ name: 'AbortError' })
    await flushPromises()
    const third = store.updateTask('a', { sortOrder: 30 })
    expect(api.updateTask).toHaveBeenCalledTimes(2)
    expect(store.tasks.value[0]?.sortOrder).toBe(30)
    expect(store.pendingTaskIds.has('a')).toBe(true)
    expect(store.mutationError.value).toBe('Save failed')
    expect(apiError.value).toBe('Fresh feedback')

    freshSave.resolve(task({ title: 'Fresh session', sortOrder: 10 }))
    await first
    await flushPromises()
    expect(api.updateTask).toHaveBeenCalledTimes(3)
    expect(api.updateTask).toHaveBeenLastCalledWith('a', { sortOrder: 20 })
    expect(store.tasks.value[0]?.sortOrder).toBe(30)
    expect(store.pendingTaskIds.has('a')).toBe(true)
    nextSave.resolve(task({ title: 'Fresh session', sortOrder: 20 }))
    await Promise.all([second, third])
    expect(api.updateTask).toHaveBeenCalledTimes(4)
    expect(store.tasks.value[0]?.sortOrder).toBe(30)
    expect(store.pendingTaskIds.size).toBe(0)
    expect(api.getTaskRange).not.toHaveBeenCalled()
    expect(api.getTaskCounts).not.toHaveBeenCalled()
  })
})

describe('useTasks mutation continuation session regressions', () => {
  const newCounts: TaskCounts = { totalTaskCount: 7, projectTaskCounts: { p1: 7 }, projectActiveTaskCounts: { p1: 7 }, totalActiveTaskCount: 7 }
  function resetToNewSession(store: ReturnType<typeof useTasks>): void {
    store.reset()
    store.tasks.value = [task({ title: 'New session', sortOrder: 91 })]
    store.setTaskCounts(newCounts)
    apiError.value = null
  }
  function expectNewSession(store: ReturnType<typeof useTasks>): void {
    expect(store.tasks.value).toEqual([task({ title: 'New session', sortOrder: 91 })])
    expect(store.taskCounts.value).toEqual(newCounts)
    expect(store.selectedRange.value).toBeNull()
    expect(store.getRangeState(week).status).toBe('idle')
    expect(store.pendingTaskIds.size).toBe(0)
    expect(store.mutationError.value).toBeNull()
    expect(apiError.value).toBeNull()
  }

  it.each(['create', 'edit', 'delete', 'status', 'detach'] as const)('rejects %s success when reset falls between persistence and its caller', async operation => {
    const store = useTasks()
    store.tasks.value = [task()]
    const save = deferred<Task>()
    const deletion = deferred<{ success: boolean }>()
    const detachment = deferred<void>()
    vi.mocked(api.createTask).mockReturnValueOnce(save.promise)
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    vi.mocked(api.changeTaskStatus).mockReturnValueOnce(save.promise)
    vi.mocked(api.deleteTask).mockReturnValueOnce(deletion.promise)
    const pending = operation === 'create' ? store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start })
      : operation === 'edit' ? store.updateTask('a', { title: 'Old session', projectId: 'p2' })
      : operation === 'delete' ? store.deleteTask(task())
      : operation === 'status' ? store.skipTask(task(), 'Old reason')
      : store.detachProject('p1', () => detachment.promise)
    const outcome = pending.catch((error: unknown) => error)
    save.resolve(task({ title: 'Old session', projectId: 'p2', status: 'skipped' }))
    deletion.resolve({ success: true })
    detachment.resolve()
    queueMicrotask(() => resetToNewSession(store))
    expect(await outcome).toMatchObject({ name: 'AbortError' })
    expectNewSession(store)
    expect(api.getTaskCounts).not.toHaveBeenCalled()
  })

  it.each(['edit', 'status', 'delete', 'create', 'detach'] as const)('suppresses %s rejection feedback and recovery after a continuation reset', async operation => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
    await store.selectRange(week)
    const failure = deferred<never>()
    vi.mocked(api.updateTask).mockReturnValueOnce(failure.promise)
    vi.mocked(api.changeTaskStatus).mockReturnValueOnce(failure.promise)
    vi.mocked(api.deleteTask).mockReturnValueOnce(failure.promise)
    vi.mocked(api.createTask).mockReturnValueOnce(failure.promise)
    const pending = operation === 'edit' ? store.updateTask('a', { date: nextWeek.start })
      : operation === 'status' ? store.skipTask(task(), 'Old reason')
      : operation === 'delete' ? store.deleteTask(task())
      : operation === 'create' ? store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start })
      : store.detachProject('p1', () => failure.promise)
    const outcome = pending.catch((error: unknown) => error)
    failure.reject(new Error('Old failure'))
    queueMicrotask(() => resetToNewSession(store))
    expect(await outcome).toMatchObject({ name: 'AbortError' })
    expectNewSession(store)
    expect(api.getTaskRange).toHaveBeenCalledOnce()
    expect(api.getTaskCounts).not.toHaveBeenCalled()
  })

  it.each(['resolve', 'reject'] as const)('protects same-ID rows from normalization %s after a continuation reset', async settle => {
    const store = useTasks()
    const originals = [task({ sortOrder: 1 }), task({ id: 'b', sortOrder: 1 }), task({ id: 'c', sortOrder: 2 })]
    store.tasks.value = originals
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const outcome = store.reorderTask(originals[2]!, originals, 1).catch((error: unknown) => error)
    if (settle === 'resolve') save.resolve(task({ sortOrder: 0 }))
    else save.reject(new Error('Old normalization failure'))
    queueMicrotask(() => resetToNewSession(store))
    expect(await outcome).toMatchObject({ name: 'AbortError' })
    expectNewSession(store)
    expect(api.updateTask).toHaveBeenCalledOnce()
    expect(api.getTaskRange).not.toHaveBeenCalled()
  })

  it.each(['resolve', 'reject'] as const)('does not install bounded recovery %s or its feedback across a reset', async settle => {
    const store = useTasks()
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
    await store.selectRange(week)
    const recovery = deferred<TaskRangeResponse>()
    vi.mocked(api.createTask).mockRejectedValueOnce(new Error('Ambiguous old create'))
    vi.mocked(api.getTaskRange).mockReturnValueOnce(recovery.promise)
    const outcome = store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start }).catch((error: unknown) => error)
    await vi.waitFor(() => expect(api.getTaskRange).toHaveBeenCalledTimes(2))
    if (settle === 'resolve') recovery.resolve(response(week, [task({ title: 'Old recovered row' })]))
    else recovery.reject(new Error('Old recovery failed'))
    // Promise.all settles before persist, then the recovery caller resumes.
    queueMicrotask(() => queueMicrotask(() => resetToNewSession(store)))
    await outcome
    expectNewSession(store)
    expect(api.getTaskCounts).not.toHaveBeenCalled()
  })

  it.each(['range', 'placement'] as const)('does not resume queued work when %s preflight recovery crosses a reset', async recoveryKind => {
    const store = useTasks()
    const originals = [task({ sortOrder: 1 }), task({ id: 'b', sortOrder: 1 }), task({ id: 'c', sortOrder: 2 })]
    if (recoveryKind === 'range') {
      vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, originals))
      await store.selectRange(week)
      vi.mocked(api.createTask).mockRejectedValueOnce(new Error('Ambiguous create'))
    } else {
      store.tasks.value = originals
      vi.mocked(api.updateTask).mockRejectedValue(new Error('Normalization failed'))
    }
    vi.mocked(api.getTaskRange).mockRejectedValueOnce(new Error('Recovery unavailable'))
    const failed = recoveryKind === 'range'
      ? store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start })
      : store.reorderTask(originals[2]!, originals, 1)
    await expect(failed).rejects.toThrow(recoveryKind === 'range' ? 'Ambiguous create' : 'Normalization failed')
    const writesBeforeRetry = vi.mocked(api.updateTask).mock.calls.length
    const readsBeforeRetry = vi.mocked(api.getTaskRange).mock.calls.length
    const recovery = deferred<TaskRangeResponse>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(recovery.promise)
    const outcome = store.updateTask('a', { title: 'Queued old edit' }).catch((error: unknown) => error)
    await vi.waitFor(() => expect(api.getTaskRange).toHaveBeenCalledTimes(readsBeforeRetry + 1))
    recovery.resolve(response(week, originals))
    queueMicrotask(() => queueMicrotask(() => {
      resetToNewSession(store)
      store.mutationError.value = 'Save failed'
    }))
    expect(await outcome).toMatchObject({ name: 'AbortError' })
    expect(store.mutationError.value).toBe('Save failed')
    store.mutationError.value = null
    expectNewSession(store)
    expect(api.updateTask).toHaveBeenCalledTimes(writesBeforeRetry)
  })

  it('rejects a committed create if reset occurs during its count continuation without changing newer counts', async () => {
    const store = useTasks()
    store.setTaskCounts(globalCounts)
    const counts = deferred<TaskCounts>()
    vi.mocked(api.createTask).mockResolvedValueOnce(task())
    vi.mocked(api.getTaskCounts).mockReturnValueOnce(counts.promise)
    const outcome = store.addTask({ title: 'Original', description: '', projectId: 'p1', date: week.start }).catch((error: unknown) => error)
    await vi.waitFor(() => expect(api.getTaskCounts).toHaveBeenCalledOnce())
    counts.resolve(globalCounts)
    queueMicrotask(() => resetToNewSession(store))
    expect(await outcome).toMatchObject({ name: 'AbortError' })
    expectNewSession(store)
  })

  it('does not patch placements or begin another write after normalization recovery crosses reset', async () => {
    const store = useTasks()
    const original = task({ sortOrder: Number.MAX_VALUE })
    store.tasks.value = [original, task({ id: 'moving', date: nextWeek.start })]
    vi.mocked(api.updateTask).mockResolvedValueOnce(task({ id: 'moving', sortOrder: 1 }))
    const recovery = deferred<TaskRangeResponse>()
    vi.mocked(api.getTaskRange).mockReturnValueOnce(recovery.promise)
    const outcome = store.updateTask('moving', { date: week.start }).catch((error: unknown) => error)
    await vi.waitFor(() => expect(api.getTaskRange).toHaveBeenCalledTimes(2))
    recovery.resolve(response(week, [task({ sortOrder: 0 }), task({ id: 'moving', sortOrder: 1 })]))
    queueMicrotask(() => queueMicrotask(() => resetToNewSession(store)))
    expect(await outcome).toMatchObject({ name: 'AbortError' })
    expectNewSession(store)
    expect(api.updateTask).toHaveBeenCalledOnce()
  })
})

describe('useTasks reviewed queue and session regressions', () => {
  it.each(['delete', 'content', 'lifecycle'] as const)('recovers the execution-time source week for a queued ambiguous %s after a failed move', async operation => {
    const store = useTasks()
    let saved: Task | undefined = task()
    vi.mocked(api.getTaskRange).mockImplementation(async range => response(range,
      saved && saved.date >= range.start && saved.date <= range.end ? [{ ...saved }] : []))
    await store.selectRange(week)
    await store.selectRange(nextWeek)
    const moveResponse = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(moveResponse.promise).mockImplementationOnce(async () => {
      saved = task({ title: 'Committed content' })
      throw new Error('Queued response lost')
    })
    vi.mocked(api.deleteTask).mockImplementationOnce(async () => {
      saved = undefined
      throw new Error('Queued response lost')
    })
    vi.mocked(api.changeTaskStatus).mockImplementationOnce(async () => {
      saved = task({ status: 'skipped', notes: 'Skip reason: Blocked' })
      throw new Error('Queued response lost')
    })
    const move = store.moveTask(task(), nextWeek.start).catch((error: unknown) => error)
    expect(store.tasks.value[0]?.date).toBe(nextWeek.start)
    const queued = (operation === 'delete' ? store.deleteTask(task())
      : operation === 'content' ? store.updateTask('a', { title: 'Committed content' })
      : store.skipTask(task(), 'Blocked')).catch((error: unknown) => error)
    moveResponse.reject(new Error('Move failed before commit'))
    expect(await move).toEqual(new Error('Move failed before commit'))
    expect(await queued).toEqual(new Error('Queued response lost'))
    await store.selectRange(week)
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.selectedTasks.value).toEqual(saved ? [saved] : [])
    expect(vi.mocked(api.getTaskRange).mock.calls.slice(-2).map(([range]) => range)).toEqual([week, nextWeek])
    expect(api.getTaskRange).toHaveBeenCalledTimes(6)
    expect(api.getTasks).not.toHaveBeenCalled()
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('rejects a legacy full read when reset runs between promise continuations', async () => {
    const store = useTasks()
    const legacy = deferred<Task[]>()
    vi.mocked(api.getTasks).mockReturnValueOnce(legacy.promise)
    const loading = store.loadTasks().then(() => null, (error: unknown) => error)
    legacy.resolve([task({ title: 'Old session' })])
    queueMicrotask(() => store.reset())
    const outcome = await loading
    expect(store.tasks.value).toEqual([])
    expect(store.selectedRange.value).toBeNull()
    expect(outcome).toMatchObject({ name: 'AbortError' })
  })

  it('rejects a late legacy full read after reset without replacing a new ready range', async () => {
    const store = useTasks()
    const legacy = deferred<Task[]>()
    vi.mocked(api.getTasks).mockReturnValueOnce(legacy.promise)
    const loading = store.loadTasks().then(() => null, (error: unknown) => error)
    store.reset()
    const current = task({ title: 'New session' })
    vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [current]))
    await store.selectRange(week)
    legacy.resolve([task({ title: 'Old session' })])
    const outcome = await loading
    expect(store.selectedRange.value).toEqual(week)
    expect(store.rangeStatus.value).toBe('ready')
    expect(store.selectedTasks.value).toEqual([current])
    expect(store.tasks.value).toEqual([current])
    expect(outcome).toMatchObject({ name: 'AbortError' })
  })
})

it('stops normalization compensation and suppresses old-session feedback after reset', async () => {
  const store = useTasks()
  const originals = [task({ sortOrder: 1 }), task({ id: 'b', sortOrder: 1 }), task({ id: 'c', sortOrder: 2 })]
  vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, originals))
  await store.selectRange(week)
  const compensation = deferred<Task>()
  vi.mocked(api.updateTask).mockResolvedValueOnce({ ...originals[0]!, sortOrder: 0 })
    .mockRejectedValueOnce(new Error('Partial save'))
    .mockReturnValueOnce(compensation.promise)
  const saving = store.reorderTask(originals[2]!, originals, 1).catch((error: unknown) => error)
  await vi.waitFor(() => expect(api.updateTask).toHaveBeenCalledTimes(3))
  store.reset()
  apiError.value = null
  compensation.resolve(originals[2]!)
  await saving
  expect(api.updateTask).toHaveBeenCalledTimes(3)
  expect(store.tasks.value).toEqual([])
  expect(store.mutationError.value).toBeNull()
  expect(apiError.value).toBeNull()
})

it.each(['editor', 'drop'] as const)('recovers both cached weeks after an ambiguous cross-week %s move failure', async method => {
  const store = useTasks()
  const moved = task({ date: nextWeek.start, sortOrder: 1 })
  vi.mocked(api.getTaskRange).mockResolvedValueOnce(response(week, [task()]))
    .mockResolvedValueOnce(response(nextWeek))
  await store.selectRange(week)
  await store.selectRange(nextWeek)
  vi.mocked(api.getTaskRange).mockImplementation(async range => response(range, range.start === nextWeek.start ? [moved] : []))
  vi.mocked(api.updateTask).mockRejectedValueOnce(new Error('Move response lost'))
  const moving = method === 'editor' ? store.updateTask('a', { date: nextWeek.start })
    : store.reorderTask(task(), [], 0, nextWeek.start)
  await expect(moving).rejects.toThrow('Move response lost')
  expect(store.selectedTasks.value).toEqual([moved])
  await store.selectRange(week)
  expect(store.selectedTasks.value).toEqual([])
  expect(api.getTasks).not.toHaveBeenCalled()
})
