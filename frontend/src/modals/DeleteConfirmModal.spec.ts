import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import DeleteConfirmModal from './DeleteConfirmModal.vue'
enableAutoUnmount(afterEach)

describe('DeleteConfirmModal recurrence', () => {
  it('offers one Delete action with an unchecked recurring-only checkbox, resetting on reopening and context changes', async () => {
    const wrapper = mount(DeleteConfirmModal, { props: { show: true, message: 'Routine', recurring: true, contextKey: 'a' } })
    const checked = () => (wrapper.get('input[type="checkbox"]').element as HTMLInputElement).checked
    expect(checked()).toBe(false)
    expect(wrapper.findAll('.btn-danger')).toHaveLength(1)
    await wrapper.get('input').setValue(true)
    await wrapper.get('.btn-danger').trigger('click')
    expect(wrapper.emitted('confirm')?.[0]).toEqual([true])
    await wrapper.setProps({ show: false })
    await wrapper.setProps({ show: true })
    expect(checked()).toBe(false)
    await wrapper.get('input').setValue(true)
    await wrapper.setProps({ contextKey: 'b' })
    expect(checked()).toBe(false)
    await wrapper.setProps({ recurring: false })
    expect(wrapper.find('input').exists()).toBe(false)
  })
})
