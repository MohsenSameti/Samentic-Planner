import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import TaskModal from './TaskModal.vue'
import JalaliDatePicker from '../components/common/JalaliDatePicker.vue'
import type { Task } from '../types'

enableAutoUnmount(afterEach)
const source: Task = { id: 'source', title: 'Routine', description: 'Intent', notes: 'Progress', projectId: '', date: '2026-01-31', status: 'completed', sortOrder: 4, createdAt: 1, updatedAt: 1 }
const props = { show: true, task: source, projects: [], date: '2026-05-13', calendar: 'gregorian' as const }

describe('TaskModal recurrence', () => {
  it('defaults weekly and monthly rules from the source Gregorian date under either display calendar', async () => {
    const wrapper = mount(TaskModal, { props: { ...props, calendar: 'jalali' } })
    await wrapper.get('#task-repeat').setValue('weekly')
    expect((wrapper.get('#task-repeat-weekday').element as HTMLSelectElement).value).toBe('6')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({ date: source.date, rule: { kind: 'weekly', weekday: 6 }, notes: 'Progress' })
    await wrapper.get('#task-repeat').setValue('monthly')
    expect((wrapper.get('#task-repeat-day').element as HTMLSelectElement).value).toBe('31')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[1]?.[0]).toMatchObject({ rule: { kind: 'monthly', day: 31 } })
  })

  it('offers scopes, limits schedule editing to future scope, and locks recurring dates in both calendars', async () => {
    const recurring = { ...source, recurrence: { seriesId: 's', scheduledDate: source.date, rule: { kind: 'daily' as const }, followingRule: { kind: 'monthly' as const, day: 31 } } }
    const wrapper = mount(TaskModal, { props: { ...props, task: recurring } })
    expect((wrapper.get('#task-date').element as HTMLInputElement).disabled).toBe(true)
    expect((wrapper.get('#task-repeat').element as HTMLSelectElement).disabled).toBe(true)
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({ scope: 'occurrence', date: source.date })
    expect(wrapper.emitted('save')?.[0]?.[0]).not.toHaveProperty('rule')
    await wrapper.get('#task-scope').setValue('future')
    expect((wrapper.get('#task-repeat').element as HTMLSelectElement).disabled).toBe(false)
    expect((wrapper.get('#task-repeat-day').element as HTMLSelectElement).value).toBe('31')
    await wrapper.setProps({ calendar: 'jalali' })
    expect(wrapper.findComponent(JalaliDatePicker).exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[1]?.[0]).toMatchObject({ scope: 'future', rule: { kind: 'monthly', day: 31 }, notes: source.notes })
    await wrapper.get('[data-stop-recurrence]').trigger('click')
    expect(wrapper.emitted('stop')).toHaveLength(1)
  })

  it('presents the immutable recurring date in the selected Jalali calendar', () => {
    const task = { ...source, recurrence: { seriesId: 's', scheduledDate: source.date, rule: { kind: 'daily' as const } } }
    const wrapper = mount(TaskModal, { props: { ...props, task, calendar: 'jalali' } })
    const date = wrapper.get('#task-date')
    expect((date.element as HTMLInputElement).disabled).toBe(true)
    expect((date.element as HTMLInputElement).value).toBe('1404-11-11 (Shanbe)')
    expect(date.attributes('type')).toBe('text')
  })

  it('does not publish retired save failure or pending state into a newly opened editor', async () => {
    let rejectSave: ((error: Error) => void) | undefined
    const save = vi.fn().mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectSave = reject }))
    const wrapper = mount(TaskModal, { props: { ...props, save } })
    await wrapper.get('form').trigger('submit')
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true, task: { ...source, id: 'new-session-task', title: 'New session draft' } })
    expect((wrapper.get('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(false)
    rejectSave?.(new Error('Retired session failed'))
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect((wrapper.get('#task-title').element as HTMLInputElement).value).toBe('New session draft')
  })

  it('does not release a newer pending save when a retired save settles', async () => {
    let rejectOld: ((error: Error) => void) | undefined
    let resolveNew: (() => void) | undefined
    const save = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectOld = reject }))
      .mockImplementationOnce(() => new Promise<void>(resolve => { resolveNew = resolve }))
    const wrapper = mount(TaskModal, { props: { ...props, save } })
    await wrapper.get('form').trigger('submit')
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true, task: { ...source, id: 'replacement', title: 'Replacement draft' } })
    await wrapper.get('form').trigger('submit')
    rejectOld?.(new Error('Retired save failed'))
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(2)
    expect((wrapper.get('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    resolveNew?.()
    await flushPromises()
    expect((wrapper.get('button[type="submit"]').element as HTMLButtonElement).disabled).toBe(false)
  })

  it('keeps failed save drafts recoverable and blocks repeated pending submissions', async () => {
    let rejectSave: ((error: Error) => void) | undefined
    const save = vi.fn().mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectSave = reject }))
    const wrapper = mount(TaskModal, { props: { ...props, save } })
    await wrapper.get('#task-repeat').setValue('weekdays')
    await wrapper.get('form').trigger('submit')
    await wrapper.get('form').trigger('submit')
    expect(save).toHaveBeenCalledTimes(1)
    rejectSave?.(new Error('offline'))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Try again')
    expect((wrapper.get('#task-title').element as HTMLInputElement).value).toBe('Routine')
    save.mockResolvedValueOnce(undefined)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(save).toHaveBeenCalledTimes(2)
  })
})
