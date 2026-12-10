import {
  onBeforeUnmount, onMounted, readonly, shallowRef, watch,
  type InjectionKey, type Ref, type WatchSource,
} from 'vue'
import type { Task } from '../types'
import { geometryFromRows, type ListGeometry } from '../utils/listGeometry'

export interface TaskDragSource {
  readonly taskId: string
  readonly date: string
}

export interface TaskDragDestination {
  readonly date: string
  /** Visible active slot after removing the source on same-day moves. */
  readonly insertionIndex: number
  readonly visibleTaskIds: readonly string[]
  /** Indicator offset relative to the list, never to the scroll owner. */
  readonly offset: number
}

/** Getters keep geometry and filtered tasks fresh while the owning element scrolls. */
export interface TaskDragTarget {
  readonly date: string
  getActiveTaskIds(): readonly string[]
  getGeometry(): ListGeometry
  getListElement(): HTMLElement | null
  getScrollElement(): HTMLElement | null
}

export interface TaskDragRequest {
  readonly source: TaskDragSource
  readonly destination: TaskDragDestination
}

export interface TaskDragSession {
  readonly source: Readonly<Ref<TaskDragSource | null>>
  readonly destination: Readonly<Ref<TaskDragDestination | null>>
  start(task: Pick<Task, 'id' | 'date' | 'status' | 'recurrence'>): boolean
  over(target: TaskDragTarget, clientY: number): void
  leave(date: string): void
  takeDrop(): TaskDragRequest | null
  cancel(): void
}

export const TASK_DRAG_SESSION_KEY: InjectionKey<TaskDragSession> = Symbol('task-drag-session')

/** Uses every active row, including unmounted estimates, and ignores other status groups. */
export function resolveDragDestination(
  source: TaskDragSource,
  date: string,
  activeTaskIds: readonly string[],
  geometry: ListGeometry,
  offset: number,
): TaskDragDestination {
  const crossDay = source.date !== date
  const activeIds = new Set(activeTaskIds)
  const rows = geometry.rows.filter(row => activeIds.has(row.id) && (crossDay || row.id !== source.taskId))
  const insertionIndex = crossDay ? rows.length : geometryFromRows(rows).findInsertionIndex(offset)
  const previous = rows[insertionIndex - 1]
  return {
    date,
    insertionIndex,
    visibleTaskIds: [...activeTaskIds],
    offset: rows[insertionIndex]?.offset ?? (previous ? previous.offset + previous.height : 0),
  }
}

/**
 * Create once in the owning view/app and provide under TASK_DRAG_SESSION_KEY.
 * Pass the navigation identity (view/date/filter) to cancel before lists change.
 * Production handlers consume takeDrop() before the window's drop cleanup runs.
 */
export function useTaskDragSession(navigation?: WatchSource<unknown>): TaskDragSession {
  const source = shallowRef<TaskDragSource | null>(null)
  const destination = shallowRef<TaskDragDestination | null>(null)
  let recurringSource = false
  let target: TaskDragTarget | null = null
  let owner: HTMLElement | null = null
  let pointerY = 0
  let animation: number | null = null
  let previousTime: number | null = null

  function stopAnimation(): void {
    if (animation !== null) cancelAnimationFrame(animation)
    animation = null
    previousTime = null
  }

  function updateDestination(): void {
    const list = target?.getListElement()
    if (!source.value || !target || !list) {
      destination.value = null
      return
    }
    const offset = pointerY - list.getBoundingClientRect().top
      + (list === owner ? list.scrollTop - list.clientTop : 0)
    destination.value = resolveDragDestination(
      source.value, target.date, target.getActiveTaskIds(), target.getGeometry(), offset,
    )
  }

  /** Pixels per millisecond, capped at 720px/s even outside the owner. */
  function velocity(): number {
    if (!owner || !destination.value || owner.clientHeight <= 0) return 0
    const top = owner.getBoundingClientRect().top + owner.clientTop
    const bottom = top + owner.clientHeight
    const edge = Math.min(48, owner.clientHeight / 3)
    if (pointerY < top + edge) return -0.72 * Math.min(1, (top + edge - pointerY) / edge)
    if (pointerY > bottom - edge) return 0.72 * Math.min(1, (pointerY - bottom + edge) / edge)
    return 0
  }

  function canScroll(speed: number): boolean {
    return !!owner && (speed < 0 ? owner.scrollTop > 0 : speed > 0 && owner.scrollTop < owner.scrollHeight - owner.clientHeight)
  }

  function animate(time: number): void {
    animation = null
    const speed = velocity()
    if (!owner || !canScroll(speed)) { stopAnimation(); return }
    const elapsed = previousTime === null ? 16 : Math.max(0, Math.min(32, time - previousTime))
    previousTime = time
    owner.scrollTop = Math.max(0, Math.min(owner.scrollHeight - owner.clientHeight, owner.scrollTop + speed * elapsed))
    updateDestination()
    ensureAnimation()
  }

  function ensureAnimation(): void {
    if (!canScroll(velocity())) { stopAnimation(); return }
    if (animation === null) animation = requestAnimationFrame(animate)
  }

  function onScroll(): void {
    updateDestination()
    ensureAnimation()
  }

  function releaseTarget(): void {
    stopAnimation()
    owner?.removeEventListener('scroll', onScroll)
    owner = null
    target = null
    destination.value = null
  }

  function cancel(): void {
    releaseTarget()
    source.value = null
  }

  function over(next: TaskDragTarget, clientY: number): void {
    if (!source.value || !Number.isFinite(clientY)) return
    if (recurringSource && next.date !== source.value.date) { releaseTarget(); return }
    const nextOwner = next.getScrollElement()
    if (owner !== nextOwner || target?.date !== next.date) {
      releaseTarget()
      owner = nextOwner
      owner?.addEventListener('scroll', onScroll, { passive: true })
    }
    target = next
    pointerY = clientY
    updateDestination()
    ensureAnimation()
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') cancel()
  }

  if (navigation) watch(navigation, cancel, { flush: 'sync' })
  onMounted(() => {
    window.addEventListener('dragend', cancel)
    window.addEventListener('drop', cancel)
    window.addEventListener('keydown', onKeydown)
  })
  onBeforeUnmount(() => {
    cancel()
    window.removeEventListener('dragend', cancel)
    window.removeEventListener('drop', cancel)
    window.removeEventListener('keydown', onKeydown)
  })

  return {
    source: readonly(source), destination: readonly(destination),
    start(task) {
      cancel()
      if (task.status !== 'active') return false
      recurringSource = Boolean(task.recurrence)
      source.value = { taskId: task.id, date: task.date }
      return true
    },
    over,
    leave(date) { if (target?.date === date) releaseTarget() },
    takeDrop() {
      const request = source.value && destination.value
        ? { source: source.value, destination: destination.value } : null
      cancel()
      return request
    },
    cancel,
  }
}
