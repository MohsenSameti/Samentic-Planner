import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import App from './App.vue'
import TaskModal from './modals/TaskModal.vue'
import TaskReasonModal from './modals/TaskReasonModal.vue'
import { api } from './api'
import type { State, Task } from './types'

enableAutoUnmount(afterEach)
const { mockGetBootstrap, mockGetTaskRange } = vi.hoisted(() => ({
  mockGetBootstrap: vi.fn(),
  mockGetTaskRange: vi.fn(),
}))

vi.mock('./api', async importOriginal => {
  const actual = await importOriginal<typeof import('./api')>()
  return { ...actual, api: { ...actual.api,
    authStatus: vi.fn().mockResolvedValue({ authenticated: true, setupRequired: false }),
    getBootstrap: mockGetBootstrap,
    getTaskRange: mockGetTaskRange,
    getTaskCounts: vi.fn().mockResolvedValue({ projectTaskCounts: {}, totalTaskCount: 1, projectActiveTaskCounts: {}, totalActiveTaskCount: 1 }),
    getState: vi.fn(), createTask: vi.fn(), updateTask: vi.fn(), changeTaskStatus: vi.fn(), deleteTask: vi.fn(),
  } }
})
const task: Task = {
  id: 't1', title: 'Investigate', description: 'Initial intent', projectId: 'p1', date: '2026-05-13',
  status: 'active', notes: 'Original notes', sortOrder: 0, createdAt: 1, updatedAt: 1,
}
const state: State = {
  tasks: [task], projects: [{ id: 'p1', name: 'Project', color: '#123456', createdAt: 1, updatedAt: 1 }],
  properties: [], propertyValues: [], dayNotes: [], weekNotes: [],
  settings: { weekStart: 6, calendar: 'gregorian' },
}
async function render() {
  const wrapper = mount(App, { attachTo: document.body, global: { stubs: { TaskModal, TaskReasonModal } } })
  await flushPromises()
  return wrapper
}
async function choose(wrapper: ReturnType<typeof mount>, name: string) {
  await wrapper.get('.task-menu-btn').trigger('click')
  const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    .find(button => button.textContent?.trim() === name)
  expect(item).toBeDefined()
  item!.click()
  await flushPromises()
}

function setRangeState(next: State): void {
  mockGetBootstrap.mockResolvedValue({ ...structuredClone(next), projectTaskCounts: {}, totalTaskCount: next.tasks.length, projectActiveTaskCounts: {}, totalActiveTaskCount: next.tasks.filter(task => task.status !== 'cancelled').length })
  mockGetTaskRange.mockResolvedValue({ start: '2026-05-09', end: '2026-05-15', tasks: structuredClone(next.tasks) })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-05-13T12:00:00Z'))
  vi.clearAllMocks()
  setRangeState(state)
})

describe('App task notes and lifecycle reasons', () => {
  it('loads and saves modal notes and sends creation notes through the real task composable', async () => {
    const wrapper = await render()
    await wrapper.get('.task-content').trigger('click')
    expect((wrapper.get('#task-notes').element as HTMLTextAreaElement).value).toBe(task.notes)
    vi.mocked(api.updateTask).mockResolvedValue({ ...task, notes: 'Progress\nResult' })
    await wrapper.get('#task-notes').setValue('Progress\nResult')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.updateTask).toHaveBeenCalledWith(task.id, expect.objectContaining({ notes: 'Progress\nResult' }))
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    await wrapper.get('.day-column.today .add-task-btn').trigger('click')
    await wrapper.get('.day-column.today .quick-add-expand-btn').trigger('click')
    await wrapper.get('#task-title').setValue('New task')
    await wrapper.get('#task-notes').setValue('Initial observations')
    vi.mocked(api.createTask).mockResolvedValue({ ...task, id: 't2', title: 'New task', notes: 'Initial observations' })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.createTask).toHaveBeenCalledWith(expect.objectContaining({ notes: 'Initial observations' }))
  })

  it('opens a separate reason dialog, preserves failed drafts, and updates the card only after retry succeeds', async () => {
    const wrapper = await render()
    await choose(wrapper, 'Skip')
    expect(wrapper.get('[role="dialog"]').attributes('aria-label')).toBe('Skip task')
    expect(wrapper.find('#task-title').exists()).toBe(false)
    expect(api.changeTaskStatus).not.toHaveBeenCalled()
    await wrapper.get('#task-reason').setValue('Custom reason')
    vi.mocked(api.changeTaskStatus).mockRejectedValueOnce(new Error('offline'))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.task-card').classes()).not.toContain('skipped')
    expect((wrapper.get('#task-reason').element as HTMLTextAreaElement).value).toBe('Custom reason')
    vi.mocked(api.changeTaskStatus).mockResolvedValueOnce({ ...task, status: 'skipped', notes: 'Latest notes\nSkip reason: Custom reason' })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.changeTaskStatus).toHaveBeenLastCalledWith(task.id, 'skipped', 'Custom reason')
    expect(wrapper.get('.task-card').classes()).toContain('skipped')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.get('.task-card').text()).not.toContain('Latest notes')
    await wrapper.get('.task-content').trigger('click')
    expect((wrapper.get('#task-notes').element as HTMLTextAreaElement).value).toBe('Latest notes\nSkip reason: Custom reason')
  })

  it('requires confirmation before deleting a cancelled task from the tray', async () => {
    const cancelledTask: Task = {
      ...task,
      status: 'cancelled',
      notes: 'Original notes\nCancel reason: Duplicate',
    }
    setRangeState({ ...structuredClone(state), tasks: [cancelledTask] })
    vi.mocked(api.deleteTask).mockResolvedValue({ success: true })

    const wrapper = await render()
    await wrapper.get('.day-column.today .day-header-text').trigger('click')
    await flushPromises()
    expect(wrapper.find('.day-view').exists()).toBe(true)
    expect(wrapper.find('.task-card').exists()).toBe(false)
    await wrapper.get('.cancelled-tray-toggle').trigger('click')
    const card = wrapper.get('.task-card.cancelled')
    expect(card.text()).not.toContain('Duplicate')
    expect(card.text()).not.toContain('Original notes')

    await card.get('button[aria-label="Delete: Investigate"]').trigger('click')
    await flushPromises()
    expect(api.deleteTask).not.toHaveBeenCalled()
    expect(wrapper.get('[role="dialog"]').text()).toContain('This task cannot be recovered.')

    await wrapper.get('[role="dialog"] .btn-secondary').trigger('click')
    await flushPromises()
    expect(api.deleteTask).not.toHaveBeenCalled()
    expect(wrapper.find('.task-card.cancelled').exists()).toBe(true)

    await wrapper.get('.task-card.cancelled button[aria-label="Delete: Investigate"]').trigger('click')
    await flushPromises()
    await wrapper.get('[role="dialog"] .btn-danger').trigger('click')
    await flushPromises()
    expect(api.deleteTask).toHaveBeenCalledWith(cancelledTask.id)
    expect(wrapper.find('.task-card.cancelled').exists()).toBe(false)
    expect(wrapper.find('.cancelled-tray-toggle').exists()).toBe(false)
  })

  it('dismisses cancellation with Escape in day view without changing status or leaving day view', async () => {
    const wrapper = await render()
    await wrapper.get('.day-column.today .day-header-text').trigger('click')
    await choose(wrapper, 'Cancel')
    await wrapper.get('#task-reason').setValue('Draft')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(wrapper.find('.day-view').exists()).toBe(true)
    expect(api.changeTaskStatus).not.toHaveBeenCalled()
    expect(wrapper.get('.task-card').classes()).not.toContain('cancelled')
    expect(document.activeElement).toBe(wrapper.get('.task-menu-btn').element)
  })
})
