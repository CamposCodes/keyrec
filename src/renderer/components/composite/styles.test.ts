import { describe, expect, it } from 'vitest'
import {
  atRuleBlocks,
  normalizeValue,
  parseRules,
  stripComments,
} from '../../styles/cssTokens.testkit'
import { styleOf } from '../primitives/primitives.testkit'
import iconSfc from './Icon.vue?raw'
import menuSfc from './Menu.vue?raw'
import selectSfc from './Select.vue?raw'
import sourcePickerSfc from './SourcePicker.vue?raw'
import sourceRowSfc from './SourceRow.vue?raw'
import toastHostSfc from './ToastHost.vue?raw'
import toastSfc from './Toast.vue?raw'
import transcriptSfc from './TranscriptView.vue?raw'

// The look of the composite components (UI-12) is CSS, which jsdom does not apply, so these tests
// read the stylesheets of the components and pin what DESIGN_SPEC 3.4 to 3.9 and 6 say, rule by
// rule, the way the primitives' tests do. They name tokens, not numbers: that a token has the right
// value is the business of tests/unit/design-tokens.test.ts, and tests/unit/composite-tokens.test.ts
// checks that every token used here exists. The pictures themselves are measured in Chromium by
// tests/visual/composite/composite.spec.ts.

const sfcs = {
  'Icon.vue': iconSfc,
  'Menu.vue': menuSfc,
  'Select.vue': selectSfc,
  'SourcePicker.vue': sourcePickerSfc,
  'SourceRow.vue': sourceRowSfc,
  'Toast.vue': toastSfc,
  'ToastHost.vue': toastHostSfc,
  'TranscriptView.vue': transcriptSfc,
}

const MOTION = '(prefers-reduced-motion: reduce)'
const HOVER = '(hover: hover) and (pointer: fine)'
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

/** The body of the one `@keyframes` block with this name, normalized. */
function keyframes(css: string, name: string): string {
  const blocks = atRuleBlocks(css, `@keyframes ${name}`)
  expect(blocks, name).toHaveLength(1)
  return normalizeValue(blocks[0]?.body ?? '')
}

describe('every composite component', () => {
  it('has no static style attribute: the CSP allows none, and Vue drops it (use a class or :style)', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      expect(templateOf(sfc), name).not.toMatch(/(?<![:\w-])style\s*=/)
    }
  })

  it('has no scoped styles: a scoped rule does not reach what a parent puts in a slot or a popover', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      expect(sfc, name).not.toMatch(/<style[^>]*\bscoped\b/)
    }
  })

  it('carries its own stylesheet, with its classes under the kr- prefix', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      const css = stripComments(styleOf(sfc))
      expect(css.trim(), name).not.toBe('')
      const classes = [...css.matchAll(/\.([a-z][\w-]*)/g)].map((match) => match[1] ?? '')
      for (const cls of classes) {
        // A state class (is-active) or a class of the primitives (kr-level-meter) is also fine.
        expect(cls, `${name} .${cls}`).toMatch(/^(kr-|is-)/)
      }
    }
  })

  it('never reaches for the clipboard, which the permission policy denies (the Done view copies through main)', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      expect(sfc, name).not.toMatch(/navigator\.clipboard|execCommand/)
    }
  })
})

describe('Icon', () => {
  const css = styleOf(iconSfc)

  it('keeps its size in a flex row', () => {
    expectValue(css, '.kr-icon', 'flex', 'none')
  })

  it('sets its drawing as attributes, which the CSP allows, and not in the stylesheet', () => {
    const template = templateOf(iconSfc)

    expect(template).toContain('stroke="currentColor"')
    expect(template).toContain('stroke-width="1.75"')
    expect(template).toContain('stroke-linecap="round"')
    expect(template).toContain('stroke-linejoin="round"')
    expect(template).toContain('fill="none"')
  })
})

describe('Menu (DESIGN_SPEC 3.6)', () => {
  const css = styleOf(menuSfc)

  it('is surface.raised with radius.md, shadow.menu and 4px of padding', () => {
    expectValue(css, '.kr-menu', 'background', 'var(--surface-raised)')
    expectValue(css, '.kr-menu', 'border-radius', 'var(--radius-md)')
    expectValue(css, '.kr-menu', 'box-shadow', 'var(--shadow-menu)')
    expectValue(css, '.kr-menu', 'padding', 'var(--space-2)')
    expectValue(css, '.kr-menu', 'color', 'var(--text-primary)')
  })

  it('is at least 180px wide, and never wider than the content of the panel', () => {
    expectValue(css, '.kr-menu', 'min-inline-size', '180px')
    expectValue(
      css,
      '.kr-menu',
      'max-inline-size',
      'calc(var(--size-popup-width) - 2 * var(--space-6))',
    )
  })

  it('sets its text in type.body', () => {
    expectValue(css, '.kr-menu', 'font', 'var(--type-body)')
    expectValue(css, '.kr-menu', 'letter-spacing', 'var(--type-body-tracking)')
  })

  it('is a fixed box that usePopup places, with no display of its own (a closed popover stays hidden)', () => {
    expectValue(css, '.kr-menu', 'position', 'fixed')
    expectValue(css, '.kr-menu', 'margin', '0')
    expectNoValue(css, '.kr-menu', 'display')
  })

  it('does not drag the window: a press on the list belongs to the list', () => {
    expectValue(css, '.kr-menu', '-webkit-app-region', 'no-drag')
  })

  it('draws the outline of increased contrast and High Contrast through the token', () => {
    expectValue(css, '.kr-menu', 'outline', 'var(--outline-contrast)')
    expectValue(css, '.kr-menu', 'outline-offset', '-1px')
  })

  it('has entries 26px tall, radius.sm, with 8px of side padding', () => {
    expectValue(css, '.kr-menu__item', 'block-size', '26px')
    expectValue(css, '.kr-menu__item', 'border-radius', 'var(--radius-sm)')
    expectValue(css, '.kr-menu__item', 'padding', '0 var(--space-4)')
    expectValue(css, '.kr-menu__item', 'inline-size', '100%')
    expectValue(css, '.kr-menu__item', 'font', 'inherit')
  })

  it('puts the shortcut on the right in type.mono, in text-secondary (DESIGN_SPEC 6)', () => {
    expectValue(css, '.kr-menu__shortcut', 'margin-inline-start', 'auto')
    expectValue(css, '.kr-menu__shortcut', 'font', 'var(--type-mono)')
    expectValue(css, '.kr-menu__shortcut', 'color', 'var(--text-secondary)')
  })

  it('fills the highlighted entry with the grey of a hovered list row, in the text colour (2026-12-14)', () => {
    // surface.sunken, the hover of IconButton and of the device of a channel; no more focus blue.
    expectValue(css, '.kr-menu__item:focus', 'background', 'var(--surface-sunken)')
    expectValue(css, '.kr-menu__item:focus', 'color', 'var(--text-primary)')
    expectValue(css, '.kr-menu__item:focus', 'outline', 'none')
    // The shortcut and the icon keep text.secondary: nothing turns white any more.
    expectNoValue(css, '.kr-menu__item:focus .kr-menu__shortcut', 'color')
    expectNoValue(css, '.kr-menu__item:focus .kr-menu__icon', 'color')
    expect(css).not.toContain('--text-on-color')
  })

  it('lights an entry by its focus, not by :hover, so that the pointer and the keys cannot light two', () => {
    const selectors = parseRules(css).flatMap((rule) => rule.selectors)

    expect(
      selectors.filter(
        (selector) => selector.includes('.kr-menu__item') && selector.includes(':hover'),
      ),
    ).toEqual([])
  })

  it('writes a disabled entry in the tertiary color', () => {
    expectValue(css, ".kr-menu__item[aria-disabled='true']", 'color', 'var(--text-tertiary)')
  })

  it('has a separator of 1px in border.hairline with 4px above and below, as a border', () => {
    expectValue(css, '.kr-menu__separator', 'margin', 'var(--space-2) 0')
    expectValue(
      css,
      '.kr-menu__separator',
      'border-block-start',
      '1px solid var(--border-hairline)',
    )
    expectValue(css, '.kr-menu__separator', 'block-size', '0')
  })

  it('enters with a fade and a slide of 8px (the toast shift) over 220ms with the out easing', () => {
    expectValue(
      css,
      '.kr-menu',
      'animation',
      'kr-popup-in var(--duration-base) var(--ease-out) both',
    )
    expect(keyframes(css, 'kr-popup-in')).toContain('opacity: 0')
    expect(keyframes(css, 'kr-popup-in')).toContain('translatey(var(--shift-toast))')
  })

  it('slides in from below when it opened above its button', () => {
    expectValue(css, ".kr-menu[data-side='top']", 'animation-name', 'kr-popup-in-up')
    expect(keyframes(css, 'kr-popup-in-up')).toMatch(
      /translatey\(calc\(var\(--shift-toast\)\s*\*\s*-1\)\)/,
    )
  })

  it('only fades, over 120ms, with reduced motion', () => {
    expectValue(css, '.kr-menu', 'animation-duration', 'var(--duration-fade)', MOTION)
    expectValue(css, '.kr-menu', 'animation-timing-function', 'linear', MOTION)
  })

  describe('a Menu comes out of its button and goes back into it (2026-12-14)', () => {
    it('scales about the centre of its button, and does not slide', () => {
      expectValue(
        css,
        '.kr-menu.kr-menu--pop',
        'transform-origin',
        'var(--kr-menu-origin, top left)',
      )
      expectValue(css, '.kr-menu.kr-menu--pop', 'animation', 'none')
      expectValue(css, '.kr-menu-pop-enter-from', 'opacity', '0')
      expectValue(css, '.kr-menu-pop-enter-from', 'transform', 'scale(0.9)')
      expectValue(css, '.kr-menu-pop-leave-to', 'opacity', '0')
      expectValue(css, '.kr-menu-pop-leave-to', 'transform', 'scale(0.9)')
    })

    it('opens over duration.fast with easing.out and closes faster, over duration.instant with easing.in', () => {
      expectValue(
        css,
        '.kr-menu-pop-enter-active',
        'transition',
        'opacity var(--duration-fast) var(--ease-out), transform var(--duration-fast) var(--ease-out)',
      )
      expectValue(
        css,
        '.kr-menu-pop-leave-active',
        'transition',
        'opacity var(--duration-instant) var(--ease-in), transform var(--duration-instant) var(--ease-in)',
      )
    })

    it('has no movement with reduced motion: a 120ms linear fade and no scale', () => {
      for (const selector of ['.kr-menu-pop-enter-active', '.kr-menu-pop-leave-active']) {
        expectValue(css, selector, 'transition', 'opacity var(--duration-fade) linear', MOTION)
      }
      for (const selector of ['.kr-menu-pop-enter-from', '.kr-menu-pop-leave-to']) {
        expectValue(css, selector, 'transform', 'none', MOTION)
      }
    })
  })

  it('scrolls a long list with a 6px scrollbar that draws only its thumb', () => {
    expectValue(css, '.kr-menu::-webkit-scrollbar', 'inline-size', '6px')
    expectValue(css, '.kr-menu::-webkit-scrollbar-track', 'background', 'transparent')
    expectValue(css, '.kr-menu::-webkit-scrollbar-thumb', 'background', 'var(--scrollbar-thumb)')
    expectValue(css, '.kr-menu::-webkit-scrollbar-thumb', 'border-radius', '3px')
    // scrollbar-width would switch the -webkit- scrollbar off in Chromium.
    expectNoValue(css, '.kr-menu', 'scrollbar-width')
  })

  it('has a border in Windows High Contrast, and the selection colors on the highlighted entry', () => {
    expectValue(css, '.kr-menu', 'border', '1px solid ButtonBorder', FORCED_COLORS)
    expectValue(css, '.kr-menu__item:focus', 'background', 'Highlight', FORCED_COLORS)
    expectValue(css, '.kr-menu__item:focus', 'color', 'HighlightText', FORCED_COLORS)
    expectValue(css, ".kr-menu__item[aria-disabled='true']", 'color', 'GrayText', FORCED_COLORS)
  })
})

describe('Select (DESIGN_SPEC 3.9)', () => {
  const css = styleOf(selectSfc)

  it('is 28px tall with radius.sm and the chevron on the right, on surface.sunken over the solid base', () => {
    expectValue(css, '.kr-select', 'block-size', '28px')
    expectValue(css, '.kr-select', 'border-radius', 'var(--radius-sm)')
    expectValue(
      css,
      '.kr-select',
      'background',
      'linear-gradient(var(--surface-sunken), var(--surface-sunken)), var(--surface-well-base)',
    )
    expectValue(css, '.kr-select', 'color', 'var(--text-primary)')
    expectValue(css, '.kr-select__chevron', 'color', 'var(--text-secondary)')
  })

  it('sets its text in type.body, one line, with a long label cut by an ellipsis', () => {
    expectValue(css, '.kr-select', 'font', 'var(--type-body)')
    expectValue(css, '.kr-select', 'white-space', 'nowrap')
    expectValue(css, '.kr-select__value', 'text-overflow', 'ellipsis')
    expectValue(css, '.kr-select__value', 'overflow', 'hidden')
  })

  it('uses the tertiary color for the placeholder (DESIGN_SPEC 6 allows it there)', () => {
    expectValue(css, '.kr-select__placeholder', 'color', 'var(--text-tertiary)')
  })

  it('draws the outline of a field at rest, and a hairline on hover (fine pointer only) and while open', () => {
    expectValue(css, '.kr-select', 'box-shadow', 'inset 0 0 0 1px var(--border-control)')
    expectValue(
      css,
      '.kr-select:hover:not(:disabled)',
      'box-shadow',
      'inset 0 0 0 1px var(--border-hairline), inset 0 0 0 1px var(--border-control)',
      HOVER,
    )
    expectValue(
      css,
      ".kr-select[aria-expanded='true']",
      'box-shadow',
      'inset 0 0 0 1px var(--border-hairline), inset 0 0 0 1px var(--border-control)',
    )
  })

  it('has the focus ring of the app: 2px of `focus-ring`, 2px out', () => {
    expectValue(css, '.kr-select:focus-visible', 'outline', '2px solid var(--focus-ring)')
    expectValue(css, '.kr-select:focus-visible', 'outline-offset', '2px')
  })

  it('draws a disabled field in the tertiary color', () => {
    expectValue(css, '.kr-select:disabled', 'color', 'var(--text-tertiary)')
    expectValue(css, '.kr-select:disabled', 'cursor', 'default')
  })

  it('opens a list of the menu surface that scrolls past 260px, and lights the option under the keys as a menu entry', () => {
    expectValue(css, '.kr-select__list', 'max-block-size', '260px')
    // The fill of a highlighted menu entry (DESIGN_SPEC 3.6, v1.6.3): white on it clears 4.5:1.
    expectValue(
      css,
      '.kr-select__option.is-active',
      'background',
      'color-mix(in srgb,var(--focus),var(--text-on-light)28%)',
    )
    expectValue(css, '.kr-select__option.is-active', 'color', 'var(--text-on-color)')
    expect(selectSfc).toContain("import './Menu.vue'")
  })

  it('does not drag the window from the field', () => {
    expectValue(css, '.kr-select', '-webkit-app-region', 'no-drag')
  })

  it('has no transition with reduced motion, and a border and system colors in Windows High Contrast', () => {
    expectValue(css, '.kr-select', 'transition', 'none', MOTION)
    expectValue(css, '.kr-select', 'border', '1px solid ButtonBorder', FORCED_COLORS)
    expectValue(css, '.kr-select__option.is-active', 'background', 'Highlight', FORCED_COLORS)
    expectValue(css, '.kr-select__option.is-active', 'color', 'HighlightText', FORCED_COLORS)
    expectValue(css, '.kr-select:disabled', 'color', 'GrayText', FORCED_COLORS)
  })
})

describe('Toast (DESIGN_SPEC 3.7)', () => {
  const css = styleOf(toastSfc)

  it('takes the width of its host (328 by default), radius.md, surface.raised and shadow.menu', () => {
    expectValue(css, '.kr-toast', 'inline-size', 'var(--kr-toast-width, 328px)')
    expectValue(css, '.kr-toast', 'border-radius', 'var(--radius-md)')
    expectValue(css, '.kr-toast', 'background', 'var(--surface-raised)')
    expectValue(css, '.kr-toast', 'box-shadow', 'var(--shadow-menu)')
    expectNoValue(css, '.kr-toast', 'overflow')
  })

  it('has 12px of padding, the light and its gap before the 16px icon, an 8px gap to the text', () => {
    expectValue(css, '.kr-toast', 'padding', 'var(--space-5)')
    expectValue(
      css,
      '.kr-toast',
      'padding-inline-start',
      'calc(var(--space-5) + 8px + var(--space-4))',
    )
    expectValue(css, '.kr-toast', 'grid-template-columns', '16px minmax(0, 1fr)')
    expectValue(css, '.kr-toast', 'column-gap', 'var(--space-4)')
    // 8 under a key row and 6 under a text-only row: the visible gap stays 12.
    expectValue(css, '.kr-toast--has-key', 'padding-block-end', 'var(--space-4)')
    expectValue(css, '.kr-toast--has-text', 'padding-block-end', 'var(--space-3)')
  })

  it('has no stripe any more: no ::before, and no colour of a tone on the icon', () => {
    expect(parseRules(css).some((rule) => rule.selectors.some((s) => s.includes('::before')))).toBe(
      false,
    )
    expectValue(css, '.kr-toast__icon', 'color', 'var(--text-secondary)')
  })

  it('starts the text right after the light on a warning with no icon (point 20)', () => {
    // One column: the title, the body and the action row (the [esc] hint too) start at 28.
    expectValue(css, '.kr-toast--no-icon', 'grid-template-columns', 'minmax(0, 1fr)')
  })

  it('draws the [esc] hint as a 24px mini cap with the 10px legend of the sm cap (point 19)', () => {
    // The sm cap is 32px with a 10px legend: zoom 0.75 makes it 24px, and 13.333px × 0.75 = 10px.
    expectValue(css, '.kr-toast__esc', 'zoom', '0.75')
    expectValue(css, '.kr-toast__esc', '--keycap-legend-size', '13.333px')
    expectValue(css, '.kr-toast__esc', 'pointer-events', 'none')
  })

  it('has the state light of 8px at left 12, top 17, aria-hidden in the markup', () => {
    expectValue(css, '.kr-toast__light', 'position', 'absolute')
    expectValue(css, '.kr-toast__light', 'inline-size', '8px')
    expectValue(css, '.kr-toast__light', 'block-size', '8px')
    expectValue(css, '.kr-toast__light', 'inset-inline-start', 'var(--space-5)')
    expectValue(css, '.kr-toast__light', 'inset-block-start', '17px')
    expectValue(css, '.kr-toast__light', 'border-radius', '50%')
  })

  it('lights it in the meter colours: off for info, meter-low, meter-mid, meter-high', () => {
    expectValue(
      css,
      '.kr-toast',
      '--kr-toast-light-off-fill',
      'color-mix(in srgb, var(--text-secondary) 18%, transparent)',
    )
    expectValue(
      css,
      '.kr-toast',
      '--kr-toast-light-off-rim',
      'color-mix(in srgb, var(--text-secondary) 80%, transparent)',
    )
    expectValue(css, '.kr-toast', '--kr-toast-light-glow', 'none')
    expectValue(css, '.kr-toast--success', '--kr-toast-light-fill', 'var(--meter-low)')
    expectValue(css, '.kr-toast--warning', '--kr-toast-light-fill', 'var(--meter-mid)')
    expectValue(css, '.kr-toast--danger', '--kr-toast-light-fill', 'var(--meter-high)')
    expectValue(
      css,
      '.kr-toast--danger',
      '--kr-toast-light-rim',
      'color-mix(in srgb, var(--meter-high) 60%, var(--text-on-light))',
    )
    expectValue(
      css,
      ":where([data-theme='dark']) .kr-toast--danger",
      '--kr-toast-light-rim',
      'var(--meter-high)',
    )
  })

  it('blinks the error light 3 times as it lights, then keeps it on', () => {
    expect(declared(css, '.kr-toast--danger .kr-toast__light').get('animation')).toContain(
      'kr-toast-fault 1080ms steps(1, end)',
    )
    expect(keyframes(css, 'kr-toast-fault')).toContain('opacity: 0.25')
  })

  it('puts the ✕ alone in the top-right corner, 7 from the top and 8 from the right', () => {
    expectValue(css, '.kr-toast__close', 'position', 'absolute')
    expectValue(css, '.kr-toast__close', 'inset-block-start', '7px')
    expectValue(css, '.kr-toast__close', 'inset-inline-end', 'var(--space-4)')
    expectValue(css, '.kr-toast .kr-toast__close svg', 'inline-size', '14px')
    expectValue(css, '.kr-toast--closes .kr-toast__title', 'padding-inline-end', '24px')
  })

  it('sets the title in body-strong and the message in caption, in the secondary color', () => {
    expectValue(css, '.kr-toast__title', 'font', 'var(--type-body-strong)')
    expectValue(css, '.kr-toast__message', 'font', 'var(--type-caption)')
    expectValue(css, '.kr-toast__message', 'color', 'var(--text-secondary)')
  })

  it('has quiet text that is a 28px target, 12/16 weight 500, text.secondary, underlined at 45%', () => {
    expectValue(css, '.kr-toast__text', 'min-block-size', '28px')
    expectValue(css, '.kr-toast__text', 'font', '500 12px/16px var(--font-ui)')
    expectValue(css, '.kr-toast__text', 'color', 'var(--text-secondary)')
    expectValue(css, '.kr-toast__text', 'text-decoration', 'underline')
    expectValue(
      css,
      '.kr-toast__text',
      'text-decoration-color',
      'color-mix(in srgb, var(--text-secondary) 45%, transparent)',
    )
    expectValue(css, '.kr-toast__text:active', 'transform', 'scale(0.97)')
  })

  it('hovers its text only on a fine pointer', () => {
    expectValue(css, '.kr-toast__text:hover', 'color', 'var(--text-primary)', HOVER)
    const hoverRules = parseRules(css).filter((rule) =>
      rule.selectors.some((selector) => selector.includes(':hover')),
    )
    for (const rule of hoverRules) {
      expect(rule.media.map(normalizeValue), rule.selectors.join()).toContain(normalizeValue(HOVER))
    }
  })

  it('enters by sliding 8px down while it fades in, over 220ms with the out easing (DESIGN_SPEC 3.7)', () => {
    expectValue(
      css,
      '.kr-toast',
      'animation',
      'kr-toast-in var(--duration-base) var(--ease-out) both',
    )
    expect(keyframes(css, 'kr-toast-in')).toContain('opacity: 0')
    expect(keyframes(css, 'kr-toast-in')).toContain('translatey(var(--shift-toast))')
  })

  it('lights the light 220ms after the plate, over 140ms', () => {
    expectValue(
      css,
      '.kr-toast__light',
      'animation',
      'kr-toast-light-on var(--duration-fast) var(--ease-out) var(--duration-base) both',
    )
  })

  it('only fades, over 120ms, with reduced motion, the light on at once and no blink', () => {
    expectValue(css, '.kr-toast', 'animation-duration', 'var(--duration-fade)', MOTION)
    expectValue(css, '.kr-toast', 'animation-timing-function', 'linear', MOTION)
    expectValue(css, '.kr-toast--danger .kr-toast__light', 'animation', 'none', MOTION)
  })

  it('keeps its light in Windows High Contrast, as a system color, and gets a border', () => {
    expectValue(css, '.kr-toast', 'border', '1px solid CanvasText', FORCED_COLORS)
    expectValue(css, '.kr-toast__light', 'forced-color-adjust', 'none', FORCED_COLORS)
    expectValue(css, '.kr-toast--danger .kr-toast__light', 'background', 'Highlight', FORCED_COLORS)
    expectValue(css, '.kr-toast__text', 'color', 'LinkText', FORCED_COLORS)
  })

  it('does not drag the window from a toast', () => {
    expectValue(css, '.kr-toast', '-webkit-app-region', 'no-drag')
  })
})

describe('ToastHost', () => {
  const css = styleOf(toastHostSfc)

  it('sits at the top of its positioned ancestor, centered, as wide as its alerts, with an 8px gap', () => {
    expectValue(css, '.kr-toast-host', 'position', 'absolute')
    expectValue(css, '.kr-toast-host', 'inset-block-start', 'var(--kr-toast-top, var(--space-4))')
    expectValue(css, '.kr-toast-host', 'inset-inline', '0')
    expectValue(css, '.kr-toast-host', 'margin-inline', 'auto')
    expectValue(css, '.kr-toast-host', 'inline-size', 'var(--kr-toast-width, 328px)')
    expectValue(css, '.kr-toast-host', 'gap', 'var(--space-4)')
    expectValue(css, '.kr-toast-host', 'flex-direction', 'column')
  })

  it('takes no click except on the toasts', () => {
    expectValue(css, '.kr-toast-host', 'pointer-events', 'none')
    expectValue(css, '.kr-toast-host > *', 'pointer-events', 'auto')
  })

  it('leaves as the spec says: the light out in 80ms, then a fade and 4px up in 140ms', () => {
    expectValue(
      css,
      '.kr-toast-leave-active',
      'transition',
      'opacity var(--duration-fast) var(--ease-in) var(--duration-instant), transform var(--duration-fast) var(--ease-in) var(--duration-instant)',
    )
    expectValue(css, '.kr-toast-leave-to', 'opacity', '0')
    expectValue(css, '.kr-toast-leave-to', 'transform', 'translateY(calc(var(--shift-toast) / 2))')
    expectValue(
      css,
      '.kr-toast.kr-toast-leave-to .kr-toast__light',
      'background-color',
      'var(--kr-toast-light-off-fill)',
    )
  })

  it('only fades, over 120ms, with reduced motion', () => {
    expectValue(
      css,
      '.kr-toast-leave-active',
      'transition-duration',
      'var(--duration-fade)',
      MOTION,
    )
    expectValue(css, '.kr-toast-leave-active', 'transition-timing-function', 'linear', MOTION)
  })
})

describe('TranscriptView (DESIGN_SPEC 3.8)', () => {
  const css = styleOf(transcriptSfc)

  it('is a sunken well: radius.sm, shadow.well, 12px of padding, on the solid base', () => {
    expectValue(css, '.kr-transcript', 'border-radius', 'var(--radius-sm)')
    expectValue(css, '.kr-transcript', 'box-shadow', 'var(--shadow-well)')
    expectValue(css, '.kr-transcript', 'padding', 'var(--space-5)')
    expectValue(
      css,
      '.kr-transcript',
      'background',
      'linear-gradient(var(--surface-sunken), var(--surface-sunken)), var(--surface-well-base)',
    )
  })

  it('is as tall as its parent says: 260px of the design system unless --kr-transcript-block-size says otherwise', () => {
    expectValue(css, '.kr-transcript', 'block-size', 'var(--kr-transcript-block-size, 260px)')
    expectValue(css, '.kr-transcript', 'flex-direction', 'column')
    expectValue(css, '.kr-transcript__scroller', 'flex', '1 1 auto')
    expectValue(css, '.kr-transcript__scroller', 'min-block-size', '0')
  })

  it('has a search field 28px tall on the raised surface, with a hairline of 0.5px', () => {
    expectValue(css, '.kr-transcript__search', 'block-size', '28px')
    expectValue(css, '.kr-transcript__search', 'background', 'var(--surface-raised)')
    expectValue(css, '.kr-transcript__search', 'border-radius', 'var(--radius-sm)')
    expectValue(
      css,
      '.kr-transcript__search',
      'box-shadow',
      '0 0 0 0.5px var(--border-hairline), inset 0 0 0 1px var(--border-control)',
    )
  })

  it('draws no ring on the focus: a focus from the keyboard darkens the fill one sunken step (point 14)', () => {
    expectNoValue(css, '.kr-transcript__search:focus-within', 'outline')
    expectValue(
      css,
      '.kr-transcript__search.is-keyboard-focus',
      'background-image',
      'linear-gradient(var(--surface-sunken), var(--surface-sunken))',
    )
    // Windows High Contrast keeps the system's outline.
    expectValue(
      css,
      '.kr-transcript__search:focus-within',
      'outline',
      '2px solid Highlight',
      FORCED_COLORS,
    )
  })

  it('sets the typed text in type.body and the placeholder in the tertiary color', () => {
    expectValue(css, '.kr-transcript__input', 'font', 'var(--type-body)')
    expectValue(css, '.kr-transcript__input', 'color', 'var(--text-primary)')
    expectValue(css, '.kr-transcript__input::placeholder', 'color', 'var(--text-tertiary)')
  })

  it('lays a segment out as a 64px column and the text, 12px apart', () => {
    expectValue(css, '.kr-transcript__segment', 'display', 'grid')
    expectValue(css, '.kr-transcript__segment', 'grid-template-columns', '64px minmax(0, 1fr)')
    expectValue(css, '.kr-transcript__segment', 'column-gap', 'var(--space-5)')
  })

  it('sets the time in type.mono, tertiary, and the text in type.transcript', () => {
    expectValue(css, '.kr-transcript__time', 'font', 'var(--type-mono)')
    expectValue(css, '.kr-transcript__time', 'color', 'var(--text-tertiary)')
    expectValue(css, '.kr-transcript__text', 'font', 'var(--type-transcript)')
    expectValue(css, '.kr-transcript__text', 'letter-spacing', 'var(--type-transcript-tracking)')
  })

  it('fills the current segment, and a hovered one on a fine pointer, with a faint blue', () => {
    expectValue(
      css,
      '.kr-transcript__segment.is-active',
      'background',
      'var(--surface-segment-active)',
    )
    expectValue(
      css,
      '.kr-transcript__segment:hover',
      'background',
      'var(--surface-segment-active)',
      HOVER,
    )
  })

  it('draws a word that is not certain with a dotted underline in the warning ink', () => {
    expectValue(
      css,
      '.kr-transcript__uncertain',
      'text-decoration',
      'underline dotted var(--ink-warning)',
    )
  })

  it('marks a search match with the search-hit color and leaves the text color alone', () => {
    expectValue(css, '.kr-transcript__hit', 'background', 'var(--surface-search-hit)')
    expectValue(css, '.kr-transcript__hit', 'color', 'inherit')
  })

  it('has a scrollbar that is thin, 6px, a thumb only (DESIGN_SPEC 3.8)', () => {
    expectValue(css, '.kr-transcript__scroller::-webkit-scrollbar', 'inline-size', '6px')
    expectValue(
      css,
      '.kr-transcript__scroller::-webkit-scrollbar-track',
      'background',
      'transparent',
    )
    expectValue(
      css,
      '.kr-transcript__scroller::-webkit-scrollbar-thumb',
      'background',
      'var(--scrollbar-thumb)',
    )
    expectValue(css, '.kr-transcript__scroller::-webkit-scrollbar-thumb', 'border-radius', '3px')
    expectNoValue(css, '.kr-transcript__scroller', 'scrollbar-width')
    expectValue(css, '.kr-transcript__scroller', 'overflow-y', 'auto')
  })

  it('shows the keyboard cursor as a ring on the segment, and no ring around the list', () => {
    expectValue(
      css,
      '.kr-transcript__scroller:focus-visible .kr-transcript__segment.is-cursor',
      'outline',
      '2px solid var(--focus-ring)',
    )
    expectValue(css, '.kr-transcript__scroller:focus-visible', 'outline', 'none')
  })

  it('gives the current segment an outline, and a match the system highlight, in Windows High Contrast', () => {
    expectValue(
      css,
      '.kr-transcript__segment.is-active',
      'outline',
      '1px solid Highlight',
      FORCED_COLORS,
    )
    expectValue(css, '.kr-transcript__hit', 'background', 'Mark', FORCED_COLORS)
    expectValue(css, '.kr-transcript__hit', 'color', 'MarkText', FORCED_COLORS)
  })
})

describe('SourcePicker (DESIGN_SPEC 3.4)', () => {
  const css = styleOf(sourcePickerSfc)

  it('has tiles 148px wide whose picture is 84px tall with radius.sm, and the name at 11px under it (4.2)', () => {
    expectValue(css, '.kr-thumb', 'inline-size', '148px')
    expectValue(css, '.kr-thumb__image', 'block-size', '84px')
    expectValue(css, '.kr-thumb__image', 'border-radius', 'var(--radius-sm)')
    expectValue(css, '.kr-thumb', 'font', 'var(--type-caption)')
    expectValue(css, '.kr-thumb', 'flex-direction', 'column')
  })

  it('draws a thumbnail whole: the listing fits it into 148x84, the size of the tile', () => {
    expectValue(css, '.kr-thumb__image img', 'object-fit', 'contain')
    expectValue(css, '.kr-thumb__image img', 'inline-size', '100%')
    expectValue(css, '.kr-thumb__image img', 'block-size', '100%')
  })

  it('draws the chosen tile with a 2px focus outline, 2px out, and its name in the primary color', () => {
    expectValue(css, '.kr-thumb.is-selected .kr-thumb__image', 'outline', '2px solid var(--focus)')
    expectValue(css, '.kr-thumb.is-selected .kr-thumb__image', 'outline-offset', '2px')
    expectValue(css, '.kr-thumb.is-selected', 'color', 'var(--text-primary)')
    expectValue(css, '.kr-thumb.is-selected', 'font-weight', '500')
    expectValue(css, '.kr-thumb', 'color', 'var(--text-secondary)')
  })

  it('shows keyboard focus on the picture, the outline gap filled with focus at 30 %, even on the chosen tile', () => {
    expectValue(css, '.kr-thumb:focus-visible', 'outline', 'none')
    expectValue(
      css,
      '.kr-thumb:focus-visible .kr-thumb__image',
      'outline',
      '2px solid var(--focus-ring)',
    )
    expectValue(
      css,
      '.kr-thumb:focus-visible .kr-thumb__image',
      'box-shadow',
      '0 0 0 2px color-mix(in srgb, var(--focus-ring) 30%, transparent)',
    )
  })

  it('draws the area kept with the edge of the overlay, a veil outside it, and its size in DM Mono', () => {
    expectValue(css, '.kr-thumb__area', 'border', '1px solid var(--text-on-color)')
    expectValue(
      css,
      '.kr-thumb__area',
      'box-shadow',
      '0 0 0 0.5px color-mix(in srgb, var(--text-on-light) 70%, transparent), 0 0 0 999px color-mix(in srgb, var(--text-on-light) 42%, transparent)',
    )
    expectValue(css, '.kr-thumb__size', 'font', '400 10px/12px var(--font-mono)')
    expectValue(
      css,
      '.kr-thumb__size',
      'background',
      'color-mix(in srgb, var(--text-on-light) 62%, transparent)',
    )
  })

  it('draws a tile with no picture yet on the sunken ground, the icon of its kind in tertiary', () => {
    expectValue(css, '.kr-thumb__image', 'background', 'var(--surface-sunken)')
    expectValue(css, '.kr-thumb__image', 'color', 'var(--text-tertiary)')
  })

  it('lays the tiles out in two columns of 148px spread like the mode caps, in a scroller of their own', () => {
    expectValue(css, '.kr-source-picker__grid', 'grid-template-columns', 'repeat(2, 148px)')
    expectValue(css, '.kr-source-picker__grid', 'justify-content', 'space-between')
    expectValue(css, '.kr-source-picker__grid', 'row-gap', 'var(--space-5)')
    expectValue(css, '.kr-source-picker__grid', 'overflow-y', 'auto')
    expectValue(css, '.kr-source-picker__grid', 'min-block-size', '0')
    expectValue(css, '.kr-source-picker__grid', 'flex', '1 1 auto')
    expectValue(css, '.kr-source-picker__grid', 'scrollbar-gutter', 'stable')
  })

  it('keeps the outline of the chosen tile inside the scroller, and its scrollbar in the padding of the pop-up', () => {
    expectValue(
      css,
      '.kr-source-picker__grid',
      'padding-block',
      'var(--kr-grid-pad) var(--space-4)',
    )
    expectValue(
      css,
      '.kr-source-picker__grid',
      'padding-inline',
      'var(--kr-grid-pad) var(--space-3)',
    )
    expectValue(
      css,
      '.kr-source-picker__grid',
      'margin-inline',
      'calc(var(--kr-grid-pad) * -1) calc((var(--space-3) + var(--kr-grid-gutter)) * -1)',
    )
    expectValue(
      css,
      '.kr-source-picker__grid',
      'scroll-padding-block',
      'var(--kr-grid-pad) var(--space-4)',
    )
  })

  it('fades the edge where tiles are hidden over 10px', () => {
    expectValue(
      css,
      ".kr-source-picker__grid[data-hidden='below']",
      'mask-image',
      'linear-gradient(to bottom, var(--text-on-light) calc(100% - 10px), transparent)',
    )
    expectValue(
      css,
      ".kr-source-picker__grid[data-hidden='above']",
      'mask-image',
      'linear-gradient(to bottom, transparent, var(--text-on-light) 10px)',
    )
  })

  it('has a 6px scrollbar on the grid that draws only its thumb', () => {
    expectValue(
      css,
      '.kr-source-picker__grid::-webkit-scrollbar',
      'inline-size',
      'var(--kr-grid-gutter)',
    )
    expectValue(css, '.kr-source-picker__grid', '--kr-grid-gutter', '6px')
    expectValue(
      css,
      '.kr-source-picker__grid::-webkit-scrollbar-thumb',
      'background',
      'var(--scrollbar-thumb)',
    )
  })

  it('lays the two channels out as two equal columns, which the 328px of the panel splits', () => {
    expectValue(
      css,
      '.kr-source-picker__channels',
      'grid-template-columns',
      'repeat(2, minmax(0, 1fr))',
    )
    expectValue(css, '.kr-source-picker__channels', 'gap', 'var(--space-5)')
  })

  it('makes each channel fill its column, so that a long device name never spills over the other one', () => {
    // A column sized to its content (justify-items: center) grows to the width of a nowrap name:
    // it spilled over the System column and past the left edge of the window.
    expectValue(css, '.kr-source-picker__channels', 'justify-items', 'stretch')
  })

  it('sets the MODE and grid labels as tracked micro labels in the secondary color (DESIGN_SPEC 2.4, 6)', () => {
    expectValue(css, '.kr-source-picker__label', 'font', 'var(--type-label)')
    expectValue(css, '.kr-source-picker__label', 'letter-spacing', 'var(--type-label-tracking)')
    expectValue(css, '.kr-source-picker__label', 'text-transform', 'var(--type-label-transform)')
    expectValue(css, '.kr-source-picker__label', 'color', 'var(--text-secondary)')
  })

  it('does not drag the window from a tile', () => {
    expectValue(css, '.kr-thumb', '-webkit-app-region', 'no-drag')
  })

  it('draws a border on the picture and keeps the outline in the selection color in Windows High Contrast', () => {
    expectValue(css, '.kr-thumb__image', 'border', '1px solid ButtonBorder', FORCED_COLORS)
    expectValue(
      css,
      '.kr-thumb.is-selected .kr-thumb__image',
      'outline-color',
      'Highlight',
      FORCED_COLORS,
    )
  })
})

describe('SourceRow (DESIGN_SPEC 3.4)', () => {
  const css = styleOf(sourceRowSfc)

  it('stacks the column of Sources: label, pin, meter and device, centered, 6px apart', () => {
    expectValue(css, '.kr-source-row', 'flex-direction', 'column')
    expectValue(css, '.kr-source-row', 'align-items', 'center')
    expectValue(css, '.kr-source-row', 'gap', 'var(--space-3)')
  })

  it('sets the label as a tracked micro label in the secondary color', () => {
    expectValue(css, '.kr-source-row__label', 'font', 'var(--type-label)')
    expectValue(css, '.kr-source-row__label', 'letter-spacing', 'var(--type-label-tracking)')
    expectValue(css, '.kr-source-row__label', 'text-transform', 'var(--type-label-transform)')
    expectValue(css, '.kr-source-row__label', 'color', 'var(--text-secondary)')
  })

  it('gives the label a 24px hit area around its text, without growing the column (point 17)', () => {
    expectValue(css, '.kr-source-row__label', 'position', 'relative')
    expectValue(css, '.kr-source-row__label', 'cursor', 'pointer')
    expectValue(css, '.kr-source-row__label::before', 'position', 'absolute')
    expectValue(css, '.kr-source-row__label::before', 'inset-block', 'calc(50% - 12px)')
    expectValue(css, '.kr-source-row__label::before', 'inset-inline', 'calc(var(--space-2) * -1)')
    expectValue(css, '.kr-source-row__label::before', 'min-inline-size', '24px')
    expectValue(css, '.kr-source-row__label.is-disabled', 'cursor', 'default')
  })

  it('sets the device at 11px in the secondary color, cut with an ellipsis in one line', () => {
    expectValue(css, '.kr-source-row__device', 'font', 'var(--type-caption)')
    expectValue(css, '.kr-source-row__device', 'color', 'var(--text-secondary)')
    expectValue(css, '.kr-source-row__device-name', 'text-overflow', 'ellipsis')
    expectValue(css, '.kr-source-row__device-name', 'white-space', 'nowrap')
  })

  it('cuts a long device name at its end, inside the column, with the chevron kept', () => {
    // The start of the name is what tells two devices apart: it stays, the end gives way.
    expectValue(css, '.kr-source-row__device-name', 'overflow', 'hidden')
    expectValue(css, '.kr-source-row__device-name', 'text-align', 'start')
    expectValue(css, '.kr-source-row__device-name', 'min-inline-size', '0')
    expectValue(css, '.kr-source-row__device', 'max-inline-size', '100%')
    expectValue(css, '.kr-source-row__device', 'min-inline-size', '0')
    // The anchor of the menu is capped at the column, and the button at the column plus the
    // padding that its negative margin gives back.
    expectValue(css, '.kr-source-row__menu', 'max-inline-size', '100%')
    expectValue(css, '.kr-source-row__menu', 'min-inline-size', '0')
    expectValue(
      css,
      '.kr-source-row__device--button',
      'max-inline-size',
      'calc(100% + 2 * var(--space-3))',
    )
    expectValue(css, '.kr-source-row__device--button .kr-icon', 'flex', 'none')
  })

  it('makes the device button a 28px target without growing its layout box', () => {
    expectValue(css, '.kr-source-row__device--button', 'padding', '7px var(--space-3)')
    expectValue(css, '.kr-source-row__device--button', 'margin', '-7px calc(var(--space-3) * -1)')
    expectValue(css, '.kr-source-row__device--button:hover', 'color', 'var(--text-primary)', HOVER)
  })

  it('has a 5px clip LED that is a bar of the track when out and the REC red when lit, kept in High Contrast', () => {
    expectValue(css, '.kr-source-row__clip', 'inline-size', '5px')
    expectValue(css, '.kr-source-row__clip', 'block-size', '5px')
    expectValue(css, '.kr-source-row__clip', 'background', 'var(--surface-sunken)')
    expectValue(css, '.kr-source-row__clip', 'forced-color-adjust', 'none')
    expectValue(css, '.kr-source-row__clip.is-lit', 'background', 'var(--rec)')
  })

  it('draws the hint in the caption type, in the secondary color, with the warning icon', () => {
    expectValue(css, '.kr-source-row__note', 'font', 'var(--type-caption)')
    expectValue(css, '.kr-source-row__note', 'color', 'var(--text-secondary)')
    expectValue(css, '.kr-source-row__note .kr-icon', 'color', 'var(--ink-warning)')
  })

  it('is a 28px line in the compact row of Idle (DESIGN_SPEC 4.1), with a 28px label and a 8px gap', () => {
    expectValue(css, '.kr-source-row--row', 'flex-direction', 'row')
    expectValue(css, '.kr-source-row--row', 'block-size', '28px')
    expectValue(css, '.kr-source-row--row', 'gap', 'var(--space-4)')
    expectValue(css, '.kr-source-row--row .kr-source-row__label', 'inline-size', '28px')
  })

  it('orders the compact row as pin, label, device, meter, with the device taking the room that is left', () => {
    expectValue(css, '.kr-source-row--row .kr-source-row__pin', 'order', '0')
    expectValue(css, '.kr-source-row--row .kr-source-row__label', 'order', '1')
    expectValue(css, '.kr-source-row--row .kr-source-row__device', 'order', '2')
    expectValue(css, '.kr-source-row--row .kr-source-row__meter', 'order', '3')
    expectValue(css, '.kr-source-row--row .kr-source-row__device', 'flex', '1 1 auto')
  })
})
