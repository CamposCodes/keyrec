import { describe, expect, it } from 'vitest'
import { h } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import IconButton from './IconButton.vue'
import { effectiveRegion, ownRegion, rootElement } from './primitives.testkit'
import Surface from './Surface.vue'

// Surface (UI-04). What the CSS paints is pinned in styles.test.ts; here it is the classes that
// select it, the slot, and the drag behaviour of the pill.

const slots = {
  default: () => [
    h('span', { id: 'timer', role: 'timer' }, '00:12:47'),
    h(IconButton, { id: 'more', label: 'More' }),
  ],
}

describe('the forms and the materials', () => {
  it('is the panel on the CSS material by default', () => {
    const { wrapper } = mountWithApp(Surface)

    expect(rootElement(wrapper).tagName).toBe('DIV')
    expect(wrapper.classes()).toEqual(
      expect.arrayContaining(['kr-surface', 'kr-surface--panel', 'kr-surface--css']),
    )
    expect(wrapper.classes()).not.toContain('kr-drag')
  })

  it('is the pill with form="pill"', () => {
    const { wrapper } = mountWithApp(Surface, { props: { form: 'pill' } })

    expect(wrapper.classes()).toContain('kr-surface--pill')
    expect(wrapper.classes()).not.toContain('kr-surface--panel')
  })

  it.each(['css', 'native', 'solid'] as const)('has the %s material', (material) => {
    const { wrapper } = mountWithApp(Surface, { props: { material } })

    expect(wrapper.classes()).toContain(`kr-surface--${material}`)
  })

  it('follows a change of form and material', async () => {
    const { wrapper } = mountWithApp(Surface)

    await wrapper.setProps({ form: 'pill', material: 'solid' })

    expect(wrapper.classes()).toEqual(
      expect.arrayContaining(['kr-surface--pill', 'kr-surface--solid', 'kr-drag']),
    )
    expect(wrapper.classes()).not.toContain('kr-surface--panel')
    expect(wrapper.classes()).not.toContain('kr-surface--css')
  })

  it('holds what a view puts in it, and lets attributes and classes through', () => {
    const { wrapper } = mountWithApp(Surface, {
      attrs: { 'data-testid': 'popup', class: 'idle' },
      slots,
    })

    expect(wrapper.attributes('data-testid')).toBe('popup')
    expect(wrapper.classes()).toContain('idle')
    expect(wrapper.find('#timer').text()).toBe('00:12:47')
    expect(wrapper.find('button').exists()).toBe(true)
  })
})

describe('the pill is a drag handle, the panel is not', () => {
  it('lets the whole pill move the window, and keeps its buttons clickable', () => {
    const { wrapper } = mountWithApp(Surface, { props: { form: 'pill' }, slots })

    expect(ownRegion(rootElement(wrapper))).toBe('drag')
    expect(effectiveRegion(wrapper.find('#timer').element)).toBe('drag')
    expect(ownRegion(wrapper.get('#more').element)).toBe('no-drag')
  })

  it('does not make a panel a drag handle: that is the job of its header', () => {
    const { wrapper } = mountWithApp(Surface, { props: { form: 'panel' }, slots })

    expect(ownRegion(rootElement(wrapper))).toBe('none')
    expect(effectiveRegion(wrapper.find('#timer').element)).toBe('none')
  })

  it('stops being a handle when it turns into a panel', async () => {
    const { wrapper } = mountWithApp(Surface, { props: { form: 'pill' }, slots })
    expect(ownRegion(rootElement(wrapper))).toBe('drag')

    await wrapper.setProps({ form: 'panel' })

    expect(ownRegion(rootElement(wrapper))).toBe('none')
  })
})
