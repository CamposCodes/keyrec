import { describe, expect, it } from 'vitest'
import {
  atRuleBlocks,
  normalizeValue,
  parseRules,
  stripComments,
} from '../../styles/cssTokens.testkit'
import { styleOf } from './primitives.testkit'
import dragRegionSfc from './DragRegion.vue?raw'
import iconButtonSfc from './IconButton.vue?raw'
import levelMeterSfc from './LevelMeter.vue?raw'
import progressBarSfc from './ProgressBar.vue?raw'
import surfaceSfc from './Surface.vue?raw'
import timerSfc from './Timer.vue?raw'

// The look of the primitives (UI-04) is CSS, which jsdom does not apply, so these tests read the
// stylesheets of the components and pin what DESIGN_SPEC 2.9, 3.2, 3.3, 3.9 and 6 say, rule by
// rule. They name tokens, not numbers: that a token has the right value is the business of
// tests/unit/design-tokens.test.ts, and tests/unit/primitives-tokens.test.ts checks that every token
// used here exists and gives the geometry of the spec. The pictures themselves are checked in
// Chromium (the task report), and compared with the prototype by UI-11.

const sfcs = {
  'DragRegion.vue': dragRegionSfc,
  'IconButton.vue': iconButtonSfc,
  'LevelMeter.vue': levelMeterSfc,
  'ProgressBar.vue': progressBarSfc,
  'Surface.vue': surfaceSfc,
  'Timer.vue': timerSfc,
}

const MOTION = '(prefers-reduced-motion: reduce)'
const HOVER = '(hover: hover) and (pointer: fine)'
const TRANSPARENCY = '(prefers-reduced-transparency: reduce)'
const FORCED_COLORS = '(forced-colors: active)'

/** The markup between <template> and its closing tag. */
function templateOf(sfc: string): string {
  const withoutStyles = sfc.replace(/<style[\s\S]*?<\/style>/g, '')
  return /<template>([\s\S]*)<\/template>/.exec(withoutStyles)?.[1] ?? ''
}

/**
 * What the rules for `selector` declare, merged in source order. `media` is the one @media
 * condition around them, or none for the rules outside any.
 */
function declared(css: string, selector: string, media?: string): ReadonlyMap<string, string> {
  const merged = new Map<string, string>()
  for (const rule of parseRules(css)) {
    const sameMedia =
      media === undefined
        ? rule.media.length === 0
        : rule.media.length === 1 && normalizeValue(rule.media[0] ?? '') === normalizeValue(media)
    const matches = rule.selectors.some(
      (candidate) => normalizeValue(candidate) === normalizeValue(selector),
    )
    if (sameMedia && matches) {
      for (const [name, value] of rule.declarations) merged.set(name, value)
    }
  }
  return merged
}

/** Both sides go through normalizeValue, so spacing and case do not matter. */
function expectValue(
  css: string,
  selector: string,
  property: string,
  expected: string,
  media?: string,
): void {
  const found = declared(css, selector, media).get(property)
  const where = `${media === undefined ? '' : `@media ${media} `}${selector} { ${property} }`
  expect(found === undefined ? undefined : normalizeValue(found), where).toBe(
    normalizeValue(expected),
  )
}

function expectNoValue(css: string, selector: string, property: string): void {
  expect(declared(css, selector).get(property), `${selector} { ${property} }`).toBeUndefined()
}

describe('every primitive', () => {
  it('has no static style attribute: the CSP allows none, and Vue drops it (use a class or :style)', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      // `:style` and `v-bind:style` are bound and set through the CSSOM, which the CSP allows.
      expect(templateOf(sfc), name).not.toMatch(/(?<![:\w-])style\s*=/)
    }
  })

  it('has no scoped styles: a scoped rule does not reach what a parent puts in a slot', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      expect(sfc, name).not.toMatch(/<style[^>]*\bscoped\b/)
    }
  })

  it('carries its own stylesheet', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      expect(styleOf(sfc).trim(), name).not.toBe('')
    }
  })

  it('has the pill take the drag rules from DragRegion.vue, which it imports for its stylesheet', () => {
    expect(surfaceSfc).toContain("import './DragRegion.vue'")
  })
})

describe('DragRegion', () => {
  const css = styleOf(dragRegionSfc)

  it('is a 40px row (--size-header-height), a positioning context for a centred title', () => {
    expectValue(css, '.kr-drag-region', 'display', 'flex')
    expectValue(css, '.kr-drag-region', 'align-items', 'center')
    expectValue(css, '.kr-drag-region', 'block-size', 'var(--size-header-height)')
    expectValue(css, '.kr-drag-region', 'position', 'relative')
    expectValue(css, '.kr-drag-region', 'gap', 'var(--space-4)')
  })

  it('sets drag on the region and no-drag on controls, and nothing else', () => {
    const regions = parseRules(css).flatMap((rule) => {
      const region = rule.declarations.get('-webkit-app-region')
      return region === undefined ? [] : [{ selectors: rule.selectors, region, rule }]
    })

    expect(regions.map(({ region }) => region)).toEqual(['drag', 'no-drag'])
    expect(regions[0]?.selectors).toEqual(['.kr-drag'])
    expect(regions.flatMap(({ rule }) => [...rule.declarations.keys()])).toEqual([
      '-webkit-app-region',
      '-webkit-app-region',
    ])
  })
})

describe('Surface', () => {
  const css = styleOf(surfaceSfc)

  it('is the translucent pop-up layer, on the tokens', () => {
    expectValue(css, '.kr-surface', 'background', 'var(--surface-popup)')
    expectValue(
      css,
      '.kr-surface',
      'box-shadow',
      'var(--shadow-popup), inset 0 0 0 1px var(--border-window), inset 0 0.5px 0 var(--border-popup)',
    )
    expectValue(css, '.kr-surface', 'backdrop-filter', 'var(--backdrop-popup)')
    expectValue(css, '.kr-surface', 'color', 'var(--text-primary)')
    expectValue(css, '.kr-surface', 'overflow', 'hidden')
  })

  it('draws the outline of increased contrast and High Contrast through the token', () => {
    expectValue(css, '.kr-surface', 'outline', 'var(--outline-contrast)')
    expectValue(css, '.kr-surface', 'outline-offset', '-1px')
  })

  it('fills its parent, which is the window', () => {
    expectValue(css, '.kr-surface', 'inline-size', '100%')
    expectValue(css, '.kr-surface', 'block-size', '100%')
    expectValue(css, '.kr-surface', 'box-sizing', 'border-box')
  })

  it('is the panel of DESIGN_SPEC 2.5 and 2.6: padding and gap --space-6, radius --radius-popup', () => {
    expectValue(css, '.kr-surface--panel', 'display', 'flex')
    expectValue(css, '.kr-surface--panel', 'flex-direction', 'column')
    expectValue(css, '.kr-surface--panel', 'padding', 'var(--space-6)')
    expectValue(css, '.kr-surface--panel', 'gap', 'var(--space-6)')
    expectValue(css, '.kr-surface--panel', 'border-radius', 'var(--radius-popup)')
  })

  it('is the pill of DESIGN_SPEC 4.4: a row, padding 0 16 at both ends, gap 6, fully round, children do not shrink', () => {
    expectValue(css, '.kr-surface--pill', 'display', 'flex')
    expectValue(css, '.kr-surface--pill', 'align-items', 'center')
    expectValue(css, '.kr-surface--pill', 'padding', '0 var(--space-6)')
    expectValue(css, '.kr-surface--pill', 'gap', 'var(--space-3)')
    expectValue(css, '.kr-surface--pill', 'border-radius', 'var(--radius-pill)')
    expectValue(css, '.kr-surface--pill > *', 'flex', 'none')
  })

  it("leaves the pill's ⋯ button at the 28px of every IconButton (DESIGN_SPEC 4.4, the hit target minimum; it was 24)", () => {
    expectNoValue(css, '.kr-surface--pill', '--kr-icon-button-inline-size')
  })

  it('paints the tint only over a native material, with no CSS blur', () => {
    expectValue(css, '.kr-surface--native', 'backdrop-filter', 'none')
    expectNoValue(css, '.kr-surface--native', 'background')
  })

  it('paints the solid surface at 96% where there is no native material (DESIGN_SPEC 2.9)', () => {
    expectValue(
      css,
      '.kr-surface--solid',
      'background',
      'color-mix(in srgb, var(--surface-popup-solid) 96%, transparent)',
    )
    expectValue(css, '.kr-surface--solid', 'backdrop-filter', 'none')
    // The window ends at the surface: an outer shadow would only leave grey in the corners.
    expectValue(
      css,
      '.kr-surface--solid',
      'box-shadow',
      'inset 0 0 0 1px var(--border-window), inset 0 0.5px 0 var(--border-popup)',
    )
  })

  it('is fully opaque with reduced transparency', () => {
    expectValue(css, '.kr-surface--solid', 'background', 'var(--surface-popup-solid)', TRANSPARENCY)
  })
})

describe('Timer', () => {
  const css = styleOf(timerSfc)

  it('sets the large timer in type.timer and the pill timer in type.timerSm, with tabular digits', () => {
    expectValue(css, '.kr-timer--lg', 'font', 'var(--type-timer)')
    expectValue(css, '.kr-timer--lg', 'letter-spacing', 'var(--type-timer-tracking)')
    expectValue(css, '.kr-timer--lg', 'font-feature-settings', 'var(--type-timer-features)')
    expectValue(css, '.kr-timer--sm', 'font', 'var(--type-timer-sm)')
    expectValue(css, '.kr-timer--sm', 'letter-spacing', 'var(--type-timer-sm-tracking)')
    expectValue(css, '.kr-timer--sm', 'font-feature-settings', 'var(--type-timer-sm-features)')
    expectValue(css, '.kr-timer--lg', 'font-variant-numeric', 'tabular-nums')
    expectValue(css, '.kr-timer--sm', 'font-variant-numeric', 'tabular-nums')
    expectValue(css, '.kr-timer', 'white-space', 'nowrap')
  })

  it('sets font-variant-numeric after the font shorthand, which would reset it (seen in Chromium)', () => {
    for (const selector of ['.kr-timer--lg', '.kr-timer--sm']) {
      const properties = [...declared(css, selector).keys()]
      expect(properties.indexOf('font-variant-numeric'), selector).toBeGreaterThan(
        properties.indexOf('font'),
      )
    }
  })

  it('draws the digits in the primary text colour and the colons in the tertiary one', () => {
    expectValue(css, '.kr-timer', 'color', 'var(--text-primary)')
    expectValue(css, '.kr-timer__colon', 'color', 'var(--text-tertiary)')
  })

  it('blinks the paused digits between 100% and 50% every second; with reduced motion they stop and turn secondary', () => {
    expectValue(css, '.kr-timer--paused', 'animation', 'kr-timer-blink 1s linear infinite')
    const blocks = atRuleBlocks(css, '@keyframes kr-timer-blink')
    expect(blocks).toHaveLength(1)
    const body = normalizeValue(blocks[0]?.body ?? '')
    expect(body).toContain('opacity: 1')
    expect(body).toContain('opacity: 0.5')

    expectValue(css, '.kr-timer--paused', 'animation', 'none', MOTION)
    // Not opacity: the static dim has to keep 4.5:1 (axe-core measured 3.1:1 for 50% opacity).
    expectValue(css, '.kr-timer--paused', 'color', 'var(--text-secondary)', MOTION)
    expect(declared(css, '.kr-timer--paused', MOTION).has('opacity')).toBe(false)
  })
})

describe('LevelMeter', () => {
  const css = styleOf(levelMeterSfc)

  it('has bars 3px wide with a 2px gap, 16px high or 24px with size="lg" (DESIGN_SPEC 3.3)', () => {
    expectValue(css, '.kr-level-meter__bar', 'inline-size', '3px')
    expectValue(css, '.kr-level-meter', 'gap', '2px')
    expectValue(css, '.kr-level-meter', 'block-size', '16px')
    expectValue(css, '.kr-level-meter--lg', 'block-size', '24px')
    expectValue(css, '.kr-level-meter__bar', 'block-size', '100%')
    expectValue(css, '.kr-level-meter__bar', 'border-radius', 'var(--radius-xs)')
  })

  it('comes to 58px for 12 bars and 38px for the 8 bars of the pill (DESIGN_SPEC 4.4)', () => {
    const bar = Number.parseFloat(declared(css, '.kr-level-meter__bar').get('inline-size') ?? '')
    const gap = Number.parseFloat(declared(css, '.kr-level-meter').get('gap') ?? '')
    const widthOf = (bars: number): number => bars * bar + (bars - 1) * gap

    expect(widthOf(12)).toBe(58)
    expect(widthOf(8)).toBe(38)
  })

  it('keeps its size in a flex row, and its colours in Windows High Contrast', () => {
    expectValue(css, '.kr-level-meter', 'flex', 'none')
    expectValue(css, '.kr-level-meter', 'forced-color-adjust', 'none')
  })

  it('lays an unlit bar on the track: the sunken surface with meter-track over it', () => {
    expectValue(css, '.kr-level-meter__bar', 'background', 'var(--surface-sunken)')
    expectValue(css, '.kr-level-meter__bar', 'box-shadow', 'inset 0 0 0 100px var(--meter-track)')
  })

  it('gives each zone its colour token, and a lit bar the colour of its zone', () => {
    expectValue(css, '.kr-level-meter__bar--low', '--kr-bar', 'var(--meter-bar-low)')
    expectValue(css, '.kr-level-meter__bar--mid', '--kr-bar', 'var(--meter-bar-mid)')
    expectValue(css, '.kr-level-meter__bar--high', '--kr-bar', 'var(--meter-bar-high)')
    expectValue(css, '.kr-level-meter__bar.is-lit', 'background', 'var(--kr-bar)')
    expectValue(css, '.kr-level-meter__bar.is-peak', 'background', 'var(--kr-bar)')
  })

  it('lights a bar at once and lets it go dark over 300 ms (attack and release)', () => {
    expectValue(
      css,
      '.kr-level-meter__bar',
      'transition',
      'background-color 300ms linear, box-shadow 300ms linear',
    )
    expectValue(css, '.kr-level-meter__bar.is-lit', 'transition-duration', '0s')
    expectValue(css, '.kr-level-meter__bar.is-peak', 'transition-duration', '0s')
  })

  it('draws the peak-hold tick at 90%, and has no transition with reduced motion', () => {
    expectValue(css, '.kr-level-meter__bar.is-peak', 'opacity', '0.9')
    expectValue(css, '.kr-level-meter__bar', 'transition', 'none', MOTION)
  })

  it('strokes an unavailable input in text.secondary and a channel that is off in text.tertiary (3.3, point 8)', () => {
    expectValue(css, '.kr-level-meter__cut-line', 'stroke', 'var(--text-secondary)')
    expectValue(
      css,
      '.kr-level-meter--off .kr-level-meter__cut-line',
      'stroke',
      'var(--text-tertiary)',
    )
    expectValue(css, '.kr-level-meter--off', 'position', 'relative')
  })
})

describe('ProgressBar', () => {
  const css = styleOf(progressBarSfc)
  const indeterminateFill = '.kr-progress--indeterminate .kr-progress__fill'

  it('is a 4px fully rounded bar on the sunken track, filled with the info colour', () => {
    expectValue(css, '.kr-progress', 'block-size', '4px')
    expectValue(css, '.kr-progress', 'border-radius', 'var(--radius-pill)')
    expectValue(css, '.kr-progress', 'background', 'var(--surface-sunken)')
    expectValue(css, '.kr-progress', 'box-shadow', 'inset 0 0 0 100px var(--meter-track)')
    expectValue(css, '.kr-progress__fill', 'background', 'var(--info)')
    expectValue(css, '.kr-progress__fill', 'border-radius', 'inherit')
  })

  it('takes its width from the custom property that the component sets from script', () => {
    expectValue(css, '.kr-progress__fill', 'inline-size', 'var(--kr-progress, 0%)')
    expectValue(
      css,
      '.kr-progress__fill',
      'transition',
      'inline-size var(--duration-base) var(--ease-out)',
    )
  })

  it('runs a segment of 30% across the track every 1.2 s when indeterminate', () => {
    expectValue(css, indeterminateFill, 'inline-size', '30%')
    expectValue(css, indeterminateFill, 'transition', 'none')
    const animation = declared(css, indeterminateFill).get('animation') ?? ''
    expect(animation).toContain('kr-progress-run 1.2s')
    expect(animation).toContain('infinite')
    const run = normalizeValue(atRuleBlocks(css, '@keyframes kr-progress-run')[0]?.body ?? '')
    expect(run).toContain('translatex(-100%)')
    expect(run).toContain('translatex(340%)')
  })

  it('becomes the whole track, fading slowly, with reduced motion', () => {
    expectValue(css, indeterminateFill, 'inline-size', '100%', MOTION)
    expectValue(
      css,
      indeterminateFill,
      'animation',
      'kr-progress-fade 1.6s ease-in-out infinite',
      MOTION,
    )
    expectValue(css, '.kr-progress__fill', 'transition', 'none', MOTION)
  })

  it('outlines the track and fills with Highlight in Windows High Contrast', () => {
    expectValue(css, '.kr-progress', 'outline', '1px solid ButtonBorder', FORCED_COLORS)
    expectValue(css, '.kr-progress__fill', 'background', 'Highlight', FORCED_COLORS)
    expectValue(css, '.kr-progress__fill', 'forced-color-adjust', 'none', FORCED_COLORS)
  })
})

describe('IconButton', () => {
  const css = styleOf(iconButtonSfc)

  it('is 28x28, flat, radius-sm, the icon in the secondary text colour (DESIGN_SPEC 3.9)', () => {
    expectValue(css, '.kr-icon-button', 'inline-size', 'var(--kr-icon-button-inline-size, 28px)')
    expectValue(css, '.kr-icon-button', 'block-size', '28px')
    expectValue(css, '.kr-icon-button', 'border-radius', 'var(--radius-sm)')
    expectValue(css, '.kr-icon-button', 'background', 'transparent')
    expectValue(css, '.kr-icon-button', 'color', 'var(--text-secondary)')
    expectValue(css, '.kr-icon-button', 'flex', 'none')
  })

  it('draws any svg inside at 16px, stroke 1.75, round caps and joins, in currentColor', () => {
    expectValue(css, '.kr-icon-button svg', 'inline-size', '16px')
    expectValue(css, '.kr-icon-button svg', 'block-size', '16px')
    expectValue(css, '.kr-icon-button svg', 'stroke', 'currentColor')
    expectValue(css, '.kr-icon-button svg', 'stroke-width', '1.75')
    expectValue(css, '.kr-icon-button svg', 'stroke-linecap', 'round')
    expectValue(css, '.kr-icon-button svg', 'stroke-linejoin', 'round')
    expectValue(css, '.kr-icon-button svg', 'fill', 'none')
  })

  it('hovers only on a fine pointer, and fills the sunken surface', () => {
    const hoverRules = parseRules(css).filter((rule) =>
      rule.selectors.some((selector) => selector.includes(':hover')),
    )

    expect(hoverRules.length).toBeGreaterThan(0)
    for (const rule of hoverRules) {
      const conditions = rule.media.map(normalizeValue)
      // Windows High Contrast has its own hover rule, which must not depend on a fine pointer.
      if (!conditions.includes(normalizeValue(FORCED_COLORS))) {
        expect(conditions, rule.selectors.join()).toContain(normalizeValue(HOVER))
      }
    }
    const hover = '.kr-icon-button:hover:not(:disabled)'
    expectValue(css, hover, 'background', 'var(--surface-sunken)', HOVER)
    expectValue(css, hover, 'color', 'var(--text-primary)', HOVER)
  })

  it('scales to 94% when pressed, and not with reduced motion', () => {
    const active = '.kr-icon-button:active:not(:disabled)'

    expectValue(css, active, 'transform', 'scale(0.94)')
    expectValue(css, active, 'transform', 'none', MOTION)
    expectValue(css, '.kr-icon-button', 'transition', 'none', MOTION)
  })

  it('has the border of a native button in Windows High Contrast, in the highlight colour on hover and press', () => {
    expectValue(css, '.kr-icon-button', 'border', '1px solid ButtonBorder', FORCED_COLORS)
    expectValue(
      css,
      '.kr-icon-button:hover:not(:disabled)',
      'border-color',
      'Highlight',
      FORCED_COLORS,
    )
  })

  it('never removes the focus ring: the global :focus-visible ring draws it', () => {
    expect(stripComments(css)).not.toMatch(/outline\s*:\s*(none|0)\b/)
  })
})
