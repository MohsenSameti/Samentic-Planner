import { computed, reactive, ref } from 'vue'
import { api, apiError, resetApiSession } from '../api'
import { generateId } from '../utils/id'
import { activeTasksForDate, orderBetween, resolveTaskInsertion } from '../utils/taskOrder'
import type { EnableRecurrence, EnableRecurrenceResponse, EditRecurrence, DeleteRecurrence, RecurrenceInvalidation, RecurrenceMutationResponse, RecurrenceSourceIntent, Task, TaskCounts, TaskDateRange, TaskRangeResponse } from '../types'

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

export interface TaskRangeState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: string | null
}

const rangeKey = (range: TaskDateRange): string => `${range.start}/${range.end}`
const containsDate = (range: TaskDateRange, date: string): boolean => date >= range.start && date <= range.end

/** Owns task mutations, including the shared ordering/pending surface for both views. */
export function useTasks() {
  const tasks = ref<Task[]>([])
  const pendingTaskIds = reactive(new Set<string>())
  const mutationError = ref<'Save failed' | null>(null)
  const pendingCounts = new Map<string, number>()
  const queue: Array<{ run: () => Promise<void>; cancel: () => void }> = []
  let running = false
  let needsReload = false
  const queuedPlacements: QueuedPlacement[] = []
  let changingBase = false
  let revision = 0
  let session = 0
  let recoveryChanges: readonly PlacementChange[] = []
  let recoveryRanges: TaskDateRange[] = []
  const idleWaiters = new Set<() => void>()
  const selectedRange = ref<TaskDateRange | null>(null)
  const ranges = reactive(new Map<string, TaskRangeState & { range: TaskDateRange }>())
  const requests = new Map<string, { controller: AbortController; promise: Promise<void> }>()
  const taskCounts = ref<TaskCounts | null>(null)
  let countsRequest = 0

  function getRangeState(range: TaskDateRange): TaskRangeState {
    return ranges.get(rangeKey(range)) ?? { status: 'idle', error: null }
  }
  const rangeStatus = computed(() => selectedRange.value ? getRangeState(selectedRange.value).status : 'idle')
  const rangeError = computed(() => selectedRange.value ? getRangeState(selectedRange.value).error : null)
  // The aggregate collection also contains cached weeks. Only this surface is safe
  // to render under the selected destination heading.
  const selectedTasks = computed(() => rangeStatus.value === 'ready' && selectedRange.value
    ? tasks.value.filter(task => containsDate(selectedRange.value!, task.date)) : [])

  function waitUntilIdle(): Promise<void> {
    return new Promise(resolve => { idleWaiters.add(resolve) })
  }

  function installRange(range: TaskDateRange, saved: Task[]): void {
    withQueuedPlacements(() => {
      const ids = new Set(saved.map(task => task.id))
      tasks.value = tasks.value.filter(task => !containsDate(range, task.date) && !ids.has(task.id)).concat(saved)
    })
  }

  function invalidateRanges(affected: readonly TaskDateRange[] = [...ranges.values()].map(item => item.range)): void {
    for (const range of affected) {
      const key = rangeKey(range)
      requests.get(key)?.controller.abort()
      requests.delete(key)
      ranges.set(key, { range: { ...range }, status: 'idle', error: null })
    }
  }

  async function fetchRange(range: TaskDateRange, force = false): Promise<void> {
    const key = rangeKey(range)
    if (!force && getRangeState(range).status === 'ready') return
    const existing = requests.get(key)
    if (existing) return existing.promise
    const controller = new AbortController()
    ranges.set(key, { range: { ...range }, status: 'loading', error: null })
    const currentSession = session
    const promise = (async () => {
      try {
        while (!controller.signal.aborted && currentSession === session) {
          if (running || queue.length) {
            await waitUntilIdle()
            continue
          }
          const startedAt = revision
          let saved: TaskRangeResponse
          try {
            saved = await api.getTaskRange(range, controller.signal)
          } catch (error: unknown) {
            if (!controller.signal.aborted && (startedAt !== revision || running || queue.length)) continue
            throw error
          }
          if (controller.signal.aborted || currentSession !== session) return
          if (startedAt !== revision || running || queue.length) continue
          installRange(range, saved.tasks)
          if (saved.taskCounts) setTaskCounts(saved.taskCounts)
          ranges.set(key, { range: { ...range }, status: 'ready', error: null })
          return
        }
      } catch (error: unknown) {
        if (!controller.signal.aborted && currentSession === session) {
          ranges.set(key, { range: { ...range }, status: 'error', error: error instanceof Error ? error.message : 'Unable to load tasks' })
          if (selectedRange.value && rangeKey(selectedRange.value) === key) {
            await reconcileCounts(controller.signal)
            if (controller.signal.aborted || currentSession !== session) return
          }
        }
      } finally {
        if (requests.get(key)?.controller === controller) requests.delete(key)
      }
    })()
    requests.set(key, { controller, promise })
    return promise
  }

  const selectRange = async (range: TaskDateRange): Promise<void> => {
    const destination = { ...range }
    let abandonedRead = false
    for (const [key, request] of requests) {
      if (key !== rangeKey(destination)) {
        abandonedRead = true
        request.controller.abort()
        requests.delete(key)
        const previous = ranges.get(key)
        if (previous) ranges.set(key, { ...previous, status: 'idle', error: null })
      }
    }
    selectedRange.value = destination
    if (abandonedRead) {
      // Cancelling the response cannot undo server-side occurrence generation.
      // A fresh range supplies counts; a cached destination needs its own read.
      ++countsRequest
      taskCounts.value = null
      if (getRangeState(destination).status === 'ready') void reconcileCounts()
    }
    await fetchRange(destination)
  }

  const retryRange = async (): Promise<void> => {
    if (selectedRange.value) await fetchRange(selectedRange.value, true)
  }

  function setTaskCounts(counts: TaskCounts): void {
    ++countsRequest
    taskCounts.value = { ...counts, projectTaskCounts: { ...counts.projectTaskCounts }, projectActiveTaskCounts: { ...counts.projectActiveTaskCounts } }
  }

  async function refreshTaskCounts(signal?: AbortSignal): Promise<void> {
    const requestId = ++countsRequest
    const currentSession = session
    try {
      const saved = await api.getTaskCounts(signal)
      if (currentSession === session && requestId === countsRequest && !signal?.aborted) taskCounts.value = saved
    } catch (error: unknown) {
      if (currentSession === session && requestId === countsRequest && !signal?.aborted) taskCounts.value = null
      throw error
    }
  }

  async function reconcileCounts(signal?: AbortSignal): Promise<void> {
    if (!selectedRange.value && taskCounts.value === null) return
    // A committed write remains successful if the separate count read fails.
    // Null means unavailable, never a misleading count from partial task rows.
    taskCounts.value = null
    try { await refreshTaskCounts(signal) } catch { /* The confirmation caller can retry refreshTaskCounts. */ }
  }

  function reset(): void {
    resetApiSession()
    ++session
    ++revision
    ++countsRequest
    // In-flight persistence can outlive authentication. Retire its queue now;
    // the old drain finalizer must not release a new session's running write.
    for (const queued of queue.splice(0)) queued.cancel()
    running = false
    for (const resolve of idleWaiters) resolve()
    idleWaiters.clear()
    invalidateRanges()
    ranges.clear()
    selectedRange.value = null
    tasks.value = []
    taskCounts.value = null
    needsReload = false
    recoveryChanges = []
    recoveryRanges = []
    queuedPlacements.splice(0)
    pendingCounts.clear()
    pendingTaskIds.clear()
    mutationError.value = null
  }

  function assertSession(expected: number): void {
    if (expected !== session) throw new DOMException('Session changed', 'AbortError')
  }

  // Callers must assert again after awaiting: reset can run between this
  // persistence continuation and the caller's state writes.
  async function persist<T>(operation: () => Promise<T>): Promise<T> {
    const expected = session
    try {
      const value = await operation()
      assertSession(expected)
      return value
    } catch (error: unknown) {
      assertSession(expected)
      throw error
    }
  }

  function rangesForDates(dates: readonly string[]): TaskDateRange[] {
    const affected = new Map<string, TaskDateRange>()
    for (const date of [...new Set(dates)].sort()) {
      const cached = [...ranges.values()].filter(item => containsDate(item.range, date))
      if (cached.length) {
        for (const item of cached) affected.set(rangeKey(item.range), item.range)
      } else if (![...affected.values()].some(range => containsDate(range, date))) {
        // Recovery still uses seven bounded dates when no navigation range owns
        // a moved-to date. Clamp at the last representable ISO week.
        const start = date > '9999-12-25' ? '9999-12-25' : date
        const end = new Date(`${start}T00:00:00.000Z`)
        end.setUTCDate(end.getUTCDate() + 6)
        const range = { start, end: end.toISOString().slice(0, 10) }
        affected.set(rangeKey(range), range)
      }
    }
    return [...affected.values()]
  }

  const loadTasks = async (): Promise<void> => {
    if (selectedRange.value) return fetchRange(selectedRange.value, true)
    const currentSession = session
    const saved = await persist(() => api.getTasks())
    assertSession(currentSession)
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
    if (!next) {
      for (const resolve of idleWaiters) resolve()
      idleWaiters.clear()
      return
    }
    const currentSession = session
    running = true
    void next.run().finally(() => {
      if (currentSession !== session) return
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
  async function reloadRecoveryRanges(): Promise<void> {
    const currentSession = session
    const affected = [...recoveryRanges]
    const saved = await persist(() => Promise.all(affected.map(range => api.getTaskRange(range))))
    assertSession(currentSession)
    for (const result of saved) installRange(result, result.tasks)
    if (saved.some(result => result.taskCounts)) await reconcileCounts()
    assertSession(currentSession)
    for (const range of affected) ranges.set(rangeKey(range), { range, status: 'ready', error: null })
    recoveryRanges = []
  }

  function mutate<T>(ids: readonly string[], operation: () => Promise<T>, plan?: () => PlacementChange[], dates: readonly string[] = []): Promise<T> {
    const currentSession = session
    const affectedDates = [...dates, ...ids.flatMap(id => tasks.value.find(task => task.id === id)?.date ?? [])]
    ++revision
    trackPending(ids, 1)
    const placement: QueuedPlacement | undefined = plan
      ? { plan, changes: [], additionalIds: [], taskIds: ids } : undefined
    if (placement) withQueuedPlacements(() => { queuedPlacements.push(placement) })
    const result = new Promise<T>((resolve, reject) => {
      queue.push({ cancel: () => reject(new DOMException('Session changed', 'AbortError')), run: async () => {
        try {
          assertSession(currentSession)
          if (recoveryRanges.length) await reloadRecoveryRanges()
          assertSession(currentSession)
          if (needsReload) await reloadPlacements(recoveryChanges)
          assertSession(currentSession)
          mutationError.value = null
          const operationResult = withQueuedPlacements(() => {
            removeQueuedPlacement(placement)
            // Prior writes may have rolled back or recovered a different source
            // date. Capture the base before projecting later queued placements.
            affectedDates.push(...ids.flatMap(id => tasks.value.find(task => task.id === id)?.date ?? []))
            return operation()
          })
          const value = await operationResult
          assertSession(currentSession)
          ++revision
          trackPending(ids, -1)
          resolve(value)
        } catch (error: unknown) {
          if (currentSession !== session) {
            reject(new DOMException('Session changed', 'AbortError'))
            return
          }
          removeQueuedPlacement(placement)
          ++revision
          if (currentSession === session) {
            if (selectedRange.value) {
              const affected = rangesForDates(affectedDates.length ? affectedDates : [selectedRange.value.start])
              recoveryRanges = [...new Map([...recoveryRanges, ...affected].map(range => [rangeKey(range), range])).values()]
              try { await reloadRecoveryRanges() } catch {
                if (currentSession === session) {
                  for (const range of recoveryRanges) ranges.set(rangeKey(range), { range, status: 'error', error: 'Unable to load tasks' })
                }
              }
            }
            if (currentSession === session) await reconcileCounts()
            if (currentSession === session) {
              mutationError.value = 'Save failed'
              trackPending(ids, -1)
            }
          }
          reject(currentSession === session ? error : new DOMException('Session changed', 'AbortError'))
        }
      } })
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
    const currentSession = session
    recoveryChanges = changes
    const dates = changes.flatMap(change => [change.before.date, change.after.date, tasks.value.find(task => task.id === change.id)?.date]
      .filter((date): date is string => date !== undefined))
    const savedRanges = await persist(() => Promise.all(rangesForDates(dates).map(range => api.getTaskRange(range))))
    const saved = savedRanges.flatMap(result => result.tasks)
    assertSession(currentSession)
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
      // Range reads may materialize recurrence rows while reconciling ordering.
      const knownIds = new Set(tasks.value.map(task => task.id))
      for (const task of saved) {
        if (knownIds.has(task.id)) continue
        tasks.value.push(task)
        knownIds.add(task.id)
      }
    })
    if (savedRanges.some(result => result.taskCounts)) await reconcileCounts()
    assertSession(currentSession)
    needsReload = false
    recoveryChanges = []
  }

  function assertDateUnchanged(id: string, date: string | undefined, supplied?: Task): void {
    const current = tasks.value.find(task => task.id === id) ?? supplied
    if (current?.recurrence && date !== undefined && date !== current.date) {
      throw new Error('Recurring occurrences cannot change date')
    }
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
    const currentSession = session
    assertDateUnchanged(id, data.date)
    const { changes, normalizedPlacement } = planUpdate(id, data)
    const additionalIds = changes.filter(change => change.id !== id).map(change => change.id)
    trackPending(additionalIds, 1)
    applyChanges(changes)
    try {
      const updated = await persist(() => api.updateTask(id, data))
      assertSession(currentSession)
      patchTask(id, { ...updated, updatedAt: updated.updatedAt ?? Date.now() })
      if (normalizedPlacement) {
        // The server normalizes exceptional append cases itself; reconcile all
        // affected orders rather than just the moved task's response.
        needsReload = true
        await reloadPlacements(changes)
      }
      assertSession(currentSession)
      if (data.projectId !== undefined || data.status !== undefined) await reconcileCounts()
      assertSession(currentSession)
      return updated
    } catch (error: unknown) {
      assertSession(currentSession)
      applyChanges(changes, true)
      if (changes.some(change => Object.keys(change.after).length > 0)) apiError.value = 'Save failed'
      if (normalizedPlacement) {
        needsReload = true
        try { await reloadPlacements(changes) } catch { /* The next write must reload before proceeding. */ }
      }
      throw error
    } finally {
      if (currentSession === session) trackPending(additionalIds, -1)
    }
  }

  const addTask = (
    taskData: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'sortOrder' | 'status' | 'notes'> & { notes?: string },
  ): Promise<Task> => mutate([], async () => {
    const currentSession = session
    const destination = activeTasksForDate(tasks.value, taskData.date)
    const willNormalize = orderBetween(destination.at(-1)?.sortOrder) === null
    const task = await persist(() => api.createTask({
      ...taskData, id: generateId(), status: 'active', notes: taskData.notes ?? '',
    }))
    assertSession(currentSession)
    withQueuedPlacements(() => { tasks.value.push(task) })
    if (willNormalize) {
      needsReload = true
      await reloadPlacements(destination.map(item => placementChange(item, { sortOrder: item.sortOrder })))
    }
    assertSession(currentSession)
    await reconcileCounts()
    assertSession(currentSession)
    return task
  }, undefined, [taskData.date])

  const updateTask = async (id: string, data: Partial<Task>): Promise<Task> => {
    assertDateUnchanged(id, data.date)
    return mutate([id], () => saveUpdate(id, data), () => planUpdate(id, data).changes, data.date === undefined ? [] : [data.date])
  }

  function invalidateRecurrence(span: RecurrenceInvalidation): void {
    const affected = [...ranges.values()].filter(({ range }) => range.end >= span.from && (!span.through || range.start <= span.through)).map(item => item.range)
    invalidateRanges(affected)
    withQueuedPlacements(() => {
      tasks.value = tasks.value.filter(task => task.recurrence?.seriesId !== span.seriesId
        || task.date < span.from || (span.through !== undefined && task.date > span.through))
    })
  }

  async function reconcileRecurrence(response: RecurrenceMutationResponse): Promise<void> {
    const currentSession = session
    invalidateRecurrence(response.invalidation)
    withQueuedPlacements(() => {
      if (response.task) {
        const saved = response.task
        tasks.value = tasks.value.filter(task => task.id !== saved.id).concat(saved)
      }
    })
    setTaskCounts(response.taskCounts)
    const selected = selectedRange.value
    if (!selected || getRangeState(selected).status === 'ready') return
    // This read is inside the serialized writer; fetchRange would wait for itself.
    ranges.set(rangeKey(selected), { range: selected, status: 'loading', error: null })
    try {
      const saved = await persist(() => api.getTaskRange(selected))
      assertSession(currentSession)
      installRange(selected, saved.tasks)
      if (saved.taskCounts) setTaskCounts(saved.taskCounts)
      ranges.set(rangeKey(selected), { range: selected, status: 'ready', error: null })
    } catch (error: unknown) {
      assertSession(currentSession)
      ranges.set(rangeKey(selected), { range: selected, status: 'error', error: error instanceof Error ? error.message : 'Unable to load tasks' })
      // The command committed. Recover global counts independently and retry the range, not the command.
      await reconcileCounts()
      assertSession(currentSession)
    }
  }

  function conversionResponse(saved: EnableRecurrenceResponse): RecurrenceMutationResponse {
    const { invalidation, taskCounts: counts, ...task } = saved
    return { task, taskCounts: counts, invalidation }
  }

  function uncertainRecurrence(id: string, scope: 'occurrence' | 'future'): void {
    const task = tasks.value.find(task => task.id === id)
    if (task?.recurrence) invalidateRecurrence({ seriesId: task.recurrence.seriesId, from: task.date, through: scope === 'occurrence' ? task.date : undefined })
  }

  const enableRecurrence = (id: string, config: EnableRecurrence): Promise<Task> => mutate([id], async () => {
    const currentSession = session
    try {
      const saved = await persist(() => api.enableRecurrence(id, config))
      assertSession(currentSession)
      const response = conversionResponse(saved)
      await reconcileRecurrence(response)
      assertSession(currentSession)
      return response.task!
    } catch (error: unknown) {
      assertSession(currentSession)
      uncertainRecurrence(id, 'future')
      const source = tasks.value.find(task => task.id === id)
      if (source) invalidateRanges([...ranges.values()].filter(({ range }) => range.end >= source.date).map(item => item.range))
      throw error
    }
  })

  const editRecurrence = (id: string, command: EditRecurrence): Promise<Task | null> => mutate([id], async () => {
    const currentSession = session
    try {
      const response = await persist(() => api.editRecurrence(id, command))
      assertSession(currentSession)
      await reconcileRecurrence(response)
      assertSession(currentSession)
      return response.task
    } catch (error: unknown) {
      assertSession(currentSession)
      uncertainRecurrence(id, command.scope)
      throw error
    }
  })

  const deleteRecurrence = (task: Task, command: DeleteRecurrence): Promise<void> => mutate([task.id], async () => {
    const currentSession = session
    try {
      const response = await persist(() => api.deleteRecurrence(task.id, command))
      assertSession(currentSession)
      await reconcileRecurrence(response)
      assertSession(currentSession)
    } catch (error: unknown) {
      assertSession(currentSession)
      uncertainRecurrence(task.id, command.scope)
      throw error
    }
  }, undefined, [task.date])

  const stopRecurrence = (task: Task): Promise<void> => mutate([task.id], async () => {
    const currentSession = session
    try {
      const response = await persist(() => api.stopRecurrence(task.id))
      assertSession(currentSession)
      await reconcileRecurrence(response)
      assertSession(currentSession)
    } catch (error: unknown) {
      assertSession(currentSession)
      uncertainRecurrence(task.id, 'future')
      throw error
    }
  }, undefined, [task.date])

  /** Phase4B retains operationId AND immutable intent after failure; new intent gets a new ID. */
  const addRecurringTask = (operationId: string, intent: RecurrenceSourceIntent): Promise<Task> => mutate([], async () => {
    const currentSession = session
    const source = await persist(() => api.createRecurrenceSource(operationId, intent))
    assertSession(currentSession)
    withQueuedPlacements(() => { tasks.value = tasks.value.filter(task => task.id !== source.task.id).concat(source.task) })
    setTaskCounts(source.taskCounts)
    let saved: EnableRecurrenceResponse
    try { saved = await persist(() => api.enableRecurrenceSource(operationId, intent)) } catch (error: unknown) {
      assertSession(currentSession)
      invalidateRanges([...ranges.values()].filter(({ range }) => range.end >= intent.task.date).map(item => item.range))
      throw error
    }
    assertSession(currentSession)
    const response = conversionResponse(saved)
    await reconcileRecurrence(response)
    assertSession(currentSession)
    return response.task!
  }, undefined, [intent.task.date])

  const toggleTaskStatus = (task: Task): Promise<void> => {
    const status = task.status === 'completed' || task.status === 'cancelled' ? 'active' : 'completed'
    return updateTask(task.id, { status }).then(() => undefined)
  }

  const changeTaskStatus = (task: Task, status: 'skipped' | 'cancelled', reason: string): Promise<void> =>
    mutate([task.id], async () => {
      const currentSession = session
      const updated = await persist(() => api.changeTaskStatus(task.id, status, reason))
      assertSession(currentSession)
      patchTask(task.id, updated)
      await reconcileCounts()
      assertSession(currentSession)
    })

  const cancelTask = (task: Task, reason = ''): Promise<void> => changeTaskStatus(task, 'cancelled', reason)
  const skipTask = (task: Task, reason = ''): Promise<void> => changeTaskStatus(task, 'skipped', reason)
  const restoreTask = async (task: Task): Promise<void> => { await updateTask(task.id, { status: 'active' }) }
  const unskipTask = async (task: Task): Promise<void> => { await updateTask(task.id, { status: 'active' }) }

  const deleteTask = (task: Task): Promise<void> => mutate([task.id], async () => {
    const currentSession = session
    await persist(() => api.deleteTask(task.id))
    assertSession(currentSession)
    withQueuedPlacements(() => { tasks.value = tasks.value.filter(item => item.id !== task.id) })
    await reconcileCounts()
    assertSession(currentSession)
  })

  const detachProject = (projectId: string, persistProject: () => Promise<void>): Promise<void> =>
    mutate(tasks.value.filter(task => task.projectId === projectId).map(task => task.id), async () => {
      const currentSession = session
      await persist(persistProject)
      assertSession(currentSession)
      withQueuedPlacements(() => {
        for (const task of tasks.value) if (task.projectId === projectId) task.projectId = ''
      })
      await reconcileCounts()
      assertSession(currentSession)
    })

  const moveTask = async (task: Task, date: string): Promise<void> => {
    assertDateUnchanged(task.id, date, task)
    await updateTask(task.id, { date })
  }

  function normalizedChanges(ordered: readonly Task[]): PlacementChange[] {
    return ordered.flatMap((task, index) => task.sortOrder === index
      ? [] : [placementChange(task, { sortOrder: index })])
  }

  async function saveNormalizedOrder(ordered: readonly Task[]): Promise<void> {
    const currentSession = session
    const changes = normalizedChanges(ordered)
    const ids = changes.map(change => change.id)
    const attempted: PlacementChange[] = []
    trackPending(ids, 1)
    applyChanges(changes)
    try {
      for (const change of changes) {
        attempted.push(change)
        const updated = await persist(() => api.updateTask(change.id, change.after))
        assertSession(currentSession)
        patchTask(change.id, { sortOrder: updated.sortOrder, updatedAt: updated.updatedAt })
      }
    } catch (error: unknown) {
      assertSession(currentSession)
      // No batch endpoint exists. Compensate even the failed request (its
      // response may have been lost after commit), then confirm server state.
      for (const change of attempted.reverse()) {
        assertSession(currentSession)
        try { await persist(() => api.updateTask(change.id, change.before)) } catch { /* Reload resolves partial compensation. */ }
      }
      assertSession(currentSession)
      applyChanges(changes, true)
      needsReload = true
      try { await reloadPlacements(changes) } catch { /* Block subsequent writes until reload succeeds. */ }
      assertSession(currentSession)
      apiError.value = 'Save failed'
      throw error
    } finally {
      if (currentSession === session) trackPending(ids, -1)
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
  const reorderTask = async (task: Task, visibleTasks: readonly Task[], insertionIndex: number, date?: string): Promise<void> => {
    assertDateUnchanged(task.id, date, task)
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
    }, date === undefined ? [] : [date])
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
    enableRecurrence, editRecurrence, deleteRecurrence, stopRecurrence, addRecurringTask,
    selectedRange, selectedTasks, rangeStatus, rangeError, getRangeState,
    selectRange, retryRange, invalidateRanges, reset,
    taskCounts, setTaskCounts, refreshTaskCounts, detachProject,
    toggleTaskStatus, cancelTask, restoreTask, skipTask, unskipTask, deleteTask,
    moveTask, reorderTask, moveTaskPriority, tasksForProject,
  }
}
