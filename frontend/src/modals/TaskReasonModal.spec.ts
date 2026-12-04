import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import TaskReasonModal from './TaskReasonModal.vue'
import type { Task } from '../types'

enableAutoUnmount(afterEach)
const task: Task = {
  id: 't1', title: 'Review launch', description: '', projectId: '', date: '2026-05-13',
  status: 'active', notes: 'Progress', sortOrder: 0, createdAt: 1, updatedAt: 1,
}

function render(status: 'skipped' | 'cancelled' = 'skipped') {
  const save = vi.fn<(reason: string) => Promise<void>>().mockResolvedValue(undefined)
  const wrapper = mount(TaskReasonModal, {
    props: { show: true, task, status, save }, attachTo: document.body,
  })
  return { wrapper, save }
}

describe('TaskReasonModal', () => {
  it.each(['skipped', 'cancelled'] as const)('identifies the task and confirms %s only after submit', async status => {
    const { wrapper, save } = render(status)
    expect(wrapper.text()).toContain(task.title)
    for (const label of ['Duplicate', 'Blocked', 'No longer needed']) {
      const chip = wrapper.findAll('button').find(button => button.text() === label)
      expect(chip).toBeDefined()
      await chip!.trigger('click')
      expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe(label)
      expect(save).not.toHaveBeenCalled()
    }
    await wrapper.get('textarea').setValue('Custom reason\nMore context')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(save).toHaveBeenCalledWith('Custom reason\nMore context')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('lets a selected reason be cleared and submits an empty reason', async () => {
    const { wrapper, save } = render()
    await wrapper.findAll('button').find(button => button.text() === 'Blocked')!.trigger('click')
    await wrapper.get('textarea').setValue('')
    await wrapper.get('form').trigger('submit')
    expect(save).toHaveBeenCalledWith('')
  })

  it.each(['back', 'escape', 'outside'])('dismisses with %s without saving', async dismissal => {
    const { wrapper, save } = render()
    await wrapper.get('textarea').setValue('Draft')
    if (dismissal === 'back') {
      await wrapper.findAll('button').find(button => button.text() === 'Back')!.trigger('click')
    } else if (dismissal === 'escape') {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    } else {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    }
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(save).not.toHaveBeenCalled()
  })

  it('retains failed text for retry and prevents duplicate submissions while saving', async () => {
    const { wrapper, save } = render()
    save.mockRejectedValueOnce(new Error('Offline'))
    await wrapper.get('textarea').setValue('Wait for review')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Could not save')
    expect(wrapper.emitted('close')).toBeUndefined()
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('Wait for review')
    let finish: (() => void) | undefined
    save.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')
    expect(save).toHaveBeenCalledTimes(2)
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(wrapper.emitted('close')).toBeUndefined()
    finish?.()
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('focuses the reason, traps Tab, isolates Escape, and restores the opener', async () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const { wrapper } = render()
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('textarea').element)
    const submit = wrapper.get<HTMLButtonElement>('button[type="submit"]')
    submit.element.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(wrapper.get('.modal-close').element)
    const dayEscape = vi.fn()
    document.addEventListener('keydown', dayEscape)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(dayEscape).not.toHaveBeenCalled()
    await wrapper.setProps({ show: false })
    expect(document.activeElement).toBe(opener)
    document.removeEventListener('keydown', dayEscape)
    opener.remove()
  })
})
