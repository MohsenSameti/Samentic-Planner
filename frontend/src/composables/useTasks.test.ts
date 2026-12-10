/**
 * Tests for the `useTasks` composable.
 *
 * The composable wraps `api` calls with local `ref`-backed state, so
 * the strategy is to stub the `api` module and assert on both the
 * returned refs and the methods that mutate them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compareTasksByStatus } from '../utils/taskSort'
import { useTasks } from './useTasks.js'
import type { Task, TaskRangeResponse } from '../types/index.js'

// Stub the entire `api` module so the composable sees a deterministic
// surface — the composable never sees the real network, only `api.*`.
vi.mock('../api.js', async () => ({
  resetApiSession: vi.fn(),
  apiError: (await import('vue')).ref<string | null>(null),
  api: {
    getTasks: vi.fn(),
    getTaskRange: vi.fn(),
    getTaskCounts: vi.fn(),
    createTask: vi.fn(),
    updateTask: vi.fn(),
    changeTaskStatus: vi.fn(),
    deleteTask: vi.fn(),
  },
}))

import { api, apiError } from '../api.js'

const mockTask = (overrides: Partial<Task> = {}): Task => ({
  id: 't1',
  projectId: 'p1',
  title: 'Test',
  description: '',
  date: '2024-01-01',
  status: 'active',
  notes: '',
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
})

describe('useTasks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('initializes with an empty task list', () => {
    const { tasks } = useTasks()
    expect(tasks.value).toEqual([])
  })

  it('loadTasks populates the ref', async () => {
    const seed = [mockTask({ id: 't1' }), mockTask({ id: 't2' })]
    vi.mocked(api.getTasks).mockResolvedValue(seed)
    const { tasks, loadTasks } = useTasks()
    await loadTasks()
    expect(tasks.value).toEqual(seed)
  })

  it('addTask calls api.createTask and appends the result', async () => {
    const created = mockTask({ id: 'new' })
    vi.mocked(api.createTask).mockResolvedValue(created)
    const { tasks, addTask } = useTasks()
    const result = await addTask({
      title: 'New',
      projectId: 'p1',
      description: '',
      date: '2024-01-01',
    })
    expect(result).toEqual(created)
    expect(tasks.value).toContainEqual(created)
    expect(api.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'New',
        status: 'active',
        notes: '',
      }),
    )
  })

  it('forwards notes on creation instead of replacing them with an empty value', async () => {
    const notes = '  Progress\nResult  '
    vi.mocked(api.createTask).mockResolvedValue(mockTask({ notes }))
    const { addTask } = useTasks()
    await addTask({ title: 'New', projectId: '', description: 'Intent', date: '2024-01-01', notes })
    expect(api.createTask).toHaveBeenCalledWith(expect.objectContaining({ notes }))
  })

  it('changes lifecycle status through the server command, updating local state only after success', async () => {
    const { tasks, skipTask } = useTasks()
    const original = mockTask({ notes: 'Progress' })
    tasks.value = [original]
    vi.mocked(api.changeTaskStatus).mockRejectedValueOnce(new Error('offline'))
    await expect(skipTask(original, 'Blocked')).rejects.toThrow('offline')
    expect(tasks.value[0]).toEqual(original)
    const saved = mockTask({ status: 'skipped', notes: 'Newer progress\nSkip reason: Blocked' })
    vi.mocked(api.changeTaskStatus).mockResolvedValueOnce(saved)
    await skipTask(original, 'Blocked')
    expect(api.changeTaskStatus).toHaveBeenLastCalledWith('t1', 'skipped', 'Blocked')
    expect(tasks.value[0]).toEqual(saved)
  })

  it('updateTask replaces the matching task in the list', async () => {
    const existing = mockTask({ id: 't1', title: 'Old' })
    const updated = mockTask({ id: 't1', title: 'New' })
    vi.mocked(api.updateTask).mockResolvedValue(updated)
    const { tasks, updateTask } = useTasks()
    tasks.value = [existing]
    const result = await updateTask('t1', { title: 'New' })
    expect(result).toEqual(updated)
    expect(tasks.value[0]?.title).toBe('New')
  })

  it('updateTask does nothing if the id is not in the list', async () => {
    const updated = mockTask({ id: 'other' })
    vi.mocked(api.updateTask).mockResolvedValue(updated)
    const { tasks, updateTask } = useTasks()
    const original = mockTask({ id: 't1' })
    tasks.value = [original]
    await updateTask('other', { title: 'X' })
    expect(tasks.value[0]?.title).toBe('Test')
  })

  it('toggleTaskStatus flips active <-> completed', async () => {
    const t = mockTask({ id: 't1', status: 'active' })
    vi.mocked(api.updateTask).mockResolvedValue(mockTask({ id: 't1', status: 'completed' }))
    const { tasks, toggleTaskStatus } = useTasks()
    tasks.value = [t]
    await toggleTaskStatus(t)
    expect(api.updateTask).toHaveBeenCalledWith('t1', { status: 'completed' })

    await toggleTaskStatus(mockTask({ id: 't1', status: 'completed' }))
    expect(api.updateTask).toHaveBeenLastCalledWith('t1', { status: 'active' })
  })

  it('toggleTaskStatus overrides skipped -> completed (one-click)', async () => {
    // Skip and complete are mutually exclusive: clicking the checkbox
    // on a skipped task completes it directly, no need to unskip
    // first. See spec acceptance criteria for state transitions.
    vi.mocked(api.updateTask).mockResolvedValue(mockTask({ id: 't1', status: 'completed' }))
    const { toggleTaskStatus } = useTasks()
    await toggleTaskStatus(mockTask({ id: 't1', status: 'skipped' }))
    expect(api.updateTask).toHaveBeenCalledWith('t1', { status: 'completed' })
  })

  it('toggleTaskStatus on a cancelled task restores it to active', async () => {
    // Regression: clicking the checkbox on a cancelled task has
    // historically un-cancelled it (set to active). The kebab
    // `Restore` is the documented affordance, but the checkbox click
    // should keep working as a fallback. Don't route cancelled
    // straight to completed (which would skip the active state).
    vi.mocked(api.updateTask).mockResolvedValue(mockTask({ id: 't1', status: 'active' }))
    const { toggleTaskStatus } = useTasks()
    await toggleTaskStatus(mockTask({ id: 't1', status: 'cancelled' }))
    expect(api.updateTask).toHaveBeenCalledWith('t1', { status: 'active' })
  })

  it('skipTask sets status to skipped', async () => {
    vi.mocked(api.changeTaskStatus).mockResolvedValue(mockTask({ id: 't1', status: 'skipped' }))
    const { skipTask } = useTasks()
    await skipTask(mockTask({ id: 't1', status: 'active' }))
    expect(api.changeTaskStatus).toHaveBeenCalledWith('t1', 'skipped', '')
  })

  it('skipTask sets status to skipped on a completed task (one-click override)', async () => {
    vi.mocked(api.changeTaskStatus).mockResolvedValue(mockTask({ id: 't1', status: 'skipped' }))
    const { skipTask } = useTasks()
    await skipTask(mockTask({ id: 't1', status: 'completed' }))
    expect(api.changeTaskStatus).toHaveBeenCalledWith('t1', 'skipped', '')
  })

  it('unskipTask sets status back to active', async () => {
    vi.mocked(api.updateTask).mockResolvedValue(mockTask({ id: 't1', status: 'active' }))
    const { unskipTask } = useTasks()
    await unskipTask(mockTask({ id: 't1', status: 'skipped' }))
    expect(api.updateTask).toHaveBeenCalledWith('t1', { status: 'active' })
  })

  it('cancelTask sets status to cancelled', async () => {
    vi.mocked(api.changeTaskStatus).mockResolvedValue(mockTask({ id: 't1', status: 'cancelled' }))
    const { cancelTask } = useTasks()
    await cancelTask(mockTask({ id: 't1' }))
    expect(api.changeTaskStatus).toHaveBeenCalledWith('t1', 'cancelled', '')
  })

  it('restoreTask sets status back to active', async () => {
    vi.mocked(api.updateTask).mockResolvedValue(mockTask({ id: 't1', status: 'active' }))
    const { restoreTask } = useTasks()
    await restoreTask(mockTask({ id: 't1', status: 'cancelled' }))
    expect(api.updateTask).toHaveBeenCalledWith('t1', { status: 'active' })
  })

  it('deleteTask removes the task from the list', async () => {
    vi.mocked(api.deleteTask).mockResolvedValue({ success: true })
    const { tasks, deleteTask } = useTasks()
    tasks.value = [mockTask({ id: 't1' }), mockTask({ id: 't2' })]
    await deleteTask(mockTask({ id: 't1' }))
    expect(tasks.value).toHaveLength(1)
    expect(tasks.value[0]?.id).toBe('t2')
  })

  it('moveTask calls updateTask with the new date', async () => {
    vi.mocked(api.updateTask).mockResolvedValue(mockTask({ id: 't1', date: '2024-02-01' }))
    const { moveTask } = useTasks()
    await moveTask(mockTask({ id: 't1' }), '2024-02-01')
    expect(api.updateTask).toHaveBeenCalledWith('t1', { date: '2024-02-01' })
  })

  describe('tasksForProject', () => {
    it('returns the live tasks ref for "all"', () => {
      const { tasks, tasksForProject } = useTasks()
      tasks.value = [mockTask({ id: 't1' })]
      const result = tasksForProject('all')
      expect(result).toBe(tasks.value)
    })

    it('filters by projectId otherwise', () => {
      const { tasks, tasksForProject } = useTasks()
      tasks.value = [
        mockTask({ id: 't1', projectId: 'p1' }),
        mockTask({ id: 't2', projectId: 'p2' }),
      ]
      const filtered = tasksForProject('p1')
      expect(filtered).toHaveLength(1)
      expect(filtered[0]?.id).toBe('t1')
    })
  })
})


function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const orderedIds = (tasks: Task[]) => [...tasks].sort(compareTasksByStatus).map(task => task.id)

function seedPriority() {
  const store = useTasks()
  store.tasks.value = [
    mockTask({ id: 'a', sortOrder: 10 }),
    mockTask({ id: 'hidden1', projectId: 'p2', sortOrder: 20 }),
    mockTask({ id: 'b', sortOrder: 30 }),
    mockTask({ id: 'hidden2', projectId: 'p2', sortOrder: 40 }),
    mockTask({ id: 'c', sortOrder: 50 }),
  ]
  vi.mocked(api.updateTask).mockImplementation(async (id, data) => {
    const current = store.tasks.value.find(task => task.id === id)
    if (!current) throw new Error('missing task')
    return { ...current, ...data }
  })
  return store
}

describe('useTasks queued mutation intent', () => {
  beforeEach(() => vi.resetAllMocks())

  it('captures repeated checkbox clicks as completion while the displayed task is still active', async () => {
    const store = seedPriority()
    const original = { ...store.tasks.value[0]! }
    const firstSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(firstSave.promise)
    const first = store.toggleTaskStatus(store.tasks.value[0]!)
    expect(store.tasks.value[0]!.status).toBe('active')
    const second = store.toggleTaskStatus(store.tasks.value[0]!)
    firstSave.resolve({ ...original, status: 'completed' })
    await Promise.all([first, second])
    expect(vi.mocked(api.updateTask).mock.calls).toEqual([
      ['a', { status: 'completed' }], ['a', { status: 'completed' }],
    ])
    expect(store.tasks.value[0]).toMatchObject({ status: 'completed', sortOrder: 10 })
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it.each(['menu', 'drag'] as const)('shows queued %s priority immediately and preserves it across a stale title response', async method => {
    const store = seedPriority()
    const original = { ...store.tasks.value[0]! }
    const titleSave = deferred<Task>()
    const orderSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(titleSave.promise).mockReturnValueOnce(orderSave.promise)
    const title = store.updateTask('a', { title: 'Saved title' })
    const reorder = method === 'menu'
      ? store.moveTaskPriority(store.tasks.value[0]!, 'down', store.tasksForProject('p1'))
      : store.reorderTask(store.tasks.value[0]!, store.tasksForProject('p1'), 1)
    expect(orderedIds(store.tasks.value)).toEqual(['hidden1', 'b', 'hidden2', 'a', 'c'])
    expect(store.pendingTaskIds.has('a')).toBe(true)
    expect(api.updateTask).toHaveBeenCalledExactlyOnceWith('a', { title: 'Saved title' })
    titleSave.resolve({ ...original, title: 'Saved title' })
    await title
    expect(store.tasks.value[0]).toMatchObject({ title: 'Saved title', sortOrder: 45 })
    expect(store.pendingTaskIds.has('a')).toBe(true)
    await vi.waitFor(() => expect(api.updateTask).toHaveBeenLastCalledWith('a', { sortOrder: 45 }))
    orderSave.resolve({ ...original, title: 'Saved title', sortOrder: 45 })
    await reorder
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it.each(['move', 'editor', 'drop'] as const)('shows queued %s date placement immediately while another task saves', async method => {
    const store = seedPriority()
    const moving = { ...store.tasks.value[0]! }
    const blocker = { ...store.tasks.value[2]! }
    store.tasks.value.push(mockTask({ id: 'destination', projectId: 'p2', date: '2024-01-02', sortOrder: 100 }))
    const titleSave = deferred<Task>()
    const dateSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(titleSave.promise).mockReturnValueOnce(dateSave.promise)
    const title = store.updateTask('b', { title: 'Saved title' })
    const move = method === 'move' ? store.moveTask(moving, '2024-01-02')
      : method === 'editor' ? store.updateTask('a', { date: '2024-01-02' })
      : store.reorderTask(moving, [], 0, '2024-01-02')
    expect(store.tasks.value[0]).toMatchObject({ date: '2024-01-02', sortOrder: 101, status: 'active' })
    expect([...store.pendingTaskIds].sort()).toEqual(['a', 'b'])
    expect(api.updateTask).toHaveBeenCalledExactlyOnceWith('b', { title: 'Saved title' })
    titleSave.resolve({ ...blocker, title: 'Saved title' })
    await title
    expect(store.tasks.value[0]).toMatchObject({ date: '2024-01-02', sortOrder: 101 })
    await vi.waitFor(() => expect(api.updateTask).toHaveBeenLastCalledWith('a', { date: '2024-01-02' }))
    dateSave.resolve({ ...moving, date: '2024-01-02', sortOrder: 101 })
    await move
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it.each([true, false])('preserves a later reorder when an earlier reorder succeeds=%s and rolls back to the reconciled placement', async succeeds => {
    const store = seedPriority()
    const original = { ...store.tasks.value[0]! }
    const firstSave = deferred<Task>()
    const secondSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(firstSave.promise).mockReturnValueOnce(secondSave.promise)
    const first = store.moveTaskPriority(store.tasks.value[0]!, 'down', store.tasksForProject('p1'))
    const firstOutcome = first.then(() => null, (error: unknown) => error)
    const second = store.moveTaskPriority(store.tasks.value[0]!, 'down', store.tasksForProject('p1'))
    expect(orderedIds(store.tasks.value)).toEqual(['hidden1', 'b', 'hidden2', 'c', 'a'])
    if (succeeds) firstSave.resolve({ ...original, sortOrder: 45 })
    else firstSave.reject(new Error('first failed'))
    expect(await firstOutcome).toEqual(succeeds ? null : new Error('first failed'))
    expect(store.tasks.value[0]!.sortOrder).toBe(51)
    expect(api.updateTask).toHaveBeenLastCalledWith('a', { sortOrder: 51 })
    secondSave.reject(new Error('second failed'))
    await expect(second).rejects.toThrow('second failed')
    expect(store.tasks.value[0]!.sortOrder).toBe(succeeds ? 45 : 10)
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it.each([true, false])('rebases a later date move on an earlier move succeeding=%s without losing newer placement or edits', async succeeds => {
    const store = seedPriority()
    const original = { ...store.tasks.value[0]! }
    store.tasks.value.push(mockTask({ id: 'destination', date: '2024-01-02', sortOrder: 100 }))
    const firstSave = deferred<Task>()
    const secondSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(firstSave.promise).mockReturnValueOnce(secondSave.promise)
    const first = store.moveTask(original, '2024-01-02')
    const firstOutcome = first.then(() => null, (error: unknown) => error)
    const second = store.moveTask(store.tasks.value[0]!, '2024-01-03')
    expect(store.tasks.value[0]).toMatchObject({ date: '2024-01-03', sortOrder: 0 })
    store.tasks.value[0]!.notes = 'New local notes'
    if (succeeds) firstSave.resolve({ ...original, date: '2024-01-02', sortOrder: 200, notes: 'New local notes' })
    else firstSave.reject(new Error('first failed'))
    expect(await firstOutcome).toEqual(succeeds ? null : new Error('first failed'))
    expect(store.tasks.value[0]).toMatchObject({ date: '2024-01-03', sortOrder: 0 })
    secondSave.reject(new Error('second failed'))
    await expect(second).rejects.toThrow('second failed')
    expect(store.tasks.value[0]).toMatchObject({
      date: succeeds ? '2024-01-02' : original.date,
      sortOrder: succeeds ? 200 : original.sortOrder,
      notes: 'New local notes',
    })
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('preserves a queued date move while partial normalization failure reloads authoritative placements', async () => {
    const store = seedPriority()
    const originals = [mockTask({ id: 'a', sortOrder: 1 }), mockTask({ id: 'b', sortOrder: 1 }), mockTask({ id: 'c', sortOrder: 2 })]
    store.tasks.value = originals.map(task => ({ ...task }))
    const firstSave = deferred<Task>()
    const reload = deferred<TaskRangeResponse>()
    const dateSave = deferred<Task>()
    vi.mocked(api.updateTask).mockImplementation(async (id, patch) => {
      if (patch.date) return dateSave.promise
      const original = originals.find(task => task.id === id)!
      return { ...original, ...patch }
    }).mockReturnValueOnce(firstSave.promise).mockRejectedValueOnce(new Error('partial failure'))
    vi.mocked(api.getTaskRange).mockReturnValueOnce(reload.promise)
    const reorder = store.reorderTask(store.tasks.value[2]!, store.tasks.value, 1)
    const outcome = reorder.then(() => null, (error: unknown) => error)
    const move = store.moveTask(store.tasks.value[1]!, '2024-01-02')
    expect(store.tasks.value[1]).toMatchObject({ date: '2024-01-02', sortOrder: 0 })
    firstSave.resolve({ ...originals[0]!, sortOrder: 0 })
    await vi.waitFor(() => expect(api.getTaskRange).toHaveBeenCalledOnce())
    expect(store.tasks.value[1]).toMatchObject({ date: '2024-01-02', sortOrder: 0 })
    reload.resolve({ start: '2024-01-01', end: '2024-01-07', tasks: originals })
    expect(await outcome).toEqual(new Error('partial failure'))
    expect(store.tasks.value[1]).toMatchObject({ date: '2024-01-02', sortOrder: 0 })
    expect(store.pendingTaskIds.has('b')).toBe(true)
    dateSave.resolve({ ...originals[1]!, date: '2024-01-02', sortOrder: 0 })
    await move
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('removes queued optimistic placement when a required recovery reload prevents its save', async () => {
    const store = seedPriority()
    const originals = [mockTask({ id: 'a', sortOrder: 1 }), mockTask({ id: 'b', sortOrder: 1 }), mockTask({ id: 'c', sortOrder: 2 })]
    store.tasks.value = originals.map(task => ({ ...task }))
    const firstSave = deferred<Task>()
    vi.mocked(api.updateTask).mockRejectedValue(new Error('offline')).mockReturnValueOnce(firstSave.promise)
    vi.mocked(api.getTaskRange).mockRejectedValue(new Error('cannot reload'))
    const reorder = store.reorderTask(store.tasks.value[2]!, store.tasks.value, 1)
    const reorderOutcome = reorder.then(() => null, (error: unknown) => error)
    const move = store.moveTask(store.tasks.value[1]!, '2024-01-02')
    const moveOutcome = move.then(() => null, (error: unknown) => error)
    expect(store.tasks.value[1]).toMatchObject({ date: '2024-01-02', sortOrder: 0 })
    firstSave.reject(new Error('offline'))
    expect(await reorderOutcome).toEqual(new Error('offline'))
    expect(await moveOutcome).toEqual(new Error('cannot reload'))
    expect(api.updateTask).not.toHaveBeenCalledWith('b', { date: '2024-01-02' })
    expect(store.tasks.value).toEqual(originals)
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('shows and tracks queued normalization before an unrelated save finishes', async () => {
    const store = seedPriority()
    const blocker = mockTask({ id: 'blocker', date: '2024-01-03' })
    store.tasks.value = [mockTask({ id: 'a', sortOrder: 1 }), mockTask({ id: 'b', sortOrder: 1 }), mockTask({ id: 'c', sortOrder: 2 }), blocker]
    const titleSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(titleSave.promise)
    const title = store.updateTask('blocker', { title: 'Saved title' })
    const reorder = store.reorderTask(store.tasks.value[2]!, store.tasks.value.slice(0, 3), 1)
    expect(store.tasks.value.slice(0, 3).map(task => task.sortOrder)).toEqual([0, 2, 1])
    expect([...store.pendingTaskIds].sort()).toEqual(['a', 'b', 'blocker', 'c'])
    expect(api.updateTask).toHaveBeenCalledOnce()
    titleSave.resolve({ ...blocker, title: 'Saved title' })
    await Promise.all([title, reorder])
    expect(store.tasks.value.slice(0, 3).map(task => task.sortOrder)).toEqual([0, 2, 1])
    expect(store.pendingTaskIds.size).toBe(0)
  })
})

describe('useTasks priority mutations', () => {
  beforeEach(() => vi.clearAllMocks())

  it('optimistically changes adjacent visible priority with one write, keeping hidden relative order', async () => {
    const store = seedPriority()
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const moving = store.tasks.value[0]!
    const result = store.moveTaskPriority(moving, 'down', store.tasksForProject('p1'))
    expect(orderedIds(store.tasks.value)).toEqual(['hidden1', 'b', 'hidden2', 'a', 'c'])
    expect(store.pendingTaskIds.has('a')).toBe(true)
    expect(api.updateTask).toHaveBeenCalledExactlyOnceWith('a', { sortOrder: 45 })
    save.resolve({ ...moving, sortOrder: 45 })
    await result
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('moves up using visible neighbours and recognizes visible edge/no-op requests', async () => {
    const store = seedPriority()
    await store.moveTaskPriority(store.tasks.value[4]!, 'up', store.tasksForProject('p1'))
    expect(orderedIds(store.tasks.value)).toEqual(['a', 'hidden1', 'c', 'b', 'hidden2'])
    expect(api.updateTask).toHaveBeenCalledExactlyOnceWith('c', { sortOrder: 25 })
    vi.mocked(api.updateTask).mockClear()
    await store.moveTaskPriority(store.tasks.value[0]!, 'up', store.tasksForProject('p1'))
    await store.reorderTask(store.tasks.value[0]!, store.tasksForProject('p1'), 0)
    expect(api.updateTask).not.toHaveBeenCalled()
  })

  it.each(['completed', 'skipped', 'cancelled'] as const)('rejects forged %s reorder requests without writes', async status => {
    const store = seedPriority()
    store.tasks.value[0]!.status = status
    await store.reorderTask(mockTask({ id: 'a' }), store.tasks.value, 2, '2024-01-02')
    expect(api.updateTask).not.toHaveBeenCalled()
    expect(store.tasks.value[0]!.date).toBe('2024-01-01')
  })

  it('rolls back only order on failure and exposes a localized error key', async () => {
    const store = seedPriority()
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const result = store.moveTaskPriority(store.tasks.value[0]!, 'down', store.tasksForProject('p1'))
    store.tasks.value[0]!.notes = 'Unrelated local edit'
    save.reject(new Error('offline'))
    await expect(result).rejects.toThrow('offline')
    expect(orderedIds(store.tasks.value)).toEqual(['a', 'hidden1', 'b', 'hidden2', 'c'])
    expect(store.tasks.value[0]!.notes).toBe('Unrelated local edit')
    expect(store.mutationError.value).toBe('Save failed')
    expect(apiError.value).toBe('Save failed')
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('appends cross-day drops against all projects and reconciles server placement', async () => {
    const store = seedPriority()
    store.tasks.value.push(mockTask({ id: 'destination', projectId: 'p2', date: '2024-01-02', sortOrder: 100 }))
    const moving = store.tasks.value[0]!
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const result = store.reorderTask(moving, [], 0, '2024-01-02')
    expect(store.tasks.value[0]).toMatchObject({ date: '2024-01-02', status: 'active', sortOrder: 101 })
    expect(api.updateTask).toHaveBeenCalledExactlyOnceWith('a', { date: '2024-01-02' })
    save.resolve({ ...moving, date: '2024-01-02', sortOrder: 200 })
    await result
    expect(store.tasks.value[0]!.sortOrder).toBe(200)
  })

  it('optimistically places editor date moves at the complete active bottom and rolls back date/order only', async () => {
    const store = seedPriority()
    store.tasks.value.push(mockTask({ id: 'destination', projectId: 'p2', date: '2024-01-02', sortOrder: 100 }))
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const result = store.updateTask('a', { date: '2024-01-02', title: 'New title' })
    expect(store.tasks.value[0]).toMatchObject({ date: '2024-01-02', sortOrder: 101 })
    store.tasks.value[0]!.notes = 'Keep me'
    save.reject(new Error('offline'))
    await expect(result).rejects.toThrow('offline')
    expect(store.tasks.value[0]).toMatchObject({ date: '2024-01-01', sortOrder: 10, notes: 'Keep me' })
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it.each(['restoreTask', 'unskipTask', 'toggleTaskStatus'] as const)('optimistically appends %s reactivation against all projects', async method => {
    const store = seedPriority()
    const original = { ...store.tasks.value[0]!, status: method === 'unskipTask' ? 'skipped' as const : method === 'restoreTask' ? 'cancelled' as const : 'completed' as const }
    store.tasks.value[0] = original
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const result = store[method](original)
    expect(store.tasks.value[0]).toMatchObject({ status: 'active', sortOrder: 51 })
    save.resolve({ ...original, status: 'active', sortOrder: 51 })
    await result
    expect(api.updateTask).toHaveBeenCalledExactlyOnceWith('a', { status: 'active' })
  })

  it('preserves non-active move status/order and does not reset unchanged active dates', async () => {
    const store = seedPriority()
    store.tasks.value[0]!.status = 'completed'
    await store.moveTask(store.tasks.value[0]!, '2024-01-02')
    expect(store.tasks.value[0]).toMatchObject({ status: 'completed', sortOrder: 10 })
    await store.updateTask('b', { date: '2024-01-01' })
    expect(store.tasks.value[2]!.sortOrder).toBe(30)
  })

  it('serializes lifecycle commands behind reorder and retains pending state until all queued writes finish', async () => {
    const store = seedPriority()
    const moving = store.tasks.value[0]!
    const save = deferred<Task>()
    const statusSave = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    vi.mocked(api.changeTaskStatus).mockReturnValueOnce(statusSave.promise)
    const reorder = store.moveTaskPriority(moving, 'down', store.tasksForProject('p1'))
    const skip = store.skipTask(moving, 'Blocked')
    expect(api.changeTaskStatus).not.toHaveBeenCalled()
    save.resolve({ ...moving, sortOrder: 45 })
    await reorder
    expect(store.pendingTaskIds.has('a')).toBe(true)
    statusSave.resolve({ ...moving, sortOrder: 45, status: 'skipped', notes: 'Skip reason: Blocked' })
    await skip
    expect(store.tasks.value[0]).toMatchObject({ status: 'skipped', sortOrder: 45, notes: 'Skip reason: Blocked' })
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('continues a queued newer mutation after rollback without applying stale status', async () => {
    const store = seedPriority()
    const first = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(first.promise)
    const reorder = store.moveTaskPriority(store.tasks.value[0]!, 'down', store.tasksForProject('p1'))
    const complete = store.toggleTaskStatus(store.tasks.value[0]!)
    first.reject(new Error('offline'))
    await expect(reorder).rejects.toThrow('offline')
    await complete
    expect(store.tasks.value[0]).toMatchObject({ status: 'completed', sortOrder: 10 })
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('normalizes only exhausted gaps and persists every changed task in requested order', async () => {
    const store = seedPriority()
    store.tasks.value = [mockTask({ id: 'a', sortOrder: 1 }), mockTask({ id: 'b', sortOrder: 1 }), mockTask({ id: 'c', sortOrder: 2 })]
    await store.reorderTask(store.tasks.value[2]!, store.tasks.value, 1)
    expect(orderedIds(store.tasks.value)).toEqual(['a', 'c', 'b'])
    expect(store.tasks.value.map(task => task.sortOrder)).toEqual([0, 2, 1])
    expect(api.updateTask).toHaveBeenCalledTimes(3)
    expect(api.updateTask).toHaveBeenCalledWith('a', { sortOrder: 0 })
    expect(api.updateTask).toHaveBeenCalledWith('b', { sortOrder: 2 })
    expect(api.updateTask).toHaveBeenCalledWith('c', { sortOrder: 1 })
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('compensates attempted normalization writes and reloads authoritative state after partial failure', async () => {
    const store = seedPriority()
    const originals = [mockTask({ id: 'a', sortOrder: 1 }), mockTask({ id: 'b', sortOrder: 1 }), mockTask({ id: 'c', sortOrder: 2 })]
    store.tasks.value = originals.map(task => ({ ...task }))
    vi.mocked(api.updateTask).mockResolvedValueOnce({ ...originals[0]!, sortOrder: 0 }).mockRejectedValueOnce(new Error('partial failure'))
    vi.mocked(api.getTaskRange).mockResolvedValueOnce({ start: '2024-01-01', end: '2024-01-07', tasks: originals })
    await expect(store.reorderTask(originals[2]!, originals, 1)).rejects.toThrow('partial failure')
    expect(api.updateTask).toHaveBeenCalledWith('a', { sortOrder: 1 })
    expect(api.updateTask).toHaveBeenCalledWith('c', { sortOrder: 2 })
    expect(api.getTaskRange).toHaveBeenCalledOnce()
    expect(store.tasks.value).toEqual(originals)
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('blocks subsequent writes until authoritative reload succeeds when normalization recovery fails', async () => {
    const store = seedPriority()
    const originals = [mockTask({ id: 'a', sortOrder: 1 }), mockTask({ id: 'b', sortOrder: 1 }), mockTask({ id: 'c', sortOrder: 2 })]
    store.tasks.value = originals.map(task => ({ ...task }))
    vi.mocked(api.updateTask).mockRejectedValue(new Error('offline'))
    vi.mocked(api.getTaskRange).mockRejectedValue(new Error('cannot reload'))
    await expect(store.reorderTask(originals[2]!, originals, 1)).rejects.toThrow('offline')
    const writes = vi.mocked(api.updateTask).mock.calls.length
    await expect(store.updateTask('a', { title: 'New' })).rejects.toThrow('cannot reload')
    expect(api.updateTask).toHaveBeenCalledTimes(writes)
    vi.mocked(api.getTaskRange).mockResolvedValue({ start: '2024-01-01', end: '2024-01-07', tasks: originals })
    vi.mocked(api.updateTask).mockResolvedValue({ ...originals[0]!, title: 'New' })
    await store.updateTask('a', { title: 'New' })
    expect(store.tasks.value[0]!.title).toBe('New')
    expect(store.pendingTaskIds.size).toBe(0)
  })
})


describe('useTasks normalization recovery', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([0, 1, 2])('recovers all attempted writes when normalization fails at write %s', async failedIndex => {
    const store = seedPriority()
    const originals = [mockTask({ id: 'a', sortOrder: 1 }), mockTask({ id: 'b', sortOrder: 1 }), mockTask({ id: 'c', sortOrder: 2 })]
    store.tasks.value = originals.map(task => ({ ...task }))
    let calls = 0
    vi.mocked(api.updateTask).mockImplementation(async (id, patch) => {
      if (calls++ === failedIndex) throw new Error('save failed')
      const original = originals.find(task => task.id === id)!
      return { ...original, ...patch }
    })
    vi.mocked(api.getTaskRange).mockResolvedValue({ start: '2024-01-01', end: '2024-01-07', tasks: originals })
    await expect(store.reorderTask(originals[2]!, originals, 1)).rejects.toThrow('save failed')
    expect(store.tasks.value).toEqual(originals)
    expect(api.updateTask).toHaveBeenCalledTimes((failedIndex + 1) * 2)
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('reconciles actual persisted order when compensation fails, preserving unrelated local edits', async () => {
    const store = seedPriority()
    const originals = [mockTask({ id: 'a', sortOrder: 1 }), mockTask({ id: 'b', sortOrder: 1 }), mockTask({ id: 'c', sortOrder: 2 })]
    store.tasks.value = originals.map(task => ({ ...task }))
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise).mockRejectedValue(new Error('offline'))
    // First write committed; its compensation and the next write fail.
    vi.mocked(api.getTaskRange).mockResolvedValue({ start: '2024-01-01', end: '2024-01-07', tasks: [{ ...originals[0]!, sortOrder: 0 }, originals[1]!, originals[2]!] })
    const result = store.reorderTask(originals[2]!, originals, 1)
    store.tasks.value[0]!.notes = 'Newer local notes'
    save.resolve({ ...originals[0]!, sortOrder: 0 })
    await expect(result).rejects.toThrow('offline')
    expect(store.tasks.value[0]).toMatchObject({ sortOrder: 0, notes: 'Newer local notes' })
    expect(store.pendingTaskIds.size).toBe(0)
  })

  it('reconciles every server-normalized destination order after an exhausted active date append', async () => {
    const store = seedPriority()
    const moving = store.tasks.value[0]!
    const destination = mockTask({ id: 'destination', projectId: 'p2', date: '2024-01-02', sortOrder: Number.MAX_VALUE })
    store.tasks.value.push(destination)
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const saved = { ...moving, date: destination.date, sortOrder: 1 }
    vi.mocked(api.getTaskRange).mockResolvedValue({ start: '2024-01-01', end: '2024-01-07', tasks: [saved, { ...destination, sortOrder: 0 }] })
    const result = store.moveTask(moving, destination.date)
    expect(store.tasks.value[0]).toMatchObject({ date: destination.date, sortOrder: 1 })
    expect(store.tasks.value.at(-1)!.sortOrder).toBe(0)
    expect(store.pendingTaskIds.has('destination')).toBe(true)
    save.resolve(saved)
    await result
    expect(store.tasks.value.find(task => task.id === 'destination')!.sortOrder).toBe(0)
    expect(store.pendingTaskIds.size).toBe(0)
    expect(api.getTaskRange).toHaveBeenCalledOnce()
  })
})


describe('useTasks placement rollback compatibility', () => {
  beforeEach(() => vi.clearAllMocks())

  it('preserves specific lifecycle API error feedback', async () => {
    const store = seedPriority()
    apiError.value = 'Status conflict'
    vi.mocked(api.changeTaskStatus).mockRejectedValueOnce(new Error('Status conflict'))
    await expect(store.skipTask(store.tasks.value[0]!)).rejects.toThrow('Status conflict')
    expect(apiError.value).toBe('Status conflict')
  })

  it('rolls back combined reactivation/date placement without affecting unrelated fields', async () => {
    const store = seedPriority()
    store.tasks.value[0]!.status = 'cancelled'
    store.tasks.value.push(mockTask({ id: 'target', date: '2024-01-02', projectId: 'p2', sortOrder: 100 }))
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const result = store.updateTask('a', { status: 'active', date: '2024-01-02', sortOrder: -10 })
    expect(store.tasks.value[0]).toMatchObject({ status: 'active', date: '2024-01-02', sortOrder: 101 })
    store.tasks.value[0]!.description = 'Keep this description'
    save.reject(new Error('offline'))
    await expect(result).rejects.toThrow('offline')
    expect(store.tasks.value[0]).toMatchObject({ status: 'cancelled', date: '2024-01-01', sortOrder: 10, description: 'Keep this description' })
  })

  it('tracks every affected normalization task until persistence finishes', async () => {
    const store = seedPriority()
    store.tasks.value = [mockTask({ id: 'a', sortOrder: 1 }), mockTask({ id: 'b', sortOrder: 1 }), mockTask({ id: 'c', sortOrder: 2 })]
    const save = deferred<Task>()
    vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
    const result = store.reorderTask(store.tasks.value[2]!, store.tasks.value, 1)
    expect([...store.pendingTaskIds].sort()).toEqual(['a', 'b', 'c'])
    save.resolve(mockTask({ id: 'a', sortOrder: 0 }))
    await result
    expect(store.pendingTaskIds.size).toBe(0)
  })
})

describe('useTasks creation placement reconciliation', () => {
  beforeEach(() => vi.clearAllMocks())

  it('reconciles server-normalized existing orders when creating at an exhausted day bottom', async () => {
    const store = seedPriority()
    const destination = mockTask({ id: 'destination', projectId: 'p2', sortOrder: Number.MAX_VALUE })
    store.tasks.value = [destination]
    const created = mockTask({ id: 'created', sortOrder: 1 })
    vi.mocked(api.createTask).mockResolvedValueOnce(created)
    vi.mocked(api.getTaskRange).mockResolvedValueOnce({ start: '2024-01-01', end: '2024-01-07', tasks: [{ ...destination, sortOrder: 0 }, created] })
    await store.addTask({ projectId: 'p1', title: 'New', description: '', date: destination.date })
    expect(orderedIds(store.tasks.value)).toEqual(['destination', 'created'])
    expect(store.tasks.value.find(task => task.id === 'destination')!.sortOrder).toBe(0)
    expect(api.getTaskRange).toHaveBeenCalledOnce()
  })
})

it('does not roll back an unchanged status when only date/order placement fails', async () => {
  const store = seedPriority()
  const save = deferred<Task>()
  vi.mocked(api.updateTask).mockReturnValueOnce(save.promise)
  const result = store.moveTask(store.tasks.value[0]!, '2024-01-02')
  store.tasks.value[0]!.status = 'completed'
  save.reject(new Error('offline'))
  await expect(result).rejects.toThrow('offline')
  expect(store.tasks.value[0]).toMatchObject({ date: '2024-01-01', sortOrder: 10, status: 'completed' })
})
