<script setup lang="ts">
import { useI18n } from '../../composables/useI18n'
const { t } = useI18n()
import { computed, nextTick, ref, watch } from 'vue'
import type {
  Calendar,
  Project,
  Property,
  PropertyValue,
  Task,
} from '../../types'
import TaskCard from '../WeekView/TaskCard.vue'
import { compareTasksByStatus } from '../../utils/taskSort'
import DayNotes from '../Notes/DayNotes.vue'
import DatePickerPopover from '../common/DatePickerPopover.vue'
import InlineQuickAdd from '../common/InlineQuickAdd.vue'
import VirtualList from '../common/VirtualList.vue'
import { useTaskDropTarget } from '../../composables/useTaskDropTarget'
import type { ListGeometryHandle } from '../../utils/listGeometry'

/**
 * `Property` augmented with the day's value for the summary line.
 * Built by `App.vue` and passed in ready-to-render so this
 * component stays a pure presentation layer.
 */
interface SummaryPropertyValue {
  id: string
  name: string
  unit: string
  value: number
}

/**
 * Day-summary shape. Counts are pre-aggregated by `App.vue` (single
 * pass over `tasks`) so the component doesn't repeat the work on
 * every render.
 */
interface Summary {
  active: number
  completed: number
  skipped: number
  cancelled: number
  propertyValues: SummaryPropertyValue[]
}

const props = withDefaults(defineProps<{
  /** ISO date (`YYYY-MM-DD`) of the focused day. */
  date: string
  /** Day-of-month number, Gregorian. */
  dayNum: number
  /** Jalali day-of-month when calendar is jalali; `undefined` otherwise. */
  dayNumJalali?: number
  /** All tasks in the system; filtered to the focused day + project here. */
  tasks: Task[]
  /** `Project` lookup keyed by id, used by `TaskCard` for the badge. */
  projects: Map<string, Project>
  properties: Property[]
  propertyValues: PropertyValue[]
  /** Pre-resolved note text for the focused day (or '' if none). */
  dayNoteValue: string
  /** 'all' or a project id; tasks outside the selected project are hidden. */
  selectedProject: string
  /** Last project id chosen in inline quick-add when filter is 'all'. */
  quickAddLastProjectId?: string
  /** Which calendar the UI renders. */
  calendar: Calendar
  /** Pre-aggregated counts and per-property day's values. */
  summary: Summary
  pendingTaskIds?: ReadonlySet<string>
  rangeStatus?: 'idle' | 'loading' | 'ready' | 'error'
  rangeError?: string | null
}>(), {
  rangeStatus: 'ready',
  rangeError: null,
})

/**
 * All emits here are forwarded to `App.vue`. DayView doesn't know
 * how to mutate state — it just routes user actions up.
 *
 * Day-level actions:
 * - `back-to-week` — close day view, return to week
 * - `prev-day` / `next-day` — step ±1 day
 * - `navigate-day(date)` — jump to an arbitrary day (from date picker)
 * - `update-day-note(date, note)` — save the day-note textarea
 * - `update-property-value(date, propertyId, value)` — save a property value
 * - `drop-task(event, date)` — a task was dragged onto this column
 *
 * Task-level actions (forwarded from `TaskCard`):
 * - `edit-task` / `move-task` / `toggle-task-status`
 * - `cancel-task` / `restore-task` / `delete-task`
 */
const emit = defineEmits<{
  (e: 'back-to-week'): void
  (e: 'prev-day'): void
  (e: 'next-day'): void
  (e: 'navigate-day', date: string): void
  (e: 'quick-add-task', payload: { title: string; date: string; projectId: string }): void
  (e: 'expand-quick-add', date: string, title: string, projectId: string): void
  (e: 'update-quick-add-project', projectId: string): void
  (e: 'update-day-note', date: string, note: string): void
  (e: 'update-property-value', date: string, propertyId: string, value: number): void
  (e: 'drop-task', event: DragEvent, date: string): void
  (e: 'edit-task', task: Task): void
  (e: 'move-task', task: Task): void
  (e: 'toggle-task-status', task: Task): void
  (e: 'cancel-task', task: Task): void
  (e: 'restore-task', task: Task): void
  (e: 'delete-task', task: Task): void
  (e: 'retry-range'): void
}>()

/* ------------------------------------------------------------------ */
/* Derived state                                                        */
/* ------------------------------------------------------------------ */

/**
 * Tasks for the focused day, filtered by the active project.
 *
 * Mirrors `WeekView`'s `tasksForDay` + `filteredTasks` logic. The
 * project filter is centralised here so the template can render
 * `tasksForDay` directly without re-filtering.
 */
const tasksForDay = computed<Task[]>(() => {
  return filteredTasksForDay.value.filter(task => task.status !== 'cancelled')
})

const visibleActiveTasks = computed<Task[]>(() => tasksForDay.value.filter(task => task.status === 'active'))

const cancelledTasksForDay = computed<Task[]>(() => {
  return filteredTasksForDay.value.filter(task => task.status === 'cancelled')
})

const filteredTasksForDay = computed<Task[]>(() => {
  const day = props.date
  const filtered: Task[] = []
  for (const t of props.tasks) {
    if (t.date !== day) continue
    if (props.selectedProject !== 'all' && t.projectId !== props.selectedProject) continue
    filtered.push(t)
  }
  return filtered.sort(compareTasksByStatus)
})

const cancelledTrayOpen = ref<boolean>(false)

watch(() => cancelledTasksForDay.value.length, count => {
  if (count === 0) cancelledTrayOpen.value = false
})

/** Resolves the current value of this day's property (or 0 when unset). */
function getPropertyValue(propertyId: string): number {
  const pv = props.propertyValues.find(
    pv => pv.date === props.date && pv.propertyId === propertyId,
  )
  return pv?.value ?? 0
}

/* ------------------------------------------------------------------ */
/* Day navigation                                                       */
/* ------------------------------------------------------------------ */

function handleBack(): void {
  emit('back-to-week')
}

function handlePrev(): void {
  emit('prev-day')
}

function handleNext(): void {
  emit('next-day')
}

/**
 * Handler for the `DatePickerPopover` `update` emit. Forward as
 * `navigate-day` so `App.vue` can replace `currentDay`.
 */
function handleDatePicked(value: string): void {
  emit('navigate-day', value)
}

/* ------------------------------------------------------------------ */
/* Task actions                                                         */
/* ------------------------------------------------------------------ */

const quickAddRef = ref<InstanceType<typeof InlineQuickAdd> | null>(null)
const quickAddOpen = ref<boolean>(false)

// Reset ephemeral quick-add state when navigating to a different day
// even if DayView is reused without unmounting.
watch(() => props.date, () => {
  quickAddOpen.value = false
  cancelledTrayOpen.value = false
})

const projectsList = computed<Project[]>(() => Array.from(props.projects.values()))

async function handleAddTask(): Promise<void> {
  quickAddOpen.value = true
  await nextTick()
  quickAddRef.value?.focus()
}

function handleQuickAddSubmit(payload: { title: string; date: string; projectId: string }): void {
  emit('quick-add-task', payload)
}

function handleQuickAddExpand(payload: { title: string; date: string; projectId: string }): void {
  quickAddOpen.value = false
  emit('expand-quick-add', payload.date, payload.title, payload.projectId)
}

function handleQuickAddCancel(): void {
  quickAddOpen.value = false
}

function handleQuickAddProjectChange(projectId: string): void {
  emit('update-quick-add-project', projectId)
}

function restoreQuickAddDraft(draft: string): void {
  quickAddRef.value?.restoreDraft(draft)
}

defineExpose({ restoreQuickAddDraft })

function handlePropertyChange(propertyId: string, e: Event): void {
  const target = e.target as HTMLInputElement
  const value = parseFloat(target.value) || 0
  emit('update-property-value', props.date, propertyId, value)
}

/* ------------------------------------------------------------------ */
/* Drag-and-drop                                                        */
/* ------------------------------------------------------------------ */

/**
 * Use the plain list's measured rows with the owning view scrollbar.
 * Refresh the destination before App.vue consumes and validates the session.
 */
const priorityListRef = ref<ListGeometryHandle | null>(null)
const { destination, pinnedItemId, over, leave } = useTaskDropTarget(
  () => props.date, visibleActiveTasks, priorityListRef,
  () => priorityListRef.value?.getElement()?.closest<HTMLElement>('.week-container') ?? null,
)

function handleDrop(e: DragEvent): void {
  e.preventDefault()
  over(e)
  emit('drop-task', e, props.date)
}

/* ------------------------------------------------------------------ */
/* TaskCard event forwarding                                            */
/* ------------------------------------------------------------------ */

function onEditTask(task: Task): void {
  emit('edit-task', task)
}

function onMoveTask(task: Task): void {
  emit('move-task', task)
}

function onToggleTaskStatus(task: Task): void {
  emit('toggle-task-status', task)
}

function onCancelTask(task: Task): void {
  emit('cancel-task', task)
}

function onRestoreTask(task: Task): void {
  emit('restore-task', task)
}

function onDeleteTask(task: Task): void {
  emit('delete-task', task)
}

</script>

<template>
  <div class="day-view">
    <!-- Header: back button | prev chevron + (date picker) + next chevron -->
    <header class="day-view-header">
      <button
        class="day-back-btn"
        type="button"
        :aria-label="t('Back to week')"
        @click="handleBack"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <polyline points="15 18 9 12 15 6" />
        </svg>
        <span class="day-back-btn-label">{{ t('Week') }}</span>
      </button>
      <div class="day-view-title-group">
        <button
          class="day-prev-btn"
          type="button"
          :aria-label="t('Previous day')"
          @click="handlePrev"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <DatePickerPopover
          class="day-view-date-picker"
          :value="date"
          :calendar="calendar"
          @update="handleDatePicked"
        />
        <button
          class="day-next-btn"
          type="button"
          :aria-label="t('Next day')"
          @click="handleNext"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>
    </header>

    <template v-if="rangeStatus === 'ready'">
      <!-- Summary line: counts + per-property badges for the day. -->
      <div class="day-view-summary">
      <span class="day-view-summary-counts">
        <span class="day-view-summary-count">{{ summary.active }} {{ t('active') }}</span>
        <span class="day-view-summary-sep" aria-hidden="true">·</span>
        <span class="day-view-summary-count">{{ summary.completed }} {{ t('done') }}</span>
        <span class="day-view-summary-sep" aria-hidden="true">·</span>
        <span class="day-view-summary-count">{{ summary.skipped }} {{ t('skipped') }}</span>
        <span class="day-view-summary-sep" aria-hidden="true">·</span>
        <span class="day-view-summary-count">{{ summary.cancelled }} {{ t('cancelled') }}</span>
      </span>
      <span v-if="summary.propertyValues.length > 0" class="day-view-summary-properties">
        <span
          v-for="pv in summary.propertyValues"
          :key="pv.id"
          class="day-view-summary-property"
        >
          {{ pv.name }} {{ pv.value }}{{ pv.unit }}
        </span>
      </span>
    </div>

    <!-- Two-pane grid: tasks on the left, properties + notes on the right.
         Collapses to a single column below 768px. -->
    <div class="day-view-body">
      <div
        class="day-view-tasks"
        @dragover.prevent="over"
        @dragleave="leave"
        @drop="handleDrop"
      >
        <div class="day-view-tasks-header">
          <h3>{{ t('Tasks') }}</h3>
          <button
            class="day-add-task-btn"
            type="button"
            :aria-label="t('Add task')"
            @click="handleAddTask"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        </div>
        <div class="day-view-tasks-list">
          <InlineQuickAdd
            v-if="quickAddOpen"
            ref="quickAddRef"
            :date="date"
            :projects="projectsList"
            :selected-project="selectedProject"
            :last-all-project-id="quickAddLastProjectId ?? ''"
            layout="inline"
            @submit="handleQuickAddSubmit"
            @expand="handleQuickAddExpand"
            @cancel="handleQuickAddCancel"
            @update:last-all-project-id="handleQuickAddProjectChange"
          />
          <div class="task-priority-list">
            <VirtualList
              ref="priorityListRef"
              :items="tasksForDay"
              :item-height="80"
              :threshold="tasksForDay.length"
              :pinned-item-id="pinnedItemId"
              v-slot="{ item }"
            >
              <TaskCard
                :key="item.id"
                :task="item as Task"
                :visible-active-tasks="visibleActiveTasks"
                :pending="pendingTaskIds?.has(item.id)"
                :project="projects.get((item as Task).projectId) ?? null"
                @edit="onEditTask(item as Task)"
                @move="onMoveTask(item as Task)"
                @toggle-status="onToggleTaskStatus(item as Task)"
                @cancel="onCancelTask(item as Task)"
                @restore="onRestoreTask(item as Task)"
                @delete="onDeleteTask(item as Task)"
              />
            </VirtualList>
            <div
              v-if="destination"
              class="task-drop-indicator"
              :style="{ transform: `translateY(${destination.offset}px)` }"
              aria-hidden="true"
            />
          </div>
          <div v-if="tasksForDay.length === 0 && cancelledTasksForDay.length === 0 && !quickAddOpen" class="day-view-empty">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            <p>{{ t('No tasks for this day') }}</p>
          </div>
          <section v-if="cancelledTasksForDay.length > 0" class="cancelled-tray">
            <button
              class="cancelled-tray-toggle"
              type="button"
              :aria-expanded="cancelledTrayOpen"
              :aria-label="`${cancelledTrayOpen ? t('Hide cancelled tasks') : t('Show cancelled tasks')} (${cancelledTasksForDay.length})`"
              :aria-controls="`cancelled-tray-${date}`"
              @click="cancelledTrayOpen = !cancelledTrayOpen"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <polyline points="9 18 15 12 9 6" />
              </svg>
              <span>{{ cancelledTasksForDay.length }} {{ t('cancelled') }}</span>
            </button>
            <div v-if="cancelledTrayOpen" :id="`cancelled-tray-${date}`" class="cancelled-tray-items">
              <TaskCard
                v-for="task in cancelledTasksForDay"
                :key="task.id"
                :task="task"
                :pending="pendingTaskIds?.has(task.id)"
                :project="projects.get(task.projectId) ?? null"
                cancelled-tray
                @edit="onEditTask(task)"
                @move="onMoveTask(task)"
                @toggle-status="onToggleTaskStatus(task)"
                @cancel="onCancelTask(task)"
                @restore="onRestoreTask(task)"
                @delete="onDeleteTask(task)"
              />
            </div>
          </section>
        </div>
      </div>

      <div class="day-view-side">
        <div v-if="properties.length > 0" class="day-view-properties">
          <h3>{{ t('Day Properties') }}</h3>
          <div
            v-for="prop in properties"
            :key="prop.id"
            class="property-row"
          >
            <span class="property-label">{{ prop.name }}</span>
            <input
              type="number"
              class="property-input"
              :value="getPropertyValue(prop.id) || ''"
              placeholder="0"
              @change="(e) => handlePropertyChange(prop.id, e)"
            />
          </div>
        </div>

        <div class="day-view-notes">
          <h3>{{ t('Day Notes') }}</h3>
          <DayNotes
            :key="date"
            :date="date"
            :initial-value="dayNoteValue"
            @update="(noteDate, note) => emit('update-day-note', noteDate, note)"
          />
        </div>
      </div>
    </div>
    </template>

    <div
      v-else-if="rangeStatus === 'error' && rangeError !== null"
      class="range-state range-error"
      role="alert"
    >
      <p>{{ t('Could not load tasks for this week.') }}</p>
      <button type="button" class="btn btn-primary" @click="emit('retry-range')">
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
  </div>
</template>

<style scoped>
.day-view {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: 960px;
  margin: 0 auto;
  width: 100%;
  flex: 1;
  min-height: 0;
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

/* Header ------------------------------------------------------------------ */

.day-view-header {
  display: grid;
  grid-template-columns: minmax(80px, 1fr) auto minmax(80px, 1fr);
  align-items: center;
  gap: var(--space-2);
  min-height: 44px;
}

.day-back-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  background: transparent;
  border: 1px solid transparent;
  color: var(--text-secondary);
  border-radius: 4px;
  padding: var(--space-2);
  font-family: inherit;
  font-size: 0.85rem;
  cursor: pointer;
  min-height: 44px;
  justify-self: start;
}

.day-back-btn:hover {
  background: var(--bg);
  color: var(--text-primary);
}

.day-back-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.day-back-btn svg {
  width: 16px;
  height: 16px;
}

.day-view-title-group {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 44px;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
  position: relative;
}

.day-prev-btn,
.day-next-btn {
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
  border-radius: 4px;
  cursor: pointer;
  padding: 0;
}

.day-prev-btn:hover,
.day-next-btn:hover {
  background: var(--bg);
  color: var(--text-primary);
}

.day-prev-btn:focus-visible,
.day-next-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.day-prev-btn svg,
.day-next-btn svg {
  width: 18px;
  height: 18px;
}

:root[dir="rtl"] .day-back-btn svg,
:root[dir="rtl"] .day-prev-btn svg,
:root[dir="rtl"] .day-next-btn svg {
  transform: scaleX(-1);
}

.day-view-date-picker {
  /* Anchor the popover to the full navigation group, not the narrow label. */
  position: static;
}

/* Summary line ----------------------------------------------------------- */

.day-view-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  color: var(--text-secondary);
  font-size: 0.85rem;
  padding: var(--space-2) var(--space-3);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
}

.day-view-summary-counts {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.day-view-summary-count {
  font-family: var(--font-mono);
  font-size: 0.95rem;
  color: var(--text-primary);
  font-weight: 500;
}

.day-view-summary-sep {
  color: var(--text-secondary);
  opacity: 0.5;
}

.day-view-summary-properties {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}

.day-view-summary-property {
  font-family: var(--font-mono);
  font-size: 0.85rem;
  color: var(--accent);
  font-weight: 500;
}

/* Body two-pane grid ----------------------------------------------------- */

.day-view-body {
  display: grid;
  grid-template-columns: 1fr 340px;
  gap: var(--space-4);
  align-items: start;
}

.day-view-tasks,
.day-view-side {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.day-view-tasks-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.day-view-tasks-header h3,
.day-view-properties h3,
.day-view-notes h3 {
  font-size: 0.75rem;
  font-weight: 600;
  /* uppercase removed */
  letter-spacing: 0.5px;
  color: var(--text-secondary);
  margin: 0;
}

.day-add-task-btn {
  width: 32px;
  height: 32px;
  border: none;
  background: var(--accent-light);
  color: var(--accent);
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}

.day-add-task-btn:hover {
  background: var(--accent);
  color: white;
}

.day-add-task-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.day-add-task-btn svg {
  width: 16px;
  height: 16px;
}

.day-view-tasks-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 96px;
}

.task-priority-list {
  position: relative;
  gap: inherit;
}

.task-drop-indicator {
  position: absolute;
  inset-inline: 0;
  top: 0;
  height: 2px;
  background: var(--accent);
  pointer-events: none;
  z-index: 2;
}

/* The archive shelf remains in the task list flow; it never creates a nested scroller. */
.cancelled-tray {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  border-top: 1px solid var(--border);
  padding-top: var(--space-2);
}

.cancelled-tray-toggle {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 36px;
  padding: var(--space-1) var(--space-2);
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.75rem;
  text-align: start;
  cursor: pointer;
}

.cancelled-tray-toggle:hover {
  background: var(--bg);
  color: var(--text-primary);
}

.cancelled-tray-toggle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.cancelled-tray-toggle svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
  transform: rotate(0deg);
  transition: transform 0.15s ease;
}

.cancelled-tray-toggle[aria-expanded="true"] svg {
  transform: rotate(90deg);
}

:root[dir="rtl"] .cancelled-tray-toggle svg {
  transform: rotate(180deg);
}

:root[dir="rtl"] .cancelled-tray-toggle[aria-expanded="true"] svg {
  transform: rotate(90deg);
}

@media (prefers-reduced-motion: reduce) {
  .cancelled-tray-toggle svg {
    transition: none;
  }
}

.cancelled-tray-items {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

@media (max-width: 768px) {
  .cancelled-tray-toggle {
    min-height: 44px;
  }
}

.day-view-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: var(--space-6);
  color: var(--text-secondary);
  text-align: center;
  min-height: 96px;
}

.day-view-empty svg {
  width: 36px;
  height: 36px;
  margin-bottom: var(--space-2);
  opacity: 0.5;
}

.day-view-empty p {
  font-size: 0.9rem;
  margin: 0;
}

.day-view-side {
  gap: var(--space-4);
}

.property-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.property-label {
  font-size: 0.85rem;
  color: var(--text-secondary);
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.property-input {
  width: 80px;
  padding: var(--space-2) var(--space-2);
  border: 1px solid var(--border);
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 0.85rem;
  text-align: end;
  background: var(--bg);
  color: var(--text-primary);
}

.property-input:focus {
  outline: none;
  border-color: var(--accent);
}

/* Responsive -------------------------------------------------------------- */

@media (max-width: 768px) {
  .day-view-header {
    grid-template-columns: 1fr;
    gap: 0;
  }
  .day-view-title-group {
    width: 100%;
  }
  .day-view-body {
    grid-template-columns: 1fr;
  }
  .day-view-summary {
    font-size: 0.8rem;
    padding: var(--space-2) var(--space-2);
  }
}
</style>
