<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Modal from '../components/common/Modal.vue'
import JalaliDatePicker from '../components/common/JalaliDatePicker.vue'
import type { Calendar, Task, Project, RecurrenceRule, TaskEditorPayload } from '../types'
import { useI18n } from '../composables/useI18n'
import { formatDayTitle } from '../utils/date'

const { language, t } = useI18n()

const props = defineProps<{
  show: boolean
  /** When set, the modal is in "edit" mode; otherwise it's "create". */
  task: Task | null
  projects: Project[]
  /** Default date for new tasks. Ignored when `task` is set. */
  date: string
  /** Which calendar to render in the date field. */
  calendar: Calendar
  /** Default project ID for new tasks. Ignored when `task` is set. */
  defaultProjectId?: string
  /** Optional draft title pre-filled when expanding from inline quick-add. */
  initialTitle?: string
  save?: (payload: TaskEditorPayload) => Promise<void>
  retryLocked?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  /**
   * Emitted with the (possibly partial) task payload. The parent decides
   * whether to create or update based on whether `task` was set.
   */
  (e: 'save', payload: TaskEditorPayload): void
  (e: 'stop'): void
}>()

/**
 * Local form state. Initialised from props but reset whenever the
 * modal opens or the upstream `task` or `date` changes — see `watch`
 * below — so the modal always reflects what the user opened it with
 * (with empty drafts for new tasks).
 */
const form = ref<{
  title: string
  description: string
  notes: string
  projectId: string
  date: string
}>({
  title: props.task?.title ?? props.initialTitle ?? '',
  description: props.task?.description ?? '',
  notes: props.task?.notes ?? '',
  projectId: props.task ? (props.task.projectId ?? '') : (props.defaultProjectId ?? props.projects[0]?.id ?? ''),
  date: props.task?.date ?? props.date,
})

watch(
  () => [props.show, props.task, props.date, props.projects, props.defaultProjectId, props.initialTitle] as const,
  ([nextShow, nextTask, nextDate, nextProjects, nextDefaultProjectId, nextInitialTitle]) => {
    if (!nextShow) return
    form.value = {
      title: nextTask?.title ?? nextInitialTitle ?? '',
      description: nextTask?.description ?? '',
      notes: nextTask?.notes ?? '',
      projectId: nextTask ? (nextTask.projectId ?? '') : (nextDefaultProjectId ?? nextProjects[0]?.id ?? ''),
      date: nextTask?.date ?? nextDate,
    }
  },
  { immediate: true },
)

const scope = ref<'occurrence' | 'future'>('occurrence')
const repeat = ref<'none' | RecurrenceRule['kind']>('none')
const weekday = ref(0)
const monthDay = ref(1)
const saving = ref(false)
const failed = ref(false)
const scheduleDisabled = computed(() => Boolean(props.task?.recurrence) && scope.value !== 'future')
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

function resetRecurrence(): void {
  const sourceDate = props.task?.date ?? props.date
  const date = new Date(`${sourceDate}T12:00:00`)
  const rule = props.task?.recurrence?.followingRule ?? props.task?.recurrence?.rule
  scope.value = 'occurrence'
  repeat.value = rule?.kind ?? 'none'
  weekday.value = rule?.kind === 'weekly' ? rule.weekday : date.getDay()
  monthDay.value = rule?.kind === 'monthly' ? rule.day : date.getDate()
  failed.value = false
}
let editorGeneration = 0
watch(() => [props.show, props.task, props.date] as const, () => {
  ++editorGeneration
  saving.value = false
  failed.value = false
  if (props.show) resetRecurrence()
}, { immediate: true })
// New-task defaults follow the chosen source date, never the display calendar.
watch(() => form.value.date, value => {
  if (props.task?.recurrence) return
  const date = new Date(`${value}T12:00:00`)
  weekday.value = date.getDay()
  monthDay.value = date.getDate()
})

function ruleValue(): RecurrenceRule | undefined {
  if (repeat.value === 'none' || scheduleDisabled.value) return undefined
  if (repeat.value === 'weekly') {
    const day = Number(weekday.value)
    if (day !== 0 && day !== 1 && day !== 2 && day !== 3 && day !== 4 && day !== 5 && day !== 6) return undefined
    return { kind: 'weekly', weekday: day }
  }
  if (repeat.value === 'monthly') {
    const day = Number(monthDay.value)
    if (!Number.isInteger(day) || day < 1 || day > 31) return undefined
    return { kind: 'monthly', day }
  }
  return { kind: repeat.value }
}

function close(): void {
  if (!saving.value) emit('close')
}

async function onSubmit(): Promise<void> {
  if (!form.value.title.trim() || saving.value) return
  const rule = ruleValue()
  if (repeat.value !== 'none' && !scheduleDisabled.value && !rule) return
  const payload: TaskEditorPayload = {
    id: props.task?.id,
    ...form.value,
    date: props.task?.recurrence ? props.task.date : form.value.date,
    ...(props.task?.recurrence ? { scope: scope.value } : {}),
    ...(rule ? { rule } : {}),
  }
  if (!props.save) { emit('save', payload); return }
  const generation = editorGeneration
  saving.value = true
  failed.value = false
  try {
    await props.save(payload)
  } catch {
    if (generation === editorGeneration) failed.value = true
  } finally {
    if (generation === editorGeneration) saving.value = false
  }
}

/**
 * Handler for the Jalali picker's `update` event. Stores the
 * Gregorian ISO date string in the form state. The picker is the
 * only module that produces Jalali Y/M/D triples for output — here
 * we just receive the canonical Gregorian ISO and forward it.
 */
function onPickDate(value: string): void {
  if (!props.task?.recurrence) form.value.date = value
}
</script>

<template>
  <Modal
    :show="show"
    :title="task ? t('Edit Task') : t('Add Task')"
    @close="close"
  >
    <form :aria-busy="saving" @submit.prevent="onSubmit">
      <fieldset :disabled="saving || retryLocked" class="editor-fields">
      <div class="form-group">
        <label for="task-title">{{ t('Task') }}</label>
        <input
          id="task-title"
          v-model="form.title"
          type="text"
          :placeholder="t('What needs to be done?')"
          required
        />
      </div>
      <div class="form-group">
        <label for="task-description">{{ t('Description') }}</label>
        <textarea
          id="task-description"
          v-model="form.description"
          :placeholder="t('Add a description...')"
          aria-describedby="task-description-help"
          rows="3"
        ></textarea>
        <p id="task-description-help" class="field-help">{{ t('What needs to be done? Add requirements or initial context.') }}</p>
      </div>
      <div class="form-group">
        <label for="task-notes">{{ t('Task notes') }}</label>
        <textarea
          id="task-notes"
          v-model="form.notes"
          aria-describedby="task-notes-help"
          rows="3"
        ></textarea>
        <p id="task-notes-help" class="field-help">{{ t('Record progress updates, results, or other task context at any time.') }}</p>
      </div>
      <div class="form-group">
        <label for="task-project">{{ t('Project') }}</label>
        <select id="task-project" v-model="form.projectId">
          <option value="">{{ t('No project') }}</option>
          <option v-for="p in projects" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select>
      </div>
      <div class="form-group">
        <label id="task-date-label">{{ t('Date') }}</label>
        <JalaliDatePicker
          v-if="calendar === 'jalali' && !task?.recurrence"
          :value="form.date"
          :aria-labelledby="'task-date-label'"
          @update="onPickDate"
        />
        <input
          v-else-if="task?.recurrence && calendar === 'jalali'"
          id="task-date"
          :value="formatDayTitle(task.date, calendar, language)"
          type="text"
          disabled
          aria-labelledby="task-date-label"
        />
        <input
          v-else
          id="task-date"
          v-model="form.date"
          type="date"
          :disabled="Boolean(task?.recurrence)"
          required
          aria-labelledby="task-date-label"
        />
      </div>
      <div class="form-group">
        <label v-if="task?.recurrence" for="task-scope">{{ t('Edit scope') }}</label>
        <select v-if="task?.recurrence" id="task-scope" v-model="scope">
          <option value="occurrence">{{ t('This occurrence only') }}</option>
          <option value="future">{{ t('This and future occurrences') }}</option>
        </select>
      </div>
      <div class="form-group">
        <label for="task-repeat">{{ t('Repeat') }}</label>
        <select id="task-repeat" v-model="repeat" :disabled="scheduleDisabled">
          <option v-if="!task?.recurrence" value="none">{{ t('Does not repeat') }}</option>
          <option value="daily">{{ t('Daily') }}</option>
          <option value="weekdays">{{ t('Weekdays (Monday–Friday)') }}</option>
          <option value="weekly">{{ t('Weekly') }}</option>
          <option value="monthly">{{ t('Monthly') }}</option>
        </select>
      </div>
      <div v-if="repeat === 'weekly'" class="form-group">
        <label for="task-repeat-weekday">{{ t('Repeat on weekday') }}</label>
        <select id="task-repeat-weekday" v-model="weekday" :disabled="scheduleDisabled">
          <option v-for="(day, index) in weekdays" :key="day" :value="index">{{ t(day) }}</option>
        </select>
      </div>
      <div v-if="repeat === 'monthly'" class="form-group">
        <label for="task-repeat-day">{{ t('Day of month (Gregorian)') }}</label>
        <select id="task-repeat-day" v-model="monthDay" :disabled="scheduleDisabled">
          <option v-for="day in 31" :key="day" :value="day">{{ day }}</option>
        </select>
        <p class="field-help">{{ t('Short months use the last day, then resume the selected day.') }}</p>
      </div>
      <button v-if="task?.recurrence" data-stop-recurrence type="button" class="btn btn-secondary" @click="emit('stop')">{{ t('Stop after this occurrence') }}</button>
      </fieldset>
      <p v-if="retryLocked" class="field-help" role="status">{{ t('Retry the original save to finish creating this recurring task.') }}</p>
      <p v-if="failed" role="alert" class="field-help">{{ t('Could not save. Your changes are kept here. Try again.') }}</p>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" :disabled="saving" @click="close">{{ t('Cancel') }}</button>
        <button type="submit" class="btn btn-primary" :disabled="saving">{{ t('Save') }}</button>
      </div>
    </form>
  </Modal>
</template>

<style scoped>
.editor-fields { border: 0; padding: 0; margin: 0; min-width: 0; }
.form-group select { min-width: 0; max-width: 100%; }
.form-group {
  margin-bottom: var(--space-4);
}

.form-group label {
  display: block;
  margin-bottom: var(--space-2);
  font-size: 0.85rem;
  font-weight: 500;
}

.form-group input,
.form-group textarea,
.form-group select {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 0.9rem;
  background: var(--surface);
  /* Explicit `color` so the input text is always `var(--text-primary)`
   * regardless of any wrapping element that sets `color` on the
   * parent. The page-level `color-scheme: light dark` covers most
   * cases, but an explicit value here is the cross-browser-safest
   * path and keeps the placeholder (`::placeholder` rules globally)
   * in lockstep with the typed text. */
  color: var(--text-primary);
  font-family: inherit;
  /* `color-scheme: light dark` is also declared globally on
   * `input, select, textarea` in `style.css`; the duplicated
   * declaration here is intentional and harmless — it ensures the
   * native `<input type="date">` calendar icon adapts even on
   * browsers that don't pick up the page-level value. */
  color-scheme: light dark;
}

.form-group input:focus,
.form-group textarea:focus,
.form-group select:focus {
  outline: none;
  border-color: var(--accent);
}

.form-group textarea {
  resize: vertical;
  min-height: 80px;
}

.field-help {
  margin: var(--space-2) 0 0;
  font-size: 0.8rem;
  line-height: 1.5;
  color: var(--text-secondary);
}

.modal-actions {
  position: sticky;
  bottom: 0;
  z-index: 1;
  display: flex;
  justify-content: flex-end;
  gap: var(--space-3);
  margin-top: var(--space-5);
  padding-block: var(--space-3);
  background: var(--surface);
}
</style>
