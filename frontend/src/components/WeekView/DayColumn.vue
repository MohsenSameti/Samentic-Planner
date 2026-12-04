<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { Task, Project, Property, PropertyValue } from '../../types'
import { useDayActions } from '../../composables/useDayActions'
import { useI18n } from '../../composables/useI18n'
import TaskCard from './TaskCard.vue'
import VirtualList from '../common/VirtualList.vue'
import DayNotes from '../Notes/DayNotes.vue'
import InlineQuickAdd from '../common/InlineQuickAdd.vue'
import { useTaskDropTarget } from '../../composables/useTaskDropTarget'
import type { ListGeometryHandle } from '../../utils/listGeometry'

/**
 * Above this many tasks in a single day column we route the list
 * through virtualized rows; below it VirtualList renders plain rows. The
 * threshold guards against mounting a `ResizeObserver` per day
 * column for typical planner usage (5–20 items per day), which would
 * otherwise cost more than it saves.
 */
const VIRTUAL_LIST_THRESHOLD = 50

/** Heuristic height of a single `TaskCard` — used by the virtualizer
 *  to compute scroll offset. Slightly generous so the math doesn't
 *  leave visible gaps if a card is a few px taller than usual. */
const TASK_CARD_HEIGHT_PX = 80

const props = defineProps<{
  date: string
  dayName: string
  dayNum: number
  isToday: boolean
  /**
   * True for days strictly before today in the visible week (spec
   * §18). Drives the softened header treatment; today stays loudest
   * and future days stay at full opacity.
   */
  isPast: boolean
  /** Tasks already filtered by the active project in `WeekView`. */
  tasks: Task[]
  /** `Project` lookup keyed by id, used by `TaskCard` for the badge. */
  projects: Map<string, Project>
  /** Ordered project list for the inline quick-add selector. */
  projectsList?: Project[]
  /** Active sidebar project filter ('all' or a project id). */
  selectedProject?: string
  /** Last project id chosen in inline quick-add when filter is 'all'. */
  quickAddLastProjectId?: string
  properties: Property[]
  propertyValues: PropertyValue[]
  /** Current day-note text (or '' if none). */
  dayNoteValue: string
  /** Tasks currently being saved (spec §14). Cards whose id is in
   *  the set render with a pending visual state until the parent's
   *  `updateTask` promise settles. */
  pendingTaskIds: Set<string>
  /**
   * Jalali day-of-month. Provided when the UI is in Jalali mode;
   * `undefined` for Gregorian. When present, takes precedence over
   * `dayNum` in the rendered header.
   */
  dayNumJalali?: number
  /**
   * Inline month-context marker (spec §17). Non-null on the column
   * whose day is the 1st of a new month in the active calendar.
   * `null` on every other column, including the first (the toolbar
   * already says it).
   */
  monthMarker: string | null
}>()

/**
 * Spec §22: this component used to declare 13 emits and forward them
 * one-by-one to `App.vue`. The emit boilerplate is gone; day- and
 * task-level actions are routed through the typed `DayActions`
 * surface provided by `App.vue` via `useDayActions()`. Data props
 * (`tasks`, `projects`, `properties`, …) stay as props — only the
 * action channel moves.
 */
const actions = useDayActions()
const { t } = useI18n()

/* ------------------------------------------------------------------ */
/* Property values & notes                                               */
/* ------------------------------------------------------------------ */

/** Resolves the current value of this day's property (or 0 when unset). */
function getPropertyValue(propertyId: string): number {
  const pv = props.propertyValues.find(
    pv => pv.date === props.date && pv.propertyId === propertyId,
  )
  return pv?.value ?? 0
}

/**
 * Local string buffer for in-progress property edits (spec §5). The
 * native `<input type="number">` *will* silently strip a trailing
 * non-numeric character on `change`, so we mirror the user's raw
 * text into this map and only emit a finite parsed number on blur.
 * Invalid input (e.g. `12.5x`, `abc`) stays in the buffer; the next
 * render won't blank it.
 *
 * Keyed by property id and seeded from the resolved numeric value so
 * the first render of a row already has something to display when the
 * user has previously entered a value (and an empty string when they
 * haven't).
 */
const propertyBuffers = reactive<Record<string, string>>({})

function bufferFor(prop: Property): string {
  // Prefer the in-progress buffer if the user has touched this row;
  // otherwise seed from the resolved numeric value.
  if (prop.id in propertyBuffers) {
    return propertyBuffers[prop.id] ?? ''
  }
  const v = getPropertyValue(prop.id)
  return v === 0 ? '' : String(v)
}

function setBuffer(propertyId: string, value: string): void {
  propertyBuffers[propertyId] = value
}

/** Accessible-name composition (spec §5). Combines the property name
 *  with the unit in parentheses when one is set, so a screen reader
 *  hears "Hours, h" rather than just "Hours" with an unsignalled
 *  numeric box. */
function propertyAriaLabel(prop: Property): string {
  return prop.unit ? `${prop.name} (${prop.unit})` : prop.name
}

function handlePropertyChange(propertyId: string, e: Event): void {
  const target = e.target as HTMLInputElement
  const raw = target.value
  // Always keep the raw string in the buffer so the field doesn't
  // blank on a non-numeric keystroke.
  setBuffer(propertyId, raw)
  // Only emit a finite parseable number; otherwise the user is in
  // the middle of typing something we can't store yet.
  if (raw.trim() === '') {
    // Empty input is unambiguous: emit 0 (locked by §5 acceptance).
    actions?.updatePropertyValue(props.date, propertyId, 0)
    return
  }
  const parsed = Number(raw)
  if (Number.isFinite(parsed)) {
    actions?.updatePropertyValue(props.date, propertyId, parsed)
  }
  // Else: silent — the buffer keeps the user's text and the next
  // keystroke (or blur) re-parses.
}

/* ------------------------------------------------------------------ */
/* Drag-and-drop                                                         */
/* ------------------------------------------------------------------ */

/**
 * Refresh the final slot before the parent consumes the shared drag session.
 * The parent validates the payload and owns persistence against all projects.
 */
function handleDrop(e: DragEvent): void {
  e.preventDefault()
  // Spec §14: drop cancels the hover state immediately, regardless
  // of whether the parent save succeeds or fails (the latter is
  // surfaced via ErrorDisplay, not via the hover ring).
  dragDepth.value = 0
  over(e)
  actions?.dropTask(e, props.date)
}

/* ------------------------------------------------------------------ */
/* Drag-and-drop affordance (spec §14)                                   */
/* ------------------------------------------------------------------ */

/**
 * Counter for `dragenter`/`dragleave` events. `dragleave` fires
 * every time the cursor crosses a child element, which would make a
 * naive `isHovered = dragenter; !dragleave` flag flicker as the
 * cursor moves over a card. Tracking the depth of nested entries
 * keeps the highlight stable until the cursor actually leaves the
 * column.
 */
const dragDepth = ref<number>(0)

function onDragEnter(): void {
  dragDepth.value++
}

function onDragLeave(event: DragEvent): void {
  dragDepth.value = Math.max(0, dragDepth.value - 1)
  leave(event)
}

/* ------------------------------------------------------------------ */
/* Task actions forwarding                                               */
/* ------------------------------------------------------------------ */

const quickAddRef = ref<InstanceType<typeof InlineQuickAdd> | null>(null)
const quickAddOpen = ref<boolean>(false)

const resolvedProjectsList = computed<Project[]>(() => {
  return props.projectsList ?? Array.from(props.projects.values())
})

async function onAddTask(): Promise<void> {
  quickAddOpen.value = true
  await nextTick()
  quickAddRef.value?.focus()
}

async function onQuickAddSubmit(payload: { title: string; date: string; projectId: string }): Promise<void> {
  try {
    await actions?.quickAddTask(payload)
  } catch {
    quickAddRef.value?.restoreDraft(payload.title)
  }
}

function onQuickAddExpand(payload: { title: string; date: string; projectId: string }): void {
  quickAddOpen.value = false
  actions?.openTaskModalWithDraft(payload.date, payload.title, payload.projectId)
}

function onQuickAddCancel(): void {
  quickAddOpen.value = false
}

function onQuickAddProjectChange(projectId: string): void {
  actions?.setQuickAddProject(projectId)
}

/**
 * Open day view for this column's date.
 *
 * The handler on `.day-header` is a mouse/touch convenience (clicking
 * the day text is the existing muscle memory) and deliberately carries
 * no `role`/`tabindex` — see spec §2: a focusable interactive descendant
 * inside a `role="button"` container is invalid ARIA. Spec 13 Task 3.3
 * provides a dedicated `.open-day-btn` so keyboard users can enter
 * Day View via Tab + Enter/Space without making the container a button.
 */
function onOpenDay(): void {
  actions?.openDay(props.date)
}

const taskListRef = ref<HTMLElement | null>(null)
const taskCount = computed(() => primaryTasks.value.length)
const primaryTasks = computed<Task[]>(() => props.tasks.filter(task => task.status !== 'cancelled'))
const visibleActiveTasks = computed<Task[]>(() => props.tasks.filter(task => task.status === 'active'))
const cancelledTasks = computed<Task[]>(() => props.tasks.filter(task => task.status === 'cancelled'))
const cancelledTrayOpen = ref<boolean>(false)
const priorityListRef = ref<ListGeometryHandle | null>(null)
const { destination, pinnedItemId, over, leave } = useTaskDropTarget(
  () => props.date, visibleActiveTasks, priorityListRef, () => taskListRef.value,
)

watch(destination, value => {
  if (!value) dragDepth.value = 0
}, { flush: 'sync' })

watch(() => cancelledTasks.value.length, count => {
  if (count === 0) cancelledTrayOpen.value = false
})

/* ------------------------------------------------------------------ */
/* Mobile meta footer (spec §9)                                          */
/* ------------------------------------------------------------------ */

/**
 * Reactive viewport tracker. Returns `true` when the viewport width
 * is at or below the `--bp-md` token (768px). The footer is hidden
 * on desktop, so the column renders byte-identically to before the
 * §9 change.
 */
const isMobile = ref<boolean>(false)
const MOBILE_BREAKPOINT_PX = 768

function checkViewport(): void {
  if (typeof window === 'undefined') {
    isMobile.value = false
    return
  }
  isMobile.value = window.innerWidth <= MOBILE_BREAKPOINT_PX
}

onMounted(() => {
  checkViewport()
  window.addEventListener('resize', checkViewport)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', checkViewport)
})

/**
 * Local "expanded" state for the mobile meta footer. Spec §9 says
 * the expansion must be column-local — Vue re-keys `DayColumn` on
 * date in `WeekView`, so this ref is reset on every column
 * navigation without explicit reset logic.
 */
const mobileMetaExpanded = ref<boolean>(false)

/**
 * Summary shown inside the meta footer row. Concatenates each
 * property's resolved value + unit (e.g. "5h · 8") and appends a
 * non-empty note indicator. Used only on mobile — desktop renders
 * the existing always-mounted sections instead.
 */
const mobileMetaSummary = computed<string>(() => {
  const parts: string[] = []
  for (const prop of props.properties) {
    const v = getPropertyValue(prop.id)
    parts.push(prop.unit ? `${v}${prop.unit}` : `${v}`)
  }
  return parts.join(' · ')
})

/**
 * True iff the day has a non-empty note. Mirrors `DayNotes`’s
 * `hasNote` definition so the dot renders identically whether the
 * user looks at the always-mounted notes section or the meta row.
 */
const hasNote = computed<boolean>(() => props.dayNoteValue.trim().length > 0)

/**
 * Accessible name for the mobile meta footer disclosure button (spec 13 §5.2).
 * Toggles between "Show day details" and "Hide day details", including property
 * summary and note indicator when collapsed.
 */
const mobileMetaAriaLabel = computed<string>(() => {
  if (mobileMetaExpanded.value) {
    return t('Hide day details')
  }
  const suffix = `${props.properties.length > 0 ? ` (${mobileMetaSummary.value})` : ''}${hasNote.value ? `, ${t('has note')}` : ''}`
  return `${t('Show day details')}${suffix}`
})
</script>

<template>
  <div
    class="day-column"
    :class="{ today: isToday, past: isPast, 'drag-hover': dragDepth > 0 }"
    @dragenter="onDragEnter"
    @dragleave="onDragLeave"
    @dragover.prevent="over"
    @drop="handleDrop"
  >
    <div class="day-header" @click="onOpenDay">
      <div class="day-header-text">
        <div class="day-name">{{ dayName }}</div>
        <div class="day-date">{{ dayNumJalali ?? dayNum }}</div>
        <!-- Spec §17: inline month-context marker. Hidden when null
             (no rollover applies) so a quiet week is visually
             identical to before. -->
        <div
          v-if="monthMarker"
          class="day-month-marker"
          :title="monthMarker"
        >{{ monthMarker }}</div>
      </div>
      <div class="day-header-actions">
        <!-- Spec 13 Task 3.3: dedicated, accessible Open day button so
             keyboard users can enter Day View without making the header
             container a button. Enter and Space activate it. -->
        <button
          type="button"
          class="open-day-btn"
          :aria-label="`${t('Open')} ${dayName}`"
          @click.stop="onOpenDay"
          @keydown.enter.stop.prevent="onOpenDay"
          @keydown.space.stop.prevent="onOpenDay"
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
        <button
          class="add-task-btn"
          type="button"
          :aria-label="t('Add task')"
          @click.stop="onAddTask"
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
    </div>

    <div ref="taskListRef" class="task-list">
      <InlineQuickAdd
        v-if="quickAddOpen"
        ref="quickAddRef"
        :date="date"
        :projects="resolvedProjectsList"
        :selected-project="selectedProject ?? 'all'"
        :last-all-project-id="quickAddLastProjectId ?? ''"
        layout="compact"
        @submit="onQuickAddSubmit"
        @expand="onQuickAddExpand"
        @cancel="onQuickAddCancel"
        @update:last-all-project-id="onQuickAddProjectChange"
      />
      <div class="task-priority-list">
        <VirtualList
          ref="priorityListRef"
          :items="primaryTasks"
          :item-height="TASK_CARD_HEIGHT_PX"
          :threshold="VIRTUAL_LIST_THRESHOLD"
          :overscan="6"
          :scroll-element="taskListRef"
          :pinned-item-id="pinnedItemId"
          v-slot="{ item }"
        >
          <TaskCard
            :key="(item as Task).id"
            :task="item as Task"
            :visible-active-tasks="visibleActiveTasks"
            :project="projects.get((item as Task).projectId) ?? null"
            :pending="pendingTaskIds.has((item as Task).id)"
          />
        </VirtualList>
        <div
          v-if="destination"
          class="task-drop-indicator"
          :style="{ transform: `translateY(${destination.offset}px)` }"
          aria-hidden="true"
        />
      </div>

      <!-- Spec §16: replace the 150px decoration with a quiet dashed
           "Add task" drop zone. The button is also a valid drop
           target (drop events bubble to .day-column), turning dead
           space into the primary action and giving the §14 drag-hover
           ring a visible boundary when the column is empty. -->
      <button
        v-if="taskCount === 0 && !quickAddOpen"
        type="button"
        class="empty-state-add"
        :aria-label="`${t('Add a task to')} ${dayName}`"
        @click="onAddTask"
      >
        <span class="empty-state-add-icon" aria-hidden="true">+</span>
        <span class="empty-state-add-text">{{ t('Add task') }}</span>
      </button>

      <section v-if="cancelledTasks.length > 0" class="cancelled-tray">
        <button
          class="cancelled-tray-toggle"
          type="button"
          :aria-expanded="cancelledTrayOpen"
          :aria-label="`${cancelledTrayOpen ? t('Hide cancelled tasks') : t('Show cancelled tasks')} (${cancelledTasks.length})`"
          :aria-controls="`cancelled-tray-${date}`"
          @click="cancelledTrayOpen = !cancelledTrayOpen"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <polyline points="9 18 15 12 9 6" />
          </svg>
          <span>{{ cancelledTasks.length }} {{ t('cancelled') }}</span>
        </button>
        <div v-if="cancelledTrayOpen" :id="`cancelled-tray-${date}`" class="cancelled-tray-items">
          <TaskCard
            v-for="task in cancelledTasks"
            :key="task.id"
            :task="task"
            :project="projects.get(task.projectId) ?? null"
            :pending="pendingTaskIds.has(task.id)"
            cancelled-tray
          />
        </div>
      </section>
    </div>

    <!-- Day Properties -->
    <div
      v-if="properties.length > 0"
      class="day-properties"
      v-show="!isMobile || mobileMetaExpanded"
    >
      <div v-for="prop in properties" :key="prop.id" class="property-row">
        <!-- Spec §10: full name + unit as a tooltip for pointer
             devices; the same text wraps to two short lines on
             touch widths so the name is readable, not just
             hover-recoverable. `title` does not double up with
             `aria-label` because the input (sibling, §5) carries
             the screen-reader-accessible name. -->
        <span class="property-label" :title="prop.unit ? `${prop.name} (${prop.unit})` : prop.name">{{ prop.name }}</span>
        <input
          type="number"
          class="property-input"
          :value="bufferFor(prop)"
          :aria-label="propertyAriaLabel(prop)"
          inputmode="decimal"
          placeholder="0"
          @change="(e) => handlePropertyChange(prop.id, e)"
        />
        <span v-if="prop.unit" class="property-unit" aria-hidden="true">{{ prop.unit }}</span>
      </div>
    </div>

    <!-- Day Notes -->
    <div class="day-notes-section" v-show="!isMobile || mobileMetaExpanded">
      <DayNotes
        :date="date"
        :initial-value="dayNoteValue"
      />
    </div>

    <!-- Mobile meta footer (spec §9, spec 13 §5.2): on <=768px, properties
         and notes collapse into a tap-to-expand/collapse row instead of
         permanently eating the column's vertical budget. On empty days,
         shows "Day details" disclosure so the user can open/collapse notes.
         Desktop leaves this hidden so the existing always-mounted layout is
         byte-identical. -->
    <button
      v-if="isMobile"
      type="button"
      class="meta-footer"
      :aria-label="mobileMetaAriaLabel"
      :aria-expanded="mobileMetaExpanded ? 'true' : 'false'"
      @click="mobileMetaExpanded = !mobileMetaExpanded"
    >
      <span v-if="properties.length === 0 && !hasNote" class="meta-summary">{{ t('Day details') }}</span>
      <span v-else-if="properties.length > 0" class="meta-summary">{{ mobileMetaSummary }}</span>
      <span v-else class="meta-summary">{{ t('Notes') }}</span>
      <span v-if="hasNote" class="meta-note-dot" aria-hidden="true"></span>
    </button>
  </div>
</template>

<style scoped>
.day-column {
  /* Keep the column surface above the week-edge fades so those overlays
   * cannot replace a strip of its background with the page background. */
  position: relative;
  z-index: 1;
  /* Spec §12, superseded by §23: stop claiming a fixed width. Above
   * --bp-md the seven columns share the available space; the 176px
   * floor keeps task titles readable everywhere. Below --bp-md the
   * grid overflows, so the floor *is* the column width (two full
   * columns + a sliver of a third at 375px). With the sidebar
   * auto-collapsed below 1632px (App.vue, §23), every viewport
   * ≥1352px fits one week without horizontal scrolling. Width is
   * not scanned by the spacing lint, so the literal px is fine. */
  flex: 1 1 0;
  min-width: 176px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  min-height: 300px;
  /* Spec §13: tie the desktop cap to the viewport so a 1080p
   * monitor gets a taller column instead of dead space below the
   * grid. `min(720px, calc(100vh - 200px))` = at most 720px tall
   * (a deliberate ceiling so the task list still scrolls within
   * the column) but capped to `100vh - 200px` so the column never
   * pushes the bottom of the viewport. Mobile override below
   * keeps the original 500px cap (a phone in portrait is too
   * short for a tall column to be useful). */
  max-height: min(720px, calc(100vh - 200px));
  transition: border-color 0.15s ease;
  scroll-snap-align: start;
}

@media (max-width: 768px) {
  .day-column {
    /* Spec §13: keep the mobile cap as-is. */
    max-height: 500px;
  }
}

.day-column.today {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}

/* Spec §14: highlight the column that's the current drop target.
 * Driven by a `dragenter` / `dragleave` counter in `DayColumn.vue`
 * so the ring doesn't flicker when the cursor crosses a child card. */
.day-column.drag-hover {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent);
}

/* Spec §18: past days in the current week get a softened header.
 * Today stays loudest (the .today ring above wins by specificity);
 * future days stay at the default treatment. The change is purely
 * on the text colour so layout doesn't shift across the row. The
 * `.day-progress` selector from §15 step 1 is gone — spec §24
 * removed the chip entirely. */
.day-column.past .day-name,
.day-column.past .day-date,
.day-column.past .day-month-marker {
  color: var(--text-completed);
}

.day-header {
  padding: var(--space-3);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  cursor: pointer;
  user-select: none;
}

.day-header:hover {
  background: var(--bg);
}

.day-header-text {
  min-width: 0;
}

/* Groups the two header controls so they stay on one row and share their
 * spacing, leaving `.day-header-text` free to shrink (it owns `min-width: 0`)
 * rather than the row overflowing the 160px column. */
.day-header-actions {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex-shrink: 0;
}

.day-name {
  font-weight: 600;
  font-size: 0.85rem;
}

.day-date {
  font-family: var(--font-mono);
  font-size: 0.8rem;
  color: var(--text-secondary);
}

/* Spec §17: inline month-context marker. Same size as the retired
 * `.day-progress` chip was, so a quiet header stays balanced; the
 * marker is the *primary* channel for which column is the rollover
 * (the title attribute is the secondary tooltip). */
.day-month-marker {
  font-family: var(--font-mono);
  font-size: 0.7rem;
  color: var(--accent);
  margin-top: var(--space-1);
  font-weight: 500;
}

.open-day-btn {
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--text-secondary);
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.1s ease;
}

.open-day-btn:hover {
  background: var(--accent-light);
  color: var(--accent);
}

.open-day-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.open-day-btn svg {
  width: 16px;
  height: 16px;
}

:root[dir="rtl"] .open-day-btn svg {
  transform: scaleX(-1);
}

.add-task-btn {
  width: 28px;
  height: 28px;
  border: none;
  background: var(--accent-light);
  color: var(--accent);
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.1s ease;
}

.add-task-btn:hover {
  background: var(--accent);
  color: white;
}

.add-task-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.add-task-btn svg {
  width: 16px;
  height: 16px;
}

/* Spec §6, Spec 13 §3.3 / §11: bump the touch targets on interactive controls
 * below 768px to the 44px (or 40px for inputs) minimum.
 */
@media (max-width: 768px) {
  .add-task-btn {
    width: 44px;
    height: 44px;
  }

  .open-day-btn {
    width: 44px;
    height: 44px;
  }

  .property-input {
    min-height: 40px;
    width: 60px;
  }
}

.task-list {
  flex: 1;
  padding: var(--space-2);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-height: 0;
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

/* Rows and the archive shelf keep their content height in the shared scroller. */
.task-list > * {
  flex-shrink: 0;
}

/* Cancelled tasks stay in the list's scroll flow as a quiet archive shelf. */
.cancelled-tray {
  border-top: 1px solid var(--border);
  padding-top: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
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

/* Spec §16: empty-state add-task drop zone. Replaces the previous
 * 150px block with a quiet dashed button that opens inline quick-add
 * on click and serves as a visible drop target for §14's drag-hover.
 * Token-based padding; border / icon size in px per project
 * convention (the spacing lint doesn't scan these). */
.empty-state-add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  padding: var(--space-4);
  margin-top: var(--space-2);
  border: 1px dashed var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.8rem;
  cursor: pointer;
  width: 100%;
  font-family: inherit;
  transition: border-color 0.15s ease, color 0.15s ease;
}

.empty-state-add:hover,
.empty-state-add:focus-visible {
  border-color: var(--accent);
  color: var(--accent);
}

.empty-state-add:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.empty-state-add-icon {
  font-size: 1.2rem;
  font-weight: 500;
  line-height: 1;
}

.day-properties {
  border-top: 1px solid var(--border);
  padding: var(--space-2);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  flex-shrink: 0;
}

.property-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.property-label {
  font-size: 0.7rem;
  color: var(--text-secondary);
  flex: 1;
  /* Desktop: ellipsis is acceptable because the full text is
   * exposed via `title` (spec §10). At <=768px we let the label
   * wrap to two short lines so touch users can actually read the
   * full name. */
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@media (max-width: 768px) {
  .property-label {
    /* Spec §10: wrap rather than ellipsis on touch. -webkit-line-clamp
     * keeps the label to two lines max so the row doesn't grow
     * unbounded. */
    white-space: normal;
    overflow: visible;
    text-overflow: clip;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
}

.property-input {
  width: 50px;
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--border);
  border-radius: 4px;
  font-family: var(--font-mono);
  font-size: 0.8rem;
  text-align: end;
  background: var(--bg);
}

.property-input:focus {
  outline: none;
  border-color: var(--accent);
}

/* Property unit (spec §5). Rendered next to the input so the row
 * carries the unit alongside the value without needing a tooltip.
 * `aria-hidden` on the span means the unit is already spoken as part
 * of the input's accessible name. */
.property-unit {
  font-size: 0.7rem;
  color: var(--text-secondary);
  flex-shrink: 0;
}

/* Mobile meta footer (spec §9, spec 13 §5.2). On <=768px, properties and notes
 * collapse into this single tap-to-expand/collapse row with at least 44px
 * touch target on mobile. The button is hidden on desktop so the existing layout
 * is byte-identical. */
.meta-footer {
  display: none;
  min-height: 44px;
  /* Token-based padding; width / border-radius raw px per project
   * convention (the spacing lint doesn't scan these). */
  padding: var(--space-2) var(--space-3);
  border: 1px dashed var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: 0.75rem;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  width: 100%;
  cursor: pointer;
  flex-shrink: 0;
  transition: border-color 0.15s ease, color 0.15s ease;
}

.meta-footer:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.meta-footer:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.meta-summary {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* The note dot reuses the same shape as `DayNotes`’s indicator so
 * the visual signal is consistent wherever the user sees it. */
.meta-note-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  flex-shrink: 0;
}

@media (max-width: 768px) {
  .meta-footer {
    display: flex;
    min-height: 44px;
  }
}

/* Day notes styles live in `components/Notes/DayNotes.vue` */
</style>
