import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import App from './App.vue'
import type { Bootstrap, State } from './types'

const { mockAuthStatus, mockGetBootstrap, mockGetTaskRange } = vi.hoisted(() => ({
  mockAuthStatus: vi.fn().mockResolvedValue({
    authenticated: true,
    setupRequired: false,
  }),
  mockGetBootstrap: vi.fn(),
  mockGetTaskRange: vi.fn(),
}))

vi.mock('./api.js', () => ({
  api: {
    authStatus: (...args: unknown[]) => mockAuthStatus(...args),
    getBootstrap: (...args: unknown[]) => mockGetBootstrap(...args),
    getTaskRange: (...args: unknown[]) => mockGetTaskRange(...args),
    getTaskCounts: vi.fn().mockResolvedValue({ totalTaskCount: 0, projectTaskCounts: {}, projectActiveTaskCounts: {}, totalActiveTaskCount: 0 }),
    updateSettings: vi.fn().mockResolvedValue({}),
    createProject: vi.fn().mockResolvedValue({
      id: 'p-general',
      name: 'General',
      color: '#E74C3C',
      createdAt: 1000,
      updatedAt: 1000,
    }),
    login: vi.fn(),
    logout: vi.fn(),
    setup: vi.fn(),
  },
  resetApiSession: vi.fn(),
  apiError: { value: null },
  successMessage: { value: null },
  isLoading: { value: false },
  onUnauthorized: vi.fn(),
  setSuccessMessage: vi.fn(),
}))

const dummyState: State = {
  projects: [
    {
      id: 'p1',
      name: 'Project 1',
      color: '#E74C3C',
      createdAt: 1000,
      updatedAt: 1000,
    },
  ],
  tasks: [],
  properties: [],
  propertyValues: [],
  dayNotes: [],
  weekNotes: [],
  settings: { weekStart: 1, calendar: 'gregorian' },
}

function bootstrapFrom(state: State): Bootstrap {
  return {
    projects: state.projects,
    properties: state.properties,
    propertyValues: state.propertyValues,
    dayNotes: state.dayNotes,
    weekNotes: state.weekNotes,
    settings: state.settings,
    projectTaskCounts: {},
    totalTaskCount: state.tasks.length,
    projectActiveTaskCounts: {},
    totalActiveTaskCount: state.tasks.filter(task => task.status !== 'cancelled').length,
  }
}

function setLoadedState(state: State): void {
  mockGetBootstrap.mockResolvedValue(bootstrapFrom(state))
  mockGetTaskRange.mockResolvedValue({ start: '2024-01-01', end: '2024-01-07', tasks: state.tasks })
}

function mountApp() {
  return mount(App, {
    global: {
      stubs: {
        TaskModal: true,
        TaskReasonModal: true,
        ProjectModal: true,
        PropertyModal: true,
        MoveModal: true,
        DeleteConfirmModal: true,
        ChangePasswordModal: true,
        WeekSummary: true,
      },
    },
  })
}

describe('Initial board load error and retry (Task 6.1)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockAuthStatus.mockResolvedValue({ authenticated: true, setupRequired: false })
    mockGetBootstrap.mockReset()
    mockGetTaskRange.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows "Could not load planner" and the Retry button and does not render .app when initial bootstrap rejects', async () => {
    mockGetBootstrap.mockRejectedValueOnce(new Error('Network failure'))
    const wrapper = mountApp()
    await flushPromises()

    const errorEl = wrapper.find('.board-error')
    expect(errorEl.exists()).toBe(true)
    expect(errorEl.attributes('role')).toBe('alert')
    expect(errorEl.text()).toContain('Could not load planner')
    expect(wrapper.find('.retry-btn').exists()).toBe(true)
    expect(wrapper.find('.retry-btn').text()).toContain('Retry')
    expect(wrapper.find('.app').exists()).toBe(false)
  })

  it('displays loading state while retry request is in flight', async () => {
    mockGetBootstrap.mockRejectedValueOnce(new Error('Initial failure'))
    const wrapper = mountApp()
    await flushPromises()

    expect(wrapper.find('.board-error').exists()).toBe(true)
    let resolveRetry!: (value: Bootstrap) => void
    const pendingPromise = new Promise<Bootstrap>(resolve => { resolveRetry = resolve })
    mockGetBootstrap.mockReturnValueOnce(pendingPromise)

    await wrapper.find('.retry-btn').trigger('click')
    await nextTick()
    expect(wrapper.find('.loading').exists()).toBe(true)
    expect(wrapper.find('.loading').text()).toContain('Opening planner…')
    expect(wrapper.find('.board-error').exists()).toBe(false)
    expect(wrapper.find('.app').exists()).toBe(false)

    resolveRetry(bootstrapFrom(dummyState))
    mockGetTaskRange.mockResolvedValueOnce({ start: '2024-01-01', end: '2024-01-07', tasks: [] })
    await flushPromises()
  })

  it('returns to the error state with Retry button still visible if retry fails', async () => {
    mockGetBootstrap.mockRejectedValueOnce(new Error('Initial failure'))
    const wrapper = mountApp()
    await flushPromises()
    expect(wrapper.find('.board-error').exists()).toBe(true)
    mockGetBootstrap.mockRejectedValueOnce(new Error('Second failure'))
    await wrapper.find('.retry-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.board-error').exists()).toBe(true)
    expect(wrapper.find('.board-error').text()).toContain('Could not load planner')
    expect(wrapper.find('.retry-btn').exists()).toBe(true)
    expect(wrapper.find('.app').exists()).toBe(false)
  })

  it('renders the board (.app) with the loaded state if retry succeeds', async () => {
    mockGetBootstrap.mockRejectedValueOnce(new Error('Initial failure'))
    const wrapper = mountApp()
    await flushPromises()
    expect(wrapper.find('.board-error').exists()).toBe(true)
    expect(wrapper.find('.app').exists()).toBe(false)

    setLoadedState(dummyState)
    await wrapper.find('.retry-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.board-error').exists()).toBe(false)
    expect(wrapper.find('.loading').exists()).toBe(false)
    expect(wrapper.find('.app').exists()).toBe(true)
  })
})
