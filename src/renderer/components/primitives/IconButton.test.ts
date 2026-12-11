import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import IconButton from './IconButton.vue'
import { rootElement } from './primitives.testkit'

// IconButton (UI-04). The 28x28 box, the hover and the press are CSS (styles.test.ts).

const glyph = [
  h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [h('path', { d: 'M18 6 6 18' })]),
]

describe('IconButton', () => {
  it('is a <button type="button"> named by its label, with the glyph in it', () => {
    const { wrapper } = mountWithApp(IconButton, {
      props: { label: 'Settings' },
      slots: { default: () => glyph },
    })

    expect(rootElement(wrapper).tagName).toBe('BUTTON')
    expect(wrapper.attributes('type')).toBe('button')
    expect(wrapper.attributes('aria-label')).toBe('Settings')
    expect(wrapper.classes()).toContain('kr-icon-button')
    expect(wrapper.find('svg').exists()).toBe(true)
    expect(wrapper.text()).toBe('')
  })

  it('is a plain command with no aria-pressed unless it is given the toggle form', () => {
    const { wrapper } = mountWithApp(IconButton, { props: { label: 'Settings' } })
    expect(wrapper.attributes('aria-pressed')).toBeUndefined()
    expect(wrapper.classes()).not.toContain('kr-icon-button--toggle')
  })

  it('has a toggle form whose state is in aria-pressed, never in its label (3.9)', async () => {
    const { wrapper } = mountWithApp(IconButton, {
      props: { label: 'Mute microphone', pressed: false },
    })
    expect(wrapper.attributes('aria-pressed')).toBe('false')
    expect(wrapper.classes()).toContain('kr-icon-button--toggle')

    await wrapper.setProps({ pressed: true })
    expect(wrapper.attributes('aria-pressed')).toBe('true')
    expect(wrapper.attributes('aria-label')).toBe('Mute microphone')
  })

  it('follows a change of its label', async () => {
    const { wrapper } = mountWithApp(IconButton, { props: { label: 'Settings' } })

    await wrapper.setProps({ label: 'Ajustes' })

    expect(wrapper.attributes('aria-label')).toBe('Ajustes')
  })

  it('passes a click on to its owner', async () => {
    const onClick = vi.fn()
    const { wrapper } = mountWithApp(IconButton, { props: { label: 'Close' }, attrs: { onClick } })

    await wrapper.trigger('click')

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('does not click when it is disabled', async () => {
    const onClick = vi.fn()
    const { wrapper } = mountWithApp(IconButton, {
      props: { label: 'Close' },
      attrs: { onClick, disabled: true },
    })

    await wrapper.trigger('click')

    expect(wrapper.attributes('disabled')).toBeDefined()
    expect(onClick).not.toHaveBeenCalled()
  })

  it('lets the attributes of a menu trigger and a toggle through', () => {
    const { wrapper } = mountWithApp(IconButton, {
      props: { label: 'More' },
      attrs: {
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'aria-pressed': 'true',
        'data-testid': 'pill-more',
      },
    })

    expect(wrapper.attributes('aria-haspopup')).toBe('menu')
    expect(wrapper.attributes('aria-expanded')).toBe('false')
    expect(wrapper.attributes('aria-pressed')).toBe('true')
    expect(wrapper.attributes('data-testid')).toBe('pill-more')
  })

  it('does not submit a form it sits in', async () => {
    const onSubmit = vi.fn((event: Event) => {
      event.preventDefault()
    })
    const Form = defineComponent({
      render: () => h('form', { onSubmit }, [h(IconButton, { label: 'Clear' })]),
    })
    const wrapper = mount(Form, { attachTo: document.body })

    await wrapper.get('button').trigger('click')

    expect(onSubmit).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('can be focused, which is how the keyboard reaches it', () => {
    const { wrapper } = mountWithApp(IconButton, {
      props: { label: 'Close' },
      attachTo: document.body,
    })

    rootElement(wrapper).focus()

    expect(document.activeElement).toBe(rootElement(wrapper))
    wrapper.unmount()
  })
})
