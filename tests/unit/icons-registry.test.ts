import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ICON_NAMES, ICONS, type IconNode } from '../../src/renderer/components/composite/icons.ts'

// UI-12: the icons of the app are vendored Lucide paths (ISC), and the set is the one that the design
// system lists. This holds the registry to the design system's own files, so that a refresh of that
// folder shows up here, and checks that the licence travels with the icons.

const root = resolve(import.meta.dirname, '../..')
const iconsDir = join(root, 'docs/design/design-system/project/assets/Icons')

/** The child elements of an SVG file, in order, as the registry writes them. */
function nodesOf(svg: string): IconNode[] {
  const nodes: IconNode[] = []
  for (const match of svg.matchAll(/<(path|circle|rect)\b([^>]*?)\/?>/g)) {
    const attributes: Record<string, string> = {}
    for (const attribute of (match[2] ?? '').matchAll(/([\w-]+)="([^"]*)"/g)) {
      attributes[attribute[1] ?? ''] = attribute[2] ?? ''
    }
    nodes.push([match[1] as IconNode[0], attributes])
  }
  return nodes
}

/**
 * The icons of the pill's mutes and controls kept open (DESIGN_SPEC 3.9, 2026-12-06: "Icons added to
 * the asset index for the pill"). The design system draws them from the ICONS table of
 * gerador-fluxos/screens.py and has no SVG file for them yet, so they are held to that table.
 */
const PILL_ICONS = ['chevrons-right-left', 'flag', 'trash-2', 'volume-x'] as const
const screensPy = readFileSync(
  join(root, 'docs/design/design-system/gerador-fluxos/screens.py'),
  'utf8',
)

/** The markup of `name` in the ICONS table of screens.py (its string pieces joined). */
function screensIcon(name: string): string {
  const start = screensPy.indexOf(`    '${name}': '`)
  if (start < 0) return ''
  const end = screensPy.indexOf(',\n    ', start + name.length + 6)
  const chunk = screensPy.slice(start + name.length + 8, end === -1 ? undefined : end)
  return [...chunk.matchAll(/'([^']*)'/g)].map((match) => match[1] ?? '').join('')
}

const files = readdirSync(iconsDir)
  .filter((name) => name.endsWith('.svg'))
  .map((name) => name.replace(/\.svg$/, ''))
  .sort()

describe('the icon registry against the design system', () => {
  it('found the 24 icons of the design system to compare with', () => {
    expect(files).toHaveLength(24)
  })

  it('holds exactly the icons that the design system lists, under the same names', () => {
    expect([...ICON_NAMES]).toEqual([...files, ...PILL_ICONS].sort())
  })

  it.each(PILL_ICONS)('draws the pill icon %s as screens.py does (DESIGN_SPEC 3.9)', (name) => {
    const markup = screensIcon(name)
    expect(markup, name).not.toBe('')
    expect(ICONS[name].nodes).toEqual(nodesOf(markup))
  })

  it.each(files)('draws %s with the elements and attributes of the design system file', (name) => {
    const svg = readFileSync(join(iconsDir, `${name}.svg`), 'utf8')

    expect(ICONS[name as keyof typeof ICONS].nodes).toEqual(nodesOf(svg))
  })

  it('uses only the elements that the Icon component draws, with plain attributes', () => {
    for (const name of ICON_NAMES) {
      for (const [tag, attributes] of ICONS[name].nodes) {
        expect(['path', 'circle', 'rect'], name).toContain(tag)
        for (const [attribute, value] of Object.entries(attributes)) {
          expect(attribute, `${name} ${tag}`).toMatch(/^[a-z][a-z-]*$/)
          expect(value, `${name} ${tag} ${attribute}`).not.toBe('')
        }
        // The colors come from the text around the icon, never from the paths.
        expect(Object.keys(attributes), name).not.toContain('stroke')
        expect(Object.keys(attributes), name).not.toContain('fill')
      }
    }
  })

  it('says which icon of Lucide each one stands for, and the short names are the ones that differ', () => {
    const differing = ICON_NAMES.filter((name) => ICONS[name].lucide !== name).map(
      (name) => [name, ICONS[name].lucide] as const,
    )

    expect(differing).toEqual([
      ['alert', 'triangle-alert'],
      ['more', 'ellipsis'],
      ['settings', 'settings-2'],
      ['volume', 'volume-2'],
    ])
  })
})

describe('the licence of the icons', () => {
  const licence = readFileSync(join(root, 'licenses/lucide/LICENSE'), 'utf8')

  it('is the ISC licence of Lucide, committed in licenses/lucide/', () => {
    expect(licence.startsWith('ISC License\n')).toBe(true)
    expect(licence).toContain('Lucide Icons and Contributors')
    expect(licence).toContain('Permission to use, copy, modify, and/or distribute this software')
    expect(licence).toContain(
      'THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES',
    )
  })

  it('carries the MIT notice of the Feather icons that Lucide grew from, which some of ours are', () => {
    expect(licence).toContain('The following Lucide icons are derived from the Feather project')
    expect(licence).toContain('The MIT License (MIT)')
    expect(licence).toContain('Cole Bemis')
    // A few of the icons of the registry are in that list (they are the icons of Feather).
    for (const feather of [
      'check',
      'chevron-down',
      'chevron-left',
      'download',
      'info',
      'monitor',
      'search',
      'x',
    ]) {
      expect(licence, feather).toMatch(new RegExp(`\\b${feather}\\b`))
    }
  })

  it('has line endings of LF, as the repository stores every text file', () => {
    expect(licence).not.toContain('\r')
  })

  it('is copied to resources/licenses by electron-builder, with the rest of licenses/', () => {
    const config = readFileSync(join(root, 'electron-builder.yml'), 'utf8')

    expect(config).toMatch(/- from: licenses\n\s+to: licenses\n/)
  })

  it('needs no dependency: the paths are vendored, and no Lucide package is installed', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    const names = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ]

    expect(names.filter((name) => name.includes('lucide'))).toEqual([])
  })
})
