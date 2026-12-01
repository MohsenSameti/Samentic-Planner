<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Modal from '../components/common/Modal.vue'
import { useI18n } from '../composables/useI18n'
import type { Task } from '../types'

const props = defineProps<{
  show: boolean
  task: Task | null
  status: 'skipped' | 'cancelled'
  save: (reason: string) => Promise<void>
}>()
const emit = defineEmits<{ (e: 'close'): void }>()
const { t } = useI18n()
const reason = ref('')
const saving = ref(false)
const failed = ref(false)
const title = computed(() => props.status === 'skipped' ? t('Skip task') : t('Cancel task'))
const choices = ['Duplicate', 'Blocked', 'No longer needed'] as const

watch(() => props.show, show => {
  if (show) {
    reason.value = ''
    failed.value = false
  }
})

function close(): void {
  if (!saving.value) emit('close')
}

async function submit(): Promise<void> {
  if (saving.value || !props.task) return
  saving.value = true
  failed.value = false
  try {
    await props.save(reason.value)
    emit('close')
  } catch {
    failed.value = true
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Modal :show="show" :title="title" @close="close">
    <form :aria-busy="saving" @submit.prevent="submit">
      <p class="task-name" dir="auto">{{ task?.title }}</p>
      <p id="task-reason-help" class="reason-help">{{ t('Add a reason, or leave this empty to continue.') }}</p>
      <div class="reason-choices">
        <button
          v-for="choice in choices"
          :key="choice"
          type="button"
          class="reason-chip"
          :aria-pressed="reason === t(choice)"
          :disabled="saving"
          @click="reason = t(choice)"
        >{{ t(choice) }}</button>
      </div>
      <label for="task-reason">{{ t('Reason (optional)') }}</label>
      <textarea
        id="task-reason"
        v-model="reason"
        aria-describedby="task-reason-help"
        :disabled="saving"
        rows="3"
        autofocus
      ></textarea>
      <p v-if="failed" class="save-error" role="alert">{{ t('Could not save. Your reason is kept here. Try again.') }}</p>
      <div class="reason-actions">
        <button type="button" class="btn btn-secondary" :disabled="saving" @click="close">{{ t('Back') }}</button>
        <button type="submit" class="btn" :class="status === 'cancelled' ? 'btn-danger' : 'btn-primary'" :disabled="saving">
          {{ saving ? t('Saving…') : title }}
        </button>
      </div>
    </form>
  </Modal>
</template>

<style scoped>
.task-name {
  margin: 0 0 var(--space-3);
  font-weight: 600;
  overflow-wrap: anywhere;
}
.reason-help {
  color: var(--text-secondary);
  font-size: 0.85rem;
  line-height: 1.5;
}
.reason-choices,
.reason-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-block: var(--space-4);
}
.reason-chip {
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: 20px;
  background: var(--bg);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.85rem;
}
.reason-chip[aria-pressed="true"] {
  border-color: var(--accent);
  background: var(--accent-light);
}
label {
  display: block;
  margin-bottom: var(--space-2);
  font-size: 0.85rem;
  font-weight: 500;
}
textarea {
  display: block;
  width: 100%;
  min-height: 80px;
  padding: var(--space-2) var(--space-3);
  resize: vertical;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--surface);
  color: var(--text-primary);
  font: inherit;
  color-scheme: light dark;
}
textarea:focus-visible,
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.reason-actions {
  justify-content: flex-end;
  margin-bottom: 0;
}
.save-error {
  color: var(--danger);
  font-size: 0.85rem;
}
button:disabled {
  cursor: wait;
}
</style>
