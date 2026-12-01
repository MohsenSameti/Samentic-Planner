<script setup lang="ts">
import { ref, watch } from 'vue'
import Modal from '../components/common/Modal.vue'
import JalaliDatePicker from '../components/common/JalaliDatePicker.vue'
import type { Calendar, Task, Project } from '../types'
import { useI18n } from '../composables/useI18n'

const { t } = useI18n()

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
}>()

const emit = defineEmits<{
  (e: 'close'): void
  /**
   * Emitted with the (possibly partial) task payload. The parent decides
   * whether to create or update based on whether `task` was set.
   */
  (e: 'save', payload: {
    id?: string
    title: string
    description: string
    notes: string
    projectId: string
    date: string
  }): void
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

function onSubmit(): void {
  if (!form.value.title.trim()) return
  emit('save', {
    id: props.task?.id,
    title: form.value.title,
    description: form.value.description,
    notes: form.value.notes,
    projectId: form.value.projectId,
    date: form.value.date,
  })
}

/**
 * Handler for the Jalali picker's `update` event. Stores the
 * Gregorian ISO date string in the form state. The picker is the
 * only module that produces Jalali Y/M/D triples for output — here
 * we just receive the canonical Gregorian ISO and forward it.
 */
function onPickDate(value: string): void {
  form.value.date = value
}
</script>

<template>
  <Modal
    :show="show"
    :title="task ? t('Edit Task') : t('Add Task')"
    @close="emit('close')"
  >
    <form @submit.prevent="onSubmit">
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
          v-if="calendar === 'jalali'"
          :value="form.date"
          :aria-labelledby="'task-date-label'"
          @update="onPickDate"
        />
        <input
          v-else
          id="task-date"
          v-model="form.date"
          type="date"
          required
          aria-labelledby="task-date-label"
        />
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-secondary" @click="emit('close')">{{ t('Cancel') }}</button>
        <button type="submit" class="btn btn-primary">{{ t('Save') }}</button>
      </div>
    </form>
  </Modal>
</template>

<style scoped>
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
  display: flex;
  justify-content: flex-end;
  gap: var(--space-3);
  margin-top: var(--space-5);
}
</style>
