import { describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import Keycap from './Keycap.vue'
import { KEYCAP_SIZES, KEYCAP_VARIANTS } from './types.ts'

// UI-03. jsdom draws nothing (it loads no component CSS), so these tests pin what the component
// decides: the classes the stylesheet keys on, the ARIA a screen reader hears, the LED, the keyboard
// and the listeners. What the stylesheet does with them (the press travel, the sprites, the
// forced-colors cap) is measured in a real browser by tests/visual/keycap/keycap.spec.ts.

type Wrapper = ReturnType<typeof mountWithApp>['wrapper']

function legend(wrapper: Wrapper): string {
  return wrapper.get('.keycap__legend').text()
}

// `element` of a VueWrapper is typed `any`.
function tagOf(wrapper: Wrapper): string {
  return (wrapper.element as Element).tagName
}

describe('Keycap: markup', () => {
  it('is a native button of type button with the legend inside the cap', () => {
    const { wrapper } = mountWithApp(Keycap, { slots: { default: 'rec' } })

    expect(tagOf(wrapper)).toBe('BUTTON')
    expect(wrapper.attributes('type')).toBe('button')
    expect(legend(wrapper)).toBe('rec')
    expect(wrapper.get('.keycap__cap').element.parentElement).toBe(wrapper.element)
    expect(wrapper.classes()).toEqual(
      expect.arrayContaining(['keycap', 'keycap--md', 'keycap--neutral']),
    )
  })

  it('lets a form control be a submit button', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { type: 'submit' } })

    expect(wrapper.attributes('type')).toBe('submit')
  })

  it('renders an icon in the legend next to the text', () => {
    const { wrapper } = mountWithApp(Keycap, {
      slots: { default: () => [h('svg', { class: 'icon' }), 'copy'] },
    })

    expect(wrapper.get('.keycap__legend').find('.icon').exists()).toBe(true)
    expect(legend(wrapper)).toBe('copy')
  })

  it('passes aria-label, data attributes, classes and role to the button', () => {
    const { wrapper } = mountWithApp(Keycap, {
      attrs: {
        'aria-label': 'Start recording',
        'data-testid': 'rec',
        class: 'mine',
        role: 'menuitem',
      },
    })

    expect(wrapper.attributes('aria-label')).toBe('Start recording')
    expect(wrapper.attributes('data-testid')).toBe('rec')
    expect(wrapper.attributes('role')).toBe('menuitem')
    expect(wrapper.classes()).toContain('mine')
    expect(wrapper.classes()).toContain('keycap')
  })

  it('carries no static style attribute (the CSP drops it)', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { active: true, lit: true } })

    expect(wrapper.html()).not.toContain('style=')
  })
})

describe('Keycap: variants and sizes (DESIGN_SPEC 3.1)', () => {
  it.each(KEYCAP_VARIANTS)('draws the %s variant', (variant) => {
    const { wrapper } = mountWithApp(Keycap, { props: { variant } })

    expect(wrapper.classes()).toContain(`keycap--${variant}`)
    // Exactly one variant class.
    const variants = wrapper
      .classes()
      .filter((name) => KEYCAP_VARIANTS.some((v) => name === `keycap--${v}`))
    expect(variants).toEqual([`keycap--${variant}`])
  })

  it.each(['sm', 'md', 'lg'] as const)('gives the %s cap its height class', (size) => {
    const { wrapper } = mountWithApp(Keycap, { props: { size } })

    expect(wrapper.classes()).toContain(`keycap--${size}`)
    expect(wrapper.classes()).not.toContain('keycap--wide')
  })

  it('treats size wide as the 40px cap with a content width', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { size: 'wide' } })

    expect(wrapper.classes()).toEqual(expect.arrayContaining(['keycap--md', 'keycap--wide']))
    expect(wrapper.classes()).not.toContain('keycap--sm')
  })

  it('lets sm and lg be wide too (the [GET] cap of a model row)', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { size: 'sm', wide: true } })

    expect(wrapper.classes()).toEqual(expect.arrayContaining(['keycap--sm', 'keycap--wide']))
  })

  it('shrinks only the sm cap to the 30px of the recording pill', () => {
    const sm = mountWithApp(Keycap, { props: { size: 'sm', compact: true } })
    const lg = mountWithApp(Keycap, { props: { size: 'lg', compact: true } })

    expect(sm.wrapper.classes()).toContain('keycap--compact')
    expect(lg.wrapper.classes()).not.toContain('keycap--compact')
  })

  it('has the 36px act cap of DESIGN_SPEC 3.1 (v1.6)', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { size: 'act' } })

    expect(wrapper.classes()).toContain('keycap--act')
    expect(wrapper.classes()).not.toContain('keycap--wide')
  })

  it('knows every size of the spec', () => {
    expect(KEYCAP_SIZES).toEqual(['sm', 'act', 'md', 'lg', 'wide'])
    expect(KEYCAP_VARIANTS).toEqual([
      'neutral',
      'red-rec',
      'blue-glass',
      'orange',
      'green',
      'amber',
      'green-glass',
    ])
  })

  it('draws the OK cap (green-glass, 2026-12-08) as a state: decorative, the sm wide size of GET', () => {
    const { wrapper } = mountWithApp(Keycap, {
      props: { variant: 'green-glass', size: 'sm', wide: true, decorative: true },
      slots: { default: 'OK' },
    })

    expect(tagOf(wrapper)).toBe('SPAN')
    expect(wrapper.attributes('aria-hidden')).toBe('true')
    expect(wrapper.attributes('tabindex')).toBeUndefined()
    expect(wrapper.classes()).toEqual(
      expect.arrayContaining([
        'keycap--green-glass',
        'keycap--sm',
        'keycap--wide',
        'keycap--static',
      ]),
    )
    expect(wrapper.text()).toBe('OK')
  })
})

describe('Keycap: latched state and ARIA', () => {
  it('is a plain button, with no aria-pressed, until active is set', () => {
    const { wrapper } = mountWithApp(Keycap)

    expect(wrapper.attributes('aria-pressed')).toBeUndefined()
    expect(wrapper.classes()).not.toContain('keycap--active')
  })

  it('is a toggle that is off when active is false', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { active: false } })

    expect(wrapper.attributes('aria-pressed')).toBe('false')
    expect(wrapper.classes()).not.toContain('keycap--active')
    expect(wrapper.find('.keycap__led').exists()).toBe(false)
  })

  it('is latched, pressed and lit with its green LED when active is true', async () => {
    const { wrapper } = mountWithApp(Keycap, { props: { active: true } })

    expect(wrapper.attributes('aria-pressed')).toBe('true')
    expect(wrapper.classes()).toContain('keycap--active')
    expect(wrapper.get('.keycap__led').attributes('aria-hidden')).toBe('true')

    await wrapper.setProps({ active: false })

    expect(wrapper.attributes('aria-pressed')).toBe('false')
    expect(wrapper.find('.keycap__led').exists()).toBe(false)
  })

  it('says aria-checked, not aria-pressed, on a radio', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { active: true }, attrs: { role: 'radio' } })

    expect(wrapper.attributes('aria-checked')).toBe('true')
    expect(wrapper.attributes('aria-pressed')).toBeUndefined()
  })

  it('says aria-selected on a tab', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { active: false }, attrs: { role: 'tab' } })

    expect(wrapper.attributes('aria-selected')).toBe('false')
    expect(wrapper.attributes('aria-pressed')).toBeUndefined()
  })

  it('keeps aria-pressed for any other role', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { active: true }, attrs: { role: 'button' } })

    expect(wrapper.attributes('aria-pressed')).toBe('true')
  })
})

describe('Keycap: LED (DESIGN_SPEC 2.7, 3.1)', () => {
  it('shows no LED on a plain cap', () => {
    const { wrapper } = mountWithApp(Keycap)

    expect(wrapper.find('.keycap__led').exists()).toBe(false)
  })

  it('can be told to show it, as on the C of the Wordmark', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { variant: 'red-rec', led: true } })

    expect(wrapper.find('.keycap__led').exists()).toBe(true)
  })

  it('can be told to hide the LED of a latched cap', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { active: true, led: false } })

    expect(wrapper.find('.keycap__led').exists()).toBe(false)
  })

  it('gives a latched red-rec cap no LED: its light is the whole cap', () => {
    const { wrapper } = mountWithApp(Keycap, { props: { variant: 'red-rec', active: true } })

    expect(wrapper.find('.keycap__led').exists()).toBe(false)
  })
})

describe('Keycap: the recording light', () => {
  it('lights only the red-rec cap', () => {
    const red = mountWithApp(Keycap, { props: { variant: 'red-rec', lit: true } })
    const neutral = mountWithApp(Keycap, { props: { variant: 'neutral', lit: true } })

    expect(red.wrapper.classes()).toContain('keycap--lit')
    expect(neutral.wrapper.classes()).not.toContain('keycap--lit')
  })

  it('puts the light out when lit goes false (pause)', async () => {
    const { wrapper } = mountWithApp(Keycap, { props: { variant: 'red-rec', lit: true } })

    await wrapper.setProps({ lit: false })

    expect(wrapper.classes()).not.toContain('keycap--lit')
  })
})

describe('Keycap: press feedback', () => {
  it('draws the press when pressed is set, without a pointer', async () => {
    const { wrapper } = mountWithApp(Keycap)

    await wrapper.setProps({ pressed: true })

    expect(wrapper.classes()).toContain('keycap--pressed')
    // The press is a look. It says nothing to a screen reader.
    expect(wrapper.attributes('aria-pressed')).toBeUndefined()
  })

  it.each([' ', 'Enter'])('shows the press while %j is held, and lets go on keyup', async (key) => {
    const { wrapper } = mountWithApp(Keycap)

    await wrapper.trigger('keydown', { key })
    expect(wrapper.classes()).toContain('keycap--pressed')

    await wrapper.trigger('keyup', { key })
    expect(wrapper.classes()).not.toContain('keycap--pressed')
  })

  it('ignores other keys', async () => {
    const { wrapper } = mountWithApp(Keycap)

    await wrapper.trigger('keydown', { key: 'a' })
    expect(wrapper.classes()).not.toContain('keycap--pressed')

    await wrapper.trigger('keydown', { key: ' ' })
    await wrapper.trigger('keyup', { key: 'Tab' })
    expect(wrapper.classes()).toContain('keycap--pressed')
  })

  it('lets go when the focus leaves with the key still down', async () => {
    const { wrapper } = mountWithApp(Keycap)

    await wrapper.trigger('keydown', { key: ' ' })
    await wrapper.trigger('blur')

    expect(wrapper.classes()).not.toContain('keycap--pressed')
  })

  it('keeps the listeners of the parent working next to its own', async () => {
    const onKeydown = vi.fn()
    const { wrapper } = mountWithApp(Keycap, { attrs: { onKeydown } })

    await wrapper.trigger('keydown', { key: 'Enter' })

    expect(onKeydown).toHaveBeenCalledTimes(1)
    expect(wrapper.classes()).toContain('keycap--pressed')
  })
})

describe('Keycap: click and disabled', () => {
  it('hands the click to the parent', async () => {
    const onClick = vi.fn()
    const { wrapper } = mountWithApp(Keycap, { attrs: { onClick } })

    await wrapper.trigger('click')

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('is disabled natively: no click, out of the tab order', async () => {
    const onClick = vi.fn()
    const { wrapper } = mountWithApp(Keycap, { props: { disabled: true }, attrs: { onClick } })

    expect(wrapper.attributes('disabled')).toBeDefined()
    await wrapper.trigger('click')

    expect(onClick).not.toHaveBeenCalled()
  })

  it('has no disabled attribute while enabled', () => {
    const { wrapper } = mountWithApp(Keycap)

    expect(wrapper.attributes('disabled')).toBeUndefined()
  })
})

describe('Keycap: decorative', () => {
  it('is a hidden span that cannot be reached, clicked or announced', () => {
    const { wrapper } = mountWithApp(Keycap, {
      props: { decorative: true, disabled: true, active: true },
      slots: { default: 'K' },
    })

    expect(tagOf(wrapper)).toBe('SPAN')
    expect(wrapper.attributes('aria-hidden')).toBe('true')
    expect(wrapper.attributes('type')).toBeUndefined()
    expect(wrapper.attributes('disabled')).toBeUndefined()
    expect(wrapper.attributes('aria-pressed')).toBeUndefined()
    expect(wrapper.attributes('tabindex')).toBeUndefined()
    expect(wrapper.classes()).toContain('keycap--static')
    expect(legend(wrapper)).toBe('K')
  })

  it('is not hidden from assistive technology when it is a real button', () => {
    const { wrapper } = mountWithApp(Keycap)

    expect(wrapper.attributes('aria-hidden')).toBeUndefined()
    expect(wrapper.classes()).not.toContain('keycap--static')
  })
})
