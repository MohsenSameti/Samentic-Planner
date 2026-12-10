import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import App from './App.vue'
import WeekNavigation from './components/WeekNavigation.vue'
import WeekView from './components/WeekView/WeekView.vue'
import DayView from './components/DayView/DayView.vue'
import type { Bootstrap, Task, TaskDateRange, TaskRangeResponse } from './types'
import Sidebar from './components/Sidebar/Sidebar.vue'
import Header from './components/Header.vue'
import DeleteConfirmModal from './modals/DeleteConfirmModal.vue'
import ProjectModal from './modals/ProjectModal.vue'
import { useI18n } from './composables/useI18n'
import { apiError } from './api'
import { loadManualCalendarOverride } from './utils/calendarPreference'

enableAutoUnmount(afterEach)
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const { mockApi, mockAuth } = vi.hoisted(() => ({
  mockApi: {
    getBootstrap: vi.fn(),
    getState: vi.fn(),
    getTaskRange: vi.fn(),
    getTaskCounts: vi.fn(),
    updateSettings: vi.fn(),
    createProject: vi.fn(),
    deleteProject: vi.fn(),
    deleteProperty: vi.fn(),
    deleteTask: vi.fn(),
  },
  mockAuth: { state: null as null | {
    isAuthenticated: boolean
    setupRequired: boolean
    loading: boolean
    error: string | null
    retryStatus: () => Promise<void>
    logout: () => Promise<void>
  } },
}))

vi.mock('./api.js', async () => ({
  api: {
    getBootstrap: (...args: unknown[]) => mockApi.getBootstrap(...args),
    getState: (...args: unknown[]) => mockApi.getState(...args),
    getTaskRange: (...args: unknown[]) => mockApi.getTaskRange(...args),
    getTaskCounts: (...args: unknown[]) => mockApi.getTaskCounts(...args),
    updateSettings: (...args: unknown[]) => mockApi.updateSettings(...args),
    createProject: (...args: unknown[]) => mockApi.createProject(...args),
    deleteProject: (...args: unknown[]) => mockApi.deleteProject(...args),
    deleteProperty: (...args: unknown[]) => mockApi.deleteProperty(...args),
    deleteTask: (...args: unknown[]) => mockApi.deleteTask(...args),
  },
  resetApiSession: vi.fn(),
  apiError: (await import('vue')).ref<string | null>(null),
  successMessage: (await import('vue')).ref<string | null>(null),
  isLoading: (await import('vue')).ref(false),
  onUnauthorized: vi.fn(),
  setSuccessMessage: vi.fn(),
}))

vi.mock('./composables/useAuth.js', () => ({
  useAuth: () => {
    if (!mockAuth.state) throw new Error('Auth test state is not initialized')
    return mockAuth.state
  },
}))

const bootstrap: Bootstrap = {
  projects: [
    { id: 'p1', name: 'General', color: '#E74C3C', createdAt: 1000, updatedAt: 1000 },
  ],
  properties: [],
  propertyValues: [],
  dayNotes: [],
  weekNotes: [],
  settings: { weekStart: 1, calendar: 'gregorian' },
  projectTaskCounts: { p1: 3 },
  totalTaskCount: 3,
  projectActiveTaskCounts: { p1: 2 },
  totalActiveTaskCount: 2,
}

function makeRange(range: TaskDateRange): { start: string; end: string; tasks: [] } {
  return { ...range, tasks: [] }
}

function mountApp(stubProjectModal = true) {
  return mount(App, {
    global: {
      stubs: {
        TaskModal: true,
        TaskReasonModal: true,
        ProjectModal: stubProjectModal ? true : ProjectModal,
        PropertyModal: true,
        MoveModal: true,
        DeleteConfirmModal,
        ChangePasswordModal: true,
        WeekSummary: true,
      },
    },
  })
}

describe('App lazy week integration', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2024-01-03T12:00:00Z'))
    localStorage.clear()
    useI18n().setLanguage('en')
    mockAuth.state = reactive({
      isAuthenticated: true,
      setupRequired: false,
      loading: false,
      error: null,
      retryStatus: async () => {},
      logout: async () => {},
    })
    mockApi.getBootstrap.mockReset().mockImplementation(async () => structuredClone(bootstrap))
    mockApi.getState.mockReset()
    mockApi.getTaskRange.mockReset().mockImplementation((range: TaskDateRange) => Promise.resolve(makeRange(range)))
    mockApi.getTaskCounts.mockReset().mockResolvedValue({ totalTaskCount: 3, projectTaskCounts: { p1: 3 }, projectActiveTaskCounts: { p1: 2 }, totalActiveTaskCount: 2 })
    mockApi.updateSettings.mockReset().mockResolvedValue({})
    mockApi.createProject.mockReset()
    mockApi.deleteProject.mockReset().mockResolvedValue({ success: true })
    mockApi.deleteProperty.mockReset().mockResolvedValue({ success: true })
    mockApi.deleteTask.mockReset().mockResolvedValue({ success: true })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('boots metadata without task history and selects the configured seven-day range before rendering tasks', async () => {
    const wrapper = mountApp()
    await flushPromises()
    await nextTick()

    expect(mockApi.getBootstrap).toHaveBeenCalledOnce()
    expect(mockApi.getTaskRange).toHaveBeenCalledOnce()
    expect(mockApi.getTaskRange).toHaveBeenCalledWith(
      { start: '2024-01-01', end: '2024-01-07' },
      expect.any(AbortSignal),
    )
    expect(wrapper.findComponent(WeekNavigation).exists()).toBe(true)
    expect(wrapper.findComponent(WeekView).exists()).toBe(true)
    expect(wrapper.find('.range-state').exists()).toBe(false)
    expect(wrapper.find('.week-display').text()).toContain('Jan 01')
    wrapper.unmount()
  })

  it('keeps navigation available across week and day transitions and reuses the cached week', async () => {
    const wrapper = mountApp()
    await flushPromises()
    await nextTick()
    const weekNav = wrapper.findComponent(WeekNavigation)
    await weekNav.find('button[aria-label="Next week"]').trigger('click')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(2)
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith(
      { start: '2024-01-08', end: '2024-01-14' },
      expect.any(AbortSignal),
    )

    await weekNav.find('button[aria-label="Previous week"]').trigger('click')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(2)
    await wrapper.find('.day-column .day-header-text').trigger('click')
    await nextTick()
    const dayView = wrapper.findComponent(DayView)
    expect(dayView.exists()).toBe(true)
    await dayView.find('button[aria-label="Next day"]').trigger('click')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(2)
    await wrapper.findComponent(DayView).find('button[aria-label="Back to week"]').trigger('click')
    await nextTick()
    expect(wrapper.findComponent(WeekView).exists()).toBe(true)
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it.each(['resolve', 'reject'] as const)('keeps week navigation accessible and ignores a stale %s after the latest destination succeeds', async outcome => {
    const wrapper = mountApp()
    await flushPromises()
    const older = deferred<TaskRangeResponse>()
    mockApi.getTaskRange.mockReturnValueOnce(older.promise)
    const nav = () => wrapper.findComponent(WeekNavigation)
    await nav().get('button[aria-label="Next week"]').trigger('click')
    expect(wrapper.get('.range-state').attributes()).toMatchObject({ role: 'status', 'aria-live': 'polite', 'aria-busy': 'true' })
    expect(wrapper.findComponent(WeekView).exists()).toBe(false)
    expect(wrapper.findComponent(Header).exists()).toBe(true)
    expect(wrapper.findComponent(Sidebar).exists()).toBe(true)
    expect(nav().get('button[aria-label="Previous week"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('.week-display').text()).toContain('Jan 08')
    await nav().get('button[aria-label="Next week"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.week-display').text()).toContain('Jan 15')
    expect(wrapper.findComponent(WeekView).props('currentWeekStart')).toBe('2024-01-15')
    if (outcome === 'resolve') older.resolve(makeRange({ start: '2024-01-08', end: '2024-01-14' }))
    else older.reject(new Error('Obsolete request failed'))
    await flushPromises()
    expect(wrapper.get('.week-display').text()).toContain('Jan 15')
    expect(wrapper.find('.range-state').exists()).toBe(false)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('retains the failed week heading and navigation, retries exactly that range, and hides summaries', async () => {
    const wrapper = mountApp()
    await flushPromises()
    mockApi.getTaskRange.mockRejectedValueOnce(new Error('Offline'))
    await wrapper.findComponent(WeekNavigation).get('button[aria-label="Next week"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.range-error').attributes('role')).toBe('alert')
    expect(wrapper.get('.week-display').text()).toContain('Jan 08')
    expect(wrapper.findComponent(WeekView).exists()).toBe(false)
    expect(wrapper.find('week-summary-stub').exists()).toBe(false)
    await wrapper.get('.range-error button').trigger('click')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith({ start: '2024-01-08', end: '2024-01-14' }, expect.any(AbortSignal))
    expect(wrapper.findComponent(WeekView).exists()).toBe(true)
  })

  it('crosses day/week boundaries with available day controls on loading/error, retry, Today, and back-to-week', async () => {
    const wrapper = mountApp()
    await flushPromises()
    await wrapper.findAll('.day-column .day-header-text')[6]!.trigger('click')
    const loading = deferred<TaskRangeResponse>()
    mockApi.getTaskRange.mockReturnValueOnce(loading.promise)
    await wrapper.findComponent(DayView).get('button[aria-label="Next day"]').trigger('click')
    expect(wrapper.findComponent(DayView).props('date')).toBe('2024-01-08')
    expect(wrapper.get('.range-state').attributes('role')).toBe('status')
    expect(wrapper.find('.task-card').exists()).toBe(false)
    for (const label of ['Previous day', 'Next day', 'Back to week']) {
      expect(wrapper.findComponent(DayView).get(`button[aria-label="${label}"]`).attributes('disabled')).toBeUndefined()
    }
    expect(wrapper.find('.date-anchor').exists()).toBe(true)
    loading.reject(new Error('Offline'))
    await flushPromises()
    expect(wrapper.get('.range-error').attributes('role')).toBe('alert')
    for (const label of ['Previous day', 'Next day', 'Back to week']) {
      expect(wrapper.findComponent(DayView).get(`button[aria-label="${label}"]`).attributes('disabled')).toBeUndefined()
    }
    await wrapper.get('.range-error button').trigger('click')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith({ start: '2024-01-08', end: '2024-01-14' }, expect.any(AbortSignal))
    await wrapper.findComponent(DayView).get('button[aria-label="Previous day"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(DayView).props('date')).toBe('2024-01-07')
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(3)
    await wrapper.findComponent(Header).vm.$emit('go-today')
    await flushPromises()
    expect(wrapper.findComponent(DayView).props('date')).toBe('2024-01-03')
    await wrapper.findComponent(DayView).get('button[aria-label="Back to week"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(WeekView).props('currentWeekStart')).toBe('2024-01-01')
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(3)
  })

  it('uses the range loader for Today when the local date advances beyond the loaded week', async () => {
    const wrapper = mountApp()
    await flushPromises()
    vi.setSystemTime(new Date('2024-01-15T12:00:00Z'))
    await wrapper.findComponent(Header).vm.$emit('go-today')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith({ start: '2024-01-15', end: '2024-01-21' }, expect.any(AbortSignal))
    expect(wrapper.findComponent(WeekView).props('currentWeekStart')).toBe('2024-01-15')
    expect(mockApi.getState).not.toHaveBeenCalled()
  })

  it('commits Gregorian picker changes only on change and Jalali dates only after selecting a day, not browsing months', async () => {
    const wrapper = mountApp()
    await flushPromises()
    await wrapper.get('.day-column .day-header-text').trigger('click')
    await wrapper.get('.date-anchor').trigger('click')
    const input = wrapper.get('input[type="date"]')
    ;(input.element as HTMLInputElement).value = '2024-02-15'
    await input.trigger('input')
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(1)
    await input.trigger('change')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith({ start: '2024-02-12', end: '2024-02-18' }, expect.any(AbortSignal))
    await wrapper.findComponent(Sidebar).vm.$emit('change-calendar', 'jalali')
    await flushPromises()
    await wrapper.get('.date-anchor').trigger('click')
    await wrapper.get('button[aria-label="Next month"]').trigger('click')
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(2)
    await wrapper.get('[role="gridcell"][aria-label*="2024-03-20"]').trigger('click')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith({ start: '2024-03-18', end: '2024-03-24' }, expect.any(AbortSignal))
  })

  it('re-anchors the focused day when week-start settings change and ignores the obsolete range', async () => {
    const wrapper = mountApp()
    await flushPromises()
    await wrapper.get('.day-column .day-header-text').trigger('click')
    const older = deferred<TaskRangeResponse>()
    mockApi.getTaskRange.mockReturnValueOnce(older.promise)
    await wrapper.findComponent(DayView).vm.$emit('navigate-day', '2024-02-15')
    await wrapper.findComponent(Sidebar).vm.$emit('change-week-start', 6)
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith({ start: '2024-02-10', end: '2024-02-16' }, expect.any(AbortSignal))
    older.resolve(makeRange({ start: '2024-02-12', end: '2024-02-18' }))
    await flushPromises()
    expect(wrapper.findComponent(DayView).props('date')).toBe('2024-02-15')
    expect(wrapper.find('.range-state').exists()).toBe(false)
  })

  it.each(['resolve', 'reject'] as const)('reanchors a retained day to changed bootstrap settings and suppresses stale %s after reauthentication', async settle => {
    const wrapper = mountApp()
    await flushPromises()
    await wrapper.get('.day-column .day-header-text').trigger('click')
    const oldRange = deferred<TaskRangeResponse>()
    mockApi.getTaskRange.mockReturnValueOnce(oldRange.promise)
    await wrapper.findComponent(DayView).vm.$emit('navigate-day', '2024-02-15')
    await flushPromises()
    const oldSignal = mockApi.getTaskRange.mock.lastCall?.[1] as AbortSignal
    expect(wrapper.findComponent(DayView).props('date')).toBe('2024-02-15')
    mockAuth.state!.isAuthenticated = false
    await nextTick()
    mockApi.getBootstrap.mockResolvedValueOnce({ ...bootstrap, settings: { ...bootstrap.settings, weekStart: 6 } })
    mockApi.getTaskRange.mockImplementation(async (range: TaskDateRange): Promise<TaskRangeResponse> => ({
      ...range,
      tasks: range.start === '2024-02-10' ? [{ id: 'retained', title: 'Retained destination task', description: '', projectId: 'p1', date: '2024-02-15', status: 'active', notes: '', sortOrder: 0, createdAt: 1, updatedAt: 1 }] : [],
    }))
    const readsBeforeLogin = mockApi.getTaskRange.mock.calls.length
    mockAuth.state!.isAuthenticated = true
    await flushPromises()
    expect(wrapper.findComponent(DayView).props('date')).toBe('2024-02-15')
    expect(wrapper.get('.date-anchor').text()).toContain('Feb 15')
    expect(mockApi.getTaskRange.mock.calls.slice(readsBeforeLogin).map(([range]) => range)).toEqual([{ start: '2024-02-10', end: '2024-02-16' }])
    expect(wrapper.text()).toContain('Retained destination task')
    expect(oldSignal.aborted).toBe(true)
    if (settle === 'resolve') oldRange.resolve({ start: '2024-02-12', end: '2024-02-18', tasks: [{ id: 'old', title: 'Private old task', description: '', projectId: 'p1', date: '2024-02-15', status: 'active', notes: '', sortOrder: 0, createdAt: 1, updatedAt: 1 }] })
    else oldRange.reject(new Error('Old session range failed'))
    await flushPromises()
    expect(wrapper.get('.date-anchor').text()).toContain('Feb 15')
    expect(wrapper.text()).toContain('Retained destination task')
    expect(wrapper.text()).not.toContain('Private old task')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(mockApi.getState).not.toHaveBeenCalled()
  })

  it.each(['bootstrap', 'settings', 'range'] as const)('ignores obsolete authenticated %s results after logout and re-login', async seam => {
    const pending = deferred<Bootstrap>()
    const settings = deferred<unknown>()
    const range = deferred<TaskRangeResponse>()
    if (seam === 'bootstrap') mockApi.getBootstrap.mockReturnValueOnce(pending.promise)
    if (seam === 'settings') {
      mockApi.getBootstrap.mockResolvedValueOnce({ ...bootstrap, settings: { ...bootstrap.settings, calendar: 'jalali' } })
      mockApi.updateSettings.mockReturnValueOnce(settings.promise)
    }
    if (seam === 'range') mockApi.getTaskRange.mockReturnValueOnce(range.promise)
    const wrapper = mountApp()
    await flushPromises()
    mockAuth.state!.isAuthenticated = false
    await nextTick()
    mockAuth.state!.isAuthenticated = true
    mockApi.getBootstrap.mockResolvedValueOnce({ ...bootstrap, projects: [{ ...bootstrap.projects[0]!, name: 'New session' }] })
    await flushPromises()
    pending.resolve({ ...bootstrap, projects: [{ ...bootstrap.projects[0]!, name: 'Old session' }] })
    settings.resolve({})
    range.resolve({ ...makeRange({ start: '2024-01-01', end: '2024-01-07' }), tasks: [{ id: 'old', title: 'Private old task', description: '', projectId: 'p1', date: '2024-01-01', status: 'active', notes: '', sortOrder: 0, createdAt: 1, updatedAt: 1 }] })
    await flushPromises()
    expect(wrapper.findComponent(Sidebar).props('projects')[0].name).toBe('New session')
    expect(wrapper.text()).not.toContain('Private old task')
    expect(wrapper.text()).not.toContain('Old session')
    expect(mockApi.getState).not.toHaveBeenCalled()
  })

  it('refreshes a missing global count for a project created after bootstrap before confirming deletion', async () => {
    const wrapper = mountApp()
    await flushPromises()
    const project = { ...bootstrap.projects[0]!, id: 'new-project', name: 'New project' }
    mockApi.createProject.mockResolvedValueOnce(project)
    await wrapper.findComponent(Sidebar).vm.$emit('add-project')
    await nextTick()
    await wrapper.findComponent({ name: 'ProjectModal' }).vm.$emit('save', { name: project.name, color: project.color })
    await flushPromises()
    expect(wrapper.findComponent(Sidebar).props('projects')).toContainEqual(project)
    mockApi.getTaskCounts.mockResolvedValueOnce({ ...bootstrap, projectTaskCounts: { p1: 3, 'new-project': 0 }, projectActiveTaskCounts: { p1: 2, 'new-project': 0 } })
    await wrapper.findComponent(Sidebar).vm.$emit('edit-project', project)
    await nextTick()
    await wrapper.findComponent({ name: 'ProjectModal' }).vm.$emit('delete', project)
    await flushPromises()
    expect(mockApi.getTaskCounts).toHaveBeenCalledOnce()
    expect(wrapper.findComponent(DeleteConfirmModal).props('show')).toBe(true)
    expect(wrapper.findComponent(DeleteConfirmModal).props('message')).toBe('Delete "New project"?')
  })

  it.each([
    ['resolve', 'cancel'], ['reject', 'cancel'],
    ['resolve', 'reopen'], ['reject', 'reopen'],
    ['resolve', 'replace-editor'], ['reject', 'replace-editor'],
    ['resolve', 'replace-confirmation'], ['reject', 'replace-confirmation'],
    ['resolve', 'replace-pending'], ['reject', 'replace-pending'],
    ['resolve', 'new-intent'], ['reject', 'new-intent'],
  ] as const)('abandons a same-session project-delete count %s after %s', async (settle, replacement) => {
    const originalProject = bootstrap.projects[0]!
    const newProject = { ...originalProject, id: 'p2', name: 'Newer project' }
    mockApi.getBootstrap.mockResolvedValueOnce({
      ...bootstrap, projects: [originalProject, newProject],
      projectTaskCounts: replacement === 'replace-pending' ? {} : { p2: 0 },
    })
    const wrapper = mountApp(false)
    await flushPromises()
    const pending = deferred<Bootstrap>()
    const newer = deferred<Bootstrap>()
    mockApi.getTaskCounts.mockReturnValueOnce(pending.promise).mockReturnValueOnce(newer.promise)
    await wrapper.findComponent(Sidebar).vm.$emit('edit-project', originalProject)
    await nextTick()
    await wrapper.findComponent(ProjectModal).get('.btn-danger').trigger('click')
    await flushPromises()
    expect(mockApi.getTaskCounts).toHaveBeenCalledOnce()

    if (replacement === 'cancel' || replacement === 'reopen') {
      await wrapper.findComponent(ProjectModal).get('.btn-secondary').trigger('click')
      expect(wrapper.findComponent(ProjectModal).props('show')).toBe(false)
    }
    if (replacement === 'reopen') {
      await wrapper.findComponent(Sidebar).vm.$emit('edit-project', originalProject)
    } else if (replacement.startsWith('replace-')) {
      // Replacing the editor is a separate intent even before pressing Delete.
      await wrapper.findComponent(Sidebar).vm.$emit('edit-project', newProject)
    }
    await nextTick()
    if (replacement === 'replace-confirmation' || replacement === 'replace-pending' || replacement === 'new-intent') {
      await wrapper.findComponent(ProjectModal).get('.btn-danger').trigger('click')
      await flushPromises()
    }
    const newerConfirmation = replacement === 'replace-confirmation'
    expect(wrapper.findComponent(DeleteConfirmModal).props('show')).toBe(newerConfirmation)
    if (newerConfirmation) expect(wrapper.findComponent(DeleteConfirmModal).props('message')).toBe('Delete "Newer project"?')
    apiError.value = 'Newer action feedback'
    if (settle === 'resolve') pending.resolve({ ...bootstrap, projectTaskCounts: { p1: 99, p2: 0 } })
    else pending.reject(new Error('Cancelled count request failed'))
    await flushPromises()
    expect(apiError.value).toBe('Newer action feedback')
    expect(wrapper.findComponent(DeleteConfirmModal).props('show')).toBe(newerConfirmation)
    expect(wrapper.findComponent(ProjectModal).props('show')).toBe(replacement !== 'cancel' && !newerConfirmation)
    expect(mockApi.deleteProject).not.toHaveBeenCalled()

    const target = replacement === 'new-intent' ? originalProject : newProject
    if (replacement === 'replace-pending' || replacement === 'new-intent') {
      newer.resolve({ ...bootstrap, projectTaskCounts: { p1: 2, p2: 0 } })
      await flushPromises()
      expect(wrapper.findComponent(DeleteConfirmModal).props('show')).toBe(true)
      expect(wrapper.findComponent(DeleteConfirmModal).props('message')).toContain(target.name)
      if (replacement === 'new-intent') expect(wrapper.findComponent(DeleteConfirmModal).props('message')).toContain('2')
    }
    if (newerConfirmation || replacement === 'replace-pending' || replacement === 'new-intent') {
      expect(wrapper.findComponent(DeleteConfirmModal).props('message')).toContain(target.name)
      await wrapper.findComponent(DeleteConfirmModal).get('.btn-danger').trigger('click')
      await flushPromises()
      expect(mockApi.deleteProject).toHaveBeenCalledExactlyOnceWith(target.id)
    }
  })

  it.each([
    ['resolve', 'property'], ['reject', 'property'], ['resolve', 'task'], ['reject', 'task'],
  ] as const)('ignores a replaced project-delete count %s during a newer %s confirmation', async (settle, replacement) => {
    mockApi.getBootstrap.mockResolvedValueOnce({ ...bootstrap, projectTaskCounts: {} })
    const wrapper = mountApp()
    await flushPromises()
    const pending = deferred<Bootstrap>()
    mockApi.getTaskCounts.mockReturnValueOnce(pending.promise)
    await wrapper.findComponent(Sidebar).vm.$emit('edit-project', bootstrap.projects[0])
    await nextTick()
    await wrapper.findComponent({ name: 'ProjectModal' }).vm.$emit('delete', bootstrap.projects[0])
    await flushPromises()
    if (replacement === 'property') {
      await wrapper.findComponent({ name: 'PropertyModal' }).vm.$emit('delete', {
        id: 'new-property', name: 'Newer property', unit: '', createdAt: 1, updatedAt: 1,
      })
    } else {
      await wrapper.get('.day-column .day-header-text').trigger('click')
      const selectedTask: Task = {
        id: 'new-task', title: 'Newer task', description: '', projectId: 'p1', date: '2024-01-01',
        status: 'active', notes: '', sortOrder: 0, createdAt: 1, updatedAt: 1,
      }
      await wrapper.findComponent(DayView).vm.$emit('delete-task', selectedTask)
    }
    await nextTick()
    const message = wrapper.findComponent(DeleteConfirmModal).props('message')
    expect(message).toContain(replacement === 'property' ? 'Newer property' : 'Newer task')
    apiError.value = 'Newer action feedback'
    if (settle === 'resolve') pending.resolve(bootstrap)
    else pending.reject(new Error('Replaced count request failed'))
    await flushPromises()
    expect(apiError.value).toBe('Newer action feedback')
    expect(wrapper.findComponent(DeleteConfirmModal).props('show')).toBe(true)
    expect(wrapper.findComponent(DeleteConfirmModal).props('message')).toBe(message)
    await wrapper.findComponent(DeleteConfirmModal).vm.$emit('confirm')
    await flushPromises()
    expect(mockApi.deleteProject).not.toHaveBeenCalled()
    if (replacement === 'property') expect(mockApi.deleteProperty).toHaveBeenCalledExactlyOnceWith('new-property')
    else expect(mockApi.deleteTask).toHaveBeenCalledExactlyOnceWith('new-task')
  })

  it.each([
    ['resolve', false, false], ['reject', false, false],
    ['resolve', true, false], ['reject', true, false],
    ['resolve', true, true], ['reject', true, true],
  ] as const)('abandons a pending project-delete count %s after logout (relogin=%s, newer confirmation=%s)', async (settle, relogin, newerConfirmation) => {
    mockApi.getBootstrap.mockResolvedValueOnce({ ...bootstrap, projectTaskCounts: {} })
    const wrapper = mountApp()
    await flushPromises()
    const pending = deferred<Bootstrap>()
    mockApi.getTaskCounts.mockReturnValueOnce(pending.promise)
    await wrapper.findComponent(Sidebar).vm.$emit('edit-project', bootstrap.projects[0])
    await nextTick()
    await wrapper.findComponent({ name: 'ProjectModal' }).vm.$emit('delete', bootstrap.projects[0])
    await flushPromises()
    expect(mockApi.getTaskCounts).toHaveBeenCalledOnce()
    mockAuth.state!.isAuthenticated = false
    await nextTick()
    const newProject = { ...bootstrap.projects[0]!, id: 'p2', name: 'New session project' }
    if (relogin) {
      mockApi.getBootstrap.mockResolvedValueOnce({ ...bootstrap, projects: [newProject], projectTaskCounts: { p1: 3, p2: 0 } })
      mockAuth.state!.isAuthenticated = true
      await flushPromises()
      if (newerConfirmation) {
        // A newer confirmation must retain its message and pending action.
        await wrapper.findComponent(Sidebar).vm.$emit('edit-project', newProject)
        await nextTick()
        await wrapper.findComponent({ name: 'ProjectModal' }).vm.$emit('delete', newProject)
        await flushPromises()
        expect(wrapper.findComponent(DeleteConfirmModal).props('message')).toContain('New session project')
      }
    }
    apiError.value = 'New session feedback'
    if (settle === 'resolve') pending.resolve(bootstrap)
    else pending.reject(new Error('Old count request failed'))
    await flushPromises()
    expect(apiError.value).toBe('New session feedback')
    expect(mockApi.deleteProject).not.toHaveBeenCalled()
    if (!relogin) {
      mockAuth.state!.isAuthenticated = true
      await flushPromises()
    }
    expect(wrapper.findComponent(DeleteConfirmModal).props('show')).toBe(newerConfirmation)
    if (newerConfirmation) {
      expect(wrapper.findComponent(DeleteConfirmModal).props('message')).toContain('New session project')
      await wrapper.findComponent(DeleteConfirmModal).vm.$emit('confirm')
      await flushPromises()
      expect(mockApi.deleteProject).toHaveBeenCalledExactlyOnceWith('p2')
    }
  })

  it.each(['resolve', 'reject'] as const)('preserves new-session week settings and retained day after an old settings %s', async settle => {
    const wrapper = mountApp()
    await flushPromises()
    await wrapper.get('.day-column .day-header-text').trigger('click')
    await wrapper.findComponent(DayView).vm.$emit('navigate-day', '2024-02-15')
    await flushPromises()
    const pending = deferred<unknown>()
    mockApi.updateSettings.mockReturnValueOnce(pending.promise)
    await wrapper.findComponent(Sidebar).vm.$emit('change-week-start', 0)
    await flushPromises()
    mockAuth.state!.isAuthenticated = false
    await nextTick()
    mockApi.getBootstrap.mockResolvedValueOnce({ ...bootstrap, settings: { ...bootstrap.settings, weekStart: 6 } })
    mockAuth.state!.isAuthenticated = true
    await flushPromises()
    expect(wrapper.findComponent(Sidebar).props('weekStart')).toBe(6)
    const reads = mockApi.getTaskRange.mock.calls.length
    apiError.value = 'New session feedback'
    if (settle === 'resolve') pending.resolve({})
    else pending.reject(new Error('Old week setting failed'))
    await flushPromises()
    expect(wrapper.findComponent(Sidebar).props('weekStart')).toBe(6)
    expect(wrapper.findComponent(DayView).props('date')).toBe('2024-02-15')
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith({ start: '2024-02-10', end: '2024-02-16' }, expect.any(AbortSignal))
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(reads)
    expect(apiError.value).toBe('New session feedback')
  })

  it.each([
    ['resolve', 'gregorian'], ['reject', 'gregorian'], ['resolve', 'jalali'], ['reject', 'jalali'],
  ] as const)('preserves the new calendar and manual override after an old settings %s (new=%s)', async (settle, newCalendar) => {
    const wrapper = mountApp()
    await flushPromises()
    await wrapper.get('.day-column .day-header-text').trigger('click')
    await wrapper.findComponent(DayView).vm.$emit('navigate-day', '2024-02-15')
    await flushPromises()
    const pending = deferred<unknown>()
    mockApi.updateSettings.mockReturnValueOnce(pending.promise)
    await wrapper.findComponent(Sidebar).vm.$emit('change-calendar', 'jalali')
    await flushPromises()
    mockAuth.state!.isAuthenticated = false
    await nextTick()
    mockAuth.state!.isAuthenticated = true
    await flushPromises()
    await wrapper.findComponent(Sidebar).vm.$emit('change-calendar', newCalendar)
    await flushPromises()
    expect(loadManualCalendarOverride()).toBe(newCalendar)
    const reads = mockApi.getTaskRange.mock.calls.length
    apiError.value = 'New session feedback'
    if (settle === 'resolve') pending.resolve({})
    else pending.reject(new Error('Old calendar setting failed'))
    await flushPromises()
    expect(wrapper.findComponent(Sidebar).props('calendar')).toBe(newCalendar)
    expect(loadManualCalendarOverride()).toBe(newCalendar)
    // Locale changes must still honor the newer explicit manual choice.
    await wrapper.findComponent(Sidebar).vm.$emit('change-language', 'fa')
    await flushPromises()
    expect(wrapper.findComponent(Sidebar).props('calendar')).toBe(newCalendar)
    expect(wrapper.findComponent(DayView).props('date')).toBe('2024-02-15')
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(reads)
    expect(apiError.value).toBe('New session feedback')
  })

  it('uses separate global sidebar and deletion counts and detaches a project from both cached weeks', async () => {
    mockApi.getTaskRange.mockImplementation(async (range: TaskDateRange) => ({ ...range, tasks: [{ id: range.start, title: range.start, description: '', projectId: 'p1', date: range.start, status: 'active', notes: '', sortOrder: 0, createdAt: 1, updatedAt: 1 }] }))
    const wrapper = mountApp()
    await flushPromises()
    expect(wrapper.findAll('.project-count').map(item => item.text())).toEqual(['2', '2'])
    await wrapper.findComponent(WeekNavigation).get('button[aria-label="Next week"]').trigger('click')
    await flushPromises()
    await wrapper.findComponent(Sidebar).vm.$emit('edit-project', bootstrap.projects[0])
    await nextTick()
    await wrapper.findComponent({ name: 'ProjectModal' }).vm.$emit('delete', bootstrap.projects[0])
    await flushPromises()
    expect(wrapper.findComponent({ name: 'DeleteConfirmModal' }).props('message')).toContain('3')
    mockApi.getTaskCounts.mockResolvedValueOnce({ totalTaskCount: 3, projectTaskCounts: {}, projectActiveTaskCounts: {}, totalActiveTaskCount: 2 })
    await wrapper.findComponent({ name: 'DeleteConfirmModal' }).vm.$emit('confirm')
    await flushPromises()
    expect(mockApi.deleteProject).toHaveBeenCalledWith('p1')
    expect(wrapper.findComponent(Sidebar).props('tasks').map((task: { projectId: string }) => task.projectId)).toEqual(['', ''])
    await wrapper.findComponent(WeekNavigation).get('button[aria-label="Previous week"]').trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(WeekView).props('tasks')[0].projectId).toBe('')
    expect(mockApi.getTaskRange).toHaveBeenCalledTimes(2)
  })

  it('commits Gregorian and Jalali day selections through the configured range loader', async () => {
    const wrapper = mountApp()
    await flushPromises()
    await nextTick()
    await wrapper.find('.day-column .day-header-text').trigger('click')
    await nextTick()
    await wrapper.findComponent(DayView).vm.$emit('navigate-day', '2024-02-15')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith(
      { start: '2024-02-12', end: '2024-02-18' },
      expect.any(AbortSignal),
    )

    await wrapper.findComponent(DayView).vm.$emit('navigate-day', '2024-03-20')
    await flushPromises()
    expect(mockApi.getTaskRange).toHaveBeenLastCalledWith(
      { start: '2024-03-18', end: '2024-03-24' },
      expect.any(AbortSignal),
    )
    wrapper.unmount()
  })
})
