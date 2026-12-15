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
    expect(declaredTokens.has('--pin-sprite-base')).toBe(true)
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

describe('the PinSwitch stylesheet: the side lever, V3 (DESIGN_SPEC 3.5)', () => {
  /** The declarations of the rule whose only selector is this one (not a shared list). */
  const own = (selector: string): ReadonlyMap<string, string> => {
    const rule = pinRules.find(
      (candidate) =>
        candidate.media.length === 0 &&
        candidate.selectors.length === 1 &&
        candidate.selectors[0] === selector,
    )
    if (rule === undefined) throw new Error(`no rule of its own for ${selector}`)
    return rule.declarations
  }
  const root = own('.pin-switch')
  const md = own('.pin-switch--md')
  const art = own('.pin-switch__art')
  const arm = own('.pin-switch__arm')
  const light = own('.pin-switch__light')
  const lit = own(".pin-switch[aria-checked='true']:not(:disabled) .pin-switch__light")

  it('is a 36x30 box (58x48 for md) drawn from a 40px sprite square (64px), with no margin', () => {
    expect(token('--size-pin-sm')).toBe('40px')
    expect(token('--size-pin-md')).toBe('64px')
    expect(root.get('--ps-sprite')).toBe('var(--size-pin-sm)')
    expect(md.get('--ps-sprite')).toBe('var(--size-pin-md)')
    expect([root.get('--ps-width'), root.get('--ps-height')]).toEqual(['36px', '30px'])
    expect([md.get('--ps-width'), md.get('--ps-height')]).toEqual(['58px', '48px'])
    expect(root.get('inline-size')).toBe('var(--ps-width)')
    expect(root.get('block-size')).toBe('var(--ps-height)')
    expect(root.get('margin')).toBe('0')
  })

  it('reaches 32px tall to the pointer at sm, through a hit box 1px past the box', () => {
    expect(root.get('--ps-hit-y')).toBe('1px')
    expect(md.get('--ps-hit-y')).toBe('0px')
    expect(30 + 2 * Number.parseFloat(root.get('--ps-hit-y') ?? '')).toBe(32)
    const hit = declarationsOf(pinRules, '.pin-switch::before')
    expect(hit.get('position')).toBe('absolute')
    expect(hit.get('inset')).toBe('calc(var(--ps-hit-y) * -1) 0')
  })

  it('centres the sprite square across the box, its top 11.3% of the square above it', () => {
    expect(art.get('inline-size')).toBe('var(--ps-sprite)')
    expect(art.get('block-size')).toBe('var(--ps-sprite)')
    expect(art.get('inset-inline-start')).toBe('calc((var(--ps-width) - var(--ps-sprite)) / 2)')
    expect(art.get('inset-block-start')).toBe('calc(var(--ps-sprite) * -0.113)')
    expect(art.get('pointer-events')).toBe('none')
    // The turning arm is clipped to that square, so its empty corners widen no scroller.
    expect(own('.pin-switch__swing').get('overflow')).toBe('clip')
  })

  it('draws the pin, the base of the theme and the lit base from the sprite tokens', () => {
    expect(arm.get('background-image')).toBe('var(--pin-sprite-grip)')
    expect(own('.pin-switch__base').get('background-image')).toBe('var(--pin-sprite-base)')
    expect(light.get('background-image')).toBe('var(--pin-sprite-lit)')
    expect(arm.get('filter')).toBe('var(--shadow-pin-arm)')
    expect(own('.pin-switch__base').get('filter')).toBe('var(--shadow-pin)')
  })

  it('turns the arm about the pivot from minus the throw (off) to plus the throw (on)', () => {
    expect(token('--pin-throw')).toBe('26')
    expect(token('--pin-pivot')).toBe('0.6949')
    expect(arm.get('transform-origin')).toBe('50% calc(var(--pin-pivot) * 100%)')
    expect(arm.get('transform')).toBe('rotate(calc(var(--pin-throw) * -1deg))')
    expect(
      declarationsOf(pinRules, ".pin-switch[aria-checked='true'] .pin-switch__arm").get(
        'transform',
      ),
    ).toBe('rotate(calc(var(--pin-throw) * 1deg))')
  })

  it('springs the arm in 260ms; the light comes on 150ms late over 140ms and goes out in 80ms', () => {
    expect(token('--pin-spring-duration')).toBe('260ms')
    expect(token('--pin-light-delay')).toBe('150ms')
    expect(arm.get('transition')).toBe('transform var(--pin-spring-duration) var(--ease-spring)')
    expect(light.get('opacity')).toBe('0')
    expect(light.get('transition')).toBe('opacity var(--duration-instant) var(--ease-out-strong)')
    expect(lit.get('opacity')).toBe('1')
    expect(lit.get('transition')).toBe(
      'opacity var(--duration-fast) var(--ease-out-strong) var(--pin-light-delay)',
    )
  })

  it('keeps the light out when disabled, and leaves it out with led false', () => {
    // The rule that lights it excludes :disabled, so a disabled switch that is on stays dark.
    expect(
      pinRules.some((rule) =>
        rule.selectors.some(
          (s) => s.includes(':disabled .pin-switch__light') && !s.includes(':not(:disabled)'),
        ),
      ),
    ).toBe(false)
    expect(declarationsOf(pinRules, '.pin-switch--no-led .pin-switch__light').get('display')).toBe(
      'none',
    )
  })

  it('jumps with the still class and under reduced motion: no transition at all', () => {
    for (const selector of [
      '.pin-switch--still .pin-switch__arm',
      '.pin-switch--still .pin-switch__light',
      ".pin-switch--still[aria-checked='true']:not(:disabled) .pin-switch__light",
    ]) {
      expect(declarationsOf(pinRules, selector).get('transition'), selector).toBe('none')
    }
    const reduced = ['(prefers-reduced-motion: reduce)']
    for (const selector of [
      '.pin-switch__arm',
      '.pin-switch__light',
      ".pin-switch[aria-checked='true']:not(:disabled) .pin-switch__light",
    ]) {
      expect(declarationsOf(pinRules, selector, reduced).get('transition'), selector).toBe('none')
    }
  })

  it('rings the focus 2px, 2px outside the box, in focus-ring (v1.6.15)', () => {
    const ring = declarationsOf(pinRules, '.pin-switch:focus-visible')

    expect(ring.get('outline')).toBe('2px solid var(--focus-ring)')
    expect(ring.get('outline-offset')).toBe('2px')
  })

  it('fades a disabled switch to 40%', () => {
    const disabled = declarationsOf(pinRules, '.pin-switch:disabled')

    expect(disabled.get('opacity')).toBe('0.4')
    expect(disabled.get('cursor')).toBe('default')
  })

  it('does not pan the page under a drag, and shows the grabbing hand during one', () => {
    expect(root.get('touch-action')).toBe('none')
    expect(declarationsOf(pinRules, '.pin-switch--grabbing').get('cursor')).toBe('grabbing')
  })

  it('keeps the picture as it is under forced colors', () => {
    const forced = declarationsOf(pinRules, '.pin-switch__art', ['(forced-colors: active)'])

    expect(forced.get('forced-color-adjust')).toBe('none')
  })

  it('animates with transitions only: the arm, the light, nothing else', () => {
    expect(pinCss).not.toMatch(/animation/)
    const moving = pinRules
      .filter((rule) => rule.declarations.has('transition'))
      .flatMap((rule) => rule.selectors)
    for (const selector of moving) expect(selector).toMatch(/__(?:arm|light)$/)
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

    expect(ring.get('outline')).toBe('2px solid var(--focus-ring)')
    expect(ring.get('outline-offset')).toBe('8px')
    expect(declarationsOf(knobRules, '.knob__label:focus-visible').get('outline')).toBe(
      '2px solid var(--focus-ring)',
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
      throwDeg: Number(token('--pin-throw')),
      preloadDeg: Number(token('--pin-preload')),
      dragSlopPx: Number.parseFloat(token('--pin-drag-slop')),
      rubberBand: Number(token('--pin-rubber-band')),
    })
    expect(token('--pin-drag-slop')).toMatch(/^\d+px$/)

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
