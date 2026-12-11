import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mountWithApp, type Locale } from '../../../../tests/component/helpers/mountWithApp'
import { disposeTheme } from '../../composables/useTheme'
import { installPointerCapture, stubTokens, type PointerCaptureStub } from './hardware.testkit'
import PinSwitch from './PinSwitch.vue'
import { PIN_SIZES, type PinSize } from './types.ts'

// UI-03b, the side lever (V3, 2026-12-06). jsdom draws nothing (it loads no component CSS), so
// these tests pin what the component decides: the ARIA, the state at every step of a press, a drag
// and a key, when a change jumps (the still class) and when it springs, where the script holds the
// arm while the pointer does, and who owns the state. What the stylesheet does with it (the sprites
// of the theme, the box, the spring, the light) is measured in a real browser by
// tests/visual/hardware/hardware.spec.ts.

let capture: PointerCaptureStub

beforeEach(() => {
  vi.useFakeTimers()
  capture = installPointerCapture()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  capture.restore()
  // useTheme is shared: a test that changed the media must not leak it into the next one.
  disposeTheme()
})

interface PinOptions {
  on?: boolean
  size?: PinSize
  disabled?: boolean
  led?: boolean
  reducedMotion?: boolean
  locale?: Locale
  /** The parent keeps its value whatever the switch says: a change that it refuses. */
  refuse?: boolean
  attrs?: Record<string, unknown>
}

/** Mounts the switch the way a view does: a parent that owns the value with v-model. */
function mountPin(options: PinOptions = {}) {
  const on = ref(options.on ?? false)
  const updates: boolean[] = []
  const Host = defineComponent({
    setup: () => () =>
      h(PinSwitch, {
        modelValue: on.value,
        'onUpdate:modelValue': (value: boolean) => {
          updates.push(value)
          if (options.refuse !== true) on.value = value
        },
        label: 'Microphone',
        size: options.size,
        disabled: options.disabled,
        led: options.led,
        ...options.attrs,
      }),
  })
  const app = mountWithApp(Host, { reducedMotion: options.reducedMotion, locale: options.locale })
  const button = app.wrapper.get('button')
  const arm = button.get('.pin-switch__arm')
  const checked = (): string | undefined => button.attributes('aria-checked')
  const still = (): boolean => button.classes().includes('pin-switch--still')
  /** The angle the script holds the arm at, or null when the stylesheet has it. */
  const held = (): number | null => {
    const match = /rotate\((-?[\d.]+)deg\)/.exec(arm.attributes('style') ?? '')
    return match === null ? null : Number(match[1])
  }
  return { ...app, on, updates, button, arm, checked, still, held }
}

/** Lets the browser draw `count` frames, and the DOM catch up. */
async function frames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) vi.advanceTimersToNextFrame()
  await nextTick()
}

const press = { pointerId: 1, button: 0 }

describe('PinSwitch: markup and ARIA (DESIGN_SPEC 3.5)', () => {
  it('is a native button with the switch role, named by its label', () => {
    const { wrapper, button } = mountPin()

    // `element` of a VueWrapper is typed `any`.
    expect((wrapper.element as Element).tagName).toBe('BUTTON')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('role')).toBe('switch')
    expect(button.attributes('aria-label')).toBe('Microphone')
    expect(button.attributes('aria-checked')).toBe('false')
    expect(button.classes()).toEqual(expect.arrayContaining(['pin-switch', 'pin-switch--sm']))
  })

  it('draws the lever from three hidden layers: the arm in its swing, the base, the lit base', () => {
    const { button } = mountPin()
    const art = button.get('.pin-switch__art')

    // The picture says nothing: the side of the lever is the state, and aria-checked says it.
    expect(art.attributes('aria-hidden')).toBe('true')
    expect(art.findAll(':scope > span').map((layer) => layer.classes()[0])).toEqual([
      'pin-switch__swing',
      'pin-switch__base',
      'pin-switch__light',
    ])
    expect(art.find('.pin-switch__swing > .pin-switch__arm').exists()).toBe(true)
  })

  it.each(PIN_SIZES)('draws the %s size', (size) => {
    const { button } = mountPin({ size })

    expect(button.classes()).toContain(`pin-switch--${size}`)
    expect(button.classes().filter((name) => /^pin-switch--(?:sm|md)$/.test(name))).toHaveLength(1)
  })

  it('says on and off with aria-checked', async () => {
    const { button, checked, on } = mountPin({ on: true })

    expect(checked()).toBe('true')

    on.value = false
    await nextTick()

    expect(checked()).toBe('false')
    expect(button.attributes('aria-label')).toBe('Microphone')
  })

  it('carries its light by default, and leaves it out with led false', () => {
    expect(mountPin().button.classes()).not.toContain('pin-switch--no-led')
    expect(mountPin({ led: false }).button.classes()).toContain('pin-switch--no-led')
  })

  it('has no text of its own: the markup is the same in every language of the app', () => {
    const english = mountPin({ locale: 'en' }).wrapper.html()
    const portuguese = mountPin({ locale: 'pt-BR' }).wrapper.html()

    expect(portuguese).toBe(english)
    expect(mountPin().wrapper.text()).toBe('')
  })

  it('names the switch in the language of the caller: the label is not ours to translate', () => {
    const { button } = mountPin({ attrs: { label: 'Microfone' } })

    expect(button.attributes('aria-label')).toBe('Microfone')
  })

  it('passes class, data attributes, description and listeners to the button', async () => {
    const onClick = vi.fn()
    const { button } = mountPin({
      attrs: {
        class: 'mine',
        'data-testid': 'mic',
        'aria-describedby': 'hint',
        onClick,
      },
    })

    expect(button.classes()).toContain('mine')
    expect(button.classes()).toContain('pin-switch')
    expect(button.attributes('data-testid')).toBe('mic')
    expect(button.attributes('aria-describedby')).toBe('hint')

    await button.trigger('click', { detail: 1 })

    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('leaves no style attribute behind: at rest the stylesheet draws it all', async () => {
    const { wrapper, button } = mountPin()
    expect(wrapper.html()).not.toContain('style=')

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 40, clientY: 0 })
    await button.trigger('pointerup', { pointerId: 1, clientX: 40, clientY: 0 })
    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointerup', { pointerId: 1, clientX: 0, clientY: 0 })

    expect(wrapper.html()).not.toContain('style=')
  })
})

describe('PinSwitch: a click springs, a key jumps (DESIGN_SPEC 3.5)', () => {
  it('flips at once on a click, and lets the stylesheet spring the arm and fade the light', async () => {
    const { button, checked, still, updates } = mountPin()

    await button.trigger('click', { detail: 1 })

    expect(checked()).toBe('true')
    expect(updates).toEqual([true])
    expect(still()).toBe(false)

    await button.trigger('click', { detail: 1 })
    expect(checked()).toBe('false')
    expect(updates).toEqual([true, false])
    expect(still()).toBe(false)
  })

  it('jumps under reduced motion: the still class is always on', async () => {
    const { button, checked, still } = mountPin({ reducedMotion: true })

    expect(still()).toBe(true)
    await button.trigger('click', { detail: 1 })

    expect(checked()).toBe('true')
    expect(still()).toBe(true)
    await frames(3)
    expect(still()).toBe(true)
  })

  it('flips at once, with no motion, for a click that has no pointer behind it', async () => {
    // Space and Enter on a native button, a screen reader pressing the switch, a script.
    const { button, checked, still, updates } = mountPin()

    await button.trigger('click', { detail: 0 })

    expect(checked()).toBe('true')
    expect(updates).toEqual([true])
    // The class goes on with the new state, and comes off once the browser has drawn it.
    expect(still()).toBe(true)
    await frames(1)
    expect(still()).toBe(true)
    await frames(1)
    expect(still()).toBe(false)

    await button.trigger('click', { detail: 0 })
    expect(checked()).toBe('false')
    expect(still()).toBe(true)
  })

  it('does not catch the keys itself: the native button does', async () => {
    const { button, checked } = mountPin()

    await button.trigger('keydown', { key: ' ' })
    await button.trigger('keydown', { key: 'Enter' })

    expect(checked()).toBe('false')
  })
})

describe('PinSwitch: the press and the drag (DESIGN_SPEC 3.5)', () => {
  // The middle of the knurl is 0.4029 of the 40px sprite from the pivot: 1px turns the arm by
  // 1 rad / 16.1px, about 3.56 degrees.
  const degreesPerPx = 180 / Math.PI / (0.4029 * 40)

  it('gives 4° toward the other side when pressed, and toggles on a release over it', async () => {
    const { button, checked, held, updates } = mountPin()

    // jsdom has no layout: the box is a point at 0,0, and a release within 10px of it is over it.
    await button.trigger('pointerdown', { ...press, clientX: 4, clientY: 4 })
    expect(capture.setPointerCapture).toHaveBeenCalledWith(1)
    // Off rests at -26°; the press leans it to -22°, and nothing has changed yet.
    expect(held()).toBe(-22)
    expect(checked()).toBe('false')

    await button.trigger('pointerup', { pointerId: 1, clientX: 4, clientY: 4 })
    expect(checked()).toBe('true')
    expect(updates).toEqual([true])
    expect(held()).toBeNull()

    // The click that the browser sends after the release is the same press: it does nothing.
    await button.trigger('click', { detail: 1 })
    expect(checked()).toBe('true')
    expect(updates).toEqual([true])
  })

  it('gives toward off when it is on', async () => {
    const { button, held } = mountPin({ on: true })

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })

    expect(held()).toBe(22)
  })

  it('does not give under reduced motion', async () => {
    const { button, held } = mountPin({ reducedMotion: true })

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })

    expect(held()).toBeNull()
  })

  it('follows the pointer 1:1 once it has travelled 3px sideways, from where the arm was', async () => {
    const { button, held } = mountPin()

    await button.trigger('pointerdown', { ...press, clientX: 100, clientY: 10 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 102, clientY: 10 })
    // Under the slop: still the press.
    expect(held()).toBe(-22)

    await button.trigger('pointermove', { pointerId: 1, clientX: 103, clientY: 10 })
    // The drag starts here, from the angle the arm shows (jsdom has no layout: the resting one).
    expect(held()).toBe(-26)

    await button.trigger('pointermove', { pointerId: 1, clientX: 108, clientY: 10 })
    expect(held()).toBeCloseTo(-26 + 5 * degreesPerPx, 1)
  })

  it('resists past the throw, and never turns more than twice the throw', async () => {
    const { button, held } = mountPin()

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 3, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 30, clientY: 0 })
    const near = held() ?? 0
    await button.trigger('pointermove', { pointerId: 1, clientX: 600, clientY: 0 })
    const far = held() ?? 0

    // 27px of travel would be 96° unbanded.
    expect(near).toBeGreaterThan(26)
    expect(near).toBeLessThan(-26 + 27 * degreesPerPx)
    expect(far).toBeGreaterThan(near)
    expect(far).toBeLessThan(52)
  })

  it('lands on the side the lever is on when it is let go, and the click after does nothing', async () => {
    const { button, checked, held, updates } = mountPin()

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 3, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 20, clientY: 0 })
    expect(button.classes()).toContain('pin-switch--grabbing')
    await button.trigger('pointerup', { pointerId: 1, clientX: 20, clientY: 0 })

    expect(checked()).toBe('true')
    expect(updates).toEqual([true])
    expect(held()).toBeNull()
    expect(button.classes()).not.toContain('pin-switch--grabbing')

    await button.trigger('click', { detail: 1 })
    expect(updates).toEqual([true])
  })

  it('springs back to where it was when the drag does not cross the middle', async () => {
    const { button, checked, held, updates } = mountPin({ on: true })

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: -3, clientY: 0 })
    // 4px to the left: 26 - 14° = 12°, still on the side of on.
    await button.trigger('pointermove', { pointerId: 1, clientX: -7, clientY: 0 })
    await button.trigger('pointerup', { pointerId: 1, clientX: -7, clientY: 0 })

    expect(checked()).toBe('true')
    expect(updates).toEqual([])
    expect(held()).toBeNull()
  })

  it('turns off when it is dragged across to the left', async () => {
    const { button, checked } = mountPin({ on: true })

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: -3, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: -20, clientY: 0 })
    await button.trigger('pointerup', { pointerId: 1, clientX: -20, clientY: 0 })

    expect(checked()).toBe('false')
  })

  it('takes the velocity of the release: a flick toward on lands on, short of the middle', async () => {
    const { button, checked } = mountPin()

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 3, clientY: 0 })
    vi.advanceTimersByTime(10)
    // 6px in 10ms: the arm is at about -5°, short of the middle, moving fast toward on.
    await button.trigger('pointermove', { pointerId: 1, clientX: 9, clientY: 0 })
    await button.trigger('pointerup', { pointerId: 1, clientX: 9, clientY: 0 })

    expect(checked()).toBe('true')
  })

  it('is no tap when the release is far from the switch', async () => {
    const { button, checked, held } = mountPin()

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointerup', { pointerId: 1, clientX: 0, clientY: 200 })

    expect(checked()).toBe('false')
    expect(held()).toBeNull()
  })

  it('lets go and changes nothing when the pointer is cancelled', async () => {
    const { button, checked, held } = mountPin()

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 40, clientY: 0 })
    await button.trigger('pointercancel', { pointerId: 1 })

    expect(checked()).toBe('false')
    expect(held()).toBeNull()
  })

  it('forgets the last press when the next click comes from the keyboard', async () => {
    const { button, checked } = mountPin()
    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    await button.trigger('pointerup', { pointerId: 1, clientX: 0, clientY: 0 })
    expect(checked()).toBe('true')

    // No click followed the release. Space now flips it.
    await button.trigger('click', { detail: 0 })

    expect(checked()).toBe('false')
  })
})

describe('PinSwitch: which presses count', () => {
  it('ignores a press that is not the primary button', async () => {
    const { button, checked, held } = mountPin()

    await button.trigger('pointerdown', { pointerId: 1, button: 2, clientX: 0, clientY: 0 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 40, clientY: 0 })
    await button.trigger('pointerup', { pointerId: 1, clientX: 40, clientY: 0 })

    expect(capture.setPointerCapture).not.toHaveBeenCalled()
    expect(held()).toBeNull()
    expect(checked()).toBe('false')
  })

  it('follows one pointer at a time', async () => {
    const { button, checked } = mountPin()

    await button.trigger('pointerdown', { pointerId: 1, button: 0, clientX: 0, clientY: 0 })
    await button.trigger('pointerdown', { pointerId: 2, button: 0, clientX: 0, clientY: 0 })
    expect(capture.setPointerCapture).toHaveBeenCalledTimes(1)

    await button.trigger('pointerup', { pointerId: 2, clientX: 0, clientY: 0 })
    expect(checked()).toBe('false')
    await button.trigger('pointerup', { pointerId: 1, clientX: 0, clientY: 0 })
    expect(checked()).toBe('true')
  })

  it('does not turn a plain pointer move into anything', async () => {
    const { button, checked, held } = mountPin()

    await button.trigger('pointermove', { pointerId: 1, clientX: 60, clientY: 0 })

    expect(checked()).toBe('false')
    expect(held()).toBeNull()
  })
})

describe('PinSwitch: disabled (DESIGN_SPEC 3.5)', () => {
  it('is natively disabled', () => {
    const { button } = mountPin({ disabled: true })

    expect(button.attributes('disabled')).toBeDefined()
  })

  it('has no disabled attribute while enabled', () => {
    const { button } = mountPin()

    expect(button.attributes('disabled')).toBeUndefined()
  })

  it('turns nothing: not a click, not a key, not a press, not a drag', async () => {
    const { button, checked, held, updates } = mountPin({ disabled: true })
    const element = button.element

    // A disabled button gets no events from a user. A script can still dispatch them.
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    element.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0, clientX: 0 }),
    )
    element.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 60 }),
    )
    element.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 60 }),
    )
    await nextTick()

    expect(capture.setPointerCapture).not.toHaveBeenCalled()
    expect(held()).toBeNull()
    expect(checked()).toBe('false')
    expect(updates).toEqual([])
  })
})

describe('PinSwitch: the state belongs to the owner', () => {
  it('shows a change that comes from outside at once, with no spring', async () => {
    const { on, checked, still } = mountPin()

    on.value = true
    await nextTick()

    expect(checked()).toBe('true')
    expect(still()).toBe(true)
    await frames(2)
    expect(still()).toBe(false)
  })

  it('springs the change it asked for itself', async () => {
    const { button, checked, still } = mountPin()

    await button.trigger('click', { detail: 1 })
    // The parent has taken the value by now (it re-rendered).
    await nextTick()

    expect(checked()).toBe('true')
    expect(still()).toBe(false)
  })

  it('keeps the value of an owner that refuses the change', async () => {
    const { button, checked, updates } = mountPin({ refuse: true })

    await button.trigger('click', { detail: 1 })
    await nextTick()

    expect(updates).toEqual([true])
    expect(checked()).toBe('false')
  })

  it('works without a parent that listens: the switch keeps its own state', async () => {
    const { wrapper } = mountWithApp(PinSwitch, { props: { label: 'Mic' } })

    await wrapper.trigger('click', { detail: 0 })

    expect(wrapper.attributes('aria-checked')).toBe('true')
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])
  })

  it('leaves no frame waiting when it goes away during a jump', async () => {
    const { button, wrapper } = mountPin()
    await button.trigger('click', { detail: 0 })
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    wrapper.unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('PinSwitch: the constants of the tokens', () => {
  it('takes the throw, the give and the slop from the --pin-* tokens', async () => {
    stubTokens({ '--pin-throw': '30', '--pin-preload': '10', '--pin-drag-slop': '8px' })
    const { button, held } = mountPin()

    await button.trigger('pointerdown', { ...press, clientX: 0, clientY: 0 })
    expect(held()).toBe(-20)

    await button.trigger('pointermove', { pointerId: 1, clientX: 7, clientY: 0 })
    expect(held()).toBe(-20)
    await button.trigger('pointermove', { pointerId: 1, clientX: 8, clientY: 0 })
    // The drag starts from the resting angle of a 30° throw.
    expect(held()).toBe(-30)
  })
})
