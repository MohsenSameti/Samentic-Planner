import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import App from './App.vue'
import { api } from './api'
import type { State, Task } from './types'
import { useI18n } from './composables/useI18n'

enableAutoUnmount(afterEach)
afterEach(() => { useI18n().setLanguage('en') })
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
    getTaskCounts: vi.fn().mockResolvedValue({ projectTaskCounts: {}, totalTaskCount: 3, projectActiveTaskCounts: {}, totalActiveTaskCount: 3 }),
    getState: vi.fn(), updateTask: vi.fn(),
    updateSettings: vi.fn().mockResolvedValue({ weekStart: 6, calendar: 'jalali' }),
  } }
})

const task: Task = {
  id: 'priority-task', title: 'Review', description: '', projectId: '', date: '2026-05-13',
  status: 'active', notes: '', sortOrder: 10, createdAt: 1, updatedAt: 1,
}
const state: State = {
  tasks: [task], projects: [{ id: 'p1', name: 'Project', color: '#123456', createdAt: 1, updatedAt: 1 }],
  properties: [], propertyValues: [], dayNotes: [], weekNotes: [],
  settings: { weekStart: 6, calendar: 'gregorian' },
}
function setRangeState(next: State): void {
  mockGetBootstrap.mockResolvedValue({ ...structuredClone(next), projectTaskCounts: {}, totalTaskCount: next.tasks.length, projectActiveTaskCounts: {}, totalActiveTaskCount: next.tasks.filter(task => task.status !== 'cancelled').length })
  mockGetTaskRange.mockResolvedValue({ start: '2026-05-09', end: '2026-05-15', tasks: structuredClone(next.tasks) })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-05-13T12:00:00Z'))
  vi.clearAllMocks()
  vi.mocked(api.updateTask).mockReset()
  setRangeState(state)
})

describe('App shared task mutations', () => {
  it('uses composable pending state for lifecycle saves as well as drag saves', async () => {
    let save!: (task: Task) => void
    vi.mocked(api.updateTask).mockReturnValueOnce(new Promise<Task>(resolve => { save = resolve }))
    const wrapper = mount(App, { attachTo: document.body })
    await flushPromises()
    await wrapper.get('[role="checkbox"]').trigger('click')
    expect(wrapper.get('.task-card').attributes('aria-busy')).toBe('true')
    save({ ...task, status: 'completed' })
    await flushPromises()
    expect(wrapper.get('.task-card').attributes('aria-busy')).toBeUndefined()
    expect(wrapper.get('.task-card').classes()).toContain('completed')
  })
})

const second: Task = { ...task, id: 'second', title: 'Publish', projectId: 'p1', sortOrder: 30 }
const hidden: Task = { ...task, id: 'hidden', title: 'Hidden', projectId: 'p2', sortOrder: 20 }

function priorityItem(label: string): HTMLButtonElement {
  const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    .find(button => button.textContent?.trim() === label)
  if (!item) throw new Error(`Missing menu item: ${label}`)
  return item
}

function titles(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll('.task-title').map(title => title.text())
}

describe.each(['week', 'day'] as const)('App %s priority menu', view => {
  async function openView() {
    const wrapper = mount(App, { attachTo: document.body })
    await flushPromises()
    if (view === 'day') {
      await wrapper.get('.day-column.today .day-header').trigger('click')
    }
    return wrapper
  }

  beforeEach(() => {
    setRangeState({ ...structuredClone(state), tasks: [{ ...task, projectId: 'p1' }, hidden, second] })
  })

  it('uses visible neighbours, shows pending/results, persists through reload, and keeps keyboard focus', async () => {
    let save!: (task: Task) => void
    vi.mocked(api.updateTask).mockReturnValueOnce(new Promise<Task>(resolve => { save = resolve }))
    const wrapper = await openView()
    await wrapper.findAll('.project-item')[1]!.trigger('click')
    expect(titles(wrapper)).toEqual(['Review', 'Publish'])
    const trigger = wrapper.findAll('.task-menu-btn')[1]!
    await trigger.trigger('click')
    priorityItem('Move up').click()
    await flushPromises()
    expect(titles(wrapper)).toEqual(['Publish', 'Review'])
    expect(wrapper.findAll('.task-card')[0]!.attributes('aria-busy')).toBe('true')
    expect(wrapper.get('[role="status"]').text()).toContain('Saving…: Publish')
    expect(document.activeElement).toBe(trigger.element)
    const patch = vi.mocked(api.updateTask).mock.calls[0]?.[1]
    expect(patch?.sortOrder).toBeLessThan(task.sortOrder)
    expect(vi.mocked(api.updateTask).mock.calls[0]?.[0]).toBe(second.id)
    const saved = { ...second, ...patch }
    save(saved)
    await flushPromises()
    expect(wrapper.findAll('.task-card')[0]!.attributes('aria-busy')).toBeUndefined()
    expect(wrapper.get('[role="status"]').text()).toContain('Moved up: Publish')
    await wrapper.get('.clear-filter-btn').trigger('click')
    expect(titles(wrapper)).toEqual(['Publish', 'Review', 'Hidden'])
    wrapper.unmount()
    setRangeState({ ...structuredClone(state), tasks: [{ ...task, projectId: 'p1' }, hidden, saved] })
    const reloaded = await openView()
    expect(titles(reloaded)).toEqual(['Publish', 'Review', 'Hidden'])
  })

  it('rolls back failed saves with task-specific feedback and reusable focus', async () => {
    let reject!: (error: Error) => void
    vi.mocked(api.updateTask).mockReturnValueOnce(new Promise<Task>((_resolve, fail) => { reject = fail }))
    const wrapper = await openView()
    const trigger = wrapper.findAll('.task-menu-btn')[0]!
    await trigger.trigger('click')
    priorityItem('Move down').click()
    await flushPromises()
    expect(titles(wrapper)).toEqual(['Hidden', 'Review', 'Publish'])
    reject(new Error('offline'))
    await flushPromises()
    expect(titles(wrapper)).toEqual(['Review', 'Hidden', 'Publish'])
    expect(wrapper.get('[role="status"]').text()).toBe('Could not change priority. Try again.: Review')
    expect(document.activeElement).toBe(trigger.element)
    expect(wrapper.get('.task-card').attributes('aria-busy')).toBeUndefined()
  })

  it.each([false, true])('announces Persian results and failures (failure: %s)', async failure => {
    useI18n().setLanguage('fa')
    if (failure) vi.mocked(api.updateTask).mockRejectedValueOnce(new Error('offline'))
    else vi.mocked(api.updateTask).mockResolvedValueOnce({ ...second, sortOrder: 9 })
    const wrapper = await openView()
    const trigger = wrapper.findAll('.task-menu-btn')[2]!
    await trigger.trigger('click')
    priorityItem('انتقال به بالا').click()
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe(failure
      ? 'تغییر اولویت انجام نشد. دوباره تلاش کنید.: Publish'
      : 'به بالا منتقل شد: Publish')
  })

  it.each(['completed', 'skipped', 'cancelled'] as const)('rejects forged %s drops', async status => {
    setRangeState({ ...structuredClone(state), tasks: [{ ...task, status }] })
    const wrapper = await openView()
    const target = view === 'week' ? wrapper.get('.day-column') : wrapper.get('.day-view-tasks')
    await target.trigger('drop', { dataTransfer: { getData: () => task.id } })
    await flushPromises()
    expect(api.updateTask).not.toHaveBeenCalled()
  })
})
