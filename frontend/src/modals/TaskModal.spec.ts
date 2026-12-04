/**
 * Integration tests for the `TaskModal` component, focused on the
 * calendar-aware date input. The modal swaps between a native
 * `<input type="date">` (Gregorian) and a `<JalaliDatePicker>`
 * (Jalali) based on the `calendar` prop.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import TaskModal from './TaskModal.vue'
import JalaliDatePicker from '../components/common/JalaliDatePicker.vue'
import type { Calendar, Project, Task } from '../types/index.js'

/**
 * Read the modal SFC's source for the dark-mode regression tests
 * at the bottom. happy-dom doesn't process the SFC's `<style
 * scoped>` block, so we assert on the source instead. The contract
 * we lock in: every form-control rule in the modal's scoped style
 * has an explicit `color: var(--text-primary)`, so a future
 * wrapping element that sets `color` cannot silently change the
 * input text color in dark mode.
 */
const modalSource = readFileSync(
  resolve(process.cwd(), 'src/modals/TaskModal.vue'),
  'utf8',
)

const now = Date.now()

const baseProjects: Project[] = [
  { id: 'p1', name: 'Test', color: '#000', createdAt: now, updatedAt: now },
]

const baseProps = {
  show: true,
  task: null,
  projects: baseProjects,
  date: '2024-03-20',
  calendar: 'gregorian' as Calendar,
}

describe('TaskModal', () => {
  it('creates notes independently of description, defaulting to empty notes', async () => {
    const wrapper = mount(TaskModal, { props: baseProps })
    await wrapper.get('#task-title').setValue('Investigate')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({ notes: '' })
    await wrapper.get('#task-description').setValue('Initial requirements')
    await wrapper.get('#task-notes').setValue('Progress\nResult')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[1]?.[0]).toMatchObject({
      description: 'Initial requirements', notes: 'Progress\nResult',
    })
    expect(wrapper.get('#task-description').attributes('aria-describedby')).toBe('task-description-help')
    expect(wrapper.get('#task-notes').attributes('aria-describedby')).toBe('task-notes-help')
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true })
    expect((wrapper.get('#task-notes').element as HTMLTextAreaElement).value).toBe('')
    wrapper.unmount()
  })

  it('preserves existing notes exactly when editing and saves new progress text', async () => {
    const notes = '  Existing\n\ncontext  '
    const wrapper = mount(TaskModal, { props: { ...baseProps, task: {
      id: 't1', title: 'Existing', description: 'Intent', projectId: '', date: baseProps.date,
      status: 'completed', notes, sortOrder: 0, createdAt: now, updatedAt: now,
    } } })
    expect((wrapper.get('#task-notes').element as HTMLTextAreaElement).value).toBe(notes)
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[0]?.[0]).toMatchObject({ notes, description: 'Intent' })
    await wrapper.get('#task-notes').setValue(`${notes}\nFinished`)
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')?.[1]?.[0]).toMatchObject({ notes: `${notes}\nFinished` })
    wrapper.unmount()
  })

  it('renders a native date input when calendar is "gregorian"', () => {
    const wrapper = mount(TaskModal, { props: baseProps })
    expect(wrapper.find('input[type="date"]').exists()).toBe(true)
    expect(wrapper.findComponent(JalaliDatePicker).exists()).toBe(false)
  })

  it('renders a JalaliDatePicker when calendar is "jalali"', () => {
    const wrapper = mount(TaskModal, {
      props: { ...baseProps, calendar: 'jalali' as Calendar },
    })
    expect(wrapper.find('input[type="date"]').exists()).toBe(false)
    const picker = wrapper.findComponent(JalaliDatePicker)
    expect(picker.exists()).toBe(true)
    // The picker is bound to form.date (Gregorian ISO) — the same
    // shape the native input would produce.
    expect(picker.props('value')).toBe('2024-03-20')
  })

  it('reflects an existing task\'s date in the JalaliDatePicker when editing', () => {
    const wrapper = mount(TaskModal, {
      props: {
        ...baseProps,
        calendar: 'jalali' as Calendar,
        task: {
          id: 't1',
          projectId: 'p1',
          title: 'Existing',
          description: '',
          date: '2024-05-18',
          status: 'active',
          notes: '',
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
        },
      },
    })
    const picker = wrapper.findComponent(JalaliDatePicker)
    expect(picker.props('value')).toBe('2024-05-18')
  })

  it('forwards the JalaliDatePicker update event into form.date and emits a Gregorian ISO on save', async () => {
    const wrapper = mount(TaskModal, {
      props: { ...baseProps, calendar: 'jalali' as Calendar },
    })
    // The submit handler bails on empty title, so seed a title
    // before exercising the calendar path.
    await wrapper.find('#task-title').setValue('Buy bread')
    const picker = wrapper.findComponent(JalaliDatePicker)
    // The picker emits Gregorian ISO; the modal forwards it to
    // form.date and the submit handler echoes it back via 'save'.
    await picker.vm.$emit('update', '2024-05-18')
    await wrapper.find('form').trigger('submit.prevent')
    expect(wrapper.emitted('save')).toBeTruthy()
    const payload = wrapper.emitted('save')?.[0]?.[0] as
      | { date: string; title: string }
      | undefined
    expect(payload).toBeDefined()
    expect(payload?.date).toBe('2024-05-18')
    expect(payload?.title).toBe('Buy bread')
  })

  it('keeps the native date input when switching from Jalali to Gregorian', async () => {
    const wrapper = mount(TaskModal, {
      props: { ...baseProps, calendar: 'jalali' as Calendar },
    })
    expect(wrapper.findComponent(JalaliDatePicker).exists()).toBe(true)
    await wrapper.setProps({ calendar: 'gregorian' as Calendar })
    expect(wrapper.findComponent(JalaliDatePicker).exists()).toBe(false)
    expect(wrapper.find('input[type="date"]').exists()).toBe(true)
  })

  it('resets title and description when closed and reopened in create mode on the same date', async () => {
    const wrapper = mount(TaskModal, {
      props: {
        ...baseProps,
        show: true,
        task: null,
        date: '2024-03-20',
      },
    })

    await wrapper.find('#task-title').setValue('Draft Title')
    await wrapper.find('#task-description').setValue('Draft Description')

    // Close the modal
    await wrapper.setProps({ show: false })

    // Reopen on the same date in create mode
    await wrapper.setProps({ show: true, task: null, date: '2024-03-20' })

    const titleInput = wrapper.find('#task-title').element as HTMLInputElement
    const descInput = wrapper.find('#task-description').element as HTMLTextAreaElement

    expect(titleInput.value).toBe('')
    expect(descInput.value).toBe('')
  })

  it('resets title and description after saving and reopening in create mode on the same date', async () => {
    const wrapper = mount(TaskModal, {
      props: {
        ...baseProps,
        show: true,
        task: null,
        date: '2024-03-20',
      },
    })

    await wrapper.find('#task-title').setValue('Created Task')
    await wrapper.find('#task-description').setValue('Task details')

    await wrapper.find('form').trigger('submit.prevent')
    expect(wrapper.emitted('save')).toBeTruthy()

    // App.vue sets taskModalOpen = false on save
    await wrapper.setProps({ show: false })

    // Reopen on the same date
    await wrapper.setProps({ show: true, task: null, date: '2024-03-20' })

    const titleInput = wrapper.find('#task-title').element as HTMLInputElement
    const descInput = wrapper.find('#task-description').element as HTMLTextAreaElement

    expect(titleInput.value).toBe('')
    expect(descInput.value).toBe('')
  })

  it("preserves the selected task's title, description, project, and date when opened in edit mode", async () => {
    const sampleTask: Task = {
      id: 'task-42',
      projectId: 'p1',
      title: 'Edit Me',
      description: 'Existing Description',
      date: '2024-04-15',
      status: 'active',
      notes: 'Some notes',
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    }

    const wrapper = mount(TaskModal, {
      props: {
        ...baseProps,
        show: false,
        task: null,
        date: '2024-03-20',
      },
    })

    // Open in edit mode
    await wrapper.setProps({
      show: true,
      task: sampleTask,
      date: sampleTask.date,
    })

    const titleInput = wrapper.find('#task-title').element as HTMLInputElement
    const descInput = wrapper.find('#task-description').element as HTMLTextAreaElement
    const projectSelect = wrapper.find('#task-project').element as HTMLSelectElement
    const dateInput = wrapper.find('input[type="date"]').element as HTMLInputElement

    expect(titleInput.value).toBe('Edit Me')
    expect(descInput.value).toBe('Existing Description')
    expect(projectSelect.value).toBe('p1')
    expect(dateInput.value).toBe('2024-04-15')
  })

  it('initializes empty draft when switching from edit mode to create mode on the same date', async () => {
    const sampleTask: Task = {
      id: 'task-42',
      projectId: 'p1',
      title: 'Edit Me',
      description: 'Existing Description',
      date: '2024-03-20',
      status: 'active',
      notes: 'Some notes',
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    }

    const wrapper = mount(TaskModal, {
      props: {
        ...baseProps,
        show: true,
        task: sampleTask,
        date: '2024-03-20',
      },
    })

    expect((wrapper.find('#task-title').element as HTMLInputElement).value).toBe('Edit Me')

    // Close and reopen in create mode
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true, task: null, date: '2024-03-20' })

    expect((wrapper.find('#task-title').element as HTMLInputElement).value).toBe('')
    expect((wrapper.find('#task-description').element as HTMLTextAreaElement).value).toBe('')
  })

  describe('project selection and defaultProjectId (Task 2.4)', () => {
    it('includes a "No project" option with an empty string value', () => {
      const wrapper = mount(TaskModal, { props: baseProps })
      const select = wrapper.find('#task-project')
      const options = select.findAll('option')
      const noProjectOption = options.find(opt => opt.attributes('value') === '')
      expect(noProjectOption).toBeDefined()
      expect(noProjectOption?.text()).toBe('No project')
    })

    it('defaults projectId to defaultProjectId when opened in create mode', () => {
      const wrapper = mount(TaskModal, {
        props: {
          ...baseProps,
          projects: [
            ...baseProjects,
            { id: 'p2', name: 'Other', color: '#fff', createdAt: now, updatedAt: now },
          ],
          defaultProjectId: 'p2',
        },
      })
      const select = wrapper.find('#task-project').element as HTMLSelectElement
      expect(select.value).toBe('p2')
    })

    it('defaults projectId to "" ("No project") when defaultProjectId is "" in create mode', () => {
      const wrapper = mount(TaskModal, {
        props: {
          ...baseProps,
          defaultProjectId: '',
        },
      })
      const select = wrapper.find('#task-project').element as HTMLSelectElement
      expect(select.value).toBe('')
    })

    it('submits projectId as "" when "No project" is selected and saved', async () => {
      const wrapper = mount(TaskModal, {
        props: {
          ...baseProps,
          defaultProjectId: 'p1',
        },
      })
      await wrapper.find('#task-title').setValue('Task without project')
      await wrapper.find('#task-project').setValue('')
      await wrapper.find('form').trigger('submit.prevent')

      expect(wrapper.emitted('save')).toBeTruthy()
      const payload = wrapper.emitted('save')?.[0]?.[0] as { projectId: string } | undefined
      expect(payload?.projectId).toBe('')
    })

    it('preserves existing task projectId in edit mode even if defaultProjectId is provided', async () => {
      const sampleTask: Task = {
        id: 't-edit',
        projectId: 'p1',
        title: 'Edit Me',
        description: '',
        date: '2024-03-20',
        status: 'active',
        notes: '',
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      }
      const wrapper = mount(TaskModal, {
        props: {
          ...baseProps,
          task: sampleTask,
          defaultProjectId: 'p2',
        },
      })
      const select = wrapper.find('#task-project').element as HTMLSelectElement
      expect(select.value).toBe('p1')
    })

    it('preserves empty projectId ("No project") in edit mode even if defaultProjectId is provided', async () => {
      const sampleTaskNoProj: Task = {
        id: 't-no-proj',
        projectId: '',
        title: 'Task with no project',
        description: '',
        date: '2024-03-20',
        status: 'active',
        notes: '',
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
      }
      const wrapper = mount(TaskModal, {
        props: {
          ...baseProps,
          task: sampleTaskNoProj,
          defaultProjectId: 'p1',
        },
      })
      const select = wrapper.find('#task-project').element as HTMLSelectElement
      expect(select.value).toBe('')
    })
  })


  // --------------------------------------------------------------- //
  // Source-level regression coverage for dark-mode form-control   //
  // colors (see `docs/specs/4-implement-dark-theme.md` §6.1).    //
  // --------------------------------------------------------------- //

  describe('dark-mode form-control colors (regression)', () => {
    it('does NOT reference the undefined --text token anywhere in the SFC', () => {
      expect(modalSource).not.toMatch(/var\(--text\)/)
    })

    it('sets an explicit color: var(--text-primary) on form inputs', () => {
      // The rule body is the property list of the combined
      // `.form-group input, .form-group textarea, .form-group select`
      // selector group.
      const rule = /\.form-group\s+input,\s*\.form-group\s+textarea,\s*\.form-group\s+select\s*\{([\s\S]*?)\}/
      const match = modalSource.match(rule)
      expect(match, 'expected the form-group input/textarea/select rule').toBeTruthy()
      if (!match) return
      expect(match[1]).toMatch(/color\s*:\s*var\(--text-primary\)/)
    })

    it('declares color-scheme: light dark on the native date input', () => {
      // The form-group input rule (shared with the date input via
      // the `form-group input` selector) is the carrier for the
      // native date input's color-scheme. Asserting on the same
      // rule body keeps the test close to the real source.
      const rule = /\.form-group\s+input,\s*\.form-group\s+textarea,\s*\.form-group\s+select\s*\{([\s\S]*?)\}/
      const match = modalSource.match(rule)
      expect(match).toBeTruthy()
      if (!match) return
      expect(match[1]).toMatch(/color-scheme\s*:\s*light\s+dark/)
    })
  })

  describe('initialTitle prop (spec 16)', () => {
    it('pre-fills title from initialTitle in create mode', () => {
      const wrapper = mount(TaskModal, {
        props: {
          ...baseProps,
          task: null,
          initialTitle: 'Draft from quick-add',
        },
      })
      expect((wrapper.find('#task-title').element as HTMLInputElement).value).toBe('Draft from quick-add')
    })

    it('ignores initialTitle in edit mode and shows task title', () => {
      const wrapper = mount(TaskModal, {
        props: {
          ...baseProps,
          task: {
            id: 't1',
            projectId: 'p1',
            title: 'Existing task',
            description: '',
            date: '2024-03-20',
            status: 'active',
            notes: '',
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          },
          initialTitle: 'Should be ignored',
        },
      })
      expect((wrapper.find('#task-title').element as HTMLInputElement).value).toBe('Existing task')
    })
  })
})
