import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { stripComments } from '../../src/renderer/styles/cssTokens.testkit'

// UI-12 composite components against tokens.css and the locale files. The tests next to the
// components pin the CSS rule by rule, by token name. They cannot read tokens.css (Vitest empties
// every .css import, `?raw` included), so this test, which runs in Node, checks the things they
// leave: that every token the components use exists, that the tokens the geometry rests on have the
// values of the spec, and that every message of composite.json is used and every one that is used
// exists. That a token matches docs/design/tokens.json is tests/unit/design-tokens.test.ts.

const root = resolve(import.meta.dirname, '../..')
const compositeDir = join(root, 'src/renderer/components/composite')

const tokensCss = stripComments(readFileSync(join(root, 'src/renderer/styles/tokens.css'), 'utf8'))
const declaredTokens = new Set([...tokensCss.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]))

const sources = readdirSync(compositeDir)
  .filter((name) => /\.(vue|ts)$/.test(name) && !/\.(test|testkit)\.ts$/.test(name))
  .map((name) => ({ name, source: readFileSync(join(compositeDir, name), 'utf8') }))
const components = sources.filter(({ name }) => name.endsWith('.vue'))

const styleOf = (source: string): string =>
  [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((match) => match[1] ?? '').join('\n')

const templateOf = (source: string): string =>
  /<template>([\s\S]*)<\/template>/.exec(source.replace(/<style[\s\S]*?<\/style>/g, ''))?.[1] ?? ''

/** The value that tokens.css gives a token outside the theme and accessibility blocks. */
function tokenValue(name: string): string | undefined {
  return new RegExp(`${name}:\\s*([^;]+);`).exec(tokensCss)?.[1]?.trim()
}

describe('the composite components and tokens.css', () => {
  it('has the eight components and the gallery', () => {
    expect(components.map(({ name }) => name)).toEqual([
      'CompositeGallery.vue',
      'Icon.vue',
      'Menu.vue',
      'Select.vue',
      'SourcePicker.vue',
      'SourceRow.vue',
      'Toast.vue',
      'ToastHost.vue',
      'TranscriptView.vue',
    ])
  })

  it("uses only tokens that tokens.css declares, a --kr- property of its own, or the other components' --kr- hooks", () => {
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

  it('names no color outright: a token, a system color or currentColor is all that a style says', () => {
    // The hex and rgb() scan of the whole renderer is in design-tokens.test.ts. This one adds the
    // words that name a color outright in the properties that take one.
    for (const { name, source } of components) {
      expect(styleOf(source), name).not.toMatch(
        /(?:color|background|border|outline|fill|stroke)[a-z-]*\s*:\s*(?:white|black|red|green|blue|gray|grey)\b/i,
      )
    }
  })

  it('has no static style attribute in a template (the CSP allows none, and Vue drops it)', () => {
    for (const { name, source } of components) {
      // `:style` and `v-bind:style` are bound and set through the CSSOM, which the CSP allows.
      expect(templateOf(source), name).not.toMatch(/(?<![:\w-])style\s*=/)
    }
  })

  it('does not use the clipboard of the page, which the permission policy denies', () => {
    for (const { name, source } of sources) {
      expect(source, name).not.toMatch(/navigator\.clipboard|execCommand/)
    }
  })

  it('does not set an innerHTML or use v-html: nothing is drawn from a string of markup', () => {
    for (const { name, source } of sources) {
      expect(source, name).not.toMatch(/innerHTML|v-html|outerHTML/)
    }
  })

  it.each([
    // The menu and the select (3.6, 3.9): radius.md and radius.sm, 4px of padding, 8px of side padding.
    ['--radius-md', '10px'],
    ['--radius-sm', '6px'],
    ['--radius-xs', '4px'],
    ['--space-2', '4px'],
    ['--space-3', '6px'],
    ['--space-4', '8px'],
    ['--space-5', '12px'],
    ['--space-6', '16px'],
    // The width that a menu may not pass: the content of a panel is 360 less 2 x 16.
    ['--size-popup-width', '360px'],
    // The toast (3.7) enters 8px above its place over 220ms, and with reduced motion fades in 120ms.
    ['--shift-toast', '-8px'],
    ['--duration-base', '220ms'],
    ['--duration-fade', '120ms'],
    ['--ease-out', 'cubic-bezier(0.22, 1, 0.36, 1)'],
    ['--ease-in', 'cubic-bezier(0.55, 0, 1, 0.45)'],
  ])('has %s at %s, the value the geometry of the composites rests on', (token, value) => {
    expect(tokenValue(token)).toBe(value)
  })

  it('has the tokens that UI-01 derived for the transcript and the scrollbar', () => {
    for (const token of [
      '--surface-segment-active',
      '--surface-search-hit',
      '--scrollbar-thumb',
      '--surface-well-base',
      '--outline-contrast',
    ]) {
      expect(declaredTokens.has(token), token).toBe(true)
    }
    expect(tokenValue('--surface-segment-active')).toBe('rgba(47, 107, 255, 0.08)')
  })

  it('stops the slide of a toast, a menu and a list with reduced motion (--shift-toast is 0 there)', () => {
    const block = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(
      tokensCss,
    )?.[1]

    expect(block).toBeDefined()
    expect(block).toMatch(/--shift-toast:\s*0px/)
  })

  it('maps the colors that the composites use to system colors under forced colors', () => {
    const block = /@media \(forced-colors: active\)\s*\{([\s\S]*?)\n\}/.exec(tokensCss)?.[1]

    expect(block).toBeDefined()
    expect(block).toMatch(/--surface-raised:\s*Canvas/)
    expect(block).toMatch(/--focus:\s*Highlight/)
    expect(block).toMatch(/--border-hairline:\s*ButtonBorder/)
  })
})

describe('the messages of the composite components', () => {
  const english = JSON.parse(
    readFileSync(join(root, 'locales/en/composite.json'), 'utf8'),
  ) as Record<string, unknown>

  /** `a.b.c` for every message of a tree of messages. */
  function flatten(tree: Record<string, unknown>, prefix = ''): string[] {
    return Object.entries(tree).flatMap(([name, value]) =>
      typeof value === 'string'
        ? [`${prefix}${name}`]
        : flatten(value as Record<string, unknown>, `${prefix}${name}.`),
    )
  }

  const keys = flatten(english)
  const code = components.map(({ source }) => source).join('\n')

  it('found the messages to look for', () => {
    expect(keys.length).toBeGreaterThan(20)
  })

  it.each(keys)('uses composite.%s, a message that the code names', (key) => {
    // A key built from a variable (the speaker) is found by the part before the variable.
    const parent = key.slice(0, key.lastIndexOf('.') + 1)
    const named = code.includes(`composite.${key}`) || code.includes(`composite.${parent}\${`)

    expect(named, key).toBe(true)
  })

  it('does not ask for a message that composite.json does not have', () => {
    // Quoted, as t('composite.…') is: a comment that names the file composite.json is not a key.
    const asked = [...code.matchAll(/['"`]composite\.([A-Za-z0-9_.]+[A-Za-z0-9_])(?!\w)/g)].map(
      (match) => match[1] ?? '',
    )
    const known = new Set(keys)
    const missing = asked.filter(
      (key) =>
        !known.has(key) &&
        // The speaker is a template: composite.transcript.speaker.${...}.
        !keys.some((candidate) => candidate.startsWith(`${key}.`)),
    )

    expect(missing).toEqual([])
  })
})
