/**
 * Tests for the `Sidebar` component.
 *
 * Verifies that Sidebar renders ProjectList and wires events appropriately,
 * specifically forwarding project edit requests to the parent.
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import Sidebar from './Sidebar.vue'
import type { Calendar, Language, Project, Property, Task, Theme, WeekStartDay } from '../../types/index.js'

const now = Date.now()

const testProjects: Project[] = [
  { id: 'p1', name: 'Alpha', color: '#E74C3C', createdAt: now, updatedAt: now },
  { id: 'p2', name: 'Beta', color: '#3498DB', createdAt: now, updatedAt: now },
]

const testProperties: Property[] = [
  { id: 'prop-1', name: 'Reading', unit: 'pages', createdAt: now, updatedAt: now },
  { id: 'prop-2', name: 'Meditation', unit: 'mins', createdAt: now, updatedAt: now },
]

const testTasks: Task[] = [
  {
    id: 't1',
    projectId: 'p1',
    title: 'Task 1',
    description: '',
    date: '2024-01-01',
    status: 'active',
    notes: '',
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
  },
]

const defaultProps = {
  projects: testProjects,
  properties: testProperties,
  tasks: testTasks,
  selectedProject: 'all',
  weeklyPropertySums: [],
  theme: 'system' as Theme,
  weekStart: 1 as WeekStartDay,
  calendar: 'gregorian' as Calendar,
  language: 'en' as Language,
  collapsed: false,
}

describe('Sidebar', () => {
  it('uses authoritative global non-cancelled counts instead of cached tasks and hides unavailable counts', async () => {
    const wrapper = mount(Sidebar, { props: defaultProps })
    await wrapper.setProps({ projectActiveTaskCounts: { p1: 30, p2: 2 }, totalActiveTaskCount: 34 })
    expect(wrapper.findAll('.project-count').map(item => item.text())).toEqual(['34', '30', '2'])
    await wrapper.setProps({ projectActiveTaskCounts: null, totalActiveTaskCount: null })
    expect(wrapper.find('.project-count').exists()).toBe(false)
  })

  it('forwards language changes from settings', async () => {
    const wrapper = mount(Sidebar, { props: defaultProps })
    const languageSelect = wrapper.find('select[aria-label="Language"]')
    Object.defineProperty(languageSelect.element, 'value', { value: 'fa', configurable: true })
    await languageSelect.trigger('change')

    expect(wrapper.emitted('change-language')?.[0]).toEqual(['fa'])
  })

  it('renders projects and forwards edit event as edit-project', async () => {
    const wrapper = mount(Sidebar, { props: defaultProps })
    const editButtons = wrapper.findAll('.project-edit-btn')
    expect(editButtons.length).toBeGreaterThan(0)

    await editButtons[0].trigger('click')

    expect(wrapper.emitted('edit-project')).toBeTruthy()
    expect(wrapper.emitted('edit-project')?.[0]).toEqual([testProjects[0]])
  })

  it('forwards select-project when a project item is clicked', async () => {
    const wrapper = mount(Sidebar, { props: defaultProps })
    const items = wrapper.findAll('.project-item')
    // Item 0 is "All Tasks", item 1 is "Alpha"
    await items[1].trigger('click')

    expect(wrapper.emitted('select-project')).toBeTruthy()
    expect(wrapper.emitted('select-project')?.[0]).toEqual(['p1'])
  })

  it('forwards add-project when Add Project is clicked', async () => {
    const wrapper = mount(Sidebar, { props: defaultProps })
    const addProjectBtn = wrapper.find('.project-list + .add-btn')
    await addProjectBtn.trigger('click')

    expect(wrapper.emitted('add-project')).toBeTruthy()
  })

  it('renders properties and forwards edit event as edit-property', async () => {
    const wrapper = mount(Sidebar, { props: defaultProps })
    const editButtons = wrapper.findAll('.property-edit-btn')
    expect(editButtons.length).toBeGreaterThan(0)

    await editButtons[0].trigger('click')

    expect(wrapper.emitted('edit-property')).toBeTruthy()
    expect(wrapper.emitted('edit-property')?.[0]).toEqual([testProperties[0]])
  })

  it('forwards add-property when Add Property is clicked', async () => {
    const wrapper = mount(Sidebar, { props: defaultProps })
    const addPropertyBtn = wrapper.find('.property-list + .add-btn')
    await addPropertyBtn.trigger('click')

    expect(wrapper.emitted('add-property')).toBeTruthy()
  })

  it('keeps Custom Properties section and Add Property button visible when properties is empty', () => {
    const wrapper = mount(Sidebar, {
      props: {
        ...defaultProps,
        properties: [],
      },
    })

    expect(wrapper.text()).toContain('Custom Properties')
    const emptyMsg = wrapper.find('.property-empty')
    expect(emptyMsg.exists()).toBe(true)
    expect(emptyMsg.text()).toBe('No trackers yet.')

    const addPropertyBtn = wrapper.findAll('button').find(btn => btn.text().includes('Add Property'))
    expect(addPropertyBtn).toBeDefined()
    expect(addPropertyBtn!.exists()).toBe(true)
  })

  it('forwards add-property when Add Property button is clicked in empty state', async () => {
    const wrapper = mount(Sidebar, {
      props: {
        ...defaultProps,
        properties: [],
      },
    })

    const addPropertyBtn = wrapper.findAll('button').find(btn => btn.text().includes('Add Property'))
    expect(addPropertyBtn).toBeDefined()
    await addPropertyBtn!.trigger('click')

    expect(wrapper.emitted('add-property')).toBeTruthy()
  })
})
