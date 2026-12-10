<script setup lang="ts">
import { ref, watch } from 'vue'
import Modal from '../components/common/Modal.vue'
import { useI18n } from '../composables/useI18n'

const { t } = useI18n()

const props = defineProps<{
  show: boolean
  /** Message describing what will be deleted. */
  message: string
  recurring?: boolean
  contextKey?: string | number
  busy?: boolean
  failed?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'confirm', future: boolean): void
}>()
const future = ref(false)
watch(() => [props.show, props.contextKey, props.recurring] as const, () => { future.value = false })
</script>

<template>
  <Modal :show="show" :title="t('Confirm Delete')" @close="!busy && emit('close')">
    <p class="message">{{ message }}</p>
    <label v-if="recurring" class="future-option">
      <input v-model="future" type="checkbox" :disabled="busy" />
      <span>{{ t('Also delete all future occurrences') }}</span>
    </label>
    <p v-if="failed" role="alert">{{ t('Could not delete. Try again.') }}</p>
    <div class="modal-actions" :aria-busy="busy">
      <button type="button" class="btn btn-secondary" :disabled="busy" @click="emit('close')">{{ t('Cancel') }}</button>
      <button type="button" class="btn btn-danger" :disabled="busy" @click="emit('confirm', Boolean(recurring && future))">{{ t('Delete') }}</button>
    </div>
  </Modal>
</template>

<style scoped>
.future-option { display: flex; align-items: flex-start; gap: var(--space-2); margin-block-end: var(--space-5); overflow-wrap: anywhere; }
.future-option input { flex-shrink: 0; margin-top: var(--space-1); }
.message {
  color: var(--text-secondary);
  margin-bottom: var(--space-5);
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-3);
}
</style>
