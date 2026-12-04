import type { Task } from '../types'
import { compareTasksByStatus } from './taskSort'

export function activeTasksForDate(tasks: readonly Task[], date: string, excludingId?: string): Task[] {
  return tasks.filter(task => task.date === date && task.status === 'active' && task.id !== excludingId)
    .sort(compareTasksByStatus)
}

/** Null means the requested slot needs normalization before it can be persisted. */
export function orderBetween(previous?: number, next?: number): number | null {
  if (previous !== undefined && !Number.isFinite(previous)) return null
  if (next !== undefined && !Number.isFinite(next)) return null
  let order: number
  if (previous === undefined) order = next === undefined ? 0 : next - 1
  else if (next === undefined) order = previous + 1
  else order = previous / 2 + next / 2
  return Number.isFinite(order)
    && (previous === undefined || order > previous)
    && (next === undefined || order < next) ? order : null
}

export interface TaskInsertion {
  ordered: Task[]
  index: number
  unchanged: boolean
}

/** Slots refer to visible active tasks AFTER removing the source, never mounted DOM rows. */
export function resolveTaskInsertion(
  ordered: readonly Task[],
  taskId: string,
  visibleTaskIds: readonly string[],
  insertionIndex: number,
): TaskInsertion {
  const moving = ordered.find(task => task.id === taskId)
  const visibleIds = new Set(visibleTaskIds)
  const visible = ordered.filter(task => visibleIds.has(task.id))
  const remainingVisible = visible.filter(task => task.id !== taskId)
  const slot = Math.max(0, Math.min(remainingVisible.length, Math.trunc(insertionIndex) || 0))
  const originalIndex = ordered.findIndex(task => task.id === taskId)
  if (!moving || visible.findIndex(task => task.id === taskId) === slot) {
    return { ordered: [...ordered], index: originalIndex, unchanged: true }
  }
  const remaining = ordered.filter(task => task.id !== taskId)
  const next = remainingVisible[slot]
  const previous = remainingVisible[slot - 1]
  const index = next ? remaining.findIndex(task => task.id === next.id)
    : previous ? remaining.findIndex(task => task.id === previous.id) + 1 : remaining.length
  remaining.splice(index, 0, moving)
  return { ordered: remaining, index, unchanged: remaining.every((task, i) => task.id === ordered[i]?.id) }
}
