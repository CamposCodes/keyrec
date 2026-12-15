import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { stripComments } from '../../src/renderer/styles/cssTokens.testkit'

// The caps at the two ends of the recording pill (DESIGN_SPEC 4.4, 2026-12-08). The pill is a
// stadium: a 48px row whose ends are half circles of radius 24. With the old padding (0 6 0 12)
// the red [■] cap sat 6px from the right end and its focus ring crossed the outline of the pill by
// 1.5px. Now both ends have 16px, which sets each 30px cap in the curve of the end, 9px from the
// edge all around. jsdom does not lay out CSS, so this test reads the numbers the app, the design
// system and the spec give, and checks with plain geometry that every end control stays inside
// the stadium: the cap at rest, lifted (hover) and pressed, and the focus ring it draws.
// The rendered geometry was checked in Chromium too (light and dark, en and pt-BR, recording,
// paused, mic muted, menu open, discard question, hover, press, keyboard focus, reduced motion).

const root = resolve(import.meta.dirname, '../..')
const read = (path: string): string => stripComments(readFileSync(join(root, path), 'utf8'))

const tokensCss = read('src/renderer/styles/tokens.css')
const globalCss = read('src/renderer/styles/global.css')
const surfaceSfc = read('src/renderer/components/primitives/Surface.vue')
const keycapSfc = read('src/renderer/components/keycap/Keycap.vue')
const recordingSfc = read('src/renderer/views/RecordingView.vue')
const bundleCss = read('docs/design/design-system/project/components/bundle.css')
const spec = readFileSync(join(root, 'docs/design/DESIGN_SPEC.md'), 'utf8')

/** The px value of a token in the :root block of tokens.css (the first declaration). */
function token(name: string): number {
  const value = new RegExp(`${name}:\\s*(-?[\\d.]+)px;`).exec(tokensCss)?.[1]
  if (value === undefined) throw new Error(`${name} is not in tokens.css`)
  return Number(value)
}

/** The body of the first rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const body = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(css)?.[1]
  if (body === undefined) throw new Error(`no rule for ${selector}`)
  return body
}

interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly radius: number
}

/**
 * How far a rounded box stays inside a stadium of the given width and height (negative: it
 * crosses the outline). Each corner arc of the box must lie inside the stadium: the distance of
 * its centre from the stadium's axis, plus its radius, is at most the end radius.
 */
function insideStadium(box: Box, width: number, height: number): number {
  const r = height / 2
  let margin = Infinity
  for (const cx of [box.left + box.radius, box.left + box.width - box.radius]) {
    for (const cy of [box.top + box.radius, box.top + box.height - box.radius]) {
      const axisX = Math.min(Math.max(cx, r), width - r)
      margin = Math.min(margin, r - (Math.hypot(cx - axisX, cy - r) + box.radius))
    }
  }
  return margin
}

/** A box grown on every side by `by`, its radius too (how an outline follows border-radius). */
const grow = (box: Box, by: number): Box => ({
  left: box.left - by,
  top: box.top - by,
  width: box.width + 2 * by,
  height: box.height + 2 * by,
  radius: box.radius + by,
})

const shift = (box: Box, dy: number): Box => ({ ...box, top: box.top + dy })

describe('the end padding of the recording pill (DESIGN_SPEC 4.4)', () => {
  it('is 16px at both ends in the app, the design system and the spec', () => {
    expect(token('--space-6')).toBe(16)
    expect(rule(surfaceSfc, '.kr-surface--pill')).toMatch(/padding:\s*0 var\(--space-6\);/)
    expect(bundleCss).toMatch(/\.pill\{gap:6px;padding:0 16px\}/)
    expect(spec).toContain('- Padding 0 16 at both ends')
  })

  it('pushes the far-end control with an auto margin, not a spacer that costs two gaps', () => {
    expect(recordingSfc).not.toContain('kr-pill__spacer')
    expect(rule(recordingSfc, 'section.kr-pill > .kr-pill__end')).toMatch(
      /margin-inline-start:\s*auto;/,
    )
    expect(bundleCss).toContain('.pill>:last-child{margin-left:auto}')
  })

  it('asks the discard question under the pill (3.7, Jornada 11), never inside its 48px row', () => {
    // It used to take the place of the controls and was cut short; now it is the alert under the pill.
    expect(recordingSfc).not.toContain('kr-pill__question')
    expect(recordingSfc).toMatch(/dialog: true/)
  })

  it('keeps the 48px height; the design pill is 280 wide, 392 with the controls kept open', () => {
    expect(token('--size-pill-height')).toBe(48)
    expect(bundleCss).toContain('.pill{width:280px;')
    expect(bundleCss).toContain('.pill.open{width:392px;')
    expect(spec).toContain('### 4.4 Recording (pill 280×48; controls kept open 392×48)')
  })

  describe('keeps every end control inside the stadium, focus ring included', () => {
    const height = token('--size-pill-height')
    const inset = token('--space-6')
    // The compact sm cap of the pill: 30px, corners at 0.24 of its height, ring offset 3 + 2.
    const cap = Number(/--kc-h:\s*([\d.]+)px/.exec(rule(keycapSfc, '.keycap--compact'))?.[1])
    const capRatio = Number(
      /border-radius:\s*calc\(var\(--kc-h\) \* ([\d.]+)\)/.exec(rule(keycapSfc, '.keycap'))?.[1],
    )
    const capFocus = rule(keycapSfc, '.keycap:focus-visible')
    const capRing =
      Number(/outline:\s*([\d.]+)px/.exec(capFocus)?.[1]) +
      Number(/outline-offset:\s*([\d.]+)px/.exec(capFocus)?.[1])
    // The design system draws the same cap and ring.
    const designCap = Number(/\.pill \.kc\.sm\{--h:([\d.]+)px\}/.exec(bundleCss)?.[1])
    const designFocus =
      /\.kc:focus-visible\{outline:([\d.]+)px solid var\(--focus-ring\);outline-offset:([\d.]+)px/.exec(
        bundleCss,
      )
    // The app's ⋯ IconButton (28 × 28, radius-sm, 4.4) after the [II] at the left end, with the
    // global ring.
    const globalFocus = rule(globalCss, ':focus-visible')
    const buttonRing =
      Number(/outline:\s*([\d.]+)px/.exec(globalFocus)?.[1]) +
      Number(/outline-offset:\s*([\d.]+)px/.exec(globalFocus)?.[1])

    it('reads the same cap and ring in the app and in the design system', () => {
      expect(cap).toBe(30)
      expect(designCap).toBe(cap)
      expect(capRing).toBe(5)
      expect(Number(designFocus?.[1]) + Number(designFocus?.[2])).toBe(capRing)
    })

    it.each([
      ['the compact pill with the mic mute (280, app and design, v1.6.7)', 280],
      ['the pill with the controls kept open (392, design)', 392],
    ])('%s', (_name, width) => {
      const top = (height - cap) / 2
      const radius = cap * capRatio
      const left: Box = { left: inset, top, width: cap, height: cap, radius }
      const right: Box = { ...left, left: width - inset - cap }
      for (const box of [left, right]) {
        // The cap at rest sits 9px from the edge all around (the vertical gap of a 30px cap).
        expect(insideStadium(box, width, height)).toBeGreaterThanOrEqual(8.9)
        // Lifted by hover and moved down by the press: still well inside.
        expect(
          insideStadium(shift(box, token('--keycap-hover-lift')), width, height),
        ).toBeGreaterThan(6.5)
        expect(
          insideStadium(shift(box, token('--keycap-press-travel')), width, height),
        ).toBeGreaterThan(6.5)
        // The focus ring on the stable button: at least 3.9px inside (4 at the straight edges).
        expect(insideStadium(grow(box, capRing), width, height)).toBeGreaterThanOrEqual(3.9)
      }
      // The ⋯ button after the [II] at the left end (16 + 30 + 6) and its ring.
      const more: Box = {
        left: inset + cap + 6,
        top: (height - 28) / 2,
        width: 28,
        height: 28,
        radius: token('--radius-sm'),
      }
      expect(insideStadium(grow(more, buttonRing), width, height)).toBeGreaterThan(3.9)
    })

    it('was outside with the old padding: the [■] ring crossed the outline by 1.5px', () => {
      const width = 272
      const radius = cap * capRatio
      const old: Box = {
        left: width - 6 - cap,
        top: (height - cap) / 2,
        width: cap,
        height: cap,
        radius,
      }
      expect(insideStadium(grow(old, capRing), width, height)).toBeLessThan(-1.4)
    })
  })
})
