import { mount, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, type VNodeChild } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import DragRegion from './DragRegion.vue'
import { effectiveRegion, ownRegion, regionRules, rootElement } from './primitives.testkit'
import IconButton from './IconButton.vue'

// DragRegion (UI-04): "drag works and children stay clickable". The mechanism is the CSS property
// -webkit-app-region, which the operating system acts on and jsdom does not know, so these tests
// read the rules of DragRegion.vue and match their selectors against the DOM (primitives.testkit.ts). The real
// property is read in Chromium by the one-off harness of the task report.

const icon = (): VNodeChild =>
  h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [h('path', { d: 'M18 6 6 18' })])

/** A header the way a view builds it: wordmark, a spacer that grows, and the buttons. */
function header(onClick: () => void = () => undefined): VueWrapper {
  const Header = defineComponent({
    render: () =>
      h(DragRegion, null, {
        default: () => [
          h('span', { id: 'wordmark' }, 'KEYREC'),
          h('span', { id: 'spacer', class: 'grow' }),
          h(IconButton, { id: 'settings', label: 'Settings', onClick }, { default: icon }),
          h(IconButton, { id: 'close', label: 'Close' }, { default: icon }),
        ],
      }),
  })
  return mount(Header, { attachTo: document.body })
}

const byId = (wrapper: VueWrapper, id: string): Element => {
  const element = rootElement(wrapper).querySelector(`#${id}`)
  if (element === null) throw new Error(`no #${id}`)
  return element
}

describe('the header', () => {
  it('is a div that holds what a view puts in it', () => {
    const wrapper = header()

    expect(rootElement(wrapper).tagName).toBe('DIV')
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['kr-drag', 'kr-drag-region']))
    expect(rootElement(wrapper).textContent).toContain('KEYREC')
    expect(rootElement(wrapper).querySelectorAll('button')).toHaveLength(2)
    wrapper.unmount()
  })

  it('declares drag for itself and no-drag for controls, in the stylesheet of DragRegion.vue', () => {
    expect(regionRules.map((rule) => rule.value).sort()).toEqual(['drag', 'no-drag'])
  })

  it('is a drag handle itself', () => {
    const wrapper = header()

    expect(ownRegion(rootElement(wrapper))).toBe('drag')
    wrapper.unmount()
  })
})

describe('children stay clickable', () => {
  it('sets no-drag on the buttons, and on the svg inside them through the button', () => {
    const wrapper = header()

    for (const id of ['settings', 'close']) {
      expect(ownRegion(byId(wrapper, id))).toBe('no-drag')
    }
    for (const svg of rootElement(wrapper).querySelectorAll('svg')) {
      expect(effectiveRegion(svg)).toBe('no-drag')
    }
    wrapper.unmount()
  })

  it('delivers a click to a button in the header', async () => {
    const onClick = vi.fn()
    const wrapper = header(onClick)

    await wrapper.get('#settings').trigger('click')

    expect(onClick).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it.each([
    ['a button', () => h('button', { type: 'button' }, 'Back')],
    ['a link', () => h('a', { href: '#top' }, 'Docs')],
    ['an input', () => h('input', { type: 'search' })],
    ['a select', () => h('select')],
    ['a textarea', () => h('textarea')],
    ['a summary', () => h('summary', 'More')],
    ['a label', () => h('label', 'Name')],
    ['a field that can be edited', () => h('div', { contenteditable: 'true' })],
    ['a custom control in the tab order', () => h('div', { tabindex: 0 })],
    ['role button', () => h('div', { role: 'button' })],
    ['role checkbox', () => h('div', { role: 'checkbox' })],
    ['role combobox', () => h('div', { role: 'combobox' })],
    ['role link', () => h('div', { role: 'link' })],
    ['role menuitem', () => h('div', { role: 'menuitem' })],
    ['role menuitemcheckbox', () => h('div', { role: 'menuitemcheckbox' })],
    ['role menuitemradio', () => h('div', { role: 'menuitemradio' })],
    ['role option', () => h('div', { role: 'option' })],
    ['role radio', () => h('div', { role: 'radio' })],
    ['role slider (the Knob)', () => h('div', { role: 'slider' })],
    ['role spinbutton', () => h('div', { role: 'spinbutton' })],
    ['role switch (the PinSwitch)', () => h('div', { role: 'switch' })],
    ['role tab', () => h('div', { role: 'tab' })],
    ['role textbox', () => h('div', { role: 'textbox' })],
    ['a control that says so with data-no-drag', () => h('div', { 'data-no-drag': '' })],
  ])('sets no-drag on %s', (_name, control) => {
    const Header = defineComponent({
      render: () =>
        h(DragRegion, null, {
          default: () => [h('div', { class: 'wrapper' }, [control()])],
        }),
    })
    const wrapper = mount(Header)
    const element = rootElement(wrapper).querySelector('.wrapper')?.firstElementChild
    if (element === null || element === undefined) throw new Error('no control')

    expect(ownRegion(element)).toBe('no-drag')
    wrapper.unmount()
  })

  it('reaches a control nested inside a child component, at any depth', () => {
    const Deep = defineComponent({
      render: () => h('div', [h('div', [h('span', [h('button', { type: 'button' }, 'Go')])])]),
    })
    const Header = defineComponent({
      render: () => h(DragRegion, null, { default: () => [h('div', { class: 'row' }, [h(Deep)])] }),
    })
    const wrapper = mount(Header)

    const button = rootElement(wrapper).querySelector('button')
    expect(ownRegion(button as Element)).toBe('no-drag')
    expect(effectiveRegion(rootElement(wrapper).querySelector('span'))).toBe('drag')
    wrapper.unmount()
  })

  it('leaves an IconButton alone that is not inside a drag region', () => {
    const { wrapper } = mountWithApp(IconButton, { props: { label: 'Close' } })

    expect(ownRegion(rootElement(wrapper))).toBe('none')
    expect(effectiveRegion(rootElement(wrapper))).toBe('none')
  })
})

describe('the empty space stays a handle', () => {
  it('leaves the wordmark, the spacer and decoration draggable', () => {
    const wrapper = header()

    expect(effectiveRegion(byId(wrapper, 'wordmark'))).toBe('drag')
    expect(effectiveRegion(byId(wrapper, 'spacer'))).toBe('drag')
    wrapper.unmount()
  })

  it.each([
    ['a link without an address', () => h('a', 'not a link')],
    [
      'an element that only takes focus from script (tabindex -1)',
      () => h('div', { tabindex: -1 }),
    ],
    ['an element that cannot be edited', () => h('div', { contenteditable: 'false' })],
    ['the timer', () => h('span', { role: 'timer' }, '00:12:47')],
    ['the meter', () => h('span', { role: 'meter' })],
    ['a progress bar', () => h('div', { role: 'progressbar' })],
  ])('leaves %s draggable', (_name, content) => {
    const Header = defineComponent({
      render: () =>
        h(DragRegion, null, { default: () => [h('div', { class: 'wrapper' }, [content()])] }),
    })
    const wrapper = mount(Header)
    const element = rootElement(wrapper).querySelector('.wrapper')?.firstElementChild
    if (element === null || element === undefined) throw new Error('no content')

    expect(ownRegion(element)).toBe('none')
    expect(effectiveRegion(element)).toBe('drag')
    wrapper.unmount()
  })
})
