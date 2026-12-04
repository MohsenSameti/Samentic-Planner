import { reactive, ref } from 'vue'
import { api, apiError } from '../api'
import { generateId } from '../utils/id'
import { activeTasksForDate, orderBetween, resolveTaskInsertion } from '../utils/taskOrder'
import type { Task } from '../types'

type PlacementPatch = Partial<Pick<Task, 'date' | 'status' | 'sortOrder'>>
interface PlacementChange {
  id: string
  before: PlacementPatch
  after: PlacementPatch
}
interface QueuedPlacement {
  plan: () => PlacementChange[]
  changes: PlacementChange[]
  additionalIds: string[]
  taskIds: readonly string[]
}

type ReorderPlan = { kind: 'update'; id: string; data: Partial<Task> }
  | { kind: 'normalize'; ordered: Task[] }
  | { kind: 'none' }

/** Owns task mutations, including the shared ordering/pending surface for both views. */
export function useTasks() {
  const tasks = ref<Task[]>([])
  const pendingTaskIds = reactive(new Set<string>())
  const mutationError = ref<'Save failed' | null>(null)
  const pendingCounts = new Map<string, number>()
  const queue: Array<() => Promise<void>> = []
  let running = false
  let needsReload = false
  const queuedPlacements: QueuedPlacement[] = []
  let changingBase = false

  const loadTasks = async (): Promise<void> => {
    const saved = await api.getTasks()
    withQueuedPlacements(() => { tasks.value = saved })
    needsReload = false
  }

  function trackPending(ids: readonly string[], delta: number): void {
    for (const id of ids) {
      const count = (pendingCounts.get(id) ?? 0) + delta
      if (count > 0) {
        pendingCounts.set(id, count)
        pendingTaskIds.add(id)
      } else {
        pendingCounts.delete(id)
        pendingTaskIds.delete(id)
      }
    }
  }

  function drain(): void {
    if (running) return
    const next = queue.shift()
    if (!next) return
    running = true
    void next().finally(() => {
      running = false
      drain()
    })
  }

  // Only persistence waits in the queue. Queued placement plans are projected
  // over the running mutation and rebased whenever its response/rollback lands.
  function withQueuedPlacements<T>(change: () => T): T {
    if (changingBase) return change()
    changingBase = true
    try {
      for (const placement of [...queuedPlacements].reverse()) applyChanges(placement.changes, true)
      return change()
    } finally {
      for (const placement of queuedPlacements) {
        trackPending(placement.additionalIds, -1)
        placement.changes = placement.plan()
        placement.additionalIds = placement.changes.map(item => item.id).filter(id => !placement.taskIds.includes(id))
        trackPending(placement.additionalIds, 1)
        applyChanges(placement.changes)
      }
      changingBase = false
    }
  }

  function removeQueuedPlacement(placement: QueuedPlacement | undefined): void {
    if (!placement) return
    withQueuedPlacements(() => {
      const index = queuedPlacements.indexOf(placement)
      if (index < 0) return
      queuedPlacements.splice(index, 1)
      trackPending(placement.additionalIds, -1)
    })
  }

  // Normalization and server-owned bottom placement can affect an entire day.
  // Serialize writes while accepting and displaying placement intent immediately.
  function mutate<T>(ids: readonly string[], operation: () => Promise<T>, plan?: () => PlacementChange[]): Promise<T> {
    trackPending(ids, 1)
    const placement: QueuedPlacement | undefined = plan
      ? { plan, changes: [], additionalIds: [], taskIds: ids } : undefined
    if (placement) withQueuedPlacements(() => { queuedPlacements.push(placement) })
    const result = new Promise<T>((resolve, reject) => {
      queue.push(async () => {
        try {
          if (needsReload) await loadTasks()
          mutationError.value = null
          const operationResult = withQueuedPlacements(() => {
            removeQueuedPlacement(placement)
            return operation()
          })
          const value = await operationResult
          trackPending(ids, -1)
          resolve(value)
        } catch (error: unknown) {
          removeQueuedPlacement(placement)
          mutationError.value = 'Save failed'
          trackPending(ids, -1)
          reject(error)
        }
      })
    })
    drain()
    return result
  }

  function patchTask(id: string, data: Partial<Task>): void {
    withQueuedPlacements(() => {
      const index = tasks.value.findIndex(task => task.id === id)
      const current = tasks.value[index]
      if (current) tasks.value[index] = { ...current, ...data }
    })
  }

  function placementChange(task: Task, after: PlacementPatch): PlacementChange {
    const before: PlacementPatch = {}
    if (after.date !== undefined) before.date = task.date
    if (after.status !== undefined) before.status = task.status
    if (after.sortOrder !== undefined) before.sortOrder = task.sortOrder
    return { id: task.id, before, after }
  }

  function applyChanges(changes: readonly PlacementChange[], rollback = false): void {
    withQueuedPlacements(() => {
      for (const change of changes) patchTask(change.id, rollback ? change.before : change.after)
    })
  }

  async function reloadPlacements(changes: readonly PlacementChange[]): Promise<void> {
    const saved = await api.getTasks()
    withQueuedPlacements(() => {
      for (const change of changes) {
        const task = saved.find(item => item.id === change.id)
        if (!task) {
          tasks.value = tasks.value.filter(item => item.id !== change.id)
          continue
        }
        const patch: PlacementPatch = {}
        if (change.after.date !== undefined) patch.date = task.date
        if (change.after.status !== undefined) patch.status = task.status
        if (change.after.sortOrder !== undefined) patch.sortOrder = task.sortOrder
        patchTask(task.id, { ...patch, updatedAt: task.updatedAt })
      }
    })
    needsReload = false
  }

  function planUpdate(id: string, data: Partial<Task>): { changes: PlacementChange[]; normalizedPlacement: boolean } {
    const current = tasks.value.find(task => task.id === id)
    const changes: PlacementChange[] = []
    let normalizedPlacement = false
    if (current) {
      const after: PlacementPatch = {}
      if (data.date !== undefined && data.date !== current.date) after.date = data.date
      if (data.sortOrder !== undefined) after.sortOrder = data.sortOrder
      const date = data.date ?? current.date
      const status = data.status ?? current.status
      if (status === 'active' && (current.status !== 'active' || date !== current.date)) {
        if (current.status !== 'active') after.status = 'active'
        const destination = activeTasksForDate(tasks.value, date, id)
        const order = orderBetween(destination.at(-1)?.sortOrder)
        if (order === null) {
          normalizedPlacement = true
          destination.forEach((task, index) => changes.push(placementChange(task, { sortOrder: index })))
        }
        after.sortOrder = order ?? destination.length
      }
      if (Object.keys(after).length > 0) changes.push(placementChange(current, after))
    }
    return { changes, normalizedPlacement }
  }

  async function saveUpdate(id: string, data: Partial<Task>): Promise<Task> {
    const { changes, normalizedPlacement } = planUpdate(id, data)
    const additionalIds = changes.filter(change => change.id !== id).map(change => change.id)
    trackPending(additionalIds, 1)
    applyChanges(changes)
    try {
      const updated = await api.updateTask(id, data)
      patchTask(id, { ...updated, updatedAt: updated.updatedAt ?? Date.now() })
      if (normalizedPlacement) {
        // The server normalizes exceptional append cases itself; reconcile all
        // affected orders rather than just the moved task's response.
        needsReload = true
        await reloadPlacements(changes)
      }
      return updated
    } catch (error: unknown) {
      applyChanges(changes, true)
      if (changes.some(change => Object.keys(change.after).length > 0)) apiError.value = 'Save failed'
      if (normalizedPlacement) {
        needsReload = true
        try { await reloadPlacements(changes) } catch { /* The next write must reload before proceeding. */ }
      }
      throw error
    } finally {
      trackPending(additionalIds, -1)
    }
  }

  const addTask = (
    taskData: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'sortOrder' | 'status' | 'notes'> & { notes?: string },
  ): Promise<Task> => mutate([], async () => {
    const destination = activeTasksForDate(tasks.value, taskData.date)
    const willNormalize = orderBetween(destination.at(-1)?.sortOrder) === null
    const task = await api.createTask({
      ...taskData, id: generateId(), status: 'active', notes: taskData.notes ?? '',
    })
    withQueuedPlacements(() => { tasks.value.push(task) })
    if (willNormalize) {
      needsReload = true
      await reloadPlacements(destination.map(item => placementChange(item, { sortOrder: item.sortOrder })))
    }
    return task
  })

  const updateTask = (id: string, data: Partial<Task>): Promise<Task> =>
    mutate([id], () => saveUpdate(id, data), () => planUpdate(id, data).changes)

  const toggleTaskStatus = (task: Task): Promise<void> => {
    const status = task.status === 'completed' || task.status === 'cancelled' ? 'active' : 'completed'
    return updateTask(task.id, { status }).then(() => undefined)
  }

  const changeTaskStatus = (task: Task, status: 'skipped' | 'cancelled', reason: string): Promise<void> =>
    mutate([task.id], async () => {
      const updated = await api.changeTaskStatus(task.id, status, reason)
      patchTask(task.id, updated)
    })

  const cancelTask = (task: Task, reason = ''): Promise<void> => changeTaskStatus(task, 'cancelled', reason)
  const skipTask = (task: Task, reason = ''): Promise<void> => changeTaskStatus(task, 'skipped', reason)
  const restoreTask = async (task: Task): Promise<void> => { await updateTask(task.id, { status: 'active' }) }
  const unskipTask = async (task: Task): Promise<void> => { await updateTask(task.id, { status: 'active' }) }

  const deleteTask = (task: Task): Promise<void> => mutate([task.id], async () => {
    await api.deleteTask(task.id)
    withQueuedPlacements(() => { tasks.value = tasks.value.filter(item => item.id !== task.id) })
  })

  const moveTask = async (task: Task, date: string): Promise<void> => { await updateTask(task.id, { date }) }

  function normalizedChanges(ordered: readonly Task[]): PlacementChange[] {
    return ordered.flatMap((task, index) => task.sortOrder === index
      ? [] : [placementChange(task, { sortOrder: index })])
  }

  async function saveNormalizedOrder(ordered: readonly Task[]): Promise<void> {
    const changes = normalizedChanges(ordered)
    const ids = changes.map(change => change.id)
    const attempted: PlacementChange[] = []
    trackPending(ids, 1)
    applyChanges(changes)
    try {
      for (const change of changes) {
        attempted.push(change)
        const updated = await api.updateTask(change.id, change.after)
        patchTask(change.id, { sortOrder: updated.sortOrder, updatedAt: updated.updatedAt })
      }
    } catch (error: unknown) {
      // No batch endpoint exists. Compensate even the failed request (its
      // response may have been lost after commit), then confirm server state.
      for (const change of attempted.reverse()) {
        try { await api.updateTask(change.id, change.before) } catch { /* Reload resolves partial compensation. */ }
      }
      applyChanges(changes, true)
      needsReload = true
      try { await reloadPlacements(changes) } catch { /* Block subsequent writes until reload succeeds. */ }
      apiError.value = 'Save failed'
      throw error
    } finally {
      trackPending(ids, -1)
    }
  }

  function planReorder(taskId: string, visibleIds: readonly string[], insertionIndex: number, date?: string): ReorderPlan {
    const current = tasks.value.find(task => task.id === taskId)
    if (!current || current.status !== 'active') return { kind: 'none' }
    if (date !== undefined && date !== current.date) return { kind: 'update', id: taskId, data: { date } }
    const day = activeTasksForDate(tasks.value, current.date)
    const insertion = resolveTaskInsertion(day, taskId, visibleIds, insertionIndex)
    if (insertion.unchanged) return { kind: 'none' }
    const order = orderBetween(insertion.ordered[insertion.index - 1]?.sortOrder, insertion.ordered[insertion.index + 1]?.sortOrder)
    return order === null ? { kind: 'normalize', ordered: insertion.ordered }
      : { kind: 'update', id: taskId, data: { sortOrder: order } }
  }

  /** Same-day slots use visible neighbours; cross-day drops always append to the complete day. */
  const reorderTask = (task: Task, visibleTasks: readonly Task[], insertionIndex: number, date?: string): Promise<void> => {
    const visibleIds = visibleTasks.map(item => item.id)
    const plan = () => planReorder(task.id, visibleIds, insertionIndex, date)
    return mutate([task.id], async () => {
      const placement = plan()
      if (placement.kind === 'normalize') await saveNormalizedOrder(placement.ordered)
      else if (placement.kind === 'update') await saveUpdate(placement.id, placement.data)
    }, () => {
      const placement = plan()
      if (placement.kind === 'normalize') return normalizedChanges(placement.ordered)
      if (placement.kind === 'update') return planUpdate(placement.id, placement.data).changes
      return []
    })
  }

  const moveTaskPriority = (task: Task, direction: 'up' | 'down', visibleTasks: readonly Task[]): Promise<void> => {
    const current = tasks.value.find(item => item.id === task.id)
    if (!current || current.status !== 'active') return Promise.resolve()
    const ids = new Set(visibleTasks.map(item => item.id))
    const visible = activeTasksForDate(tasks.value, current.date).filter(item => ids.has(item.id))
    const index = visible.findIndex(item => item.id === task.id)
    const slot = index + (direction === 'up' ? -1 : 1)
    if (index < 0 || slot < 0 || slot >= visible.length) return Promise.resolve()
    return reorderTask(task, visible, slot)
  }

  /** `all` returns the live array; callers must mutate through the shared operations. */
  function tasksForProject(projectId: string): Task[] {
    return projectId === 'all' ? tasks.value : tasks.value.filter(task => task.projectId === projectId)
  }

  return {
    tasks, pendingTaskIds, mutationError, loadTasks, addTask, updateTask,
    toggleTaskStatus, cancelTask, restoreTask, skipTask, unskipTask, deleteTask,
    moveTask, reorderTask, moveTaskPriority, tasksForProject,
  }
}
