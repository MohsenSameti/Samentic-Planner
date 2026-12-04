import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { mountWithActions } from '../../composables/test-utils'
import DayColumn from './DayColumn.vue'
import type { Task } from '../../types'

enableAutoUnmount(afterEach)

describe('DayColumn virtualized priority menus', () => {
  it('passes the complete visible active list to actions even when the next neighbour is unmounted', async () => {
    const tasks: Task[] = Array.from({ length: 60 }, (_, index) => ({
      id: `task-${index}`, title: `Task ${index}`, projectId: '', description: '',
      status: 'active', date: '2026-05-13', notes: '', sortOrder: index, createdAt: index, updatedAt: index,
    }))
    const { wrapper, actions } = mountWithActions(DayColumn, {
      props: { date: '2026-05-13', dayName: 'Wednesday', dayNum: 13, isToday: true, isPast: false,
        tasks, projects: new Map(), properties: [], propertyValues: [], dayNoteValue: '',
        pendingTaskIds: new Set<string>(), monthMarker: null }, attachTo: document.body,
    })
    const cards = wrapper.findAll('.task-card')
    expect(cards.length).toBeLessThan(tasks.length)
    const lastMounted = cards[cards.length - 1]!
    await lastMounted.get('.task-menu-btn').trigger('click')
    const down = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find(item => item.textContent?.trim() === 'Move down')
    expect(down).toBeDefined()
    down!.click()
    expect(actions.moveTaskPriority).toHaveBeenCalledWith(tasks[cards.length - 1], 'down', tasks)
  })
})
