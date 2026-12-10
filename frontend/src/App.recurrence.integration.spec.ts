import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { reactive } from 'vue'
import App from './App.vue'
import TaskModal from './modals/TaskModal.vue'
import DeleteConfirmModal from './modals/DeleteConfirmModal.vue'
import TaskReasonModal from './modals/TaskReasonModal.vue'
import { api } from './api'
import type { State, Task } from './types'

enableAutoUnmount(afterEach)
const { mockGetBootstrap, mockGetTaskRange, mockAuth } = vi.hoisted(() => ({
  mockGetBootstrap: vi.fn(),
  mockGetTaskRange: vi.fn(),
  mockAuth: { state: null as null | {
    isAuthenticated: boolean
    setupRequired: boolean
    loading: boolean
    error: string | null
    logout: () => Promise<void>
  } },
}))

vi.mock('./composables/useAuth', () => ({
  useAuth: () => {
    if (!mockAuth.state) throw new Error('Auth test state is not initialized')
    return mockAuth.state
  },
}))

vi.mock('./api', async importOriginal => {
  const actual = await importOriginal<typeof import('./api')>()
  return { ...actual, api: { ...actual.api,
    authStatus: vi.fn().mockResolvedValue({ authenticated: true, setupRequired: false }),
    getBootstrap: mockGetBootstrap,
    getTaskRange: mockGetTaskRange,
    getTaskCounts: vi.fn().mockResolvedValue({ projectTaskCounts: {}, totalTaskCount: 1, projectActiveTaskCounts: {}, totalActiveTaskCount: 1 }),
    createRecurrenceSource: vi.fn(), enableRecurrenceSource: vi.fn(), enableRecurrence: vi.fn(), editRecurrence: vi.fn(), deleteRecurrence: vi.fn(), stopRecurrence: vi.fn(),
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
  const wrapper = mount(App, { attachTo: document.body, global: { stubs: { TaskModal, TaskReasonModal, DeleteConfirmModal } } })
  await flushPromises()
  return wrapper
}

function setRangeState(next: State): void {
  mockGetBootstrap.mockResolvedValue({ ...structuredClone(next), projectTaskCounts: {}, totalTaskCount: next.tasks.length, projectActiveTaskCounts: {}, totalActiveTaskCount: next.tasks.filter(task => task.status !== 'cancelled').length })
  mockGetTaskRange.mockResolvedValue({ start: '2026-05-09', end: '2026-05-15', tasks: structuredClone(next.tasks) })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-05-13T12:00:00Z'))
  vi.clearAllMocks()
  mockAuth.state = reactive({
    isAuthenticated: true, setupRequired: false, loading: false, error: null,
    logout: async () => {},
  })
  setRangeState(state)
  vi.mocked(api.updateTask).mockResolvedValue(task)
  vi.mocked(api.createTask).mockResolvedValue({ ...task, id: 'ordinary-source' })
})

const counts = { projectTaskCounts: { p1: 1 }, totalTaskCount: 1, projectActiveTaskCounts: { p1: 1 }, totalActiveTaskCount: 1 }
const recurring: Task = { ...task, recurrence: { seriesId: 's', scheduledDate: task.date, rule: { kind: 'daily' } } }
function response(next: Task | null = recurring) {
  return { task: next, taskCounts: counts, invalidation: { seriesId: 's', from: task.date } }
}

describe('App recurrence editor and confirmations', () => {
  it('converts an existing source without changing its selected date and keeps failed edits open', async () => {
    const wrapper = await render()
    await wrapper.get('.task-content').trigger('click')
    await wrapper.get('#task-repeat').setValue('weekly')
    vi.mocked(api.enableRecurrence).mockRejectedValueOnce(new Error('offline'))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.enableRecurrence).toHaveBeenCalledWith(task.id, { rule: { kind: 'weekly', weekday: 3 }, localEnableDate: '2026-05-13' })
    expect(wrapper.get('[role="dialog"]').text()).toContain('Try again')
    vi.mocked(api.enableRecurrence).mockResolvedValueOnce({ ...recurring, taskCounts: counts, invalidation: response().invalidation })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(api.createTask).not.toHaveBeenCalled()
  })

  it('recovers a lost conversion response using the same now-recurring source rather than trying another conversion', async () => {
    const wrapper = await render()
    await wrapper.get('.task-content').trigger('click')
    await wrapper.get('#task-repeat').setValue('daily')
    vi.mocked(api.updateTask).mockResolvedValue(task)
    vi.mocked(api.enableRecurrence).mockImplementationOnce(async () => {
      setRangeState({ ...state, tasks: [recurring] })
      throw new Error('Conversion committed but response lost')
    })
    vi.mocked(api.editRecurrence).mockResolvedValue(response())
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.enableRecurrence).toHaveBeenCalledTimes(1)
    expect(api.editRecurrence).toHaveBeenCalledWith(task.id, { scope: 'future', changes: {}, rule: { kind: 'daily' } })
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('sends scoped content and local notes without date, and only includes rules for future scope', async () => {
    setRangeState({ ...state, tasks: [recurring] })
    vi.mocked(api.editRecurrence).mockResolvedValue(response())
    const wrapper = await render()
    await wrapper.get('.task-content').trigger('click')
    await wrapper.get('#task-notes').setValue('Instance progress')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.editRecurrence).toHaveBeenLastCalledWith(task.id, { scope: 'occurrence', changes: { notes: 'Instance progress' } })
    await wrapper.get('.task-content').trigger('click')
    await wrapper.get('#task-scope').setValue('future')
    await wrapper.get('#task-title').setValue('Future title')
    await wrapper.get('#task-repeat').setValue('monthly')
    await wrapper.get('#task-repeat-day').setValue('31')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.editRecurrence).toHaveBeenLastCalledWith(task.id, { scope: 'future', changes: { title: 'Future title' }, rule: { kind: 'monthly', day: 31 } })
    expect(api.updateTask).not.toHaveBeenCalled()
  })

  it.each([
    { kind: 'daily' as const },
    { kind: 'weekly' as const, weekday: 3 as const },
    { kind: 'monthly' as const, day: 31 },
  ])('keeps a future notes-only edit independent from unchanged $kind schedules and content', async rule => {
    const anchor = { ...recurring, recurrence: { ...recurring.recurrence!, followingRule: rule } }
    setRangeState({ ...state, tasks: [anchor] })
    vi.mocked(api.editRecurrence).mockResolvedValue(response())
    const wrapper = await render()
    await wrapper.get('.task-content').trigger('click')
    await wrapper.get('#task-scope').setValue('future')
    await wrapper.get('#task-notes').setValue('Only this occurrence')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.editRecurrence).toHaveBeenCalledWith(task.id, { scope: 'future', changes: { notes: 'Only this occurrence' } })
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('retains one immutable operation and source intent across partial new-save failure', async () => {
    const wrapper = await render()
    await wrapper.get('.day-column.today .add-task-btn').trigger('click')
    await wrapper.get('.day-column.today .quick-add-expand-btn').trigger('click')
    await wrapper.get('#task-title').setValue('New recurring')
    await wrapper.get('#task-repeat').setValue('daily')
    vi.mocked(api.createRecurrenceSource).mockResolvedValue({ task: { ...task, id: 'saved-source', title: 'New recurring' }, taskCounts: counts })
    vi.mocked(api.enableRecurrenceSource).mockRejectedValueOnce(new Error('response lost'))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(api.createRecurrenceSource).toHaveBeenCalledTimes(1)
    const first = vi.mocked(api.createRecurrenceSource).mock.calls[0]
    expect(first?.[0]).toEqual(expect.any(String))
    expect(wrapper.get('[role="dialog"]').text()).toContain('Retry the original save')
    expect((wrapper.get('fieldset').element as HTMLFieldSetElement).disabled).toBe(true)
    vi.mocked(api.enableRecurrenceSource).mockResolvedValueOnce({ ...recurring, id: 'saved-source', taskCounts: counts, invalidation: response().invalidation })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(vi.mocked(api.createRecurrenceSource).mock.calls[1]).toEqual(first)
    expect(vi.mocked(api.enableRecurrenceSource).mock.calls[1]).toEqual(vi.mocked(api.enableRecurrenceSource).mock.calls[0])
    expect(api.createTask).not.toHaveBeenCalled()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('confirms future deletion once, preserving the checked choice on failure and resetting after cancel', async () => {
    const cancelled = { ...recurring, status: 'cancelled' as const }
    setRangeState({ ...state, tasks: [cancelled] })
    const wrapper = await render()
    await wrapper.get('.day-column.today .day-header-text').trigger('click')
    await wrapper.get('.cancelled-tray-toggle').trigger('click')
    await wrapper.get('button[aria-label="Delete: Investigate"]').trigger('click')
    await flushPromises()
    expect((wrapper.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false)
    await wrapper.get('input[type="checkbox"]').setValue(true)
    vi.mocked(api.deleteRecurrence).mockRejectedValueOnce(new Error('offline'))
    await wrapper.get('[role="dialog"] .btn-danger').trigger('click')
    await flushPromises()
    expect(api.deleteRecurrence).toHaveBeenCalledWith(task.id, { scope: 'future' })
    expect(wrapper.get('[role="dialog"]').text()).toContain('Try again')
    expect((wrapper.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true)
    await wrapper.get('[role="dialog"] .btn-secondary').trigger('click')
    // Bounded recovery remounts the board; open its collapsed cancelled tray.
    await wrapper.get('.cancelled-tray-toggle').trigger('click')
    await wrapper.get('button[aria-label="Delete: Investigate"]').trigger('click')
    await flushPromises()
    expect((wrapper.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false)
    vi.mocked(api.deleteRecurrence).mockResolvedValueOnce(response(null))
    await wrapper.get('[role="dialog"] .btn-danger').trigger('click')
    await flushPromises()
    expect(api.deleteRecurrence).toHaveBeenLastCalledWith(task.id, { scope: 'occurrence' })
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('requires separate stop confirmation and keeps the editor and confirmation recoverable on failure', async () => {
    setRangeState({ ...state, tasks: [recurring] })
    const wrapper = await render()
    await wrapper.get('.task-content').trigger('click')
    await wrapper.get('[data-stop-recurrence]').trigger('click')
    await flushPromises()
    expect(api.stopRecurrence).not.toHaveBeenCalled()
    expect(wrapper.findAll('[role="dialog"]')).toHaveLength(2)
    vi.mocked(api.stopRecurrence).mockRejectedValueOnce(new Error('offline'))
    await wrapper.get('[data-confirm-stop]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Try again')
    vi.mocked(api.stopRecurrence).mockResolvedValueOnce(response())
    await wrapper.get('[data-confirm-stop]').trigger('click')
    await flushPromises()
    expect(api.stopRecurrence).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1)
    expect(wrapper.find('#task-title').exists()).toBe(true)
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('App confirmation ownership across authentication sessions', () => {
  it.each([
    ['stop', 'resolve'], ['stop', 'reject'],
    ['delete', 'resolve'], ['delete', 'reject'],
  ] as const)('retires pending %s confirmation and ignores its old %s while a fresh command is pending', async (action, settlement) => {
    const selected = action === 'delete' ? { ...recurring, status: 'cancelled' as const } : recurring
    setRangeState({ ...state, tasks: [selected] })
    const old = deferred<ReturnType<typeof response>>()
    const fresh = deferred<ReturnType<typeof response>>()
    const command = action === 'stop' ? vi.mocked(api.stopRecurrence) : vi.mocked(api.deleteRecurrence)
    command.mockReset().mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
    const wrapper = await render()
    async function openConfirmation(): Promise<void> {
      if (action === 'stop') {
        if (!wrapper.find('#task-title').exists()) await wrapper.get('.task-content').trigger('click')
        await wrapper.get('[data-stop-recurrence]').trigger('click')
      } else {
        if (wrapper.find('.day-column.today').exists()) await wrapper.get('.day-column.today .day-header-text').trigger('click')
        const tray = wrapper.get('.cancelled-tray-toggle')
        if (tray.attributes('aria-expanded') !== 'true') await tray.trigger('click')
        await wrapper.get('button[aria-label="Delete: Investigate"]').trigger('click')
      }
      await flushPromises()
    }
    const confirmSelector = action === 'stop' ? '[data-confirm-stop]' : '[role="dialog"] .btn-danger'
    const confirmation = () => wrapper.findAll('[role="dialog"]').at(-1)!
    await openConfirmation()
    await wrapper.get(confirmSelector).trigger('click')
    await flushPromises()
    expect(command).toHaveBeenCalledTimes(1)
    expect(wrapper.get(confirmSelector).attributes('disabled')).toBeDefined()
    expect(confirmation().get('.btn-secondary').attributes('disabled')).toBeDefined()

    mockAuth.state!.isAuthenticated = false
    await flushPromises()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    mockAuth.state!.isAuthenticated = true
    await flushPromises()
    await openConfirmation()
    // New-session controls and cancellation work without waiting for the old request.
    expect(wrapper.get(confirmSelector).attributes('disabled')).toBeUndefined()
    expect(confirmation().find('[role="alert"]').exists()).toBe(false)
    expect(confirmation().get('.btn-secondary').attributes('disabled')).toBeUndefined()
    await confirmation().get('.btn-secondary').trigger('click')
    await flushPromises()
    expect(wrapper.find(confirmSelector).exists()).toBe(false)
    await openConfirmation()
    await wrapper.get(confirmSelector).trigger('click')
    await flushPromises()
    expect(command).toHaveBeenCalledTimes(2)
    expect(wrapper.get(confirmSelector).attributes('disabled')).toBeDefined()

    if (settlement === 'resolve') old.resolve(response(action === 'delete' ? null : selected))
    else old.reject(new Error('Retired session failure'))
    await flushPromises()
    // An old success/rejection must not close, fail, or unlock the new confirmation.
    expect(wrapper.get(confirmSelector).attributes('disabled')).toBeDefined()
    expect(confirmation().get('.btn-secondary').attributes('disabled')).toBeDefined()
    expect(confirmation().find('[role="alert"]').exists()).toBe(false)
    await wrapper.get(confirmSelector).trigger('click')
    await confirmation().get('.btn-secondary').trigger('click')
    await flushPromises()
    expect(command).toHaveBeenCalledTimes(2)
    expect(wrapper.find(confirmSelector).exists()).toBe(true)

    fresh.resolve(response(action === 'delete' ? null : selected))
    await flushPromises()
    expect(wrapper.find(confirmSelector).exists()).toBe(false)
    if (action === 'stop') expect(wrapper.find('#task-title').exists()).toBe(true)
    // A subsequent confirmation also owns a normal, enabled action state.
    await openConfirmation()
    expect(wrapper.get(confirmSelector).attributes('disabled')).toBeUndefined()
    expect(confirmation().find('[role="alert"]').exists()).toBe(false)
  })
})
