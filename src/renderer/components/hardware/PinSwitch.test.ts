import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mountWithApp, type Locale } from '../../../../tests/component/helpers/mountWithApp'
import { disposeTheme } from '../../composables/useTheme'
import { installPointerCapture, stubTokens, type PointerCaptureStub } from './hardware.testkit'
import PinSwitch from './PinSwitch.vue'
import { PIN_SIZES, type PinSize } from './types.ts'

// UI-03b. jsdom draws nothing (it loads no component CSS), so these tests pin what the component
// decides: the ARIA, the frame of the pin at every moment of a walk (fake timers carry the clock),
// the flick, the keyboard, who owns the state. What the stylesheet does with the frame (the sprite
// of the theme, the layout box, the ring) is measured in a real browser by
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
        ...options.attrs,
      }),
  })
  const app = mountWithApp(Host, { reducedMotion: options.reducedMotion, locale: options.locale })
  const button = app.wrapper.get('button')
  const frame = (): string | undefined => button.attributes('data-frame')
  const checked = (): string | undefined => button.attributes('aria-checked')
  return { ...app, on, updates, button, frame, checked }
}

/** Lets `ms` pass and the DOM catch up. */
async function elapse(ms: number): Promise<void> {
  vi.advanceTimersByTime(ms)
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
    // The picture says nothing: the pin is the state, and aria-checked says it.
    expect(button.get('.pin-switch__pin').attributes('aria-hidden')).toBe('true')
  })

  it.each(PIN_SIZES)('draws the %s size', (size) => {
    const { button } = mountPin({ size })

    expect(button.classes()).toContain(`pin-switch--${size}`)
    expect(button.classes().filter((name) => name.startsWith('pin-switch--'))).toHaveLength(1)
  })

  it('says on and off with aria-checked, and rests on the matching frame', async () => {
    const { button, checked, frame, on } = mountPin({ on: true })

    expect(checked()).toBe('true')
    expect(frame()).toBe('4')

    on.value = false
    await nextTick()

    expect(checked()).toBe('false')
    expect(frame()).toBe('0')
    expect(button.attributes('aria-label')).toBe('Microphone')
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

  it('carries no style attribute at all: the frame is a data attribute, the sprite is CSS', async () => {
    const { wrapper, button } = mountPin()
    expect(wrapper.html()).not.toContain('style=')

    await button.trigger('click', { detail: 1 })
    await elapse(30)

    expect(wrapper.html()).not.toContain('style=')
  })
})

describe('PinSwitch: a click walks the frames (DESIGN_SPEC 3.5)', () => {
  it('flips at once and walks 0, 1, 2, 3, 4 one frame every 30ms', async () => {
    const { button, checked, frame, updates } = mountPin()

    await button.trigger('click', { detail: 1 })

    // The state is the new one at once, and the first frame is up at once.
    expect(checked()).toBe('true')
    expect(updates).toEqual([true])
    expect(frame()).toBe('1')

    await elapse(29)
    expect(frame()).toBe('1')
    await elapse(1)
    expect(frame()).toBe('2')
    await elapse(30)
    expect(frame()).toBe('3')
    await elapse(29)
    expect(frame()).toBe('3')
    await elapse(1)
    expect(frame()).toBe('4')

    // The walk is over: no timer, and nothing more was said.
    expect(vi.getTimerCount()).toBe(0)
    expect(updates).toEqual([true])
  })

  it('walks back 4, 3, 2, 1, 0 when it is switched off', async () => {
    const { button, checked, frame, updates } = mountPin({ on: true })

    await button.trigger('click', { detail: 1 })
    expect(checked()).toBe('false')
    expect(frame()).toBe('3')

    for (const expected of ['2', '1', '0']) {
      await elapse(30)
      expect(frame()).toBe(expected)
    }
    expect(vi.getTimerCount()).toBe(0)
    expect(updates).toEqual([false])
  })

  it('turns around from the frame it shows when it is clicked during a walk', async () => {
    const { button, checked, frame, updates } = mountPin()

    await button.trigger('click', { detail: 1 })
    await elapse(30)
    expect(frame()).toBe('2')

    await button.trigger('click', { detail: 1 })
    expect(checked()).toBe('false')
    expect(frame()).toBe('1')

    await elapse(30)
    expect(frame()).toBe('0')
    expect(vi.getTimerCount()).toBe(0)
    expect(updates).toEqual([true, false])
  })

  it('is instant under reduced motion: no walk, no timer', async () => {
    const { button, frame, checked } = mountPin({ reducedMotion: true })

    await button.trigger('click', { detail: 1 })

    expect(checked()).toBe('true')
    expect(frame()).toBe('4')
    expect(vi.getTimerCount()).toBe(0)

    await button.trigger('click', { detail: 1 })
    expect(frame()).toBe('0')
  })

  it('takes the time of a frame from --pin-frame-step', async () => {
    stubTokens({ '--pin-frame-step': '100ms' })
    const { button, frame } = mountPin()

    await button.trigger('click', { detail: 1 })
    expect(frame()).toBe('1')
    await elapse(99)
    expect(frame()).toBe('1')
    await elapse(1)
    expect(frame()).toBe('2')
  })
})

describe('PinSwitch: the keyboard and assistive technology', () => {
  it('flips at once, with no walk, for a click that has no pointer behind it', async () => {
    // Space and Enter on a native button, a screen reader pressing the switch, a script.
    const { button, frame, checked, updates } = mountPin()

    await button.trigger('click', { detail: 0 })

    expect(checked()).toBe('true')
    expect(frame()).toBe('4')
    expect(updates).toEqual([true])
    expect(vi.getTimerCount()).toBe(0)

    await button.trigger('click', { detail: 0 })
    expect(checked()).toBe('false')
    expect(frame()).toBe('0')
  })

  it('cuts a walk short when a key flips it again', async () => {
    const { button, frame, checked } = mountPin()
    await button.trigger('click', { detail: 1 })
    await elapse(30)
    expect(frame()).toBe('2')

    await button.trigger('click', { detail: 0 })

    expect(checked()).toBe('false')
    expect(frame()).toBe('0')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not catch the keys itself: the native button does', async () => {
    const { button, checked } = mountPin()

    await button.trigger('keydown', { key: ' ' })
    await button.trigger('keydown', { key: 'Enter' })

    expect(checked()).toBe('false')
  })
})

describe('PinSwitch: the flick (DESIGN_SPEC 3.5)', () => {
  it('sets the state at once when the press travels 10px up, and the click after it does nothing', async () => {
    const { button, checked, frame, updates } = mountPin()

    await button.trigger('pointerdown', { ...press, clientX: 20, clientY: 100 })
    expect(capture.setPointerCapture).toHaveBeenCalledWith(1)
    await button.trigger('pointermove', { pointerId: 1, clientX: 20, clientY: 91 })
    expect(checked()).toBe('false')

    await button.trigger('pointermove', { pointerId: 1, clientX: 20, clientY: 90 })
    expect(checked()).toBe('true')
    expect(updates).toEqual([true])
    // The frames walk to it, as they do for a click.
    expect(frame()).toBe('1')
    await elapse(90)
    expect(frame()).toBe('4')

    // More travel in the same direction changes nothing; the release and its click neither.
    await button.trigger('pointermove', { pointerId: 1, clientX: 20, clientY: 60 })
    await button.trigger('pointerup', { pointerId: 1 })
    await button.trigger('click', { detail: 1 })
    expect(checked()).toBe('true')
    expect(updates).toEqual([true])
  })

  it('sets the state off when the press travels 10px down, and on again when it comes back up', async () => {
    const { button, checked, updates } = mountPin({ on: true })

    await button.trigger('pointerdown', { ...press, clientX: 20, clientY: 100 })
    await button.trigger('pointermove', { pointerId: 1, clientX: 20, clientY: 110 })
    expect(checked()).toBe('false')

    // Between the two thresholds the state stays as it was set.
    await button.trigger('pointermove', { pointerId: 1, clientX: 20, clientY: 100 })
    expect(checked()).toBe('false')

    await button.trigger('pointermove', { pointerId: 1, clientX: 20, clientY: 88 })
    expect(checked()).toBe('true')
    expect(updates).toEqual([false, true])
  })

  it('leaves a switch that is already on alone when it is flicked up, and so does the click', async () => {
    const { button, checked, updates } = mountPin({ on: true })

    await button.trigger('pointerdown', { ...press, clientY: 100 })
    await button.trigger('pointermove', { pointerId: 1, clientY: 80 })
    await button.trigger('pointerup', { pointerId: 1 })
    await button.trigger('click', { detail: 1 })

    expect(checked()).toBe('true')
    expect(updates).toEqual([])
  })

  it('is a click when the press travels less than the threshold', async () => {
    const { button, checked, frame } = mountPin()

    await button.trigger('pointerdown', { ...press, clientY: 100 })
    await button.trigger('pointermove', { pointerId: 1, clientY: 95 })
    await button.trigger('pointerup', { pointerId: 1 })
    expect(checked()).toBe('false')
    await button.trigger('click', { detail: 1 })

    expect(checked()).toBe('true')
    expect(frame()).toBe('1')
  })

  it('takes the distance of a flick from --pin-flick-threshold', async () => {
    stubTokens({ '--pin-flick-threshold': '20px' })
    const { button, checked } = mountPin()

    await button.trigger('pointerdown', { ...press, clientY: 100 })
    await button.trigger('pointermove', { pointerId: 1, clientY: 81 })
    expect(checked()).toBe('false')
    await button.trigger('pointermove', { pointerId: 1, clientY: 80 })
    expect(checked()).toBe('true')
  })

  it('forgets the flick of the last press when the next click comes from the keyboard', async () => {
    const { button, checked } = mountPin()
    await button.trigger('pointerdown', { ...press, clientY: 100 })
    await button.trigger('pointermove', { pointerId: 1, clientY: 80 })
    // The pointer is cancelled and no click follows: the flag of the flick stays behind.
    await button.trigger('pointercancel', { pointerId: 1 })
    expect(checked()).toBe('true')

    await button.trigger('click', { detail: 0 })

    expect(checked()).toBe('false')
  })

  it('forgets the flick of the last press when the next press starts', async () => {
    const { button, checked } = mountPin()
    await button.trigger('pointerdown', { ...press, clientY: 100 })
    await button.trigger('pointermove', { pointerId: 1, clientY: 80 })
    await button.trigger('pointercancel', { pointerId: 1 })

    await button.trigger('pointerdown', { ...press, clientY: 100 })
    await button.trigger('pointerup', { pointerId: 1 })
    await button.trigger('click', { detail: 1 })

    expect(checked()).toBe('false')
  })
})

describe('PinSwitch: which presses count', () => {
  it('ignores a press that is not the primary button', async () => {
    const { button, checked } = mountPin()

    await button.trigger('pointerdown', { pointerId: 1, button: 2, clientY: 100 })
    await button.trigger('pointermove', { pointerId: 1, clientY: 70 })

    expect(capture.setPointerCapture).not.toHaveBeenCalled()
    expect(checked()).toBe('false')
  })

  it('follows one pointer at a time', async () => {
    const { button, checked } = mountPin()

    await button.trigger('pointerdown', { pointerId: 1, button: 0, clientY: 100 })
    await button.trigger('pointerdown', { pointerId: 2, button: 0, clientY: 100 })
    expect(capture.setPointerCapture).toHaveBeenCalledTimes(1)

    await button.trigger('pointermove', { pointerId: 2, clientY: 70 })
    expect(checked()).toBe('false')
    await button.trigger('pointermove', { pointerId: 1, clientY: 70 })
    expect(checked()).toBe('true')
  })

  it('stops following a pointer that is up or cancelled', async () => {
    const { button, checked } = mountPin()

    await button.trigger('pointerdown', { ...press, clientY: 100 })
    await button.trigger('pointerup', { pointerId: 1 })
    await button.trigger('pointermove', { pointerId: 1, clientY: 60 })
    expect(checked()).toBe('false')

    await button.trigger('pointerdown', { ...press, clientY: 100 })
    await button.trigger('pointercancel', { pointerId: 1 })
    await button.trigger('pointermove', { pointerId: 1, clientY: 60 })
    expect(checked()).toBe('false')
  })

  it('ignores the end of another pointer than the one it follows', async () => {
    const { button, checked } = mountPin()

    await button.trigger('pointerdown', { pointerId: 1, button: 0, clientY: 100 })
    await button.trigger('pointerup', { pointerId: 2 })
    await button.trigger('pointermove', { pointerId: 1, clientY: 70 })

    expect(checked()).toBe('true')
  })

  it('does not turn a plain pointer move into anything', async () => {
    const { button, checked } = mountPin()

    await button.trigger('pointermove', { pointerId: 1, clientY: 10 })

    expect(checked()).toBe('false')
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

  it('turns nothing: not a click, not a key, not a press, not a flick', async () => {
    const { button, checked, updates } = mountPin({ disabled: true })
    const element = button.element

    // A disabled button gets no events from a user. A script can still dispatch them.
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    element.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0, clientY: 100 }),
    )
    element.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientY: 60 }),
    )
    await nextTick()

    expect(capture.setPointerCapture).not.toHaveBeenCalled()
    expect(checked()).toBe('false')
    expect(updates).toEqual([])
  })
})

describe('PinSwitch: the state belongs to the owner', () => {
  it('shows a change that comes from outside at once, with no walk', async () => {
    const { on, frame, checked } = mountPin()

    on.value = true
    await nextTick()

    expect(checked()).toBe('true')
    expect(frame()).toBe('4')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('drops a walk that the owner contradicts', async () => {
    const { button, on, frame, checked } = mountPin()
    await button.trigger('click', { detail: 1 })
    await elapse(30)
    expect(frame()).toBe('2')

    on.value = false
    await nextTick()

    expect(checked()).toBe('false')
    expect(frame()).toBe('0')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the walk that the owner agrees with', async () => {
    const { button, frame, checked } = mountPin()

    await button.trigger('click', { detail: 1 })
    // The parent has taken the value by now (it re-rendered); the walk goes on.
    await nextTick()
    expect(checked()).toBe('true')
    expect(frame()).toBe('1')
    expect(vi.getTimerCount()).toBe(1)
  })

  it('gives the pin back to an owner that refuses the change', async () => {
    const { button, frame, checked, updates } = mountPin({ refuse: true })

    await button.trigger('click', { detail: 1 })
    expect(updates).toEqual([true])
    await elapse(90)

    expect(checked()).toBe('false')
    expect(frame()).toBe('0')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('works without a parent that listens: the switch keeps its own state', async () => {
    const { wrapper } = mountWithApp(PinSwitch, { props: { label: 'Mic' } })

    await wrapper.trigger('click', { detail: 0 })

    expect(wrapper.attributes('aria-checked')).toBe('true')
    expect(wrapper.attributes('data-frame')).toBe('4')
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]])
  })

  it('leaves no timer behind when it goes away during a walk', async () => {
    const { button, wrapper } = mountPin()
    await button.trigger('click', { detail: 1 })
    expect(vi.getTimerCount()).toBe(1)

    wrapper.unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})
