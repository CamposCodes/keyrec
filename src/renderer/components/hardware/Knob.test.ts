import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mountWithApp, type Locale } from '../../../../tests/component/helpers/mountWithApp'
import { disposeTheme } from '../../composables/useTheme'
import { installPointerCapture, stubTokens, type PointerCaptureStub } from './hardware.testkit'
import Knob from './Knob.vue'
import { angleAt, blendAt, criticallyDamped, framePercent, rubberBand } from './knobMath.ts'
import { KNOB_MOTION_DEFAULTS as motion } from './tokens.ts'
import { KNOB_SIZES, type KnobOption, type KnobSize } from './types.ts'

// UI-03b. jsdom draws nothing (it loads no component CSS), so these tests pin what the component
// decides: the ARIA, which two frames of the sheet draw the dial and how much of the second, what
// the labels and the accessible value say, the drag with its rubber band, the release and the
// spring (fake timers carry both the clock and the animation frames), the keys, who owns the value.
// What the stylesheet does with it (the sprite sheet, the positions around the dial, the ring, the
// press) is measured in a real browser by tests/visual/hardware/hardware.spec.ts.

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

const THEMES: KnobOption<string>[] = [
  { value: 'system', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]
const FORMATS: KnobOption<string>[] = [
  { value: 'txt', label: 'TXT' },
  { value: 'srt', label: 'SRT' },
  { value: 'vtt', label: 'VTT' },
  { value: 'md', label: 'MD' },
]
const COUNTDOWN: KnobOption<number>[] = [
  { value: 0, label: 'off' },
  { value: 3, label: '3 s' },
  { value: 5, label: '5 s' },
  { value: 10, label: '10 s' },
]

interface KnobOptions {
  options?: KnobOption<string>[]
  value?: string
  size?: KnobSize
  disabled?: boolean
  reducedMotion?: boolean
  locale?: Locale
  /** The parent keeps its value whatever the knob says: a change that it refuses. */
  refuse?: boolean
}

/** Mounts the knob the way a view does: a parent that owns the value with v-model. */
function mountKnob(config: KnobOptions = {}) {
  const value = ref(config.value ?? 'system')
  const options = ref(config.options ?? THEMES)
  const updates: string[] = []
  const Host = defineComponent({
    setup: () => () =>
      h(Knob, {
        modelValue: value.value,
        // The knob is generic and h() cannot tell which T it is mounted with: the handler takes both.
        'onUpdate:modelValue': (next: string | number) => {
          updates.push(String(next))
          if (config.refuse !== true) value.value = String(next)
        },
        options: options.value,
        label: 'Theme',
        size: config.size,
        disabled: config.disabled,
      }),
  })
  const app = mountWithApp(Host, {
    reducedMotion: config.reducedMotion,
    locale: config.locale,
    attachTo: document.body,
  })
  const dial = app.wrapper.get('[role="slider"]')
  return { ...app, value, options, updates, dial }
}

type Mounted = ReturnType<typeof mountKnob>

const labels = (wrapper: VueWrapper) => wrapper.findAll('.knob__label')
const labelTexts = (wrapper: VueWrapper): string[] => labels(wrapper).map((label) => label.text())
const current = (wrapper: VueWrapper): string[] =>
  labels(wrapper).flatMap((label) => (label.classes('is-current') ? [label.text()] : []))

/** The frames that draw the dial now: the sheet position of each, and the opacity of the upper. */
function drawn(wrapper: VueWrapper): { lower: string; upper: string; mix: number } {
  const [lower, upper] = wrapper
    .findAll('.knob__frame')
    .map((frame) => (frame.element as HTMLElement).style)
  return {
    lower: lower?.backgroundPosition ?? '',
    upper: upper?.backgroundPosition ?? '',
    mix: Number(upper?.opacity),
  }
}

/** What `drawn` reads while the dial is at `position` (in detents), for `count` values. */
function expected(position: number, count: number): { lower: string; upper: string; mix: number } {
  const blend = blendAt(angleAt(position, count, motion), motion)
  // jsdom writes the vertical 0 of `background-position` as 0px.
  const at = (frame: number): string =>
    `${String(Number(framePercent(frame, motion).toFixed(4)))}% 0px`
  return { lower: at(blend.lower), upper: at(blend.upper), mix: Number(blend.mix.toFixed(3)) }
}

function expectDrawnAt(wrapper: VueWrapper, position: number, count: number): void {
  const now = drawn(wrapper)
  const wanted = expected(position, count)
  expect(now.lower).toBe(wanted.lower)
  expect(now.upper).toBe(wanted.upper)
  expect(now.mix).toBeCloseTo(wanted.mix, 3)
}

async function elapse(ms: number): Promise<void> {
  vi.advanceTimersByTime(ms)
  await nextTick()
}

/**
 * Lets everything that was scheduled run out. jsdom keeps a frame loop of its own ticking for a
 * frame after the last change to a document that has a focused element, which `getTimerCount`
 * counts, so a test that asks whether the knob left a timer behind waits for that first.
 */
async function idle(): Promise<void> {
  await elapse(50)
}

const grab = (x: number, y = 100) => ({ pointerId: 1, button: 0, clientX: x, clientY: y })
const move = (x: number, y = 100) => ({ pointerId: 1, clientX: x, clientY: y })

/** Presses on the dial, moves the pointer to `x` and lets it rest long enough to carry no speed. */
async function dragTo(
  { dial }: Pick<Mounted, 'dial'>,
  x: number,
  y = 100,
  from = 100,
): Promise<void> {
  await dial.trigger('pointerdown', grab(from))
  await dial.trigger('pointermove', move(x, y))
  await elapse(100)
}

describe('Knob: markup and ARIA (DESIGN_SPEC 3.10)', () => {
  it('is a slider with the range of its options, the index of the value and its label', () => {
    const { dial } = mountKnob({ value: 'light' })

    expect(dial.attributes('role')).toBe('slider')
    expect(dial.attributes('aria-label')).toBe('Theme')
    expect(dial.attributes('aria-valuemin')).toBe('0')
    expect(dial.attributes('aria-valuemax')).toBe('2')
    expect(dial.attributes('aria-valuenow')).toBe('1')
    expect(dial.attributes('aria-valuetext')).toBe('Light')
  })

  it('reads four values the same way', () => {
    const { dial } = mountKnob({ options: FORMATS, value: 'vtt' })

    expect(dial.attributes('aria-valuemax')).toBe('3')
    expect(dial.attributes('aria-valuenow')).toBe('2')
    expect(dial.attributes('aria-valuetext')).toBe('VTT')
  })

  it('is the one tab stop of the control', () => {
    const { dial, wrapper } = mountKnob()

    expect(dial.attributes('tabindex')).toBe('0')
    for (const label of labels(wrapper)) expect(label.attributes('tabindex')).toBe('-1')
  })

  it('prints a dot and a label button for every value, in order, and marks the current one', () => {
    const { wrapper } = mountKnob({ options: FORMATS, value: 'srt' })

    expect(labelTexts(wrapper)).toEqual(['TXT', 'SRT', 'VTT', 'MD'])
    expect(wrapper.findAll('.knob__tick')).toHaveLength(4)
    for (const tick of wrapper.findAll('.knob__tick')) {
      expect(tick.attributes('aria-hidden')).toBe('true')
    }
    for (const label of labels(wrapper)) expect(label.attributes('type')).toBe('button')
    expect(current(wrapper)).toEqual(['SRT'])
    expect(labels(wrapper).map((label) => label.attributes('aria-current'))).toEqual([
      undefined,
      'true',
      undefined,
      undefined,
    ])
  })

  it.each(KNOB_SIZES)('draws the %s size', (size) => {
    const { wrapper } = mountKnob({ size })

    expect(wrapper.classes()).toContain(`knob--${size}`)
    expect(wrapper.classes().filter((name) => /^knob--(md|lg)$/.test(name))).toHaveLength(1)
  })

  it('has the md size by default', () => {
    const { wrapper } = mountKnob()

    expect(wrapper.classes()).toEqual(expect.arrayContaining(['knob', 'knob--md']))
  })

  it('has no text of its own: the markup is the same in every language of the app', () => {
    const english = mountKnob({ locale: 'en' }).wrapper.html()
    const portuguese = mountKnob({ locale: 'pt-BR' }).wrapper.html()

    expect(portuguese).toBe(english)
  })

  it('takes its labels from the caller: it translates nothing', async () => {
    const { wrapper, dial, options } = mountKnob({ value: 'light' })

    options.value = [
      { value: 'system', label: 'Automático' },
      { value: 'light', label: 'Claro' },
      { value: 'dark', label: 'Escuro' },
    ]
    await nextTick()

    expect(labelTexts(wrapper)).toEqual(['Automático', 'Claro', 'Escuro'])
    expect(dial.attributes('aria-valuetext')).toBe('Claro')
  })

  it('takes values that are numbers, too', async () => {
    const value = ref<number>(3)
    const Host = defineComponent({
      setup: () => () =>
        h(Knob, {
          modelValue: value.value,
          'onUpdate:modelValue': (next: string | number) => {
            value.value = Number(next)
          },
          options: COUNTDOWN,
          label: 'Countdown',
        }),
    })
    const { wrapper } = mountWithApp(Host)
    const dial = wrapper.get('[role="slider"]')
    expect(dial.attributes('aria-valuenow')).toBe('1')
    expect(dial.attributes('aria-valuetext')).toBe('3 s')

    await dial.trigger('keydown', { key: 'End' })

    expect(value.value).toBe(10)
    expect(dial.attributes('aria-valuetext')).toBe('10 s')
  })

  it('reads a value that is none of its options as the first', () => {
    const { dial, wrapper } = mountKnob({ value: 'sepia' })

    expect(dial.attributes('aria-valuenow')).toBe('0')
    expect(dial.attributes('aria-valuetext')).toBe('Auto')
    expect(current(wrapper)).toEqual(['Auto'])
  })

  it('has a range of one, and no text, for no options at all', () => {
    const { dial } = mountKnob({ options: [] })

    expect(dial.attributes('aria-valuemax')).toBe('0')
    expect(dial.attributes('aria-valuenow')).toBe('0')
    expect(dial.attributes('aria-valuetext')).toBe('')
  })
})

describe('Knob: the dial at rest', () => {
  it.each([
    [0, 8],
    [1, 15],
    [2, 22],
  ])(
    'three values: value %i is frame %i of the sheet, with nothing of the next',
    (index, frame) => {
      const { wrapper } = mountKnob({ value: THEMES[index]?.value })

      const now = drawn(wrapper)
      expect(now.lower).toBe(`${String(Number(((frame / 30) * 100).toFixed(4)))}% 0px`)
      expect(now.mix).toBe(0)
    },
  )

  it('four values: the second sits between frames 11 and 12, two thirds of the way (the preview)', () => {
    const { wrapper } = mountKnob({ options: FORMATS, value: 'srt' })

    // docs/design/design-system/project/components/Knob/preview.html: 36.6667%, 40%, opacity .667.
    expect(drawn(wrapper)).toEqual({ lower: '36.6667% 0px', upper: '40% 0px', mix: 0.667 })
  })

  it('turns the body, not the labels: every value has its own angle, 140 or 200 degrees apart', () => {
    for (const [options, count] of [
      [THEMES, 3],
      [FORMATS, 4],
    ] as const) {
      for (const [index, option] of options.entries()) {
        const { wrapper } = mountKnob({ options, value: option.value })
        expectDrawnAt(wrapper, index, count)
      }
    }
  })

  it('draws two layers of the one sheet, and no more', () => {
    const { wrapper } = mountKnob()

    expect(wrapper.findAll('.knob__frame')).toHaveLength(2)
  })

  it('gives every dot and label its place around the dial as custom properties', () => {
    const { wrapper } = mountKnob({ options: FORMATS, value: 'srt' })
    const style = (label: DOMWrapper<Element>): CSSStyleDeclaration =>
      (label.element as HTMLElement).style

    const first = style(labels(wrapper)[0] as DOMWrapper<Element>)
    expect(first.getPropertyValue('--tx')).toBe('-100%')
    expect(first.getPropertyValue('--ty')).toBe('-50%')
    expect(Number(first.getPropertyValue('--kx'))).toBeCloseTo(-0.9848, 3)
    expect(Number(first.getPropertyValue('--ky'))).toBeCloseTo(0.1736, 3)
    const ticks = wrapper.findAll('.knob__tick').map((tick) => style(tick))
    expect(ticks.map((tick) => tick.getPropertyValue('--kx'))).toEqual(
      labels(wrapper).map((label) => style(label).getPropertyValue('--kx')),
    )
  })

  it('shows a value that comes from outside at once, with no spring', async () => {
    const { wrapper, value, dial } = mountKnob()

    value.value = 'dark'
    await nextTick()

    expectDrawnAt(wrapper, 2, 3)
    expect(dial.attributes('aria-valuenow')).toBe('2')
    expect(current(wrapper)).toEqual(['Dark'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows new options at once, from the angles of their count', async () => {
    const { wrapper, options, value } = mountKnob({ value: 'light' })

    options.value = FORMATS
    value.value = 'vtt'
    await nextTick()

    expectDrawnAt(wrapper, 2, 4)
    expect(wrapper.findAll('.knob__tick')).toHaveLength(4)
  })
})

describe('Knob: the keyboard (DESIGN_SPEC 3.10)', () => {
  it.each([
    ['ArrowRight', 'system', 'light'],
    ['ArrowUp', 'system', 'light'],
    ['ArrowRight', 'light', 'dark'],
    ['ArrowLeft', 'dark', 'light'],
    ['ArrowDown', 'light', 'system'],
    ['Home', 'dark', 'system'],
    ['End', 'system', 'dark'],
    ['End', 'light', 'dark'],
  ])('%s moves the value from %s to %s', async (key, from, to) => {
    const { dial, value, updates, wrapper } = mountKnob({ value: from })

    await dial.trigger('keydown', { key })

    expect(value.value).toBe(to)
    expect(updates).toEqual([to])
    // At once: the dial is already there, and nothing is pending.
    expectDrawnAt(
      wrapper,
      THEMES.findIndex((option) => option.value === to),
      3,
    )
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['ArrowRight', 'dark'],
    ['ArrowUp', 'dark'],
    ['ArrowLeft', 'system'],
    ['ArrowDown', 'system'],
    ['Home', 'system'],
    ['End', 'dark'],
  ])('%s at the end of the range stays there: the keys do not wrap', async (key, at) => {
    const { dial, updates, value } = mountKnob({ value: at })

    await dial.trigger('keydown', { key })

    expect(value.value).toBe(at)
    expect(updates).toEqual([])
  })

  it('holds the page still: the keys that it handles are not left to scroll', () => {
    const { dial } = mountKnob({ value: 'light' })

    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      dial.element.dispatchEvent(event)
      expect(event.defaultPrevented, key).toBe(true)
    }
  })

  it.each(['Tab', 'a', 'PageUp', 'PageDown', ' ', 'Enter', 'Escape'])(
    'leaves %j alone',
    async (key) => {
      const { dial, updates } = mountKnob({ value: 'light' })
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })

      dial.element.dispatchEvent(event)
      await nextTick()

      expect(event.defaultPrevented).toBe(false)
      expect(updates).toEqual([])
    },
  )

  it.each(['ctrlKey', 'metaKey', 'altKey'])(
    'leaves a shortcut of the browser alone: arrow keys with %s',
    async (modifier) => {
      const { dial, updates } = mountKnob({ value: 'light' })
      const event = new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        bubbles: true,
        cancelable: true,
        [modifier]: true,
      })

      dial.element.dispatchEvent(event)
      await nextTick()

      expect(event.defaultPrevented).toBe(false)
      expect(updates).toEqual([])
    },
  )

  it('steps from the value it is going to when a key comes in the middle of a spring', async () => {
    const { dial, wrapper, updates } = mountKnob({ value: 'system' })
    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    expect(updates).toEqual(['light'])
    await elapse(48)

    await dial.trigger('keydown', { key: 'ArrowRight' })

    expect(updates).toEqual(['light', 'dark'])
    expectDrawnAt(wrapper, 2, 3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not take a key while the pointer has the dial', async () => {
    const { dial, updates } = mountKnob()
    await dial.trigger('pointerdown', grab(100))

    await dial.trigger('keydown', { key: 'ArrowRight' })

    expect(updates).toEqual([])
  })
})

describe('Knob: a click steps, a click on a label goes to it', () => {
  it('steps to the next value with the value committed at once and the dial turning to it', async () => {
    const { dial, wrapper, updates, value } = mountKnob()

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })

    // Said now, while the dial has not moved yet.
    expect(value.value).toBe('light')
    expect(updates).toEqual(['light'])
    expectDrawnAt(wrapper, 0, 3)
    expect(dial.attributes('aria-valuenow')).toBe('1')
    expect(current(wrapper)).toEqual(['Light'])

    // The first frame of the spring, 16ms in.
    const spring = criticallyDamped(0, 0, 1, motion.springPeriodMs)
    await elapse(16)
    expectDrawnAt(wrapper, spring(16).position, 3)
    await elapse(32)
    expectDrawnAt(wrapper, spring(48).position, 3)

    // Settled in under half a second, with nothing left to run.
    await elapse(500)
    expectDrawnAt(wrapper, 1, 3)
    expect(vi.getTimerCount()).toBe(0)
    expect(updates).toEqual(['light'])
  })

  it('wraps from the last value to the first', async () => {
    const { dial, updates } = mountKnob({ value: 'dark' })

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })

    expect(updates).toEqual(['system'])
  })

  it('treats travel under 4px as a click', async () => {
    const { dial, updates, wrapper } = mountKnob()

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointermove', move(103))
    await dial.trigger('pointerup', { pointerId: 1 })

    expect(updates).toEqual(['light'])
    // The dial never followed the pointer.
    expectDrawnAt(wrapper, 0, 3)
    expect(dial.attributes('aria-valuenow')).toBe('1')
  })

  it('goes to the value of a label that is clicked, on the spring, and focuses the slider', async () => {
    const { wrapper, dial, updates } = mountKnob()

    await labels(wrapper)[2]?.trigger('click')

    expect(updates).toEqual(['dark'])
    expect(current(wrapper)).toEqual(['Dark'])
    expectDrawnAt(wrapper, 0, 3)
    expect(document.activeElement).toBe(dial.element)

    await elapse(500)
    expectDrawnAt(wrapper, 2, 3)
    await idle()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('says nothing for the label of the value it is already on', async () => {
    const { wrapper, updates } = mountKnob({ value: 'light' })

    await labels(wrapper)[1]?.trigger('click')
    await elapse(500)

    expect(updates).toEqual([])
    expectDrawnAt(wrapper, 1, 3)
  })

  it('goes backwards to a label as readily as forwards', async () => {
    const { wrapper, updates } = mountKnob({ value: 'dark' })

    await labels(wrapper)[0]?.trigger('click')
    await elapse(500)

    expect(updates).toEqual(['system'])
    expectDrawnAt(wrapper, 0, 3)
  })
})

describe('Knob: the drag (DESIGN_SPEC 3.10)', () => {
  it('captures the pointer, and takes the press (scale .97) while it is down', async () => {
    const { dial, wrapper } = mountKnob()

    await dial.trigger('pointerdown', grab(100))

    expect(capture.setPointerCapture).toHaveBeenCalledWith(1)
    expect(wrapper.classes()).toContain('knob--grabbing')

    await dial.trigger('pointerup', { pointerId: 1 })
    expect(wrapper.classes()).not.toContain('knob--grabbing')
  })

  it('turns 1:1 with the pointer: 36px of travel are one value', async () => {
    const mounted = mountKnob()
    const { dial, wrapper } = mounted

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointermove', move(118))
    expectDrawnAt(wrapper, 0.5, 3)
    await dial.trigger('pointermove', move(136))
    expectDrawnAt(wrapper, 1, 3)
    await dial.trigger('pointermove', move(172))
    expectDrawnAt(wrapper, 2, 3)
  })

  it('turns clockwise to the right and up, anticlockwise to the left and down', async () => {
    const { dial, wrapper } = mountKnob({ value: 'light' })

    await dial.trigger('pointerdown', grab(200, 200))
    await dial.trigger('pointermove', move(236, 200))
    expectDrawnAt(wrapper, 2, 3)
    await dial.trigger('pointermove', move(200, 164))
    expectDrawnAt(wrapper, 2, 3)
    await dial.trigger('pointermove', move(164, 200))
    expectDrawnAt(wrapper, 0, 3)
    await dial.trigger('pointermove', move(200, 236))
    expectDrawnAt(wrapper, 0, 3)
    // Both axes add up: right and up together are two values, which is one past the last, so the
    // rubber band holds it back.
    await dial.trigger('pointermove', move(236, 164))
    expectDrawnAt(wrapper, 2 + rubberBand(1, 0.55), 3)
  })

  it('follows the dial with the labels and the accessible value, and commits nothing until the release', async () => {
    const { dial, wrapper, updates } = mountKnob()

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointermove', move(136))

    expect(dial.attributes('aria-valuenow')).toBe('1')
    expect(dial.attributes('aria-valuetext')).toBe('Light')
    expect(current(wrapper)).toEqual(['Light'])
    expect(updates).toEqual([])

    await dial.trigger('pointermove', move(172))
    expect(dial.attributes('aria-valuetext')).toBe('Dark')
    expect(updates).toEqual([])
  })

  it('rubber-bands past the last value: o * 0.55 / (1 + 0.55 * |o|)', async () => {
    const { dial, wrapper } = mountKnob({ value: 'dark' })

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointermove', move(172))

    expectDrawnAt(wrapper, 2 + rubberBand(2, 0.55), 3)
    // The body leans 106.7 degrees: frames 25 and 26, two thirds of the way.
    expect(drawn(wrapper)).toEqual({ lower: '83.3333% 0px', upper: '86.6667% 0px', mix: 0.667 })
    // However far the pointer goes, the dial stays within one value of the end.
    await dial.trigger('pointermove', move(10_000))
    expectDrawnAt(wrapper, 2 + rubberBand(10_000 / 36, 0.55), 3)
    expect(2 + rubberBand(10_000 / 36, 0.55)).toBeLessThan(3)
  })

  it('rubber-bands past the first value', async () => {
    const { dial, wrapper } = mountKnob()

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointermove', move(28))

    expectDrawnAt(wrapper, rubberBand(-2, 0.55), 3)
    expect(dial.attributes('aria-valuenow')).toBe('0')
  })

  it('lands on the nearest value when the pointer rests before it lets go', async () => {
    const { dial, updates, wrapper } = mountKnob()

    await dragTo({ dial }, 124)
    // 24px is 0.67 of a value: the nearest is the second.
    await dial.trigger('pointerup', { pointerId: 1 })

    expect(updates).toEqual(['light'])
    await elapse(600)
    expectDrawnAt(wrapper, 1, 3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('goes back to where it was from under 18px: half a value is not enough', async () => {
    const { dial, updates, wrapper } = mountKnob()

    await dragTo({ dial }, 114)
    await dial.trigger('pointerup', { pointerId: 1 })
    await elapse(600)

    expect(updates).toEqual([])
    expectDrawnAt(wrapper, 0, 3)
  })

  it('carries a fast release on to the value that its speed points at', async () => {
    const { dial, updates, wrapper } = mountKnob()

    await dial.trigger('pointerdown', grab(100))
    await elapse(10)
    await dial.trigger('pointermove', move(118))
    await elapse(10)
    await dial.trigger('pointermove', move(136))
    // One value in 20ms is 50 per second: the release is projected 99ms ahead, to the last value.
    await dial.trigger('pointerup', { pointerId: 1 })

    expect(updates).toEqual(['dark'])
    await elapse(800)
    expectDrawnAt(wrapper, 2, 3)
  })

  it('carries a fast release backwards, too', async () => {
    const { dial, updates } = mountKnob({ value: 'dark' })

    await dial.trigger('pointerdown', grab(200))
    await elapse(10)
    await dial.trigger('pointermove', move(182))
    await elapse(10)
    await dial.trigger('pointermove', move(164))
    await dial.trigger('pointerup', { pointerId: 1 })

    expect(updates).toEqual(['system'])
  })

  it('does not carry a release that came after the pointer had stopped for 80ms', async () => {
    const { dial, updates } = mountKnob()

    await dial.trigger('pointerdown', grab(100))
    await elapse(10)
    await dial.trigger('pointermove', move(118))
    await elapse(10)
    await dial.trigger('pointermove', move(136))
    await elapse(80)
    await dial.trigger('pointerup', { pointerId: 1 })

    // Only the position counts: exactly the second value, however fast it got there.
    expect(updates).toEqual(['light'])
  })

  it('settles on the spring after the release: not a frame at the detent at once', async () => {
    const { dial, wrapper } = mountKnob()

    await dragTo({ dial }, 124)
    await dial.trigger('pointerup', { pointerId: 1 })
    const releasedAt = performance.now()

    expectDrawnAt(wrapper, 24 / 36, 3)
    // The next frame of the fake clock after the release: frames fall on multiples of 16ms.
    const untilFrame = 16 - (releasedAt % 16)
    await elapse(untilFrame)
    const spring = criticallyDamped(24 / 36, 0, 1, motion.springPeriodMs)
    expectDrawnAt(wrapper, spring(untilFrame).position, 3)
  })

  it('takes over from the angle it has when it is grabbed in mid-flight', async () => {
    const { dial, wrapper, updates } = mountKnob()
    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    await elapse(48)
    const spring = criticallyDamped(0, 0, 1, motion.springPeriodMs)
    const caught = spring(48).position
    expect(caught).toBeGreaterThan(0.1)
    expect(caught).toBeLessThan(0.9)
    expectDrawnAt(wrapper, caught, 3)

    // The grab stops the spring where it is: time passes, the dial does not move.
    await dial.trigger('pointerdown', grab(100))
    await elapse(300)
    expectDrawnAt(wrapper, caught, 3)

    // The drag goes on from there, not from the value it was heading for.
    await dial.trigger('pointermove', move(118))
    expectDrawnAt(wrapper, caught + 0.5, 3)
    await elapse(100)
    await dial.trigger('pointerup', { pointerId: 1 })
    await elapse(600)

    // caught + 0.5 is nearest to the second value (1) when caught < 1, which it is.
    expectDrawnAt(wrapper, 1, 3)
    expect(updates).toEqual(['light'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('steps on from the value it was heading for when a click grabs it in mid-flight', async () => {
    const { dial, wrapper, updates } = mountKnob()
    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    // 48ms in, the dial is at a quarter of the way: nearer to the value that it left than to the one
    // that it heads for. A click then still means the step after the value of the dial, which is the
    // second one: two quick clicks are two steps, wherever the first got to.
    await elapse(48)
    const spring = criticallyDamped(0, 0, 1, motion.springPeriodMs)
    expect(spring(48).position).toBeLessThan(0.5)

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })

    expect(updates).toEqual(['light', 'dark'])
    await elapse(800)
    expectDrawnAt(wrapper, 2, 3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('steps on from the value it was heading for when the dial is further than half way, too', async () => {
    const { dial, updates } = mountKnob()
    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    await elapse(96)
    expect(criticallyDamped(0, 0, 1, motion.springPeriodMs)(96).position).toBeGreaterThan(0.5)

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })

    expect(updates).toEqual(['light', 'dark'])
  })

  it('finishes on the value it was heading for when a press that grabbed it in mid-flight is cancelled', async () => {
    const { dial, wrapper, updates } = mountKnob()
    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    await elapse(48)

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointercancel', { pointerId: 1 })
    await elapse(800)

    expect(updates).toEqual(['light'])
    expectDrawnAt(wrapper, 1, 3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('treats a press that was cancelled after a drag like a release', async () => {
    const { dial, updates } = mountKnob()

    await dragTo({ dial }, 136)
    await dial.trigger('pointercancel', { pointerId: 1 })

    expect(updates).toEqual(['light'])
  })

  it('does not step for a press that was cancelled without a drag: it finishes where it is', async () => {
    const { dial, updates, wrapper } = mountKnob()

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointercancel', { pointerId: 1 })
    await elapse(600)

    expect(updates).toEqual([])
    expectDrawnAt(wrapper, 0, 3)
    expect(wrapper.classes()).not.toContain('knob--grabbing')
  })

  it('ignores a press that is not the primary button, a second pointer and a plain move', async () => {
    const { dial, wrapper, updates } = mountKnob()

    await dial.trigger('pointermove', move(500))
    await dial.trigger('pointerdown', { pointerId: 1, button: 2, clientX: 100, clientY: 100 })
    expect(capture.setPointerCapture).not.toHaveBeenCalled()

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerdown', { pointerId: 2, button: 0, clientX: 100, clientY: 100 })
    expect(capture.setPointerCapture).toHaveBeenCalledTimes(1)
    await dial.trigger('pointermove', { pointerId: 2, clientX: 172, clientY: 100 })
    expectDrawnAt(wrapper, 0, 3)
    await dial.trigger('pointerup', { pointerId: 2 })
    expect(wrapper.classes()).toContain('knob--grabbing')

    await dial.trigger('pointerup', { pointerId: 1 })
    expect(updates).toEqual(['light'])
  })

  it('takes the travel of a value from --knob-drag-per-detent', async () => {
    stubTokens({ '--knob-drag-per-detent': '72px' })
    const { dial, wrapper } = mountKnob()

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointermove', move(136))

    const wanted = expected(0.5, 3)
    expect(drawn(wrapper).lower).toBe(wanted.lower)
  })

  it('takes the sweep from --knob-sweep-3', async () => {
    stubTokens({ '--knob-sweep-3': '100' })
    const { wrapper } = mountKnob({ value: 'system' })
    // The constants are read once the component is mounted, and the dial is drawn again with them.
    await nextTick()

    // 100 degrees: the first value at -50, which is frame 10 of the sheet.
    expect(drawn(wrapper).lower).toBe(`${String(Number(((10 / 30) * 100).toFixed(4)))}% 0px`)
  })
})

describe('Knob: reduced motion makes every change instant (DESIGN_SPEC 6)', () => {
  it('goes to a clicked value, a label and a released drag with no spring', async () => {
    const { dial, wrapper, updates } = mountKnob({ reducedMotion: true })

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    expectDrawnAt(wrapper, 1, 3)
    expect(vi.getTimerCount()).toBe(0)

    await labels(wrapper)[2]?.trigger('click')
    expectDrawnAt(wrapper, 2, 3)
    await idle()
    expect(vi.getTimerCount()).toBe(0)

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointermove', move(64))
    await elapse(100)
    await dial.trigger('pointerup', { pointerId: 1 })
    expectDrawnAt(wrapper, 1, 3)
    await idle()
    expect(vi.getTimerCount()).toBe(0)
    expect(updates).toEqual(['light', 'dark', 'light'])
  })
})

describe('Knob: disabled', () => {
  it('says so, leaves the tab order and disables the labels', () => {
    const { dial, wrapper } = mountKnob({ disabled: true })

    expect(dial.attributes('aria-disabled')).toBe('true')
    expect(dial.attributes('tabindex')).toBeUndefined()
    expect(wrapper.classes()).toContain('knob--disabled')
    for (const label of labels(wrapper)) expect(label.attributes('disabled')).toBeDefined()
  })

  it('does not say it is disabled while it is not', () => {
    const { dial, wrapper } = mountKnob()

    expect(dial.attributes('aria-disabled')).toBeUndefined()
    expect(wrapper.classes()).not.toContain('knob--disabled')
    for (const label of labels(wrapper)) expect(label.attributes('disabled')).toBeUndefined()
  })

  it('turns for nothing: not a press, a key or a label', async () => {
    const { dial, wrapper, updates } = mountKnob({ disabled: true })

    dial.element.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, button: 0, clientX: 100 }),
    )
    dial.element.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 172 }),
    )
    dial.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
    )
    // A script can click a disabled button; the knob still does not go.
    labels(wrapper)[2]?.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()

    expect(capture.setPointerCapture).not.toHaveBeenCalled()
    expect(updates).toEqual([])
    expectDrawnAt(wrapper, 0, 3)
  })
})

describe('Knob: the value belongs to the owner', () => {
  it('turns back to the value of an owner that refuses the change', async () => {
    const { dial, wrapper, updates } = mountKnob({ refuse: true })

    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    expect(updates).toEqual(['light'])
    // The dial turns to the value it was told, and then turns back to the value it was given.
    await elapse(600)
    await elapse(600)

    expectDrawnAt(wrapper, 0, 3)
    expect(dial.attributes('aria-valuenow')).toBe('0')
    expect(current(wrapper)).toEqual(['Auto'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows a change from outside at once, even in the middle of a spring that goes elsewhere', async () => {
    const { dial, wrapper, value } = mountKnob()
    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    await elapse(32)

    value.value = 'dark'
    await nextTick()

    expectDrawnAt(wrapper, 2, 3)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('lets a spring run when the owner takes the value it heads for', async () => {
    const { dial } = mountKnob()
    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    await nextTick()

    // The parent re-rendered with the new value: the spring is not cut short.
    expect(vi.getTimerCount()).toBeGreaterThan(0)
  })

  it('keeps the drag in hand when the owner changes the value under it', async () => {
    const { dial, wrapper, value, updates } = mountKnob()
    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointermove', move(118))

    value.value = 'dark'
    await nextTick()
    expectDrawnAt(wrapper, 0.5, 3)

    // The release decides: the dial was at half a value, and rests there for a moment first.
    await elapse(100)
    await dial.trigger('pointerup', { pointerId: 1 })
    expect(updates).toEqual(['light'])
  })

  it('works without a parent that listens: the knob keeps its own value', async () => {
    const { wrapper } = mountWithApp(Knob, {
      props: { modelValue: 'system', options: THEMES, label: 'Theme' },
    })

    await wrapper.get('[role="slider"]').trigger('keydown', { key: 'ArrowRight' })

    expect(wrapper.emitted('update:modelValue')).toEqual([['light']])
  })

  it('leaves no frame requested when it goes away during a spring', async () => {
    const { dial, wrapper } = mountKnob()
    await dial.trigger('pointerdown', grab(100))
    await dial.trigger('pointerup', { pointerId: 1 })
    expect(vi.getTimerCount()).toBe(1)

    wrapper.unmount()

    expect(vi.getTimerCount()).toBe(0)
  })

  it('lets go of a drag that was in hand when it goes away', async () => {
    const { dial, wrapper } = mountKnob()
    await dial.trigger('pointerdown', grab(100))

    wrapper.unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})
