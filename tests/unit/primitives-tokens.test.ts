import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { stripComments } from '../../src/renderer/styles/cssTokens.testkit'

// UI-04 primitives against tokens.css. The component tests next to the components pin the CSS rule
// by rule, by token name. They cannot read tokens.css (Vitest empties every .css import, `?raw`
// included), so this test, which runs in Node, checks the two things they leave: that every token
// the primitives use exists, and that the tokens the geometry rests on have the values of the
// spec. That a token matches docs/design/tokens.json is tests/unit/design-tokens.test.ts.

const root = resolve(import.meta.dirname, '../..')
const primitivesDir = join(root, 'src/renderer/components/primitives')

const tokensCss = stripComments(readFileSync(join(root, 'src/renderer/styles/tokens.css'), 'utf8'))
const declaredTokens = new Set([...tokensCss.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]))

const components = readdirSync(primitivesDir)
  .filter((name) => name.endsWith('.vue'))
  .map((name) => ({ name, source: readFileSync(join(primitivesDir, name), 'utf8') }))

const styleOf = (source: string): string =>
  [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1] ?? '').join('\n')

/** The value that tokens.css gives a token outside the theme and accessibility blocks. */
function tokenValue(name: string): string | undefined {
  return new RegExp(`${name}:\\s*([^;]+);`).exec(tokensCss)?.[1]?.trim()
}

describe('the primitives of UI-04 and tokens.css', () => {
  it('has all six components', () => {
    expect(components.map(({ name }) => name)).toEqual([
      'DragRegion.vue',
      'IconButton.vue',
      'LevelMeter.vue',
      'ProgressBar.vue',
      'Surface.vue',
      'Timer.vue',
    ])
  })

  it('uses only tokens that tokens.css declares, or a --kr- property of its own', () => {
    const unknown: string[] = []
    for (const { name, source } of components) {
      for (const match of stripComments(styleOf(source)).matchAll(/var\(\s*(--[\w-]+)/g)) {
        const token = match[1] ?? ''
        if (!token.startsWith('--kr-') && !declaredTokens.has(token))
          unknown.push(`${name}: ${token}`)
      }
    }

    expect(unknown).toEqual([])
  })

  it('uses tokens: a color literal does not appear in any of the styles', () => {
    // The hex and rgb() scan of the whole renderer is in design-tokens.test.ts. This one adds the
    // words that name a color outright in the properties that take one.
    for (const { name, source } of components) {
      expect(styleOf(source), name).not.toMatch(
        /(?:color|background|border|outline|fill|stroke)[a-z-]*\s*:\s*(?:white|black|red|green|blue|gray|grey)\b/i,
      )
    }
  })

  it.each([
    // The panel (DESIGN_SPEC 2.5, 2.6): 16px padding and gap, radius 18, header 40.
    ['--space-6', '16px'],
    ['--radius-popup', '18px'],
    ['--size-header-height', '40px'],
    // The header row gap and the pill (4.4 v1.6.7): padding 0 16 at both ends, gap 6, round,
    // 280x48 (it was 248 before the mic mute and the end padding), 392 with the controls kept open.
    ['--space-4', '8px'],
    ['--space-3', '6px'],
    ['--space-5', '12px'],
    ['--radius-pill', '999px'],
    ['--size-pill-width', '280px'],
    ['--size-pill-open-width', '392px'],
    ['--size-pill-height', '48px'],
    // The small parts (3.3, 3.9): meter bars, icon button.
    ['--radius-xs', '4px'],
    ['--radius-sm', '6px'],
  ])('has %s at %s, the value the geometry of the primitives rests on', (token, value) => {
    expect(tokenValue(token)).toBe(value)
  })

  it('switches the surface to the solid colour and drops the blur with reduced transparency', () => {
    const block = /@media \(prefers-reduced-transparency: reduce\)\s*\{([\s\S]*?)\n\}/.exec(
      tokensCss,
    )?.[1]

    expect(block).toBeDefined()
    expect(block).toMatch(/--surface-popup:\s*var\(--surface-popup-solid\)/)
    expect(block).toMatch(/--backdrop-popup:\s*none/)
  })

  it('draws the outline of increased contrast and of Windows High Contrast through --outline-contrast', () => {
    expect(tokensCss).toMatch(/--outline-contrast:\s*none/)
    expect(tokensCss).toMatch(/--outline-contrast:\s*1px solid var\(--border-contrast\)/)
    expect(tokensCss).toMatch(/--outline-contrast:\s*1px solid ButtonBorder/)
  })
})
