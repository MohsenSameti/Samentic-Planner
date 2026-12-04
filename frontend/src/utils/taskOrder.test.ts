import { describe, expect, it } from 'vitest'
import { activeTasksForDate, orderBetween, resolveTaskInsertion } from './taskOrder'
import type { Task } from '../types'

const task = (id: string, sortOrder: number): Task => ({
  id, sortOrder, date: '2024-01-01', status: 'active', projectId: '', title: id,
  description: '', notes: '', createdAt: 1, updatedAt: 1,
})

describe('taskOrder', () => {
  it('selects the complete active day and sorts by canonical priority', () => {
    expect(activeTasksForDate([
      task('b', 2), { ...task('other', 0), date: '2024-01-02' },
      { ...task('done', 0), status: 'completed' }, task('a', 1),
    ], '2024-01-01').map(item => item.id)).toEqual(['a', 'b'])
  })

  it('resolves visible slots after removal while preserving hidden relative order', () => {
    const tasks = [task('a', 0), task('hidden1', 1), task('b', 2), task('hidden2', 3), task('c', 4)]
    const result = resolveTaskInsertion(tasks, 'a', ['a', 'b', 'c'], 1)
    expect(result.ordered.map(item => item.id)).toEqual(['hidden1', 'b', 'hidden2', 'a', 'c'])
    expect(result.index).toBe(3)
    expect(result.unchanged).toBe(false)
  })

  it('keeps the original visible slot a no-op even when hidden tasks intervene', () => {
    const tasks = [task('a', 0), task('hidden', 1), task('b', 2)]
    expect(resolveTaskInsertion(tasks, 'a', ['a', 'b'], 0).unchanged).toBe(true)
  })

  it('clamps first/last slots and resolves the last slot after the last visible task', () => {
    const tasks = [task('hidden1', 0), task('a', 1), task('b', 2), task('hidden2', 3)]
    expect(resolveTaskInsertion(tasks, 'b', ['a', 'b'], -10).ordered.map(item => item.id))
      .toEqual(['hidden1', 'b', 'a', 'hidden2'])
    expect(resolveTaskInsertion(tasks, 'a', ['a', 'b'], 99).ordered.map(item => item.id))
      .toEqual(['hidden1', 'b', 'a', 'hidden2'])
  })

  it.each([
    [undefined, undefined, 0], [undefined, 10, 9], [10, undefined, 11], [10, 20, 15],
    [-Number.MAX_VALUE, Number.MAX_VALUE, 0],
  ])('generates a finite insertion order between %s and %s', (previous, next, expected) => {
    expect(orderBetween(previous, next)).toBe(expected)
  })

  it.each([
    [1, 1], [1, 1 + Number.EPSILON], [undefined, -Number.MAX_VALUE],
    [Number.MAX_VALUE, undefined], [Infinity, undefined], [0, Number.MIN_VALUE],
  ])('requests normalization for an equal, exhausted, or nonfinite gap (%s, %s)', (previous, next) => {
    expect(orderBetween(previous, next)).toBeNull()
  })
})
