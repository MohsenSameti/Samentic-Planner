import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import App from './App.vue'
import { api } from './api'
import { useI18n } from './composables/useI18n'
import type { State, Task } from './types'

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
    getTaskCounts: vi.fn().mockResolvedValue({ projectTaskCounts: {}, totalTaskCount: 6, projectActiveTaskCounts: {}, totalActiveTaskCount: 5 }),
    getState: vi.fn(), updateTask: vi.fn(),
    updateSettings: vi.fn().mockResolvedValue({ weekStart: 6, calendar: 'jalali' }),
  } }
})

const date = '2026-05-13'
function task(id: string, sortOrder: number, status: Task['status'] = 'active', day = date, projectId = 'p1'): Task {
  return { id, title: id, description: '', projectId, date: day, status, notes: '', sortOrder, createdAt: sortOrder, updatedAt: 1 }
}
const initialTasks = [task('First', 10), task('Hidden', 20, 'active', date, 'p2'), task('Last', 30), task('Done', 40, 'completed'), task('Skipped', 50, 'skipped'), task('Archived', 60, 'cancelled')]
const state: State = {
  tasks: initialTasks, projects: ['p1', 'p2'].map(id => ({ id, name: id, color: '#123456', createdAt: 1, updatedAt: 1 })),
  properties: [], propertyValues: [], dayNotes: [], weekNotes: [], settings: { weekStart: 6, calendar: 'gregorian' },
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
  vi.mocked(api.updateTask).mockReset().mockImplementation(async (id, patch) => ({ ...initialTasks.find(item => item.id === id)!, ...patch }))
})

function transfer(id: string) {
  return { setData: vi.fn(), getData: () => id, dropEffect: 'none', effectAllowed: 'uninitialized' }
}
function titles(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll('.task-title').map(item => item.text())
}
function measure(wrapper: ReturnType<typeof mount>): void {
  for (const list of wrapper.findAll('.virtual-list-plain, .virtual-list-container')) {
    vi.spyOn(list.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 300, 400))
    list.findAll('.virtual-list-item').forEach((row, index) => {
      vi.spyOn(row.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100 + index * 80, 300, 80))
    })
  }
}

describe.each(['week', 'day'] as const)('App %s task drag', view => {
  async function openView() {
    const wrapper = mount(App, { attachTo: document.body })
    await flushPromises()
    if (view === 'day') await wrapper.get('.day-column.today .day-header').trigger('click')
    measure(wrapper)
    return wrapper
  }
  function target(wrapper: ReturnType<typeof mount>) {
    return wrapper.get(view === 'week' ? '.day-column.today' : '.day-view-tasks')
  }

  it('shows the first slot, saves optimistically through the priority API, and persists after reload', async () => {
    let save!: (value: Task) => void
    vi.mocked(api.updateTask).mockReturnValueOnce(new Promise<Task>(resolve => { save = resolve }))
    const wrapper = await openView()
    const dataTransfer = transfer('Last')
    await wrapper.findAll('.task-card')[2]!.trigger('dragstart', { dataTransfer })
    await target(wrapper).trigger('dragover', { clientY: 101, dataTransfer })
    expect(wrapper.get('.task-drop-indicator').attributes('style')).toContain('translateY(0px)')
    expect(wrapper.get('[role="status"]').text()).toContain('Drop before: First')
    await target(wrapper).trigger('drop', { clientY: 101, dataTransfer })
    await flushPromises()
    expect(titles(wrapper)).toEqual(['Last', 'First', 'Hidden', 'Done', 'Skipped'])
    expect(api.updateTask).toHaveBeenCalledWith('Last', { sortOrder: 9 })
    expect(wrapper.findAll('.task-card')[0]!.attributes('aria-busy')).toBe('true')
    expect(wrapper.find('.task-drop-indicator').exists()).toBe(false)
    const saved = { ...initialTasks[2]!, sortOrder: 9 }
    save(saved)
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe('Priority saved: Last')
    wrapper.unmount()
    setRangeState({ ...structuredClone(state), tasks: initialTasks.map(item => item.id === saved.id ? saved : item) })
    expect(titles(await openView())).toEqual(['Last', 'First', 'Hidden', 'Done', 'Skipped'])
  })

  it('clamps over completed/skipped/tray content to the last active slot', async () => {
    const wrapper = await openView()
    await wrapper.get('.cancelled-tray-toggle').trigger('click')
    const dataTransfer = transfer('First')
    await wrapper.get('.task-card').trigger('dragstart', { dataTransfer })
    await target(wrapper).trigger('dragover', { clientY: 1000, dataTransfer })
    expect(wrapper.get('.task-drop-indicator').attributes('style')).toContain('translateY(240px)')
    expect(wrapper.get('[role="status"]').text()).toContain('Drop at end of active tasks')
    await target(wrapper).trigger('drop', { clientY: 1000, dataTransfer })
    await flushPromises()
    expect(api.updateTask).toHaveBeenCalledWith('First', { sortOrder: 31 })
    expect(titles(wrapper)).toEqual(['Hidden', 'Last', 'First', 'Done', 'Skipped', 'Archived'])
  })

  it('uses visible neighbours while preserving the hidden shared order', async () => {
    const wrapper = await openView()
    await wrapper.findAll('.project-item')[1]!.trigger('click')
    measure(wrapper)
    const dataTransfer = transfer('First')
    await wrapper.get('.task-card').trigger('dragstart', { dataTransfer })
    await target(wrapper).trigger('dragover', { clientY: 1000, dataTransfer })
    await target(wrapper).trigger('drop', { clientY: 1000, dataTransfer })
    await flushPromises()
    expect(api.updateTask).toHaveBeenCalledWith('First', { sortOrder: 31 })
    await wrapper.get('.clear-filter-btn').trigger('click')
    expect(titles(wrapper)).toEqual(['Hidden', 'Last', 'First', 'Done', 'Skipped'])
  })

  it('rolls back failed drops with localized feedback and clears pending/drag state', async () => {
    useI18n().setLanguage('fa')
    let fail!: (error: Error) => void
    vi.mocked(api.updateTask).mockReturnValueOnce(new Promise<Task>((_resolve, reject) => { fail = reject }))
    const wrapper = await openView()
    const dataTransfer = transfer('First')
    await wrapper.get('.task-card').trigger('dragstart', { dataTransfer })
    await target(wrapper).trigger('dragover', { clientY: 1000, dataTransfer })
    expect(wrapper.get('[role="status"]').text()).toContain('رها کردن در انتهای کارهای فعال')
    await target(wrapper).trigger('drop', { clientY: 1000, dataTransfer })
    await flushPromises()
    expect(titles(wrapper).slice(0, 3)).toEqual(['Hidden', 'Last', 'First'])
    fail(new Error('offline'))
    await flushPromises()
    expect(titles(wrapper).slice(0, 3)).toEqual(['First', 'Hidden', 'Last'])
    expect(wrapper.get('[role="status"]').text()).toBe('تغییر اولویت انجام نشد. دوباره تلاش کنید.: First')
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false)
    await target(wrapper).trigger('dragover', { clientY: 101, dataTransfer })
    expect(wrapper.find('.task-drop-indicator').exists()).toBe(false)
  })

  it('rejects a forged non-active payload even while a valid active session exists', async () => {
    const wrapper = await openView()
    await wrapper.get('.task-card').trigger('dragstart', { dataTransfer: transfer('First') })
    const dataTransfer = transfer('Done')
    await target(wrapper).trigger('dragover', { clientY: 1000, dataTransfer })
    await target(wrapper).trigger('drop', { clientY: 1000, dataTransfer })
    await flushPromises()
    expect(api.updateTask).not.toHaveBeenCalled()
    expect(wrapper.find('.task-drop-indicator').exists()).toBe(false)
  })

  it.each(['completed', 'skipped', 'cancelled'] as const)('rejects forged %s drag starts and drops', async status => {
    setRangeState({ ...structuredClone(state), tasks: [task('Forged', 1, status)] })
    const wrapper = await openView()
    if (status === 'cancelled') await wrapper.get('.cancelled-tray-toggle').trigger('click')
    const dataTransfer = transfer('Forged')
    await wrapper.get('.task-card').trigger('dragstart', { dataTransfer })
    await target(wrapper).trigger('dragover', { clientY: 101, dataTransfer })
    await target(wrapper).trigger('drop', { clientY: 101, dataTransfer })
    await flushPromises()
    expect(api.updateTask).not.toHaveBeenCalled()
    expect(wrapper.find('.task-drop-indicator').exists()).toBe(false)
  })

  it.each(['dragend', 'Escape', 'filter', 'leave'] as const)('clears destination and prevents stale drop after %s', async cancellation => {
    const wrapper = await openView()
    const dataTransfer = transfer('First')
    await wrapper.get('.task-card').trigger('dragstart', { dataTransfer })
    await target(wrapper).trigger('dragenter')
    await target(wrapper).trigger('dragover', { clientY: 1000, dataTransfer })
    expect(wrapper.find('.task-drop-indicator').exists()).toBe(true)
    if (cancellation === 'dragend') window.dispatchEvent(new Event('dragend'))
    else if (cancellation === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    else if (cancellation === 'filter') await wrapper.findAll('.project-item')[1]!.trigger('click')
    else await target(wrapper).trigger('dragleave', { relatedTarget: document.body })
    await flushPromises()
    expect(wrapper.find('.task-drop-indicator').exists()).toBe(false)
    expect(wrapper.find('.drag-hover').exists()).toBe(false)
    if (cancellation !== 'leave') {
      await target(wrapper).trigger('drop', { clientY: 1000, dataTransfer })
      await flushPromises()
      expect(api.updateTask).not.toHaveBeenCalled()
    }
  })
})

it.each([true, false])('cross-day drops append against all projects (visible active target: %s)', async visible => {
  const nextDate = '2026-05-14'
  const nextTasks = [task('Target hidden', 90, 'active', nextDate, visible ? 'p1' : 'p2'), task('Target done', 100, 'completed', nextDate)]
  setRangeState({ ...structuredClone(state), tasks: [...initialTasks, ...nextTasks] })
  vi.mocked(api.updateTask).mockResolvedValueOnce({ ...initialTasks[0]!, date: nextDate, sortOrder: 91 })
  const wrapper = mount(App, { attachTo: document.body })
  await flushPromises()
  await wrapper.findAll('.project-item')[1]!.trigger('click')
  measure(wrapper)
  const dataTransfer = transfer('First')
  await wrapper.get('.day-column.today .task-card').trigger('dragstart', { dataTransfer })
  const nextColumn = wrapper.findAll('.day-column')[5]!
  await nextColumn.trigger('dragover', { clientY: 101, dataTransfer })
  expect(nextColumn.get('.task-drop-indicator').attributes('style')).toContain(`translateY(${visible ? 80 : 0}px)`)
  await nextColumn.trigger('drop', { clientY: 101, dataTransfer })
  await flushPromises()
  expect(api.updateTask).toHaveBeenCalledWith('First', { date: nextDate })
  expect(nextColumn.findAll('.task-title').map(item => item.text())).toEqual(visible ? ['Target hidden', 'First', 'Target done'] : ['First', 'Target done'])
})

it('keeps the native virtual source mounted while scrolling and releases it after cancellation', async () => {
  const tasks = Array.from({ length: 65 }, (_, index) => task(`Task ${index}`, index))
  setRangeState({ ...structuredClone(state), tasks })
  const wrapper = mount(App, { attachTo: document.body })
  await flushPromises()
  const column = wrapper.get('.day-column.today')
  const owner = column.get<HTMLElement>('.task-list')
  const list = column.get<HTMLElement>('.virtual-list-container')
  Object.defineProperty(owner.element, 'clientHeight', { configurable: true, value: 400 })
  vi.spyOn(owner.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 300, 400))
  vi.spyOn(list.element, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100 - owner.element.scrollTop, 300, 5200))
  const source = column.get('.task-card').element
  const dataTransfer = transfer('Task 0')
  await column.get('.task-card').trigger('dragstart', { dataTransfer })
  await column.trigger('dragover', { clientY: 300, dataTransfer })
  owner.element.scrollTop = 4000
  await owner.trigger('scroll')
  expect(column.findAll('.task-card').some(card => card.element === source)).toBe(true)
  expect(column.findAll('.task-card').length).toBeLessThan(30)
  expect(column.get('.task-drop-indicator').attributes('style')).toContain('translateY(4240px)')
  window.dispatchEvent(new Event('dragend'))
  await flushPromises()
  expect(column.findAll('.task-card').some(card => card.element === source)).toBe(false)
  expect(column.find('.task-drop-indicator').exists()).toBe(false)
})

it('restores the source date after a failed optimistic cross-day drop', async () => {
  let fail!: (error: Error) => void
  vi.mocked(api.updateTask).mockReturnValueOnce(new Promise<Task>((_resolve, reject) => { fail = reject }))
  const wrapper = mount(App, { attachTo: document.body })
  await flushPromises()
  measure(wrapper)
  const source = wrapper.get('.day-column.today')
  const target = wrapper.findAll('.day-column')[5]!
  const dataTransfer = transfer('First')
  await source.get('.task-card').trigger('dragstart', { dataTransfer })
  await target.trigger('dragover', { clientY: 101, dataTransfer })
  await target.trigger('drop', { clientY: 101, dataTransfer })
  await flushPromises()
  expect(target.get('.task-title').text()).toBe('First')
  expect(target.get('.task-card').attributes('aria-busy')).toBe('true')
  expect(source.findAll('.task-title').map(item => item.text())).not.toContain('First')
  fail(new Error('offline'))
  await flushPromises()
  expect(source.findAll('.task-title').map(item => item.text())).toEqual(['First', 'Hidden', 'Last', 'Done', 'Skipped'])
  expect(target.find('.task-card').exists()).toBe(false)
  expect(wrapper.get('[role="status"]').text()).toBe('Could not change priority. Try again.: First')
})
