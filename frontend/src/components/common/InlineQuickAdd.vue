<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Project } from '../../types'
import { useI18n } from '../../composables/useI18n'

const { t } = useI18n()

const props = withDefaults(defineProps<{
  date: string
  projects: Project[]
  selectedProject: string
  lastAllProjectId?: string
  layout?: 'compact' | 'inline'
}>(), {
  lastAllProjectId: '',
  layout: 'compact',
})

const emit = defineEmits<{
  (e: 'submit', payload: { title: string; date: string; projectId: string }): void
  (e: 'expand', payload: { title: string; date: string; projectId: string }): void
  (e: 'cancel'): void
  (e: 'update:lastAllProjectId', projectId: string): void
}>()

const title = ref<string>('')
const inputRef = ref<HTMLInputElement | null>(null)
const inlineSelectRef = ref<HTMLSelectElement | null>(null)
const compactSelectRef = ref<HTMLSelectElement | null>(null)
const expandBtnRef = ref<HTMLButtonElement | null>(null)

function resolveDefaultProjectId(): string {
  if (props.selectedProject !== 'all') {
    return props.selectedProject
  }
  if (props.lastAllProjectId && props.projects.some(p => p.id === props.lastAllProjectId)) {
    return props.lastAllProjectId
  }
  return props.projects[0]?.id ?? ''
}

const localProjectId = ref<string>(resolveDefaultProjectId())

watch(
  () => [props.selectedProject, props.lastAllProjectId, props.projects] as const,
  () => {
    localProjectId.value = resolveDefaultProjectId()
  },
)

const activeProject = computed<Project | null>(() => {
  return props.projects.find(p => p.id === localProjectId.value) ?? null
})

function handleProjectChange(e: Event): void {
  const target = e.target as HTMLSelectElement
  localProjectId.value = target.value
  if (props.selectedProject === 'all') {
    emit('update:lastAllProjectId', target.value)
  }
}

function handleSubmit(): void {
  const trimmed = title.value.trim()
  if (!trimmed) return
  emit('submit', {
    title: trimmed,
    date: props.date,
    projectId: localProjectId.value,
  })
  title.value = ''
  inputRef.value?.focus()
}

function handleExpand(): void {
  emit('expand', {
    title: title.value.trim(),
    date: props.date,
    projectId: localProjectId.value,
  })
  title.value = ''
}

function handleCancel(): void {
  title.value = ''
  inputRef.value?.blur()
  inlineSelectRef.value?.blur()
  compactSelectRef.value?.blur()
  expandBtnRef.value?.blur()
  emit('cancel')
}

function focus(): void {
  inputRef.value?.focus()
}

function restoreDraft(draft: string): void {
  if (title.value === '') {
    title.value = draft
  }
  inputRef.value?.focus()
}

defineExpose({ focus, restoreDraft })
</script>

<template>
  <form
    class="inline-quick-add"
    :class="[`layout-${layout}`]"
    @submit.prevent="handleSubmit"
  >
    <div class="quick-add-input-row">
      <input
        ref="inputRef"
        v-model="title"
        type="text"
        maxlength="500"
        enterkeyhint="done"
        class="quick-add-input"
        :placeholder="t('What needs to be done?')"
        :aria-label="t('Quick-add task')"
        @keydown.enter.exact.prevent="handleSubmit"
        @keydown.shift.enter.prevent="handleExpand"
        @keydown.escape.stop.prevent="handleCancel"
      />

      <div
        v-if="layout === 'inline'"
        class="quick-add-project-pill"
        :title="activeProject?.name ?? t('No project')"
      >
        <span
          class="quick-add-project-dot"
          :style="{ background: activeProject ? activeProject.color : 'var(--text-completed)' }"
          aria-hidden="true"
        ></span>
        <span class="quick-add-project-name">{{ activeProject?.name ?? t('No project') }}</span>
        <span class="quick-add-project-caret" aria-hidden="true">▾</span>
        <select
          ref="inlineSelectRef"
          class="quick-add-project-select"
          :value="localProjectId"
          :aria-label="t('Quick-add project')"
          @change="handleProjectChange"
          @keydown.escape.stop.prevent="handleCancel"
        >
          <option v-if="projects.length === 0" value="">{{ t('No project') }}</option>
          <option v-for="p in projects" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select>
      </div>

      <button
        ref="expandBtnRef"
        type="button"
        class="quick-add-expand-btn"
        :aria-label="t('Expand to full editor')"
        :title="t('Expand to full editor')"
        @click="handleExpand"
        @keydown.escape.stop.prevent="handleCancel"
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
          <polyline points="15 3 21 3 21 9" />
          <polyline points="9 21 3 21 3 15" />
          <line x1="21" y1="3" x2="14" y2="10" />
          <line x1="3" y1="21" x2="10" y2="14" />
        </svg>
      </button>
    </div>

    <div v-if="layout === 'compact'" class="quick-add-meta-row">
      <div
        class="quick-add-project-pill"
        :title="activeProject?.name ?? t('No project')"
      >
        <span
          class="quick-add-project-dot"
          :style="{ background: activeProject ? activeProject.color : 'var(--text-completed)' }"
          aria-hidden="true"
        ></span>
        <span class="quick-add-project-name">{{ activeProject?.name ?? t('No project') }}</span>
        <span class="quick-add-project-caret" aria-hidden="true">▾</span>
        <select
          ref="compactSelectRef"
          class="quick-add-project-select"
          :value="localProjectId"
          :aria-label="t('Quick-add project')"
          @change="handleProjectChange"
          @keydown.escape.stop.prevent="handleCancel"
        >
          <option v-if="projects.length === 0" value="">{{ t('No project') }}</option>
          <option v-for="p in projects" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select>
      </div>
    </div>
  </form>
</template>

<style scoped>
.inline-quick-add {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.inline-quick-add:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-light);
}

.quick-add-input-row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}

.quick-add-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 0.875rem;
  line-height: 1.4;
  padding: var(--space-1) 0;
  outline: none;
}

.quick-add-input::placeholder {
  color: var(--text-completed);
}

.quick-add-meta-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  min-width: 0;
}

.quick-add-project-pill {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  max-width: 100%;
  padding: var(--space-1) var(--space-2);
  border-radius: 999px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: 0.75rem;
  color: var(--text-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition: border-color 0.15s ease, color 0.15s ease;
}

.quick-add-project-pill:hover,
.quick-add-project-pill:focus-within {
  border-color: var(--accent);
  color: var(--text-primary);
}

.quick-add-project-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.quick-add-project-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 110px;
}

.quick-add-project-caret {
  font-size: 0.65rem;
  line-height: 1;
  opacity: 0.7;
  flex-shrink: 0;
}

.quick-add-project-select {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}

.quick-add-expand-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.quick-add-expand-btn:hover {
  background: var(--surface);
  color: var(--text-primary);
}

.quick-add-expand-btn svg {
  width: 14px;
  height: 14px;
}

.layout-inline {
  padding: var(--space-2) var(--space-3);
}

.layout-inline .quick-add-input-row {
  gap: var(--space-2);
  flex-wrap: wrap;
}

.layout-inline .quick-add-input {
  min-width: 140px;
}

@media (max-width: 768px) {
  .quick-add-input {
    min-height: 40px;
  }

  .quick-add-expand-btn {
    width: 44px;
    height: 44px;
  }

  .quick-add-project-pill {
    min-height: 44px;
    padding: var(--space-1) var(--space-2);
  }
}
</style>
