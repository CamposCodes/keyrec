import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseRules, stripComments } from '../../src/renderer/styles/cssTokens.testkit'
import {
  KNOB_MOTION_DEFAULTS,
  PIN_MOTION_DEFAULTS,
} from '../../src/renderer/components/hardware/tokens'

// UI-03b. jsdom does not apply component CSS, so the stylesheets of the hardware controls are read
// as text here: every token they name has to exist in tokens.css (UI-01), nothing in a template may
// be a static style attribute (the CSP of the app drops it), the rules have to carry the values of
// DESIGN_SPEC 3.5 and 3.10 through the tokens, and the constants that the scripts fall back on have
// to be the ones of the tokens. What the rules do to a drawn control is measured in Chromium by
// tests/visual/hardware/hardware.spec.ts.

const rendererDir = resolve(import.meta.dirname, '../../src/renderer')
const hardwareDir = join(rendererDir, 'components/hardware')
// A checkout may have CR LF line endings; the patterns below match LF.
const read = (path: string): string => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')

const FILES = ['PinSwitch.vue', 'Knob.vue', 'HardwareGallery.vue'] as const
const SOURCES: Record<string, string> = Object.fromEntries(
  FILES.map((file) => [file, read(join(hardwareDir, file))]),
)

const styleOf = (source: string): string =>
  [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1] ?? '').join('\n')

const templateOf = (source: string): string =>
  /<template>([\s\S]*)<\/template>/.exec(source.replace(/<style[\s\S]*?<\/style>/g, ''))?.[1] ?? ''

const tokensCss = stripComments(read(join(rendererDir, 'styles/tokens.css')))

/** Custom properties tokens.css declares, whatever the block (the registered sprites included). */
const declaredTokens = new Set(
  [...tokensCss.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1] ?? ''),
)

/** The value of a custom property in the theme independent block of tokens.css. */
function token(name: string): string {
  const match = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(tokensCss)
  if (match?.[1] === undefined) throw new Error(`${name} is not in tokens.css`)
  return match[1].trim()
}

/** What a script sets on a control through its style binding. The stylesheet reads it. */
const SET_FROM_SCRIPT = new Set(['--kx', '--ky', '--tx', '--ty'])

const pinCss = stripComments(styleOf(SOURCES['PinSwitch.vue'] ?? ''))
const knobCss = stripComments(styleOf(SOURCES['Knob.vue'] ?? ''))
const pinRules = parseRules(pinCss)
const knobRules = parseRules(knobCss)

/** The declarations of the rule with exactly this selector, outside any @media block. */
function declarationsOf(
  rules: ReturnType<typeof parseRules>,
  selector: string,
  media: readonly string[] = [],
): ReadonlyMap<string, string> {
  const rule = rules.find(
    (candidate) =>
      candidate.selectors.includes(selector) &&
      candidate.media.length === media.length &&
      candidate.media.every((condition, index) => condition === media[index]),
  )
  if (rule === undefined) throw new Error(`no rule for ${selector} in ${media.join(' and ')}`)
  return rule.declarations
}

describe('the stylesheets of the hardware controls', () => {
  it('found the tokens of UI-01 to check against', () => {
    expect(declaredTokens.size).toBeGreaterThan(100)
    expect(declaredTokens.has('--pin-sprite-0')).toBe(true)
    expect(declaredTokens.has('--knob-sprite-crista')).toBe(true)
  })

  it.each(Object.entries(SOURCES))(
    '%s names only tokens that tokens.css declares',
    (file, source) => {
      const css = stripComments(styleOf(source))
      const own = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1] ?? ''))
      const used = [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1] ?? '')

      const unknown = used.filter(
        (name) => !declaredTokens.has(name) && !own.has(name) && !SET_FROM_SCRIPT.has(name),
      )
      expect(unknown, file).toEqual([])
      expect(used.length, file).toBeGreaterThan(0)
    },
  )

  it.each(Object.entries(SOURCES))(
    '%s has no static style attribute in its template',
    (file, source) => {
      // A static style="" is markup: the CSP of the app drops it, and so does Vue's static hoisting.
      // A bound :style is set from script, which the CSP allows.
      expect(templateOf(source), file).not.toMatch(/\sstyle\s*=/)
    },
  )

  it.each([...FILES, 'knobMath.ts', 'tokens.ts', 'types.ts', 'index.ts', 'gallery.testkit.ts'])(
    '%s does not spell the words that the bundle scan of the app looks for',
    (file) => {
      // ARCH-08 greps the renderer bundle for the two forms of running a string as code, comments
      // included. This matches the word anywhere in the file, so even a longer one trips it.
      const source = file.endsWith('.vue') ? SOURCES[file] : read(join(hardwareDir, file))
      expect(source?.toLowerCase()).not.toContain('ev' + 'al')
      expect(source).not.toContain('new Func' + 'tion')
    },
  )

  it('lets no color literal into a stylesheet: tokens, system colors and keywords only', () => {
    for (const css of [pinCss, knobCss]) {
      expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
      expect(css).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i)
    }
  })
})

describe('the PinSwitch stylesheet (DESIGN_SPEC 3.5)', () => {
  const root = declarationsOf(pinRules, '.pin-switch')

  it('is a 44px square (64px for md) whose negative margins trim the layout box to 24x28 (40x52)', () => {
    expect(token('--size-pin-sm')).toBe('44px')
    expect(token('--size-pin-md')).toBe('64px')
    expect(root.get('--ps-size')).toBe('var(--size-pin-sm)')
    expect(root.get('inline-size')).toBe('var(--ps-size)')
    expect(root.get('block-size')).toBe('var(--ps-size)')
    expect(root.get('margin')).toBe('calc(var(--ps-trim-y) * -1) calc(var(--ps-trim-x) * -1)')

    // sm: 44 - 2 * 10 = 24 wide, 44 - 2 * 8 = 28 tall. md: 64 - 2 * 12 = 40 wide, 64 - 2 * 6 = 52.
    const md = declarationsOf(pinRules, '.pin-switch--md')
    expect(md.get('--ps-size')).toBe('var(--size-pin-md)')
    const trim = (rule: ReadonlyMap<string, string>, axis: 'x' | 'y'): number =>
      Number.parseFloat(rule.get(`--ps-trim-${axis}`) ?? '')
    expect([44 - 2 * trim(root, 'x'), 44 - 2 * trim(root, 'y')]).toEqual([24, 28])
    expect([64 - 2 * trim(md, 'x'), 64 - 2 * trim(md, 'y')]).toEqual([40, 52])
  })

  it('draws the five frames as the layers of one background, in the order of the tokens', () => {
    const pin = declarationsOf(pinRules, '.pin-switch__pin')

    expect(pin.get('background-image')?.replace(/\s+/g, ' ')).toBe(
      [0, 1, 2, 3, 4].map((frame) => `var(--pin-sprite-${String(frame)})`).join(', '),
    )
    expect(pin.get('filter')).toBe('var(--shadow-pin)')
    expect(pin.get('pointer-events')).toBe('none')
  })

  it('sizes only the layer of the current frame', () => {
    for (const frame of [0, 1, 2, 3, 4]) {
      const sizes = declarationsOf(
        pinRules,
        `.pin-switch[data-frame='${String(frame)}'] .pin-switch__pin`,
      )
        .get('background-size')
        ?.split(',')
        .map((size) => size.trim())
      expect(sizes, `frame ${String(frame)}`).toHaveLength(5)
      expect(
        sizes?.flatMap((size, layer) => (size === '100% 100%' ? [layer] : [])),
        `frame ${String(frame)}`,
      ).toEqual([frame])
    }
    expect(
      declarationsOf(pinRules, '.pin-switch__pin').get('background-size')?.replace(/\s+/g, ' '),
    ).toBe('0 0, 0 0, 0 0, 0 0, 0 0')
  })

  it('rings the focus 2px, 6px inside the square', () => {
    const ring = declarationsOf(pinRules, '.pin-switch:focus-visible')

    expect(ring.get('outline')).toBe('2px solid var(--focus)')
    expect(ring.get('outline-offset')).toBe('-6px')
  })

  it('fades a disabled switch to 40%', () => {
    const disabled = declarationsOf(pinRules, '.pin-switch:disabled')

    expect(disabled.get('opacity')).toBe('0.4')
    expect(disabled.get('cursor')).toBe('default')
  })

  it('does not scroll the page under a vertical flick', () => {
    expect(root.get('touch-action')).toBe('none')
  })

  it('keeps the picture as it is under forced colors', () => {
    const forced = declarationsOf(pinRules, '.pin-switch__pin', ['(forced-colors: active)'])

    expect(forced.get('forced-color-adjust')).toBe('none')
  })

  it('has no transition: the walk of the frames is script (reduced motion is instant there)', () => {
    expect(pinCss).not.toMatch(/transition/)
    expect(pinCss).not.toMatch(/animation/)
  })
})

describe('the Knob stylesheet (DESIGN_SPEC 3.10)', () => {
  const root = declarationsOf(knobRules, '.knob')

  it('is as wide as its container and size + 56px tall, from the size tokens', () => {
    expect(token('--size-knob')).toBe('52px')
    expect(token('--size-knob-lg')).toBe('56px')
    expect(root.get('--kn-size')).toBe('var(--size-knob)')
    expect(declarationsOf(knobRules, '.knob--lg').get('--kn-size')).toBe('var(--size-knob-lg)')
    expect(root.get('block-size')).toBe('calc(var(--kn-size) + 56px)')
    expect(root.get('inline-size')).toBe('100%')
  })

  it('centers the dial a little below the middle of the box, and sizes it by the token', () => {
    const dial = declarationsOf(knobRules, '.knob__dial')

    expect(root.get('--kn-cy')).toBe('54%')
    expect(dial.get('top')).toBe('var(--kn-cy)')
    expect(dial.get('left')).toBe('50%')
    expect(dial.get('inline-size')).toBe('var(--kn-size)')
    expect(dial.get('block-size')).toBe('var(--kn-size)')
    expect(dial.get('margin')).toBe('calc(var(--kn-size) / -2) 0 0 calc(var(--kn-size) / -2)')
    expect(dial.get('border-radius')).toBe('50%')
    expect(dial.get('filter')).toBe('var(--shadow-knob)')
    expect(dial.get('touch-action')).toBe('none')
  })

  it('draws the sheet of --knob-frames frames, with the 14% of padding around the body', () => {
    const frame = declarationsOf(knobRules, '.knob__frame')

    expect(frame.get('background-image')).toBe('var(--knob-sprite-crista)')
    expect(frame.get('background-size')).toBe('calc(var(--knob-frames) * 100%) 100%')
    expect(frame.get('inset')).toBe('-14%')
    expect(frame.get('pointer-events')).toBe('none')
    expect(token('--knob-frames')).toBe('31')
  })

  it('puts a 3px dot at 55% and the label of each detent around the dial', () => {
    const tick = declarationsOf(knobRules, '.knob__tick')
    const label = declarationsOf(knobRules, '.knob__label')

    expect(tick.get('inline-size')).toBe('3px')
    expect(tick.get('block-size')).toBe('3px')
    expect(tick.get('opacity')).toBe('0.55')
    expect(tick.get('left')).toBe('calc(50% + var(--kx) * (var(--kn-size) / 2 + 7px))')
    expect(tick.get('top')).toBe('calc(var(--kn-cy) + var(--ky) * (var(--kn-size) / 2 + 7px))')
    expect(label.get('left')).toBe('calc(50% + var(--kx) * (var(--kn-size) / 2 + 11px))')
    expect(label.get('top')).toBe('calc(var(--kn-cy) + var(--ky) * (var(--kn-size) / 2 + 11px))')
    expect(label.get('transform')).toBe('translate(var(--tx), var(--ty))')
  })

  it('sets the labels in Sora 11px, the current one 600 in the primary text color', () => {
    const label = declarationsOf(knobRules, '.knob__label')
    const now = declarationsOf(knobRules, '.knob__label.is-current')

    expect(label.get('font')).toBe('400 11px/13px var(--font-ui)')
    expect(label.get('color')).toBe('var(--text-secondary)')
    expect(label.get('min-block-size')).toBe('24px')
    expect(label.get('padding')).toBe('5px 3px')
    expect(now.get('font-weight')).toBe('600')
    expect(now.get('color')).toBe('var(--text-primary)')
    expect(token('--font-ui')).toMatch(/^'Sora',/)
  })

  it('rings the focus of the dial 2px, 8px out, and of a label 2px', () => {
    const ring = declarationsOf(knobRules, '.knob__dial:focus-visible')

    expect(ring.get('outline')).toBe('2px solid var(--focus)')
    expect(ring.get('outline-offset')).toBe('8px')
    expect(declarationsOf(knobRules, '.knob__label:focus-visible').get('outline')).toBe(
      '2px solid var(--focus)',
    )
  })

  it('presses to scale(.97) over 120ms with the strong ease-out', () => {
    const dial = declarationsOf(knobRules, '.knob__dial')
    const grabbing = declarationsOf(knobRules, '.knob--grabbing .knob__dial')

    expect(root.get('--kn-press-scale')).toBe('0.97')
    expect(root.get('--kn-press-duration')).toBe('120ms')
    expect(dial.get('transition')).toBe('transform var(--kn-press-duration) var(--ease-out-strong)')
    expect(grabbing.get('transform')).toBe('scale(var(--kn-press-scale))')
    expect(grabbing.get('cursor')).toBe('grabbing')
    expect(token('--ease-out-strong')).toBe('cubic-bezier(0.23, 1, 0.32, 1)')
  })

  it('lifts a label under the pointer on a fine pointer only', () => {
    const fine = declarationsOf(knobRules, '.knob__label:where(:hover:not(:disabled))', [
      '(hover: hover) and (pointer: fine)',
    ])

    expect(fine.get('color')).toBe('var(--text-primary)')
    expect(fine.get('text-decoration')).toBe('underline')
    // The one other mention of :hover is the rule above.
    const hovers = knobRules.filter((rule) =>
      rule.selectors.some((selector) => selector.includes(':hover')),
    )
    expect(hovers).toHaveLength(1)
    expect(hovers[0]?.media).toEqual(['(hover: hover) and (pointer: fine)'])
  })

  it('fades a disabled knob to 40% and takes the grab cursor off it', () => {
    expect(declarationsOf(knobRules, '.knob--disabled').get('opacity')).toBe('0.4')
    // One rule for the dial and the labels: a list of two selectors.
    expect(declarationsOf(knobRules, '.knob--disabled .knob__dial').get('cursor')).toBe('default')
    expect(declarationsOf(knobRules, '.knob--disabled .knob__label').get('cursor')).toBe('default')
  })

  it('makes every change instant under reduced motion, the press included', () => {
    expect(
      declarationsOf(knobRules, '.knob__dial', ['(prefers-reduced-motion: reduce)']).get(
        'transition',
      ),
    ).toBe('none')
  })

  it('keeps the picture and names a color for the dots under forced colors', () => {
    const forced = ['(forced-colors: active)']

    expect(declarationsOf(knobRules, '.knob__frame', forced).get('forced-color-adjust')).toBe(
      'none',
    )
    const tick = declarationsOf(knobRules, '.knob__tick', forced)
    expect(tick.get('forced-color-adjust')).toBe('none')
    expect(tick.get('background')).toBe('CanvasText')
    expect(declarationsOf(knobRules, '.knob--disabled .knob__label', forced).get('color')).toBe(
      'GrayText',
    )
  })
})

describe('the constants that the scripts fall back on', () => {
  it('are the values of the tokens', () => {
    expect(PIN_MOTION_DEFAULTS).toEqual({
      frameStepMs: Number.parseFloat(token('--pin-frame-step')),
      flickPx: Number.parseFloat(token('--pin-flick-threshold')),
    })
    expect(token('--pin-frame-step')).toMatch(/^\d+ms$/)
    expect(token('--pin-flick-threshold')).toMatch(/^\d+px$/)

    const knob = (name: string): number => Number(token(`--knob-${name}`))
    expect(KNOB_MOTION_DEFAULTS).toEqual({
      frames: knob('frames'),
      angleStart: knob('angle-start'),
      angleStep: knob('angle-step'),
      sweep3: knob('sweep-3'),
      sweep4: knob('sweep-4'),
      dragPerDetentPx: Number.parseFloat(token('--knob-drag-per-detent')),
      springPeriodMs: Number.parseFloat(token('--knob-spring-period')),
      rubberBand: knob('rubber-band'),
    })
    expect(token('--knob-drag-per-detent')).toMatch(/^\d+px$/)
    expect(token('--knob-spring-period')).toMatch(/^\d+ms$/)
  })
})
