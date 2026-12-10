import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { apiError } from '../../api'
import type { TaskEditorPayload } from '../../types'
import TaskModal from '../../modals/TaskModal.vue'
import ErrorDisplay from './ErrorDisplay.vue'

enableAutoUnmount(afterEach)

it('dismissing a save error keeps the retry editor and its draft available for saving', async () => {
  const saved: TaskEditorPayload[] = []
  const Harness = defineComponent({
    setup() {
      const show = ref(true)
      return () => h('div', [
        h(TaskModal, {
          show: show.value,
          task: null,
          projects: [],
          date: '2026-05-13',
          calendar: 'gregorian',
          initialTitle: 'Retry draft',
          onClose: () => { show.value = false },
          save: async (payload: TaskEditorPayload) => { saved.push(payload) },
        }),
        h(ErrorDisplay),
      ])
    },
  })
  const wrapper = mount(Harness, { attachTo: document.body })
  await nextTick()
  apiError.value = 'Save failed. Try again.'
  await nextTick()
  const dismiss = wrapper.get('button.error-dismiss')
  // Match an actual pointer click: Modal listens for document mousedown.
  await dismiss.trigger('mousedown')
  await dismiss.trigger('mouseup')
  await dismiss.trigger('click')
  expect(apiError.value).toBeNull()
  expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
  expect(wrapper.get<HTMLInputElement>('#task-title').element.value).toBe('Retry draft')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({ title: 'Retry draft', date: '2026-05-13' })
})
