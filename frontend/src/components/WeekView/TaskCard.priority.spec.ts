import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import TaskCard from './TaskCard.vue'
import { DAY_ACTIONS_KEY } from '../../composables/useDayActions'
import { useI18n } from '../../composables/useI18n'
import type { Task } from '../../types'

enableAutoUnmount(afterEach)
afterEach(() => { useI18n().setLanguage('en') })
const task: Task = { id: 'middle', title: 'Review', projectId: '', description: '', date: '2026-05-13', status: 'active', notes: '', sortOrder: 2, createdAt: 1, updatedAt: 1 }
const before: Task = { ...task, id: 'before', sortOrder: 1 }
const after: Task = { ...task, id: 'after', sortOrder: 3 }

function menuItem(name: string): HTMLButtonElement {
  const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find(button => button.textContent?.trim() === name)
  if (!item) throw new Error(`Missing menu item: ${name}`)
  return item
}

describe('TaskCard priority menu', () => {
  it('uses task-specific accessible names and restores focus after a priority action', async () => {
    const moveTaskPriority = vi.fn()
    const visibleActiveTasks = [before, task, after]
    const wrapper = mount(TaskCard, {
      props: { task, project: null, visibleActiveTasks }, attachTo: document.body,
      global: { provide: { [DAY_ACTIONS_KEY as symbol]: { moveTaskPriority } } },
    })
    const trigger = wrapper.get('.task-menu-btn')
    expect(trigger.attributes('aria-label')).toBe('Task actions: Review')
    await trigger.trigger('click')
    const up = menuItem('Move up')
    expect(up.getAttribute('aria-label')).toBe('Move up: Review')
    expect(menuItem('Move down').getAttribute('aria-label')).toBe('Move down: Review')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    expect(document.activeElement).toBe(up)
    up.click()
    await flushPromises()
    expect(moveTaskPriority).toHaveBeenCalledWith(task, 'up', visibleActiveTasks)
    expect(document.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger.element)
  })

  it.each([
    { tasks: [task, after], up: false, down: true },
    { tasks: [before, task], up: true, down: false },
    { tasks: [task], up: false, down: false },
  ])('hides priority entries at their visible edge: $up/$down', async ({ tasks, up, down }) => {
    const wrapper = mount(TaskCard, { props: { task, project: null, visibleActiveTasks: tasks }, attachTo: document.body })
    await wrapper.get('.task-menu-btn').trigger('click')
    const labels = Array.from(document.querySelectorAll('[role="menuitem"]')).map(item => item.textContent?.trim())
    expect(labels.includes('Move up')).toBe(up)
    expect(labels.includes('Move down')).toBe(down)
  })

  it.each(['completed', 'skipped', 'cancelled'] as const)('rejects %s dragging and hides priority actions', async status => {
    const moveTask = vi.fn()
    const wrapper = mount(TaskCard, {
      props: { task: { ...task, status }, project: null, visibleActiveTasks: [before, task, after] }, attachTo: document.body,
      global: { provide: { [DAY_ACTIONS_KEY as symbol]: { moveTask } } },
    })
    expect(wrapper.get('.task-card').attributes('draggable')).toBe('false')
    const event = new Event('dragstart', { cancelable: true })
    const setData = vi.fn()
    Object.defineProperty(event, 'dataTransfer', { value: { setData } })
    wrapper.get('.task-card').element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(setData).not.toHaveBeenCalled()
    await wrapper.get('.task-menu-btn').trigger('click')
    const labels = Array.from(document.querySelectorAll('[role="menuitem"]')).map(item => item.textContent?.trim())
    expect(labels).not.toContain('Move up')
    expect(labels).not.toContain('Move down')
    if (status !== 'cancelled') {
      expect(labels).toContain('Move to...')
      menuItem('Move to...').click()
      expect(moveTask).toHaveBeenCalledWith({ ...task, status })
    }
  })

  it('keeps a viewport-constrained menu open while its own content scrolls', async () => {
    const wrapper = mount(TaskCard, { props: { task, project: null, visibleActiveTasks: [before, task, after] }, attachTo: document.body })
    await wrapper.get('.task-menu-btn').trigger('click')
    document.querySelector('[role="menu"]')!.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(document.querySelector('[role="menu"]')).not.toBeNull()
    window.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })

  it('positions the expanded menu using its measured height', async () => {
    vi.stubGlobal('innerHeight', 600)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('task-menu')
        ? new DOMRect(0, 0, 210, 320) : new DOMRect(250, 400, 24, 24)
    })
    const wrapper = mount(TaskCard, { props: { task, project: null, visibleActiveTasks: [before, task, after] }, attachTo: document.body })
    await wrapper.get('.task-menu-btn').trigger('click')
    await flushPromises()
    const menu = document.querySelector<HTMLElement>('[role="menu"]')
    expect(menu?.style.top).toBe('76px')
  })

  it('localizes priority labels and names in Persian', async () => {
    useI18n().setLanguage('fa')
    const wrapper = mount(TaskCard, { props: { task, project: null, visibleActiveTasks: [before, task, after] }, attachTo: document.body })
    await wrapper.get('.task-menu-btn').trigger('click')
    expect(menuItem('انتقال به بالا').getAttribute('aria-label')).toBe('انتقال به بالا: Review')
    expect(menuItem('انتقال به پایین').getAttribute('aria-label')).toBe('انتقال به پایین: Review')
  })
})
