import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import InlineQuickAdd from './InlineQuickAdd.vue'
import type { Project } from '../../types'

const projects: Project[] = [
  { id: 'p1', name: 'General', color: '#22c55e', createdAt: 1, updatedAt: 1 },
  { id: 'p2', name: 'Work', color: '#3b82f6', createdAt: 2, updatedAt: 2 },
]

describe('InlineQuickAdd', () => {
  it('submits trimmed title with date and default project on Enter and clears input', async () => {
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'all',
      },
      attachTo: document.body,
    })

    const input = wrapper.find('input.quick-add-input')
    await input.setValue('  Buy milk  ')
    await input.trigger('keydown.enter')

    expect(wrapper.emitted('submit')).toEqual([
      [{ title: 'Buy milk', date: '2026-11-28', projectId: 'p1' }],
    ])
    expect((input.element as HTMLInputElement).value).toBe('')
    expect(document.activeElement).toBe(input.element)
    wrapper.unmount()
  })

  it('ignores Enter when input is blank or whitespace', async () => {
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'all',
      },
    })

    const input = wrapper.find('input.quick-add-input')
    await input.setValue('   ')
    await input.trigger('keydown.enter')

    expect(wrapper.emitted('submit')).toBeUndefined()
  })

  it('inherits active sidebar project filter when not "all"', async () => {
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'p2',
      },
    })

    const input = wrapper.find('input.quick-add-input')
    await input.setValue('Prepare deck')
    await input.trigger('keydown.enter')

    expect(wrapper.emitted('submit')).toEqual([
      [{ title: 'Prepare deck', date: '2026-11-28', projectId: 'p2' }],
    ])
  })

  it('uses lastAllProjectId when selectedProject is "all" and emits updates on change', async () => {
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'all',
        lastAllProjectId: 'p2',
      },
    })

    expect(wrapper.find('.quick-add-project-name').text()).toBe('Work')

    const select = wrapper.find('select.quick-add-project-select')
    await select.setValue('p1')
    expect(wrapper.emitted('update:lastAllProjectId')).toEqual([['p1']])

    await wrapper.find('input.quick-add-input').setValue('Task A')
    await wrapper.find('input.quick-add-input').trigger('keydown.enter')
    expect(wrapper.emitted('submit')).toEqual([
      [{ title: 'Task A', date: '2026-11-28', projectId: 'p1' }],
    ])
  })

  it('emits expand with draft title on Shift+Enter without submitting', async () => {
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'p2',
      },
    })

    const input = wrapper.find('input.quick-add-input')
    await input.setValue('Detailed task')
    await input.trigger('keydown', { key: 'Enter', shiftKey: true })

    expect(wrapper.emitted('submit')).toBeUndefined()
    expect(wrapper.emitted('expand')).toEqual([
      [{ title: 'Detailed task', date: '2026-11-28', projectId: 'p2' }],
    ])
    expect((input.element as HTMLInputElement).value).toBe('')
  })

  it('emits expand with draft title when expand button is clicked', async () => {
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'all',
      },
    })

    await wrapper.find('input.quick-add-input').setValue('Draft from button')
    await wrapper.find('button.quick-add-expand-btn').trigger('click')

    expect(wrapper.emitted('expand')).toEqual([
      [{ title: 'Draft from button', date: '2026-11-28', projectId: 'p1' }],
    ])
  })

  it('clears input, blurs, and stops propagation on Escape', async () => {
    const parentKeydown = vi.fn()
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'all',
      },
      attachTo: document.body,
    })
    document.addEventListener('keydown', parentKeydown)

    const input = wrapper.find('input.quick-add-input')
    ;(input.element as HTMLInputElement).focus()
    await input.setValue('Abandoned draft')
    await input.trigger('keydown.escape')

    expect((input.element as HTMLInputElement).value).toBe('')
    expect(document.activeElement).not.toBe(input.element)
    expect(wrapper.emitted('cancel')).toEqual([[]])
    expect(parentKeydown).not.toHaveBeenCalled()

    document.removeEventListener('keydown', parentKeydown)
    wrapper.unmount()
  })

  it('stops propagation, clears draft, blurs, and emits cancel on Escape from project select', async () => {
    const parentKeydown = vi.fn()
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'all',
        layout: 'inline',
      },
      attachTo: document.body,
    })
    document.addEventListener('keydown', parentKeydown)

    const input = wrapper.find('input.quick-add-input')
    await input.setValue('Abandoned draft')

    const select = wrapper.find('select.quick-add-project-select')
    ;(select.element as HTMLSelectElement).focus()
    expect(document.activeElement).toBe(select.element)

    await select.trigger('keydown.escape')

    expect((input.element as HTMLInputElement).value).toBe('')
    expect(document.activeElement).not.toBe(select.element)
    expect(wrapper.emitted('cancel')).toEqual([[]])
    expect(parentKeydown).not.toHaveBeenCalled()

    document.removeEventListener('keydown', parentKeydown)
    wrapper.unmount()
  })

  it('renders compact 2-row layout for WeekView and inline 1-row layout for DayView', () => {
    const compact = mount(InlineQuickAdd, {
      props: { date: '2026-11-28', projects, selectedProject: 'all', layout: 'compact' },
    })
    expect(compact.find('.layout-compact').exists()).toBe(true)
    expect(compact.find('.quick-add-meta-row').exists()).toBe(true)

    const inline = mount(InlineQuickAdd, {
      props: { date: '2026-11-28', projects, selectedProject: 'all', layout: 'inline' },
    })
    expect(inline.find('.layout-inline').exists()).toBe(true)
    expect(inline.find('.quick-add-meta-row').exists()).toBe(false)
  })

  it('sets enterkeyhint="done" and submits on form submit for mobile keyboards', async () => {
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'all',
      },
    })

    const input = wrapper.find('input.quick-add-input')
    expect(input.attributes('enterkeyhint')).toBe('done')

    await input.setValue('Mobile task')
    await wrapper.find('form.inline-quick-add').trigger('submit')

    expect(wrapper.emitted('submit')).toEqual([
      [{ title: 'Mobile task', date: '2026-11-28', projectId: 'p1' }],
    ])
  })

  it('sets maxlength="500" on the quick-add input', () => {
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'all',
      },
    })

    expect(wrapper.find('input.quick-add-input').attributes('maxlength')).toBe('500')
  })

  it('restoreDraft restores title when empty and focuses input without overwriting non-empty text', async () => {
    const wrapper = mount(InlineQuickAdd, {
      props: {
        date: '2026-11-28',
        projects,
        selectedProject: 'all',
      },
      attachTo: document.body,
    })

    const input = wrapper.find('input.quick-add-input')
    const vm = wrapper.vm as unknown as { restoreDraft: (draft: string) => void }

    vm.restoreDraft('Failed task')
    await wrapper.vm.$nextTick()
    expect((input.element as HTMLInputElement).value).toBe('Failed task')
    expect(document.activeElement).toBe(input.element)

    await input.setValue('Subsequent draft')
    vm.restoreDraft('Older failed task')
    await wrapper.vm.$nextTick()
    expect((input.element as HTMLInputElement).value).toBe('Subsequent draft')

    wrapper.unmount()
  })
})
