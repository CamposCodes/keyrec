import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { stripComments } from '../../src/renderer/styles/cssTokens.testkit'

// UI-03. jsdom does not apply component CSS, so the stylesheets of the keycap family are read as
// text here: every token they name has to exist in tokens.css (UI-01), nothing in a template may be
// an inline style, and the state rules have to carry the values of DESIGN_SPEC 2.7 and 2.8 through
// the tokens. What those rules do to a drawn cap is measured in Chromium by
// tests/visual/keycap/keycap.spec.ts.

const rendererDir = resolve(import.meta.dirname, '../../src/renderer')
const keycapDir = join(rendererDir, 'components/keycap')
// A checkout may have CR LF line endings; the patterns below match LF.
const read = (path: string): string => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')

const SOURCES: Record<string, string> = Object.fromEntries(
  ['Keycap.vue', 'SegmentedSource.vue', 'Wordmark.vue', 'KeycapGallery.vue'].map((file) => [
    file,
    read(join(keycapDir, file)),
  ]),
)

const styleOf = (source: string): string =>
  [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1] ?? '').join('\n')

const templateOf = (source: string): string =>
  /<template>([\s\S]*)<\/template>/.exec(source.replace(/<style[\s\S]*?<\/style>/g, ''))?.[1] ?? ''

/** Custom properties tokens.css declares, whatever the block (the registered sprites included). */
const declaredTokens = new Set(
  [...stripComments(read(join(rendererDir, 'styles/tokens.css'))).matchAll(/(--[\w-]+)\s*:/g)].map(
    (match) => match[1] ?? '',
  ),
)

/** What a view may set to steer a cap. Unset, the cap falls back to its own size (see Keycap.vue). */
const PUBLIC_HOOKS = new Set(['--keycap-legend-size', '--keycap-legend-tracking'])

const keycapCss = stripComments(styleOf(SOURCES['Keycap.vue'] ?? ''))

describe('the stylesheets of the keycap family', () => {
  it('found the tokens of UI-01 to check against', () => {
    expect(declaredTokens.size).toBeGreaterThan(100)
    expect(declaredTokens.has('--keycap-sprite-neutral')).toBe(true)
  })

  it.each(Object.entries(SOURCES))(
    '%s names only tokens that tokens.css declares',
    (file, source) => {
      const css = stripComments(styleOf(source))
      const own = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1] ?? ''))
      const used = [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1] ?? '')

      const unknown = used.filter(
        (name) => !declaredTokens.has(name) && !own.has(name) && !PUBLIC_HOOKS.has(name),
      )
      expect(unknown, file).toEqual([])
      expect(used.length, file).toBeGreaterThan(0)
    },
  )

  it.each(Object.entries(SOURCES))(
    '%s has no static style attribute in its template',
    (file, source) => {
      // A static style="" is markup: the CSP of the app drops it, and so does Vue's static hoisting.
      expect(templateOf(source), file).not.toMatch(/\sstyle\s*=/)
    },
  )

  it('takes every keycap token that UI-01 prepared, and reaches the sprites through them', () => {
    for (const variant of ['red-rec', 'blue-glass', 'orange', 'green', 'amber', 'green-glass']) {
      expect(keycapCss).toContain(`var(--keycap-sprite-${variant})`)
      expect(keycapCss).toContain(`var(--keycap-${variant}-legend)`)
      expect(keycapCss).toContain(`var(--keycap-${variant}-glow)`)
    }
    for (const token of [
      '--keycap-sprite-neutral',
      '--keycap-slice',
      '--keycap-border-ratio',
      '--keycap-pad-x-ratio',
      '--keycap-pad-bottom-ratio',
      '--keycap-drop-rest',
      '--keycap-drop-hover',
      '--keycap-drop-pressed',
      '--keycap-disabled-opacity',
      '--keycap-disabled-filter',
      '--keycap-led',
    ]) {
      expect(keycapCss).toContain(`var(${token})`)
    }
  })

  it('moves the cap with the press and hover tokens, in the 90ms and 200ms of DESIGN_SPEC 2.8', () => {
    expect(keycapCss).toContain('translateY(var(--keycap-press-travel))')
    expect(keycapCss).toContain('translateY(var(--keycap-hover-lift))')
    expect(keycapCss).toMatch(/transform var\(--duration-release\) var\(--ease-spring\)/)
    expect(keycapCss).toMatch(/transition-duration:\s*var\(--duration-press\)/)
    expect(keycapCss).toMatch(/transition-timing-function:\s*var\(--ease-out-strong\)/)
    // The exact properties move: never `transition: all`.
    expect(keycapCss).not.toMatch(/transition:\s*all/)
  })

  it('lifts only on a fine pointer', () => {
    const fine = /@media \(hover: hover\) and \(pointer: fine\) \{[\s\S]*?\n\}\n/.exec(keycapCss)
    expect(fine?.[0]).toContain(':hover')

    // The only other mention of :hover is the forced-colors list, which switches the shadow off.
    const rest = keycapCss
      .replace(fine?.[0] ?? '', '')
      .replace(/@media \(forced-colors: active\)[\s\S]*$/, '')
    expect(rest).not.toContain(':hover')
  })

  it('fades a disabled cap to 45 %, and keeps the blue cap blue, with no glow (DESIGN_SPEC 3.1)', () => {
    expect(keycapCss).toMatch(
      /\.keycap:where\(:disabled\) \.keycap__cap \{\s*opacity: var\(--keycap-disabled-opacity\);\s*filter: var\(--kc-edge-filter\) var\(--keycap-disabled-filter\);/,
    )
    const blue = /\.keycap--blue-glass:where\(:disabled\) \.keycap__cap \{([^}]*)\}/.exec(
      keycapCss,
    )?.[1]
    expect(blue).toBeDefined()
    // The opacity comes from the rule of every cap; the blue rule only keeps the colour.
    expect(blue).not.toContain('opacity')
    expect(blue).toMatch(/filter:\s*none/)
  })

  it('stops the recording light under reduced motion', () => {
    expect(keycapCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.keycap--lit \.keycap__cap \{\s*animation: none;/,
    )
  })

  it('draws a plain bordered key in system colors under forced colors', () => {
    const forced = /@media \(forced-colors: active\) \{([\s\S]*)\}\s*$/.exec(keycapCss)?.[1] ?? ''

    expect(forced).toContain('border-image: none')
    expect(forced).toContain('1px solid ButtonText')
    expect(forced).toContain('Highlight')
    expect(forced).toContain('GrayText')
    // The REC red carries meaning, so the lit cap opts out of the palette swap.
    expect(forced).toMatch(/forced-color-adjust: none/)
  })

  it('rings the focus on the stable button, 2px solid and 3px out', () => {
    expect(keycapCss).toMatch(
      /\.keycap:focus-visible \{[^}]*outline: 2px solid var\(--focus-ring\)/,
    )
    expect(keycapCss).toMatch(/\.keycap:focus-visible \{[^}]*outline-offset: 3px/)
  })

  it('keeps a cap clickable inside a drag region, and a decorative one part of it', () => {
    expect(keycapCss).toMatch(/\.keycap:not\(\.keycap--static\) \{[^}]*-webkit-app-region: no-drag/)
    // A decorative cap says nothing about it: Chromium computes an explicit `none` as `no-drag`.
    const rules = [...keycapCss.matchAll(/([^{}]+)\{[^}]*-webkit-app-region[^}]*\}/g)]
    expect(rules).toHaveLength(1)
  })
})
