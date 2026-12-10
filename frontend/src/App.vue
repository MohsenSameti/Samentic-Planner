<script setup lang="ts">
import { ref, computed, provide, defineAsyncComponent, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { provideDayActions } from './composables/useDayActions'
import { api, apiError, setSuccessMessage } from './api'
import { useAuth } from './composables/useAuth'
import { useTasks } from './composables/useTasks'
import { TASK_DRAG_SESSION_KEY, useTaskDragSession } from './composables/useTaskDragSession'
import { useProjects } from './composables/useProjects'
import { useProperties } from './composables/useProperties'
import { useNotes } from './composables/useNotes'
import { useTheme } from './composables/useTheme'
import { useI18n } from './composables/useI18n'
import { useWeekNavigation } from './composables/useWeekNavigation'
import { useTodayISO } from './composables/useTodayISO'
import {
  DEFAULT_WEEK_START,
  formatWeekDisplay,
  fromLocalISODate,
  getWeekStart,
  toLocalISODate,
} from './utils/date'
import { toJalaliYMD } from './utils/jalali'
import {
  clearManualCalendarOverride,
  loadManualCalendarOverride,
  resolveCalendarForLanguage,
  saveManualCalendarOverride,
} from './utils/calendarPreference'
import { initialSidebarCollapsed } from './utils/layout'
import type { Calendar, Language, Task, Project, Property, TaskDateRange, WeekStartDay, TaskEditorPayload, RecurrenceSourceIntent, RecurrenceTaskChanges } from './types'

import Header from './components/Header.vue'
import LoginPage from './components/LoginPage.vue'
import SetupWizard from './components/SetupWizard.vue'
import WeekNavigation from './components/WeekNavigation.vue'
import Sidebar from './components/Sidebar/Sidebar.vue'
import WeekView from './components/WeekView/WeekView.vue'
import DayView from './components/DayView/DayView.vue'
import WeekNotes from './components/Notes/WeekNotes.vue'
import ErrorBoundary from './components/ErrorBoundary.vue'
import ErrorDisplay from './components/common/ErrorDisplay.vue'
import SuccessDisplay from './components/common/SuccessDisplay.vue'
import Modal from './components/common/Modal.vue'

/**
 * Modals are loaded lazily — they're rarely open, so paying their
 * compile + parse cost up-front is wasteful. `defineAsyncComponent`
 * pairs with the `manualChunks` rule in `vite.config.ts` to produce
 * a single `modals-*.js` chunk that's fetched the first time any
 * modal opens. The naming matches the static-import shape so the
 * template below doesn't need special handling.
 */
const TaskModal = defineAsyncComponent(() => import('./modals/TaskModal.vue'))
const TaskReasonModal = defineAsyncComponent(() => import('./modals/TaskReasonModal.vue'))
const ProjectModal = defineAsyncComponent(() => import('./modals/ProjectModal.vue'))
const PropertyModal = defineAsyncComponent(() => import('./modals/PropertyModal.vue'))
const MoveModal = defineAsyncComponent(() => import('./modals/MoveModal.vue'))
const DeleteConfirmModal = defineAsyncComponent(() => import('./modals/DeleteConfirmModal.vue'))
const ChangePasswordModal = defineAsyncComponent(
  () => import('./modals/ChangePasswordModal.vue'),
)

/* ------------------------------------------------------------------ */
/* Settings (week start, calendar)                                       */
/* ------------------------------------------------------------------ */

/**
 * The persisted start-of-week setting. Owned here because it's the
 * source of truth that the week navigation watches. `useWeekNavigation`
 * receives this ref and re-anchors `currentWeekStart` whenever the user
 * picks a different day.
 *
 * Seeded with the frontend's default so the first paint uses the same
 * convention as the backend default; the server value (loaded via
 * `api.getBootstrap()`) overwrites it once the data arrives.
 */
const weekStart = ref<WeekStartDay>(DEFAULT_WEEK_START)

/**
 * The active calendar is a display preference; dates remain stored as
 * Gregorian ISO. An explicit local manual choice takes precedence,
 * otherwise the active language supplies the default.
 */
const {
  language,
  setLanguage,
  t,
  translateText,
  formatDeleteProject,
  formatDeleteProperty,
  formatDeleteTask,
} = useI18n()
const manualCalendarOverride = ref<Calendar | null>(loadManualCalendarOverride())
const calendar = ref<Calendar>(resolveCalendarForLanguage(language.value, manualCalendarOverride.value))

/* ------------------------------------------------------------------ */
/* Composables                                                          */
/* ------------------------------------------------------------------ */

const {
  currentWeekStart,
  weekDays,
  navigateWeek,
  goToToday,
  goToTodayTrigger,
} = useWeekNavigation(weekStart, calendar, language)
const { todayISO } = useTodayISO()

// `useProjects` / `useTasks` / `useProperties` / `useNotes` each expose a
// `load*` function, but `App.vue` uses `api.getBootstrap()` for metadata
// and the task composable for bounded range reads. The composables own
// per-entity mutations (`addProject`, `updateTask`, etc.).
const { projects, addProject, updateProject } = useProjects()
const {
  tasks,
  selectedTasks,
  pendingTaskIds,
  rangeStatus,
  rangeError,
  taskCounts,
  setTaskCounts,
  refreshTaskCounts,
  selectRange,
  retryRange,
  reset: resetTasks,
  detachProject,
  addTask,
  updateTask,
  toggleTaskStatus,
  cancelTask,
  restoreTask,
  skipTask,
  unskipTask,
  deleteTask,
  moveTask,
  moveTaskPriority,
  reorderTask,
  enableRecurrence,
  editRecurrence,
  deleteRecurrence,
  stopRecurrence,
  addRecurringTask,
} = useTasks()
const {
  properties,
  propertyValues,
  addProperty,
  updateProperty,
  deleteProperty,
  setPropertyValue,
} = useProperties()
const { dayNotes, weekNotes, setDayNote, setWeekNote } = useNotes()

/* ------------------------------------------------------------------ */
/* Theme (singleton accessed via useTheme)                              */
/* ------------------------------------------------------------------ */

/**
 * The theme composable owns its own `data-theme` attribute side-effect
 * (see `useTheme.initTheme` / `setTheme`); `App.vue` only needs the
 * `theme` ref to render the settings picker and the `setTheme` method
 * to react to the user's choice.
 */
const { theme, setTheme } = useTheme()

/* ------------------------------------------------------------------ */
/* Local UI state                                                       */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Auth state (singleton accessed via useAuth)                           */
/* ------------------------------------------------------------------ */

const auth = useAuth()

/* ------------------------------------------------------------------ */
/* Local UI state                                                       */
/* ------------------------------------------------------------------ */

const selectedProject = ref<string>('all')

const activeProject = computed<Project | undefined>(() =>
  projects.value.find(p => p.id === selectedProject.value),
)

const activeProjectName = computed<string>(() =>
  activeProject.value ? activeProject.value.name : selectedProject.value,
)

function clearProjectFilter(): void {
  selectedProject.value = 'all'
}

const sidebarCollapsed = ref<boolean>(true)

/** True while the initial data fetch is in flight (after auth resolves). */
const dataLoading = ref<boolean>(false)

/**
 * Guards the data-load watcher from re-running on subsequent
 * `isAuthenticated` flips (e.g. session-expired 401 → re-login).
 * Set to `true` **before** the async load so rapid auth flips can't
 * trigger a second load.
 */
const dataLoaded = ref<boolean>(false)

/** Board-level load error when the initial data fetch fails. */
const loadError = ref<string | null>(null)

/* ------------------------------------------------------------------ */
/* Modal state (per plan: modals & currently-edited entities live here) */
/* ------------------------------------------------------------------ */

const taskModalOpen = ref<boolean>(false)
const reasonTask = ref<Task | null>(null)
const reasonStatus = ref<'skipped' | 'cancelled'>('skipped')
const reasonModalOpen = ref(false)
const editingTask = ref<Task | null>(null)
const taskModalDate = ref<string>('')
const taskModalInitialTitle = ref<string>('')
const taskModalDefaultProjectId = ref<string | undefined>(undefined)
/**
 * In-memory remembered project ID for inline quick-add when the sidebar
 * filter is set to 'all'. Resets on page reload per spec 16.
 */
const quickAddLastProjectId = ref<string>('')

const projectModalOpen = ref<boolean>(false)
const editingProject = ref<Project | null>(null)

const propertyModalOpen = ref<boolean>(false)
const editingProperty = ref<Property | null>(null)

const moveModalOpen = ref<boolean>(false)
const movingTask = ref<Task | null>(null)

const deleteModalOpen = ref<boolean>(false)
const deleteMessage = ref<string>('')
const deletingRecurringTask = ref<Task | null>(null)
const deleteContext = ref(0)
const deleteBusy = ref(false)
const deleteFailed = ref(false)
const stopTask = ref<Task | null>(null)
const stopBusy = ref(false)
const stopFailed = ref(false)
const pendingRecurringCreate = ref<{ operationId: string; intent: RecurrenceSourceIntent } | null>(null)
let taskEditorIntent = 0

const changePasswordModalOpen = ref<boolean>(false)

/**
 * True if any modal dialog in the application is currently open.
 * Used to isolate Escape handling in day view so closing a modal
 * does not accidentally exit day view.
 */
const isAnyModalOpen = computed<boolean>(
  () =>
    taskModalOpen.value ||
    reasonModalOpen.value ||
    projectModalOpen.value ||
    propertyModalOpen.value ||
    moveModalOpen.value ||
    deleteModalOpen.value ||
    Boolean(stopTask.value) ||
    changePasswordModalOpen.value,
)
/**
 * The async delete action to run when the user confirms. Stored as a
 * closure rather than a discriminated union because both delete paths
 * (project / property) are simple side-effect sequences.
 */
let pendingDelete: ((future: boolean) => Promise<void>) | null = null
// Count refreshes belong to the editor/action that requested them.
let deleteIntent = 0

/* ------------------------------------------------------------------ */
/* Derived state                                                         */
/* ------------------------------------------------------------------ */

/**
 * Sum of every property over the seven days of the current week.
 *
 * Single-pass aggregation: we tally every property's weekly total in
 * one loop over `propertyValues`, then look up each property def's
 * `name`/`unit` from the resulting map. Cost is O(V + P) instead of
 * the previous O(V × P).
 */
const weeklyPropertySums = computed(() => {
  const dayStrs = new Set(weekDays.value.map(d => d.date))
  const sums = new Map<string, number>()
  for (const pv of propertyValues.value) {
    if (!dayStrs.has(pv.date)) continue
    sums.set(pv.propertyId, (sums.get(pv.propertyId) ?? 0) + pv.value)
  }
  return properties.value.map(prop => ({
    ...prop,
    sum: sums.get(prop.id) ?? 0,
  }))
})

/** Pre-formatted week display for the header. Honours the selected
 *  calendar — Jalali labels and day numbers when `calendar.value ===
 *  'jalali'`, Gregorian otherwise. */
const weekDisplay = computed<string>(() =>
  formatWeekDisplay(currentWeekStart.value, calendar.value, language.value),
)

/** Emphasize the displayed range when it contains today's local date. */
const isCurrentWeek = computed<boolean>(
  () =>
    currentWeekStart.value ===
    toLocalISODate(getWeekStart(fromLocalISODate(todayISO.value), weekStart.value)),
)

/** ISO dates for the visible week — used by `WeekSummary`. */
const weekDateStrings = computed<string[]>(() => weekDays.value.map(d => d.date))

/** Current week-note text for the `WeekNotes` component. */
const currentWeekNote = computed<string>(
  () => weekNotes.value.find(w => w.weekStart === currentWeekStart.value)?.note ?? '',
)

/* ------------------------------------------------------------------ */
/* Day view (single-day focus mode)                                     */
/* ------------------------------------------------------------------ */

/**
 * Which view is currently rendered in the main content area.
 * - `'week'` (default): the existing `WeekView` with 7 day columns.
 * - `'day'`: the focused single-day `DayView`.
 *
 * Not persisted across reloads — the default-on-load view is always
 * `'week'` so a returning user lands in the same layout they were
 * last editing.
 */
const viewMode = ref<'week' | 'day'>('week')

/**
 * The focused day when `viewMode === 'day'`. ISO date (`YYYY-MM-DD`).
 * Defaults to today so the first day-view entry has a sensible value
 * even before the user clicks a column header.
 */
const currentDay = ref<string>(toLocalISODate(new Date()))

/**
 * Header info for `DayView`, derived from `currentDay` and the
 * active calendar preference. Computed once per day / calendar
 * change so the title row updates without re-rendering the task
 * list / property inputs / notes.
 */
interface DayHeaderInfo {
  dayNum: number
  dayNumJalali?: number
}

const dayHeaderInfo = computed<DayHeaderInfo>(() => {
  const d = fromLocalISODate(currentDay.value)
  const info: DayHeaderInfo = {
    dayNum: d.getDate(),
  }
  if (calendar.value === 'jalali') {
    const j = toJalaliYMD(currentDay.value)
    info.dayNumJalali = j.jd
  }
  return info
})

/**
 * Pre-aggregated day summary for `DayView`'s summary line. Single
 * pass over `tasks` for status counts, single pass over
 * `propertyValues` for per-property totals. The cost is O(T + V)
 * instead of recomputing on every render of `DayView`.
 */
const daySummary = computed(() => {
  const counts = { active: 0, completed: 0, skipped: 0, cancelled: 0 }
  for (const t of selectedTasks.value) {
    if (t.date !== currentDay.value) continue
    if (t.status === 'completed') counts.completed++
    else if (t.status === 'skipped') counts.skipped++
    else if (t.status === 'cancelled') counts.cancelled++
    else counts.active++
  }
  const valueByProp = new Map<string, number>()
  for (const pv of propertyValues.value) {
    if (pv.date !== currentDay.value) continue
    valueByProp.set(pv.propertyId, (valueByProp.get(pv.propertyId) ?? 0) + pv.value)
  }
  const propertyValuesForDay = properties.value.map(p => ({
    id: p.id,
    name: p.name,
    unit: p.unit,
    value: valueByProp.get(p.id) ?? 0,
  }))
  return { ...counts, propertyValues: propertyValuesForDay }
})

/**
 * Project lookup map for `DayView`. Same shape as `WeekView`'s so
 * the two views render `TaskCard` identically.
 */
const projectsMap = computed<Map<string, Project>>(
  () => new Map(projects.value.map(p => [p.id, p])),
)

/**
 * Day-note text for `currentDay`, pre-resolved so `DayView` doesn't
 * have to filter `dayNotes` on every render.
 */
const currentDayNote = computed<string>(
  () => dayNotes.value.find(d => d.date === currentDay.value)?.note ?? '',
)

/**
 * Open day view for a date. Called from `WeekView`'s `open-day`
 * emit (a user clicked a column header).
 */
function selectDay(date: string): void {
  currentDay.value = date
  currentWeekStart.value = toLocalISODate(
    getWeekStart(fromLocalISODate(date), weekStart.value),
  )
}

function openDayView(date: string): void {
  selectDay(date)
  viewMode.value = 'day'
}

/**
 * Close day view and re-anchor the week to the focused day. The
 * week anchor matters: without it the user would return to whatever
 * week they were last in (which could be weeks ago if they drilled
 * through several days), losing context.
 *
 * `getWeekStart(date, weekStart)` returns the ISO of the day-of-week
 * the user's settings consider the start of the week. We re-set
 * `currentWeekStart` to that value so the week view snaps to the
 * week containing `currentDay`.
 */
function closeDayView(): void {
  viewMode.value = 'week'
  currentWeekStart.value = toLocalISODate(
    getWeekStart(fromLocalISODate(currentDay.value), weekStart.value),
  )
}

/**
 * Shift `currentDay` by `dir` days. Uses the same `setDate` pattern
 * as `useWeekNavigation#navigateWeek` so month/year boundaries
 * wrap automatically.
 */
function navigateDay(dir: number): void {
  const d = fromLocalISODate(currentDay.value)
  d.setDate(d.getDate() + dir)
  selectDay(toLocalISODate(d))
}

/**
 * Jump `currentDay` directly to a picked date (from the
 * `DatePickerPopover`). Mirrors `openDayView` but for the date
 * picker path.
 */
function jumpToDay(date: string): void {
  selectDay(date)
}

/**
 * Toolbar Today button when in day view. Jumps `currentDay` to today
 * and increments `goToTodayTrigger` so `WeekView`'s auto-scroll
 * still fires once the user returns to week view (the
 * `currentWeekStart` watcher is silent in that case, but the trigger
 * watcher is not).
 */
function goToDayToday(): void {
  selectDay(toLocalISODate(new Date()))
  goToTodayTrigger.value++
}

/* ------------------------------------------------------------------ */
/* Today button dispatch                                                */
/* ------------------------------------------------------------------ */

/**
 * Route the Header's Today click based on the active view. In week
 * view this is the existing `goToToday()` (which sets
 * `currentWeekStart` to today's week). In day view it sets
 * `currentDay` to today instead. The Header itself stays mode-agnostic;
 * the dispatch lives here in App.vue where the view state is owned.
 */
function handleGoToday(): void {
  if (viewMode.value === 'day') {
    goToDayToday()
  } else {
    goToToday()
  }
}

/* ------------------------------------------------------------------ */
/* Esc handler                                                          */
/* ------------------------------------------------------------------ */

/**
 * Window-level `keydown` listener for Esc, mounted only while in
 * day view. The `DatePickerPopover` (when open) and `Modal` (when open)
 * handle their own Esc with `stopPropagation()` so this listener doesn't
 * fire while a modal or popover is closing — pressing Esc twice is the
 * documented flow: first Esc closes the modal/popover, second Esc closes
 * day view. We also check `isAnyModalOpen` to ensure day view is preserved.
 */
function handleDocumentKeydown(e: KeyboardEvent): void {
  if (isAnyModalOpen.value) return
  if (viewMode.value === 'day' && e.key === 'Escape') {
    closeDayView()
  }
}

/**
 * Dynamically attach/detach the Esc listener based on `viewMode`.
 * When entering day view, we add the keydown listener. When leaving,
 * we remove it. This aligns with the original design intention.
 */
watch(viewMode, (newMode) => {
  if (newMode === 'day') {
    document.addEventListener('keydown', handleDocumentKeydown)
  } else {
    document.removeEventListener('keydown', handleDocumentKeydown)
  }
})

/* ------------------------------------------------------------------ */
/* Sidebar / layout                                                      */
/* ------------------------------------------------------------------ */

function toggleSidebar(): void {
  sidebarCollapsed.value = !sidebarCollapsed.value
}

function closeSidebar(): void {
  sidebarCollapsed.value = true
}

/**
 * Persist a new start-of-week setting and reflect it locally so the
 * week view re-anchors immediately. The local update happens first so
 * the UI doesn't lag behind the network round-trip; the PUT is
 * fire-and-forget — a failed write leaves the local setting in place
 * and surfaces the error through `apiError` (handled in `api.ts`).
 */
watch(weekStart, () => {
  if (dataLoaded.value && viewMode.value === 'day') {
    currentWeekStart.value = toLocalISODate(
      getWeekStart(fromLocalISODate(currentDay.value), weekStart.value),
    )
  }
})

/** Update the requested task range immediately when week navigation changes. */
function taskRangeForWeek(week: string): TaskDateRange {
  const end = fromLocalISODate(week)
  end.setDate(end.getDate() + 6)
  return { start: week, end: toLocalISODate(end) }
}

watch([dataLoaded, currentWeekStart], ([loaded]) => {
  if (loaded) void selectRange(taskRangeForWeek(currentWeekStart.value))
})

/** Persist a new start-of-week setting and reflect it locally so the
 *  visible week/day remains anchored to the selected destination. */
async function changeWeekStart(day: WeekStartDay): Promise<void> {
  const generation = bootstrapRequest
  const previous = weekStart.value
  weekStart.value = day
  try {
    await api.updateSettings({ weekStart: day, calendar: calendar.value })
  } catch {
    if (generation !== bootstrapRequest || !auth.isAuthenticated) return
    // `api.ts` already populated `apiError`. Revert the local setting
    // so the UI matches what's on disk on the next reload.
    weekStart.value = previous
  }
}

/**
 * Persist a new calendar preference and reflect it locally so the
 * header / day columns repaint immediately. Mirrors `changeWeekStart`:
 * local update first, then the PUT, revert on failure.
 */
async function changeLanguage(next: Language): Promise<void> {
  if (next === language.value) return
  setLanguage(next)
  const nextCalendar = resolveCalendarForLanguage(next, manualCalendarOverride.value)
  if (nextCalendar === calendar.value) return

  calendar.value = nextCalendar
  if (dataLoaded.value) {
    try {
      await api.updateSettings({ weekStart: weekStart.value, calendar: nextCalendar })
    } catch {
      // Keep the locale and calendar choice in the UI; api.ts exposes the error.
    }
  }
}

async function changeCalendar(c: Calendar): Promise<void> {
  const generation = bootstrapRequest
  const previousCalendar = calendar.value
  const previousOverride = manualCalendarOverride.value
  calendar.value = c
  manualCalendarOverride.value = c
  saveManualCalendarOverride(c)
  try {
    await api.updateSettings({ weekStart: weekStart.value, calendar: c })
  } catch {
    if (generation !== bootstrapRequest || !auth.isAuthenticated) return
    // Roll back both persisted and in-memory manual choice with the displayed value.
    calendar.value = previousCalendar
    manualCalendarOverride.value = previousOverride
    if (previousOverride === null) clearManualCalendarOverride()
    else saveManualCalendarOverride(previousOverride)
  }
}

/* ------------------------------------------------------------------ */
/* Task actions                                                          */
/* ------------------------------------------------------------------ */

function openTaskModal(date: string, task?: Task): void {
  ++taskEditorIntent
  pendingRecurringCreate.value = null
  taskModalDate.value = date
  editingTask.value = task ?? null
  taskModalInitialTitle.value = ''
  taskModalDefaultProjectId.value = undefined
  taskModalOpen.value = true
}

function openTaskModalWithDraft(date: string, title: string, projectId: string): void {
  ++taskEditorIntent
  pendingRecurringCreate.value = null
  taskModalDate.value = date
  editingTask.value = null
  taskModalInitialTitle.value = title
  taskModalDefaultProjectId.value = projectId
  taskModalOpen.value = true
}

const dayViewRef = ref<InstanceType<typeof DayView> | null>(null)

async function quickAddTask(payload: { title: string; date: string; projectId: string }): Promise<void> {
  if (selectedProject.value === 'all') {
    quickAddLastProjectId.value = payload.projectId
  }
  await addTask({
    title: payload.title,
    description: '',
    projectId: payload.projectId,
    date: payload.date,
  })
}

async function handleDayViewQuickAdd(payload: { title: string; date: string; projectId: string }): Promise<void> {
  try {
    await quickAddTask(payload)
  } catch {
    dayViewRef.value?.restoreQuickAddDraft(payload.title)
  }
}

function closeTaskModal(): void {
  ++taskEditorIntent
  pendingRecurringCreate.value = null
  stopTask.value = null
  taskModalOpen.value = false
}

async function saveTask(payload: TaskEditorPayload): Promise<void> {
  const intent = taskEditorIntent
  const generation = bootstrapRequest
  const isCurrent = (): boolean => intent === taskEditorIntent && generation === bootstrapRequest
  const data = { title: payload.title, description: payload.description, notes: payload.notes, projectId: payload.projectId, date: payload.date }
  if (pendingRecurringCreate.value) {
    const pending = pendingRecurringCreate.value
    await addRecurringTask(pending.operationId, pending.intent)
  } else if (payload.id) {
    const original = editingTask.value
    // Recovery may discover a conversion whose response was lost. Reuse that
    // source instead of converting it again or creating another task.
    const current = tasks.value.find(task => task.id === payload.id) ?? original
    if (current?.recurrence) {
      const changes: RecurrenceTaskChanges = {}
      if (data.title !== original?.title) changes.title = data.title
      if (data.description !== original?.description) changes.description = data.description
      if (data.projectId !== original?.projectId) changes.projectId = data.projectId
      if (data.notes !== original?.notes) changes.notes = data.notes
      const scope = payload.scope ?? 'future'
      const originalRule = original?.recurrence?.followingRule ?? original?.recurrence?.rule
      const ruleChanged = payload.rule && (
        payload.rule.kind !== originalRule?.kind
        || (payload.rule.kind === 'weekly' && (originalRule?.kind !== 'weekly' || payload.rule.weekday !== originalRule.weekday))
        || (payload.rule.kind === 'monthly' && (originalRule?.kind !== 'monthly' || payload.rule.day !== originalRule.day))
      )
      await editRecurrence(payload.id, scope === 'future'
        ? { scope, changes, ...(ruleChanged ? { rule: payload.rule } : {}) }
        : { scope, changes })
    } else {
      await updateTask(payload.id, data)
      if (!isCurrent()) return
      if (payload.rule) await enableRecurrence(payload.id, { rule: payload.rule, localEnableDate: toLocalISODate(new Date()) })
    }
  } else if (payload.rule) {
    const pending = {
      operationId: crypto.randomUUID(),
      intent: { task: { ...data }, recurrence: { rule: { ...payload.rule }, localEnableDate: toLocalISODate(new Date()) } },
    }
    pendingRecurringCreate.value = pending
    await addRecurringTask(pending.operationId, pending.intent)
  } else {
    await addTask(data)
  }
  if (isCurrent()) closeTaskModal()
}

function requestStopRecurrence(): void {
  if (!editingTask.value?.recurrence) return
  stopTask.value = editingTask.value
  stopFailed.value = false
}

async function confirmStopRecurrence(): Promise<void> {
  const task = stopTask.value
  if (!task || stopBusy.value) return
  const intent = taskEditorIntent
  const generation = bootstrapRequest
  stopBusy.value = true
  stopFailed.value = false
  try {
    await stopRecurrence(task)
    if (intent === taskEditorIntent && generation === bootstrapRequest) stopTask.value = null
  } catch {
    if (intent === taskEditorIntent && generation === bootstrapRequest) stopFailed.value = true
  } finally {
    if (generation === bootstrapRequest) stopBusy.value = false
  }
}

function handleEditTask(task: Task): void {
  openTaskModal(task.date, task)
}

function handleMoveTask(task: Task): void {
  if (task.recurrence) return
  movingTask.value = task
  moveModalOpen.value = true
}

async function executeMove(task: Task, date: string): Promise<void> {
  try {
    await moveTask(task, date)
    moveModalOpen.value = false
  } catch {
    // The task mutation sets the localized API error. Keep the Move dialog open
    // for retry without letting the rejected event reach the view boundary.
  }
}

function openReasonModal(task: Task, status: 'skipped' | 'cancelled'): void {
  if (task.status === 'cancelled' || task.status === 'skipped') return
  reasonTask.value = task
  reasonStatus.value = status
  reasonModalOpen.value = true
}

function requestSkipTask(task: Task): void {
  openReasonModal(task, 'skipped')
}

function requestCancelTask(task: Task): void {
  openReasonModal(task, 'cancelled')
}

async function saveTaskReason(reason: string): Promise<void> {
  if (!reasonTask.value) throw new Error('No task selected')
  if (reasonStatus.value === 'skipped') await skipTask(reasonTask.value, reason)
  else await cancelTask(reasonTask.value, reason)
}

/* ------------------------------------------------------------------ */
/* Drag-and-drop                                                         */
/* ------------------------------------------------------------------ */

/**
 * Spec §22: single typed seam for every day- and task-level action
 * consumed by `DayView` / `WeekView` / `DayColumn` / `DayNotes` /
 * `TaskCard`. The methods are thin wrappers around the existing
 * handlers — no business logic moves here. `provide()`ing the
 * object lets every descendant consume it via `useDayActions()`
 * instead of bouncing events up the tree.
 */
function setQuickAddProject(projectId: string): void {
  quickAddLastProjectId.value = projectId
}

const dragSession = useTaskDragSession(() => [
  viewMode.value, currentDay.value, currentWeekStart.value, selectedProject.value, calendar.value, language.value,
])
provide(TASK_DRAG_SESSION_KEY, dragSession)
const priorityAnnouncement = ref('')
const livePriorityAnnouncement = computed(() => {
  const destination = dragSession.destination.value
  const source = dragSession.source.value
  if (!destination || !source) return priorityAnnouncement.value
  const remainingIds = destination.visibleTaskIds.filter(id => id !== source.taskId)
  const next = tasks.value.find(task => task.id === remainingIds[destination.insertionIndex])
  const title = tasks.value.find(task => task.id === source.taskId)?.title ?? ''
  return next
    ? `${title}: ${t('Drop before')}: ${next.title} (${destination.date})`
    : `${title}: ${t('Drop at end of active tasks')} (${destination.date})`
})

async function handleTaskPriority(task: Task, direction: 'up' | 'down', visibleTasks: readonly Task[]): Promise<void> {
  priorityAnnouncement.value = `${t('Saving…')}: ${task.title}`
  try {
    await moveTaskPriority(task, direction, visibleTasks)
    priorityAnnouncement.value = `${t(direction === 'up' ? 'Moved up' : 'Moved down')}: ${task.title}`
  } catch {
    priorityAnnouncement.value = `${t('Could not change priority. Try again.')}: ${task.title}`
  }
}

provideDayActions({
  quickAddTask,
  openTaskModalWithDraft,
  setQuickAddProject,
  openDay: openDayView,
  updateDayNote,
  updatePropertyValue,
  dropTask: onDropTask,
  editTask: handleEditTask,
  moveTask: handleMoveTask,
  moveTaskPriority: handleTaskPriority,
  toggleTaskStatus: toggleTaskStatus,
  cancelTask: requestCancelTask,
  restoreTask: restoreTask,
  skipTask: requestSkipTask,
  unskipTask: unskipTask,
  deleteTask: requestDeleteTask,
})

async function onDropTask(event: DragEvent, date: string): Promise<void> {
  event.preventDefault()
  // Consume synchronously before the native drop bubbles to window cleanup.
  const request = dragSession.takeDrop()
  if (!request || request.destination.date !== date
    || event.dataTransfer?.getData('text/plain') !== request.source.taskId) return
  const task = tasks.value.find(item => item.id === request.source.taskId)
  if (!task || task.status !== 'active' || task.date !== request.source.date) return
  const visibleIds = new Set(request.destination.visibleTaskIds)
  const visibleTasks = tasks.value.filter(item => item.status === 'active' && item.date === date && visibleIds.has(item.id))
  priorityAnnouncement.value = `${t('Saving…')}: ${task.title}`
  try {
    await reorderTask(task, visibleTasks, request.destination.insertionIndex, date)
    priorityAnnouncement.value = `${t('Priority saved')}: ${task.title}`
  } catch {
    priorityAnnouncement.value = `${t('Could not change priority. Try again.')}: ${task.title}`
  }
}

/* ------------------------------------------------------------------ */
/* Day notes / property values                                           */
/* ------------------------------------------------------------------ */

async function updateDayNote(date: string, note: string): Promise<void> {
  await setDayNote(date, note)
}

async function updatePropertyValue(
  date: string,
  propertyId: string,
  value: number,
): Promise<void> {
  await setPropertyValue(date, propertyId, value)
}

async function updateWeekNote(_weekStart: string, note: string): Promise<void> {
  await setWeekNote(currentWeekStart.value, note)
}

/* ------------------------------------------------------------------ */
/* Project modal                                                          */
/* ------------------------------------------------------------------ */

function openProjectModal(project?: Project): void {
  ++deleteIntent
  editingProject.value = project ?? null
  projectModalOpen.value = true
}

function closeProjectModal(): void {
  ++deleteIntent
  projectModalOpen.value = false
}

async function saveProject(payload: {
  id?: string
  name: string
  color: string
}): Promise<void> {
  if (payload.id) {
    await updateProject(payload.id, { name: payload.name, color: payload.color })
  } else {
    await addProject({ name: payload.name, color: payload.color })
  }
  closeProjectModal()
}

async function confirmDeleteProject(project: Project): Promise<void> {
  const generation = bootstrapRequest
  const intent = ++deleteIntent
  const isCurrentIntent = (): boolean => intent === deleteIntent && generation === bootstrapRequest && auth.isAuthenticated
  if (taskCounts.value?.projectTaskCounts[project.id] === undefined) {
    try {
      await refreshTaskCounts()
    } catch {
      if (!isCurrentIntent()) return
      apiError.value = 'Could not refresh task counts. Try again.'
      return
    }
  }
  if (!isCurrentIntent()) return
  const count = taskCounts.value?.projectTaskCounts[project.id]
  if (count === undefined) {
    apiError.value = 'Could not refresh task counts. Try again.'
    return
  }
  resetDeleteContext()
  deleteMessage.value = formatDeleteProject(project.name, count)
  pendingDelete = async () => {
    await detachProject(project.id, async () => { await api.deleteProject(project.id) })
    projects.value = projects.value.filter(item => item.id !== project.id)
  }
  closeProjectModal()
  deleteModalOpen.value = true
}

/* ------------------------------------------------------------------ */
/* Property modal                                                         */
/* ------------------------------------------------------------------ */

function openPropertyModal(property?: Property): void {
  editingProperty.value = property ?? null
  propertyModalOpen.value = true
}

async function saveProperty(payload: {
  id?: string
  name: string
  unit: string
}): Promise<void> {
  if (payload.id) {
    await updateProperty(payload.id, { name: payload.name, unit: payload.unit })
  } else {
    await addProperty({ name: payload.name, unit: payload.unit })
  }
  propertyModalOpen.value = false
}

function confirmDeleteProperty(property: Property): void {
  ++deleteIntent
  resetDeleteContext()
  deleteMessage.value = formatDeleteProperty(property.name)
  pendingDelete = async () => {
    await deleteProperty(property)
  }
  propertyModalOpen.value = false
  deleteModalOpen.value = true
}

function requestDeleteTask(task: Task): void {
  ++deleteIntent
  resetDeleteContext()
  deletingRecurringTask.value = task.recurrence ? task : null
  deleteMessage.value = formatDeleteTask(task.title)
  pendingDelete = async future => {
    if (task.recurrence) await deleteRecurrence(task, { scope: future ? 'future' : 'occurrence' })
    else await deleteTask(task)
  }
  deleteModalOpen.value = true
}

function cancelDelete(): void {
  if (deleteBusy.value) return
  ++deleteIntent
  pendingDelete = null
  deleteModalOpen.value = false
}

function resetDeleteContext(): void {
  ++deleteContext.value
  deletingRecurringTask.value = null
  deleteFailed.value = false
}

async function executeDelete(future = false): Promise<void> {
  const action = pendingDelete
  if (!action || deleteBusy.value) return
  const intent = deleteIntent
  const generation = bootstrapRequest
  deleteBusy.value = true
  deleteFailed.value = false
  try {
    await action(future)
    if (intent === deleteIntent && generation === bootstrapRequest) {
      pendingDelete = null
      deleteModalOpen.value = false
    }
  } catch {
    if (intent === deleteIntent && generation === bootstrapRequest) deleteFailed.value = true
  } finally {
    if (generation === bootstrapRequest) deleteBusy.value = false
  }
}

/* ------------------------------------------------------------------ */
/* Lazy-loaded components                                                 */
/* ------------------------------------------------------------------ */

/**
 * `WeekSummary` aggregates the whole week — useful, but heavy enough
 * that we don't want it to compete with the first paint. We mount it
 * lazily, after `requestIdleCallback` (or `setTimeout` on browsers
 * that lack support). The `import()` is statically analysable, so
 * Vite emits a separate chunk for `WeekSummary.vue`.
 */
const WeekSummary = defineAsyncComponent(
  () => import('./components/WeekSummary.vue'),
)
const showWeekSummary = ref<boolean>(false)

/**
 * Run `task` during a browser idle slot, falling back to a short
 * `setTimeout` for environments that lack `requestIdleCallback`
 * (Safari). The fallback is short — the goal is just to get past
 * first paint, not to hit a specific idle frame.
 */
function scheduleIdle(task: () => void): void {
  const win = window as unknown as {
    requestIdleCallback?: (cb: () => void) => void
  }
  if (typeof win.requestIdleCallback === 'function') {
    win.requestIdleCallback(() => task())
  } else {
    window.setTimeout(task, 150)
  }
}

/* ------------------------------------------------------------------ */
/* Initial data load (triggered after auth resolves)                     */
/* ------------------------------------------------------------------ */

let bootstrapRequest = 0
let bootstrapController: AbortController | null = null

function isCurrentBootstrap(request: number, controller: AbortController): boolean {
  return request === bootstrapRequest && !controller.signal.aborted && auth.isAuthenticated
}

function resetAuthenticatedData(): void {
  closeTaskModal()
  stopBusy.value = false
  stopFailed.value = false
  deleteBusy.value = false
  deleteFailed.value = false
  ++deleteIntent
  pendingDelete = null
  deleteModalOpen.value = false
  ++bootstrapRequest
  bootstrapController?.abort()
  bootstrapController = null
  resetTasks()
  projects.value = []
  properties.value = []
  propertyValues.value = []
  dayNotes.value = []
  weekNotes.value = []
  dataLoaded.value = false
  dataLoading.value = false
  loadError.value = null
}

/** Fetch metadata first, then let the selected-range watcher load only the visible week. */
async function loadData(): Promise<void> {
  bootstrapController?.abort()
  const controller = new AbortController()
  bootstrapController = controller
  const request = ++bootstrapRequest
  resetTasks()
  dataLoading.value = true
  loadError.value = null
  try {
    const state = await api.getBootstrap(controller.signal)
    if (!isCurrentBootstrap(request, controller)) return

    const resolvedCalendar = resolveCalendarForLanguage(language.value, manualCalendarOverride.value)
    if (state.settings.calendar !== resolvedCalendar) {
      try {
        await api.updateSettings({ weekStart: state.settings.weekStart, calendar: resolvedCalendar })
      } catch {
        // Locale-derived calendar remains active even if server sync fails.
      }
      if (!isCurrentBootstrap(request, controller)) return
    }

    let loadedProjects = state.projects
    if (loadedProjects.length === 0) {
      const project = await api.createProject({
        id: '',
        name: t('General'),
        color: '#E74C3C',
      })
      if (!isCurrentBootstrap(request, controller)) return
      loadedProjects = [project]
    }

    if (!isCurrentBootstrap(request, controller)) return
    projects.value = loadedProjects
    properties.value = state.properties
    propertyValues.value = state.propertyValues
    dayNotes.value = state.dayNotes
    weekNotes.value = state.weekNotes
    weekStart.value = state.settings.weekStart
    calendar.value = resolvedCalendar
    setTaskCounts({
      totalTaskCount: state.totalTaskCount,
      projectTaskCounts: state.projectTaskCounts,
      projectActiveTaskCounts: state.projectActiveTaskCounts,
      totalActiveTaskCount: state.totalActiveTaskCount,
    })
    await nextTick()
    if (!isCurrentBootstrap(request, controller)) return
    if (viewMode.value === 'day') {
      currentWeekStart.value = toLocalISODate(
        getWeekStart(fromLocalISODate(currentDay.value), weekStart.value),
      )
    }
    dataLoaded.value = true
  } catch (err: unknown) {
    if (!isCurrentBootstrap(request, controller)) return
    loadError.value = translateText('Could not load planner')
    dataLoaded.value = false
    // `api.ts` already sets `apiError`; keep the diagnostic for devtools.
    // eslint-disable-next-line no-console
    console.error('Failed to load data:', err)
  } finally {
    if (request === bootstrapRequest) {
      dataLoading.value = false
      if (!loadError.value) {
        scheduleIdle(() => {
          showWeekSummary.value = true
        })
      }
    }
  }
}

async function retryLoad(): Promise<void> {
  await loadData()
}

watch(
  () => auth.isAuthenticated,
  async (isAuth, wasAuth) => {
    if (!isAuth) {
      if (wasAuth || dataLoaded.value || dataLoading.value) resetAuthenticatedData()
      return
    }
    if (!dataLoaded.value && !dataLoading.value) {
      await loadData()
    }
  },
  { immediate: true },
)

/* ------------------------------------------------------------------ */
/* Browser-only UI setup                                                  */
/* ------------------------------------------------------------------ */

onMounted(() => {
  // Spec §23: start with the sidebar collapsed whenever a full
  // 7-column week at the 176px column floor wouldn't fit (<1632px).
  // Below 1024px the sidebar is an overlay anyway. The user can
  // still open it — the grid then scrolls horizontally and the §8
  // edge fades signal the overflow. Mount-time only, as before.
  sidebarCollapsed.value = initialSidebarCollapsed(window.innerWidth)
  // Window-level Esc listener for day view. We'll bind it only
  // when `viewMode` is `'day'` and clean up when leaving day view.
  // The actual listener registration is handled via a watch on
  // `viewMode` below.

})

onUnmounted(() => {
  document.removeEventListener('keydown', handleDocumentKeydown)
})

async function handleLogout(): Promise<void> {
  try {
    await auth.logout()
  } catch {
    // Silent: session might already be dead on the server,
    // but the local auth state flip still triggers the route
    // guard swap back to LoginPage.
  }
}

/**
 * Open the Change Password modal in response to the Header's settings
 * menu. The change-password endpoint does NOT invalidate the session,
 * so we leave the auth state untouched — the modal just closes and
 * the success toast confirms the change.
 */
function openChangePasswordModal(): void {
  changePasswordModalOpen.value = true
}

function closeChangePasswordModal(): void {
  changePasswordModalOpen.value = false
}

/**
 * Called by the modal after a successful password change. We close
 * the modal and surface a transient success toast. The success toast
 * is owned by `SuccessDisplay.vue` watching `successMessage` in
 * `api.ts` — auto-dismisses after a few seconds.
 */
function handlePasswordChanged(): void {
  changePasswordModalOpen.value = false
  setSuccessMessage(translateText('Password changed successfully.'))
}
</script>

<template>
  <ErrorBoundary>
    <!-- 1. Auth check failed -->
    <div v-if="auth.error !== null" class="loading">
      <p>{{ t('The planner is not responding. Try again?') }}</p>
      <button class="btn btn-primary" type="button" @click="auth.retryStatus()">
        {{ t('Retry') }}
      </button>
    </div>

    <!-- 2. Auth check in flight -->
    <div v-else-if="auth.loading" class="loading">
      <p>{{ t('Opening planner…') }}</p>
    </div>

    <!-- 3. Auth resolved, unauthenticated -->
    <div v-else-if="!auth.isAuthenticated">
      <SetupWizard v-if="auth.setupRequired" />
      <LoginPage v-else />
    </div>

    <!-- 4. Authenticated, data loading -->
    <div v-else-if="dataLoading" class="loading">
      <p>{{ t('Opening planner…') }}</p>
    </div>

    <!-- 5. Board load error -->
    <div v-else-if="loadError" class="board-error" role="alert">
      <p>{{ loadError }}</p>
      <button type="button" class="btn btn-primary retry-btn" @click="retryLoad">
        {{ t('Retry') }}
      </button>
    </div>

    <!-- 6. Authenticated, data loaded -->
    <div v-else class="app">
      <Header
        :sidebar-collapsed="sidebarCollapsed"
        @toggle-sidebar="toggleSidebar"
        @go-today="handleGoToday"
        @logout="handleLogout"
        @change-password="openChangePasswordModal"
      />

      <div class="main-container">
        <Sidebar
          :collapsed="sidebarCollapsed"
          :projects="projects"
          :properties="properties"
          :tasks="tasks"
          :project-active-task-counts="taskCounts?.projectActiveTaskCounts ?? null"
          :total-active-task-count="taskCounts?.totalActiveTaskCount ?? null"
          :selected-project="selectedProject"
          :weekly-property-sums="weeklyPropertySums"
          :theme="theme"
          :week-start="weekStart"
          :calendar="calendar"
          :language="language"
          @select-project="selectedProject = $event"
          @add-project="openProjectModal()"
          @edit-project="openProjectModal"
          @add-property="openPropertyModal()"
          @edit-property="openPropertyModal"
          @change-theme="setTheme"
          @change-week-start="changeWeekStart"
          @change-calendar="changeCalendar"
          @change-language="changeLanguage"
        />

        <div
          v-if="!sidebarCollapsed"
          class="sidebar-backdrop"
          @click="closeSidebar"
        ></div>

        <main class="week-container">
          <div
            v-if="selectedProject !== 'all'"
            class="project-filter-indicator active-filter-indicator"
          >
            <div class="filter-indicator-content">
              <span
                v-if="activeProject?.color"
                class="filter-indicator-dot"
                :style="{ backgroundColor: activeProject.color }"
                aria-hidden="true"
              ></span>
              <span class="filter-indicator-label">{{ t('Filtered by:') }}</span>
              <strong class="filter-indicator-name">{{ activeProjectName }}</strong>
            </div>
            <button
              type="button"
              class="clear-filter-btn"
              :aria-label="t('Clear filter')"
              @click="clearProjectFilter"
            >
              {{ t('Clear filter') }}
            </button>
          </div>

          <template v-if="viewMode === 'week'">
            <WeekNavigation
              :week-display="weekDisplay"
              :is-current-week="isCurrentWeek"
              @prev-week="navigateWeek(-1)"
              @next-week="navigateWeek(1)"
            />

            <WeekView
              v-if="rangeStatus === 'ready'"
              :current-week-start="currentWeekStart"
              :tasks="selectedTasks"
              :projects="projects"
              :properties="properties"
              :property-values="propertyValues"
              :day-notes="dayNotes"
              :selected-project="selectedProject"
              :quick-add-last-project-id="quickAddLastProjectId"
              :calendar="calendar"
              :go-to-today-trigger="goToTodayTrigger"
              :pending-task-ids="pendingTaskIds"
            />

            <template v-if="rangeStatus === 'ready'">
              <WeekNotes
                :week-start="currentWeekStart"
                :initial-value="currentWeekNote"
                @update="updateWeekNote"
              />
              <WeekSummary
                v-if="showWeekSummary"
                :tasks="selectedTasks"
                :week-date-strings="weekDateStrings"
                :properties="weeklyPropertySums"
              />
            </template>
            <div
              v-else-if="rangeStatus === 'error' && rangeError !== null"
              class="range-state range-error"
              role="alert"
            >
              <p>{{ t('Could not load tasks for this week.') }}</p>
              <button type="button" class="btn btn-primary" @click="retryRange">
                {{ t('Retry') }}
              </button>
            </div>
            <div
              v-else
              class="range-state"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >
              <p>{{ t('Loading tasks…') }}</p>
            </div>
          </template>

          <DayView
            v-else
            ref="dayViewRef"
            :key="currentDay"
            :date="currentDay"
            :day-num="dayHeaderInfo.dayNum"
            :day-num-jalali="dayHeaderInfo.dayNumJalali"
            :tasks="selectedTasks"
            :projects="projectsMap"
            :properties="properties"
            :property-values="propertyValues"
            :day-note-value="currentDayNote"
            :selected-project="selectedProject"
            :quick-add-last-project-id="quickAddLastProjectId"
            :calendar="calendar"
            :summary="daySummary"
            :pending-task-ids="pendingTaskIds"
            :range-status="rangeStatus"
            :range-error="rangeError"
            @retry-range="retryRange"
            @back-to-week="closeDayView"
            @prev-day="navigateDay(-1)"
            @next-day="navigateDay(1)"
            @navigate-day="jumpToDay"
            @quick-add-task="handleDayViewQuickAdd"
            @expand-quick-add="openTaskModalWithDraft"
            @update-quick-add-project="setQuickAddProject"
            @edit-task="handleEditTask"
            @move-task="handleMoveTask"
            @toggle-task-status="toggleTaskStatus"
            @cancel-task="requestCancelTask"
            @restore-task="restoreTask"
            @delete-task="requestDeleteTask"
            @update-day-note="updateDayNote"
            @update-property-value="updatePropertyValue"
            @drop-task="onDropTask"
          />
        </main>
      </div>

      <TaskModal
        :show="taskModalOpen"
        :task="editingTask"
        :projects="projects"
        :date="taskModalDate"
        :calendar="calendar"
        :default-project-id="taskModalDefaultProjectId ?? (selectedProject !== 'all' ? selectedProject : '')"
        :initial-title="taskModalInitialTitle"
        :save="saveTask"
        :retry-locked="Boolean(pendingRecurringCreate)"
        @close="closeTaskModal"
        @stop="requestStopRecurrence"
      />

      <TaskReasonModal
        :show="reasonModalOpen"
        :task="reasonTask"
        :status="reasonStatus"
        :save="saveTaskReason"
        @close="reasonModalOpen = false"
      />

      <ProjectModal
        :show="projectModalOpen"
        :project="editingProject"
        @close="closeProjectModal"
        @save="saveProject"
        @delete="confirmDeleteProject"
      />

      <PropertyModal
        :show="propertyModalOpen"
        :property="editingProperty"
        @close="propertyModalOpen = false"
        @save="saveProperty"
        @delete="confirmDeleteProperty"
      />

      <MoveModal
        :show="moveModalOpen"
        :task="movingTask"
        :calendar="calendar"
        @close="moveModalOpen = false"
        @move="executeMove"
      />

      <DeleteConfirmModal
        :show="deleteModalOpen"
        :message="deleteMessage"
        :recurring="Boolean(deletingRecurringTask)"
        :context-key="deleteContext"
        :busy="deleteBusy"
        :failed="deleteFailed"
        @close="cancelDelete"
        @confirm="executeDelete"
      />

      <Modal :show="Boolean(stopTask)" :title="t('Stop recurrence')" @close="!stopBusy && (stopTask = null)">
        <p>{{ t('Keep this occurrence and remove all later occurrences?') }}</p>
        <p v-if="stopFailed" role="alert">{{ t('Could not stop recurrence. Try again.') }}</p>
        <div class="stop-actions" :aria-busy="stopBusy">
          <button type="button" class="btn btn-secondary" :disabled="stopBusy" @click="stopTask = null">{{ t('Cancel') }}</button>
          <button data-confirm-stop type="button" class="btn btn-danger" :disabled="stopBusy" @click="confirmStopRecurrence">{{ t('Stop after this occurrence') }}</button>
        </div>
      </Modal>

      <ChangePasswordModal
        :show="changePasswordModalOpen"
        @close="closeChangePasswordModal"
        @change="handlePasswordChanged"
      />
    </div>
  </ErrorBoundary>
  <div class="priority-announcement" role="status" aria-live="polite" aria-atomic="true">{{ livePriorityAnnouncement }}</div>
  <ErrorDisplay />
  <SuccessDisplay />
</template>

<style scoped>
.stop-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--space-3); margin-block-start: var(--space-5); }
.stop-actions .btn { white-space: normal; }
.priority-announcement {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.app {
  display: flex;
  flex-direction: column;
  min-height: 100dvh;
  height: 100dvh;
  overflow: hidden;
}

.main-container {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: visible;
}

.sidebar-backdrop {
  display: none;
  position: fixed;
  inset: 0;
  background: var(--modal-backdrop);
  z-index: 140;
}

.week-container {
  flex: 1;
  min-height: 0;
  padding: var(--space-6);
  display: flex;
  flex-direction: column;
  overflow-y: auto;
}

.loading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  font-size: 1.2rem;
  color: var(--text-secondary);
}

.board-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 100dvh;
  gap: var(--space-4);
  padding: var(--space-6);
  text-align: center;
  color: var(--text-secondary);
  font-size: 1.2rem;
}

.board-error p {
  margin: var(--space-0);
  color: var(--text-primary);
}

.range-state {
  display: flex;
  flex: 1;
  min-height: 220px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  padding: var(--space-4);
  text-align: center;
  color: var(--text-secondary);
}

.range-state p {
  margin: 0;
  color: var(--text-primary);
}

.project-filter-indicator {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  padding: var(--space-2) var(--space-4);
  margin-bottom: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  box-shadow: var(--shadow-sm);
}

.filter-indicator-content {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  overflow: hidden;
}

.filter-indicator-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.filter-indicator-label {
  font-size: 0.85rem;
  color: var(--text-secondary);
  white-space: nowrap;
}

.filter-indicator-name {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.clear-filter-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-1) var(--space-3);
  font-size: 0.85rem;
  color: var(--text-secondary);
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
  white-space: nowrap;
  font-family: inherit;
  transition: color 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
  flex-shrink: 0;
}

.clear-filter-btn:hover {
  color: var(--text-primary);
  border-color: var(--accent);
  background: var(--accent-light);
}

.clear-filter-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@media (max-width: 1024px) {
  .sidebar-backdrop {
    display: block;
    height: 100dvh;
  }
}

@media (max-width: 768px) {
  .board-error {
    padding: var(--space-4);
  }

  .week-container {
    padding: var(--space-4);
    overflow-y: auto;
    flex: 1;
    min-height: 0;
  }

  .project-filter-indicator {
    padding: var(--space-2) var(--space-3);
    margin-bottom: var(--space-3);
    gap: var(--space-2);
    flex-wrap: wrap;
  }

  .clear-filter-btn {
    min-height: 44px;
    padding: var(--space-2) var(--space-3);
  }
}
</style>
