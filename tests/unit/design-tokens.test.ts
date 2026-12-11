import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  atRuleBlocks,
  normalizeValue,
  parseDeclarations,
  parseRules,
  resolveVars,
  splitTopLevel,
  stripComments,
  type CssRule,
} from '../../src/renderer/styles/cssTokens.testkit'

// UI-01 design tokens. docs/design/tokens.json wins over the spec, so it is the reference here:
// tokens.css must carry every value of it (except the superseded v1.0 keycap shadows), and the
// scan below keeps color literals out of the rest of the renderer. The component test that toggles
// the media queries is src/renderer/composables/useTheme.test.ts.

const repoRoot = resolve(import.meta.dirname, '../..')
const rendererDir = join(repoRoot, 'src/renderer')
const tokensPath = join(rendererDir, 'styles/tokens.css')
const globalPath = join(rendererDir, 'styles/global.css')
const read = (path: string): string => readFileSync(path, 'utf8')
const tokensCss = read(tokensPath)
const globalCss = read(globalPath)

// ---------------------------------------------------------------------------------------------
// tokens.css, split into its blocks
// ---------------------------------------------------------------------------------------------

const SELECTOR = {
  root: ':where(:root)',
  light: normalizeValue(":where(:root, [data-theme='light'])"),
  darkForOs: normalizeValue(":where(:root:not([data-theme='light']))"),
  dark: normalizeValue(":where([data-theme='dark'])"),
}
const MEDIA = {
  dark: normalizeValue('(prefers-color-scheme: dark)'),
  motion: normalizeValue('(prefers-reduced-motion: reduce)'),
  transparency: normalizeValue('(prefers-reduced-transparency: reduce)'),
  contrast: normalizeValue('(prefers-contrast: more)'),
  forced: normalizeValue('(forced-colors: active)'),
}

const rules = parseRules(tokensCss)
const selectorsOf = (rule: CssRule): string => rule.selectors.map(normalizeValue).join(',')

function declarationsWhere(
  selector: string,
  media: string | undefined,
): ReadonlyMap<string, string> {
  const merged = new Map<string, string>()
  for (const rule of rules) {
    const sameMedia =
      media === undefined
        ? rule.media.length === 0
        : rule.media.length === 1 && normalizeValue(rule.media[0] ?? '') === media
    if (sameMedia && selectorsOf(rule) === selector) {
      for (const [name, value] of rule.declarations) merged.set(name, value)
    }
  }
  return merged
}

const rootTokens = declarationsWhere(SELECTOR.root, undefined)
const lightTokens = declarationsWhere(SELECTOR.light, undefined)
const darkTokens = declarationsWhere(SELECTOR.dark, undefined)
const darkForOsTokens = declarationsWhere(SELECTOR.darkForOs, MEDIA.dark)
const reducedMotion = declarationsWhere(SELECTOR.root, MEDIA.motion)
const reducedTransparency = declarationsWhere(':where(:root,[data-theme])', MEDIA.transparency)
const moreContrast = declarationsWhere(':where(:root,[data-theme])', MEDIA.contrast)
const forcedColors = declarationsWhere(':where(:root,[data-theme])', MEDIA.forced)

/** The value of a custom property in a theme, with every var() replaced. */
function valueIn(theme: ReadonlyMap<string, string>, name: string): string | undefined {
  const lookup = (key: string): string | undefined => theme.get(key) ?? rootTokens.get(key)
  const raw = lookup(name)
  return raw === undefined ? undefined : resolveVars(raw, lookup)
}

// ---------------------------------------------------------------------------------------------
// tokens.json
// ---------------------------------------------------------------------------------------------

const tokensJson: unknown = JSON.parse(read(join(repoRoot, 'docs/design/tokens.json')))

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function child(node: unknown, key: string): unknown {
  return isRecord(node) ? node[key] : undefined
}

function at(path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => child(node, key), tokensJson)
}

/** Every token (an object with a `$value`) under `node`, with its key path. */
function leaves(
  node: unknown,
  prefix: readonly string[] = [],
): { path: string[]; token: Record<string, unknown> }[] {
  if (!isRecord(node)) return []
  if ('$value' in node) return [{ path: [...prefix], token: node }]
  return Object.entries(node)
    .filter(([key]) => !key.startsWith('$'))
    .flatMap(([key, value]) => leaves(value, [...prefix, key]))
}

/** Follows `{primitive.grey.150}` style references. */
function resolveReference(value: unknown): unknown {
  if (typeof value === 'string') {
    const reference = /^\{(.+)\}$/.exec(value)?.[1]
    if (reference !== undefined) return resolveReference(child(at(reference), '$value'))
  }
  return value
}

function text(value: unknown): string {
  const resolved = resolveReference(value)
  if (typeof resolved === 'string' || typeof resolved === 'number') return String(resolved)
  throw new Error(`expected a string or a number, got ${JSON.stringify(resolved)}`)
}

function dimension(value: unknown): string {
  const resolved = resolveReference(value)
  if (
    isRecord(resolved) &&
    typeof resolved.value === 'number' &&
    typeof resolved.unit === 'string'
  ) {
    return `${String(resolved.value)}${resolved.unit}`
  }
  throw new Error(`expected a dimension, got ${JSON.stringify(resolved)}`)
}

const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()

function compare(
  problems: string[],
  label: string,
  actual: string | undefined,
  expected: string,
): void {
  if (actual === undefined) problems.push(`${label}: missing in tokens.css`)
  else if (normalizeValue(actual) !== normalizeValue(expected)) {
    problems.push(`${label}: tokens.css has "${actual}", tokens.json has "${expected}"`)
  }
}

// ---------------------------------------------------------------------------------------------
// shadows
// ---------------------------------------------------------------------------------------------

interface Shadow {
  inset: boolean
  x: number
  y: number
  blur: number
  spread: number
  color: string
}

function jsonShadows(value: unknown): Shadow[] {
  const resolved = resolveReference(value)
  const layers: unknown[] = Array.isArray(resolved) ? resolved : [resolved]
  return layers.map((layer) => {
    const length = (key: string): number => {
      const parsed = Number.parseFloat(dimension(child(layer, key)))
      return parsed
    }
    return {
      inset: child(layer, 'inset') === true,
      x: length('offsetX'),
      y: length('offsetY'),
      blur: length('blur'),
      spread: length('spread'),
      color: normalizeValue(text(child(layer, 'color'))),
    }
  })
}

function cssShadows(value: string): Shadow[] {
  return splitTopLevel(value, ',').map((layer) => {
    const parts = splitTopLevel(layer, ' ')
    const lengths = parts.filter((part) => /^-?\d*\.?\d+(px)?$/.test(part))
    const [x = '0', y = '0', blur = '0', spread = '0'] = lengths
    return {
      inset: parts.includes('inset'),
      x: Number.parseFloat(x),
      y: Number.parseFloat(y),
      blur: Number.parseFloat(blur),
      spread: Number.parseFloat(spread),
      color: normalizeValue(
        parts.find((part) => part !== 'inset' && !lengths.includes(part)) ?? '',
      ),
    }
  })
}

const isTransparent = (shadow: Shadow): boolean => shadow.color === 'rgba(0,0,0,0)'

/**
 * The JSON layers must come first and match exactly. tokens.css may add transparent layers at the
 * end: the pressed list carries one so that every state has seven layers (see tokens.css).
 */
function compareShadows(
  problems: string[],
  label: string,
  actual: string | undefined,
  expected: readonly Shadow[],
): void {
  if (actual === undefined) {
    problems.push(`${label}: missing in tokens.css`)
    return
  }
  const layers = cssShadows(actual)
  const extra = layers.slice(expected.length)
  if (
    layers.length < expected.length ||
    extra.some((shadow) => !isTransparent(shadow)) ||
    expected.some((shadow, index) => JSON.stringify(shadow) !== JSON.stringify(layers[index]))
  ) {
    problems.push(
      `${label}: tokens.css has ${JSON.stringify(layers)}, tokens.json has ${JSON.stringify(expected)}`,
    )
  }
}

// ---------------------------------------------------------------------------------------------
// color literal scan
// ---------------------------------------------------------------------------------------------

const NAMED_COLORS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet ' +
    'brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan ' +
    'darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta ' +
    'darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue ' +
    'darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey ' +
    'dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray ' +
    'green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush ' +
    'lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray ' +
    'lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon ' +
    'mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue ' +
    'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin ' +
    'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen ' +
    'paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
    'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna ' +
    'silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle ' +
    'tomato turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' '),
)

// Properties whose value can be a color. System colors (Canvas, ButtonBorder, Highlight ...) and
// the keywords transparent and currentColor are fine: they are not hard-coded colors.
const COLOR_PROPERTIES = new Set([
  'color',
  'background',
  'background-color',
  'background-image',
  'border',
  'border-color',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline',
  'outline-color',
  'box-shadow',
  'text-shadow',
  'text-decoration',
  'text-decoration-color',
  'caret-color',
  'accent-color',
  'fill',
  'stroke',
  'stop-color',
  'flood-color',
  'scrollbar-color',
  'column-rule-color',
  '-webkit-text-fill-color',
  '-webkit-tap-highlight-color',
  'filter',
])

const HEX_COLOR = /(?<![\w&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi
const COLOR_FUNCTION = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi
const CSS_COLOR_FUNCTION = /(?<![\w-])color\(/gi

// url(), links and href fragments (`#icon-x`, `#add`) are not colors even when they look like hex.
function withoutUrls(source: string): string {
  return source
    .replace(/url\([^)]*\)/gi, 'url()')
    .replace(/https?:\/\/[^\s'"`)]*/gi, 'url')
    .replace(/\bhref=(["'])#.*?\1/gi, '')
}

/** Color literals in CSS text (a .css file or the body of a <style> block). */
function colorLiteralsInCss(css: string): string[] {
  const clean = withoutUrls(stripComments(css))
  const found: string[] = []
  // Declarations only: a selector such as `#add` or `.red` is not a color.
  for (const [, property = '', value = ''] of clean.matchAll(
    /(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]+)/gi,
  )) {
    found.push(
      ...(value.match(HEX_COLOR) ?? []),
      ...(value.match(COLOR_FUNCTION) ?? []),
      ...(value.match(CSS_COLOR_FUNCTION) ?? []),
    )
    if (!COLOR_PROPERTIES.has(property.toLowerCase())) continue
    const words = value
      .replace(/var\(\s*--[\w-]+\s*\)/g, ' ')
      .replace(/(["']).*?\1/g, ' ')
      .toLowerCase()
      .split(/[^a-z-]+/)
    found.push(...words.filter((word) => NAMED_COLORS.has(word)))
  }
  return found
}

/** Color literals in a script or a template: hex and color functions, outside comments. */
function colorLiteralsInScript(source: string): string[] {
  const clean = withoutUrls(
    source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/(^|[^:'"`\w])\/\/[^\n]*/g, '$1'),
  )
  return [...(clean.match(HEX_COLOR) ?? []), ...(clean.match(COLOR_FUNCTION) ?? [])]
}

/** Color literals in a renderer source file. */
function colorLiteralsIn(file: string, source: string): string[] {
  if (file.endsWith('.css')) return colorLiteralsInCss(source)
  const styles = [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(
    (match) => match[1] ?? '',
  )
  const markup = source.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
  return [...colorLiteralsInScript(markup), ...styles.flatMap(colorLiteralsInCss)]
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(css|vue|ts)$/.test(entry.name) &&
      !/\.(test|spec|testkit|d)\.ts$/.test(entry.name) &&
      path !== tokensPath
      ? [path]
      : []
  })
}

/** The canvas size of a WebP file, read from its header: lossy (VP8), lossless (VP8L) or extended (VP8X). */
function webpSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(file)
  const kind = bytes.subarray(12, 16).toString('latin1')
  switch (kind) {
    case 'VP8X':
      return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) }
    case 'VP8L': {
      const bits = bytes.readUInt32LE(21)
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }
    }
    case 'VP8 ':
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
    default:
      throw new Error(`${file}: a WebP of kind "${kind}", which this reader does not know`)
  }
}

// =============================================================================================

describe('tokens.css structure', () => {
  it('has a theme independent block, a light block and two dark blocks', () => {
    expect(rootTokens.size).toBeGreaterThan(100)
    expect(lightTokens.size).toBeGreaterThan(30)
    expect(darkTokens.size).toBeGreaterThan(30)
  })

  it('keeps the dark block for the OS identical to the data-theme="dark" block', () => {
    // Prettier wraps the two copies differently, so compare the values, not the line breaks.
    const normalized = (block: ReadonlyMap<string, string>): Record<string, string> =>
      Object.fromEntries([...block].map(([name, value]) => [name, normalizeValue(value)]))
    expect(normalized(darkForOsTokens)).toEqual(normalized(darkTokens))
  })

  it('defines the same theme tokens in the light and the dark block', () => {
    expect([...lightTokens.keys()].sort()).toEqual([...darkTokens.keys()].sort())
  })

  it('only overrides tokens that exist, and every override block is present', () => {
    const known = new Set([...rootTokens.keys(), ...lightTokens.keys()])
    const overrides = { reducedMotion, reducedTransparency, moreContrast, forcedColors }
    for (const [name, block] of Object.entries(overrides)) {
      expect(block.size, `${name} block`).toBeGreaterThan(0)
      for (const token of block.keys()) expect(known.has(token), `${name}: ${token}`).toBe(true)
    }
  })

  it('resolves every var() reference, in every theme and override block', () => {
    for (const theme of [lightTokens, darkTokens]) {
      const lookup = (key: string): string | undefined => theme.get(key) ?? rootTokens.get(key)
      for (const block of [
        rootTokens,
        theme,
        reducedMotion,
        reducedTransparency,
        moreContrast,
        forcedColors,
      ]) {
        for (const value of block.values()) expect(() => resolveVars(value, lookup)).not.toThrow()
      }
    }
  })

  it('uses :where() in every block, so file order decides (a plain :root would outrank the overrides)', () => {
    expect(rules.length).toBeGreaterThanOrEqual(8)
    for (const rule of rules) expect(rule.selectors.join(','), 'selector').toMatch(/^:where\(/)
  })
})

describe('tokens.css matches docs/design/tokens.json', () => {
  it('colors of the light and the dark theme', () => {
    const problems: string[] = []
    for (const [theme, map] of [
      ['light', lightTokens],
      ['dark', darkTokens],
    ] as const) {
      for (const { path, token } of leaves(at(`theme.${theme}`))) {
        const name = `--${path.map(kebab).join('-')}`
        compare(
          problems,
          `theme.${theme}.${path.join('.')}`,
          valueIn(map, name),
          text(token.$value),
        )
      }
    }
    expect(problems).toEqual([])
  })

  it('semantic colors', () => {
    const problems: string[] = []
    for (const { path, token } of leaves(at('semantic'))) {
      compare(
        problems,
        `semantic.${path.join('.')}`,
        valueIn(rootTokens, `--${path.map(kebab).join('-')}`),
        text(token.$value),
      )
    }
    expect(problems).toEqual([])
  })

  it('keycap palette: neutral per theme, colored variants, glow in the dark theme only', () => {
    const problems: string[] = []
    const coloredVariants: string[] = []
    const keycaps = at('keycap')
    for (const [variant, node] of Object.entries(isRecord(keycaps) ? keycaps : {})) {
      if (variant.startsWith('$')) continue
      const neutral = variant === 'neutral' || variant === 'neutralDark'
      const cssVariant = variant === 'neutralDark' ? 'neutral' : kebab(variant)
      if (!neutral) coloredVariants.push(cssVariant)
      for (const { path, token } of leaves(node)) {
        const part = kebab(path.join('-'))
        const theme = variant === 'neutralDark' || part === 'glow' ? darkTokens : lightTokens
        const map = neutral || part === 'glow' ? theme : rootTokens
        compare(
          problems,
          `keycap.${variant}.${path.join('.')}`,
          valueIn(map, `--keycap-${cssVariant}-${part}`),
          text(token.$value),
        )
      }
    }
    expect(coloredVariants).toEqual([
      'red-rec',
      'blue-glass',
      'orange',
      'green',
      'amber',
      'green-glass',
    ])
    for (const variant of [...coloredVariants, 'neutral']) {
      expect(lightTokens.get(`--keycap-${variant}-glow`), `light glow of ${variant}`).toBe(
        'transparent',
      )
    }
    expect(problems).toEqual([])
  })

  it('font families', () => {
    const problems: string[] = []
    for (const { path, token } of leaves(at('font.family'))) {
      const names = resolveReference(token.$value)
      const expected = (Array.isArray(names) ? (names as unknown[]) : []).map((name) => text(name))
      // Quotes are optional around a family name (tokens.css quotes them all).
      const actual = (rootTokens.get(`--font-${kebab(path.join('-'))}`) ?? '').replace(/["']/g, '')
      compare(problems, `font.family.${path.join('.')}`, actual, expected.join(', '))
    }
    expect(problems).toEqual([])
  })

  it('type styles: size, line height, weight, tracking, transform and features', () => {
    const problems: string[] = []
    const styles = leaves(at('typography'))
    expect(styles.map(({ path }) => path.join('.'))).toHaveLength(12)
    for (const { path, token } of styles) {
      const name = kebab(path.join('-'))
      const value = token.$value
      if (!isRecord(value)) {
        problems.push(`typography.${path.join('.')}: not a composite value`)
        continue
      }
      const size = Number.parseFloat(dimension(value.fontSize))
      const lineHeight = Math.round(size * Number(value.lineHeight))
      // The reference, not what it resolves to: the composite names the family token it uses.
      const family = String(value.fontFamily).replace(/^\{font\.family\.(\w+)\}$/, 'var(--font-$1)')
      compare(
        problems,
        `typography.${name}`,
        rootTokens.get(`--type-${name}`),
        `${text(value.fontWeight)} ${String(size)}px/${String(lineHeight)}px ${family}`,
      )

      const tracking = rootTokens.get(`--type-${name}-tracking`)
      const trackingPx = Number.parseFloat(dimension(value.letterSpacing))
      const actualPx =
        tracking === undefined
          ? Number.NaN
          : tracking.endsWith('em')
            ? Number.parseFloat(tracking) * size
            : Number.parseFloat(tracking)
      if (!(Math.abs(actualPx - trackingPx) < 0.006)) {
        problems.push(
          `typography.${name} tracking: tokens.css has "${String(tracking)}", json has ${String(trackingPx)}px`,
        )
      }

      const extensions = token.$extensions
      const transform = child(extensions, 'keyrec.textTransform')
      if (typeof transform === 'string') {
        compare(
          problems,
          `typography.${name} transform`,
          rootTokens.get(`--type-${name}-transform`),
          transform,
        )
      }
      const features = child(extensions, 'keyrec.fontFeatures')
      if (typeof features === 'string') {
        compare(
          problems,
          `typography.${name} features`,
          rootTokens.get(`--type-${name}-features`),
          `'${features}' 1`,
        )
      }
    }
    expect(problems).toEqual([])
  })

  it('space, size, radius, blur, duration, easing and spring', () => {
    const problems: string[] = []
    const dimensions: [string, string][] = [
      ['space', 'space'],
      ['size', 'size'],
      ['radius', 'radius'],
      ['blur', 'blur'],
    ]
    // Where DESIGN_SPEC is newer than tokens.json, the spec wins (the user's rule: the app follows the
    // design). size.pillWidth is 280 since v1.6.7 (4.4: the mic mute and the 16px end padding);
    // tokens.json still says 248.
    const specOverrides: Readonly<Record<string, string>> = { 'size.pillWidth': '280px' }
    for (const [group, prefix] of dimensions) {
      for (const { path, token } of leaves(at(group))) {
        const name = `${group}.${path.join('.')}`
        compare(
          problems,
          name,
          rootTokens.get(`--${prefix}-${kebab(path.join('-'))}`),
          specOverrides[name] ?? dimension(token.$value),
        )
      }
    }
    for (const { path, token } of leaves(at('duration'))) {
      compare(
        problems,
        `duration.${path.join('.')}`,
        rootTokens.get(`--duration-${kebab(path.join('-'))}`),
        dimension(token.$value),
      )
    }
    for (const { path, token } of leaves(at('easing'))) {
      const points = resolveReference(token.$value)
      compare(
        problems,
        `easing.${path.join('.')}`,
        rootTokens.get(`--ease-${kebab(path.join('-'))}`),
        `cubic-bezier(${(Array.isArray(points) ? (points as unknown[]) : []).map((point) => text(point)).join(', ')})`,
      )
    }
    for (const { path, token } of leaves(at('spring'))) {
      for (const key of ['stiffness', 'damping', 'mass']) {
        compare(
          problems,
          `spring.${path.join('.')}.${key}`,
          rootTokens.get(`--spring-${path.join('-')}-${key}`),
          text(child(token.$value, key)),
        )
      }
    }
    expect(problems).toEqual([])
  })

  it('shadows: popup per theme, menu, well, REC dot, and the sculpted keycap (light)', () => {
    const problems: string[] = []
    const expectations: [string, ReadonlyMap<string, string>, string, string][] = [
      ['shadow.popupLight', lightTokens, '--shadow-popup', 'shadow.popupLight'],
      ['shadow.popupDark', darkTokens, '--shadow-popup', 'shadow.popupDark'],
      ['shadow.menu', lightTokens, '--shadow-menu', 'shadow.menu'],
      ['shadow.well', lightTokens, '--shadow-well', 'shadow.well'],
      ['shadow.recDotGlow', rootTokens, '--shadow-rec-dot', 'shadow.recDotGlow'],
      ...(['rest', 'hover', 'pressed', 'dish'] as const).map(
        (state): [string, ReadonlyMap<string, string>, string, string] => [
          `shadow.keycap.sculpted.${state}`,
          lightTokens,
          `--shadow-keycap-sculpted-${state}`,
          `shadow.keycap.sculpted.${state}`,
        ],
      ),
    ]
    for (const [label, map, name, path] of expectations) {
      compareShadows(problems, label, valueIn(map, name), jsonShadows(child(at(path), '$value')))
    }
    expect(problems).toEqual([])
  })

  it('hardware controls (v1.4): motion constants, contact shadows and the sprites of both themes', () => {
    const problems: string[] = []
    const hardware = (path: string): unknown => child(at(`hardware.${path}`), '$value')
    const numbers: [string, string][] = [
      ['knob.angleStart', '--knob-angle-start'],
      ['knob.angleStep', '--knob-angle-step'],
      ['knob.frames', '--knob-frames'],
      ['knob.sweep3', '--knob-sweep-3'],
      ['knob.sweep4', '--knob-sweep-4'],
      ['knob.rubberBand', '--knob-rubber-band'],
      ['pin.pivot', '--pin-pivot'],
      ['pin.throw', '--pin-throw'],
      ['pin.preload', '--pin-preload'],
      ['pin.rubberBand', '--pin-rubber-band'],
    ]
    for (const [path, name] of numbers) {
      compare(problems, `hardware.${path}`, rootTokens.get(name), text(hardware(path)))
    }
    const lengths: [string, string][] = [
      ['knob.dragPerDetent', '--knob-drag-per-detent'],
      ['knob.springPeriod', '--knob-spring-period'],
      ['pin.dragSlop', '--pin-drag-slop'],
      ['pin.springDuration', '--pin-spring-duration'],
      ['pin.lightDelay', '--pin-light-delay'],
    ]
    for (const [path, name] of lengths) {
      compare(problems, `hardware.${path}`, rootTokens.get(name), dimension(hardware(path)))
    }

    // Filters, not box shadows: the lever and the knob are images with an alpha channel.
    compare(
      problems,
      'hardware.pin.shadowArm',
      rootTokens.get('--shadow-pin-arm'),
      text(hardware('pin.shadowArm')),
    )
    compare(
      problems,
      'hardware.pin.shadowLight',
      valueIn(lightTokens, '--shadow-pin'),
      text(hardware('pin.shadowLight')),
    )
    compare(
      problems,
      'hardware.pin.shadowDark',
      valueIn(darkTokens, '--shadow-pin'),
      text(hardware('pin.shadowDark')),
    )
    compare(
      problems,
      'hardware.knob.shadowLight',
      valueIn(lightTokens, '--shadow-knob'),
      text(hardware('knob.shadowLight')),
    )
    compare(
      problems,
      'hardware.knob.shadowDark',
      valueIn(darkTokens, '--shadow-knob'),
      text(hardware('knob.shadowDark')),
    )

    // The lever (V3): the base and the lit base per theme, and one pin for both themes.
    const url = (value: string | undefined): string | undefined =>
      value?.replace(/^url\(['"]?/, '').replace(/['"]?\)$/, '')
    for (const [map, name, key] of [
      [lightTokens, '--pin-sprite-base', 'spriteBaseLight'],
      [lightTokens, '--pin-sprite-lit', 'spriteLitLight'],
      [darkTokens, '--pin-sprite-base', 'spriteBaseDark'],
      [darkTokens, '--pin-sprite-lit', 'spriteLitDark'],
      [rootTokens, '--pin-sprite-grip', 'spriteGrip'],
    ] as const) {
      compare(
        problems,
        `hardware.pin.${key}`,
        url(valueIn(map, name)),
        `../../../docs/design/${text(hardware(`pin.${key}`))}`,
      )
    }
    const knobSheet = /\{0\.\.(\d+)\}/.exec(text(hardware('knob.sprite')))
    expect(Number(knobSheet?.[1]) + 1, 'frames of hardware.knob.sprite').toBe(
      Number(text(hardware('knob.frames'))),
    )
    expect(problems).toEqual([])
  })

  it('keeps the derived dark shadows of the sculpted keycap at seven layers like the light ones', () => {
    for (const state of ['rest', 'hover', 'pressed']) {
      const light = valueIn(lightTokens, `--shadow-keycap-sculpted-${state}`) ?? ''
      const dark = valueIn(darkTokens, `--shadow-keycap-sculpted-${state}`) ?? ''
      expect(cssShadows(dark), state).toHaveLength(7)
      expect(cssShadows(light), state).toHaveLength(7)
    }
  })
})

describe('themes, motion and accessibility mappings (DESIGN_SPEC 6)', () => {
  it('reduced motion turns springs into 120ms linear, stops the travel and the REC pulse', () => {
    expect(reducedMotion.get('--ease-spring')).toBe('linear')
    expect(reducedMotion.get('--duration-release')).toBe('120ms')
    expect(reducedMotion.get('--keycap-press-travel')).toBe('0px')
    expect(reducedMotion.get('--keycap-hover-lift')).toBe('0px')
    expect(reducedMotion.get('--duration-slow')).toBe('0ms')
    expect(reducedMotion.get('--animation-rec-pulse')).toBe('none')
    expect(reducedMotion.get('--animation-digit-in')).toContain('keyrec-fade-in')
  })

  it('reduced transparency uses the solid surface and no backdrop blur', () => {
    expect(reducedTransparency.get('--surface-popup')).toBe('var(--surface-popup-solid)')
    expect(reducedTransparency.get('--backdrop-popup')).toBe('none')
  })

  it('forced colors maps the palette to system colors, never to a literal', () => {
    expect(forcedColors.get('--focus')).toBe('Highlight')
    expect(forcedColors.get('--text-primary')).toBe('CanvasText')
    expect(forcedColors.get('--surface-popup')).toBe('Canvas')
    for (const [name, value] of forcedColors) {
      expect(colorLiteralsInCss(`a { x: ${value} }`), name).toEqual([])
    }
  })

  it('increased contrast darkens the hairline and outlines the surfaces', () => {
    expect(moreContrast.get('--border-hairline')).toBe('var(--border-contrast)')
    expect(moreContrast.get('--outline-contrast')).toBe('1px solid var(--border-contrast)')
  })
})

describe('animations', () => {
  it('has a @keyframes in global.css for every animation token', () => {
    const defined = [...stripComments(globalCss).matchAll(/@keyframes\s+([\w-]+)/g)].map(
      (match) => match[1],
    )
    const used = [...rootTokens, ...reducedMotion]
      .filter(([name]) => name.startsWith('--animation-'))
      .map(([, value]) => value.split(/\s+/)[0])
      .filter((name) => name !== 'none')
    expect(used.length).toBeGreaterThan(3)
    for (const name of used) expect(defined, name).toContain(name)
  })

  it('references only tokens that tokens.css declares', () => {
    const declared = new Set([...rootTokens.keys(), ...lightTokens.keys()])
    const referenced = [...stripComments(globalCss).matchAll(/var\(\s*(--[\w-]+)/g)].map(
      (match) => match[1] ?? '',
    )
    expect(referenced.length).toBeGreaterThan(10)
    for (const name of referenced) expect(declared.has(name), name).toBe(true)
  })
})

describe('local fonts and keycap sprites', () => {
  const faces = atRuleBlocks(globalCss, '@font-face').map((block) => parseDeclarations(block.body))

  it('bundles Sora (variable) and DM Mono 300, 400 and 500, and nothing from a CDN', () => {
    const summary = faces.map(
      (face) => `${face.get('font-family') ?? ''} ${face.get('font-weight') ?? ''}`,
    )
    expect(summary).toEqual(["'Sora' 100 800", "'DM Mono' 300", "'DM Mono' 400", "'DM Mono' 500"])
    for (const face of faces) {
      expect(face.get('src')).toMatch(
        /^url\('\.\.\/assets\/fonts\/[\w.-]+\.woff2'\) format\('woff2'\)$/,
      )
      expect(face.get('font-display')).toBe('block')
    }
    expect(rootTokens.get('--font-ui')).toMatch(/^'Sora',/)
    expect(rootTokens.get('--font-mono')).toMatch(/^'DM Mono',/)
    for (const file of sourceFiles(rendererDir)) {
      expect(read(file), file).not.toMatch(/(url\(|@import\s+(url\()?)\s*['"]?https?:/i)
    }
  })

  it('points every @font-face at a vendored woff2 that Vite will not inline', () => {
    // Under 4 KiB Vite inlines an asset as a data: URI, and the CSP font-src 'self' refuses it. An
    // unresolved url() is worse: it becomes a 404 under app://.
    for (const face of faces) {
      const url = /url\('([^']+)'\)/.exec(face.get('src') ?? '')?.[1] ?? ''
      const file = resolve(dirname(globalPath), url)
      expect(existsSync(file), url).toBe(true)
      const bytes = readFileSync(file)
      expect(bytes.subarray(0, 4).toString('latin1'), url).toBe('wOF2')
      expect(bytes.length, `${url} would be inlined as a data: URI`).toBeGreaterThanOrEqual(4096)
    }
  })

  it('keeps the vendored fonts and their OFL texts exactly as published', () => {
    // The unmodified latin files of @fontsource-variable/sora 5.3.0 and @fontsource/dm-mono 5.3.0.
    const published: Record<string, string> = {
      'sora-latin-wght-normal.woff2':
        'fa26406eeda9a3c6ec3d9ea8813c3045d6dc755e30c716d5c094e8ef43be5a7f',
      'dm-mono-latin-300-normal.woff2':
        '501783994f7dff0aa75b820bdeee9f4d1a0a2f04c51be17b278c3d339d98f3e7',
      'dm-mono-latin-400-normal.woff2':
        'e1896b13b2b1bb112fac2f9571bd6c40e118746e77a4511edbf43fbb41bf3e1e',
      'dm-mono-latin-500-normal.woff2':
        '9964608a849396bd00c4bfd7034afe03486469dcf20b4f6b8cbdfdd310369951',
      'OFL-sora.txt': '1ec9623d38c445eb4dfe5fcc783e0f0ee728cc97ca157ce1f8cb2b3bf9d9b0d9',
      'OFL-dm-mono.txt': 'd2766c396a8534cba53340f8af2037749b6a0a1dd3587348c917a70e779d2e32',
    }
    const fontsDir = join(rendererDir, 'assets/fonts')
    expect(readdirSync(fontsDir).sort()).toEqual(Object.keys(published).sort())
    for (const [name, hash] of Object.entries(published)) {
      const digest = createHash('sha256')
        .update(readFileSync(join(fontsDir, name)))
        .digest('hex')
      expect(digest, name).toBe(hash)
    }
    for (const [name, author] of [
      ['OFL-sora.txt', 'The Sora Project Authors'],
      ['OFL-dm-mono.txt', 'The DM Mono Project Authors'],
    ] as const) {
      const licence = read(join(fontsDir, name))
      expect(licence, name).toContain(author)
      expect(licence, name).toContain('SIL OPEN FONT LICENSE Version 1.1')
    }
  })

  // Every url() of tokens.css: the keycap sprites, and the hardware ones in docs/design/keycaps/hw.
  const spriteUrls = [...tokensCss.matchAll(/url\('([^']+)'\)/g)].map((match) => match[1] ?? '')
  const isHardware = (sprite: string): boolean => sprite.includes('/keycaps/hw/')

  function expectWebp(sprite: string): string {
    const file = resolve(dirname(tokensPath), sprite)
    expect(existsSync(file), sprite).toBe(true)
    const head = readFileSync(file).subarray(0, 12)
    expect(head.subarray(0, 4).toString('latin1'), sprite).toBe('RIFF')
    expect(head.subarray(8, 12).toString('latin1'), sprite).toBe('WEBP')
    return file
  }

  it('points every keycap sprite at a WebP in docs/design/keycaps', () => {
    const sprites = spriteUrls.filter((sprite) => !isHardware(sprite))
    const names = new Set(sprites.map((sprite) => sprite.split('/').pop()))
    expect([...names].sort()).toEqual(
      ['amber', 'blue', 'dark', 'green', 'greenglass', 'orange', 'red', 'white'].map(
        (name) => `${name}.webp`,
      ),
    )
    for (const sprite of sprites) expectWebp(sprite)
  })

  it('points the PinSwitch lever and the Knob sheet at WebP files in docs/design/keycaps/hw', () => {
    const sprites = spriteUrls.filter(isHardware)
    const names = new Set(sprites.map((sprite) => sprite.split('/').pop()))
    expect([...names].sort()).toEqual(
      [
        'alav-base-d-on.webp',
        'alav-base-d.webp',
        'alav-base-w-on.webp',
        'alav-base-w.webp',
        'alav-pino.webp',
        'nk-crista-sheet.webp',
      ].sort(),
    )
    const sizes = new Set<string>()
    for (const sprite of sprites) {
      const file = expectWebp(sprite)
      if (sprite.includes('/alav-')) {
        const { width, height } = webpSize(file)
        sizes.add(`${String(width)}x${String(height)}`)
      }
    }
    // The base, the lit base and the pin are the same square, so that they lie on one another and
    // the pivot of alav-meta.json holds for all of them.
    expect([...sizes]).toEqual(['192x192'])
  })

  it('keeps the Knob sheet as the design system packs it: 31 frames side by side', () => {
    const hardware = join(repoRoot, 'docs/design/keycaps/hw')
    const sheet = join(hardware, 'nk-crista-sheet.webp')
    // docs/design/keycaps/hwsheet.py writes it, with the packing of design-system/gerador-hardware/
    // hwkit.py, so this is also the image that the design system embeds as --knob-crista.
    expect(createHash('sha256').update(readFileSync(sheet)).digest('hex')).toBe(
      '131a5cacd900a9845645a173330fa406b0a55d43c3a7e4af6a196eaabf0743be',
    )
    const frames = Number(rootTokens.get('--knob-frames'))
    const frame = webpSize(join(hardware, 'nk-crista-0.webp'))
    expect(webpSize(sheet)).toEqual({ width: frame.width * frames, height: frame.height })
    for (let index = 0; index < frames; index += 1) {
      expect(existsSync(join(hardware, `nk-crista-${String(index)}.webp`)), `frame ${index}`).toBe(
        true,
      )
    }
    expect(existsSync(join(hardware, `nk-crista-${String(frames)}.webp`))).toBe(false)
  })

  it('registers every sprite token as an inherited <url> property', () => {
    // A relative url() in an unregistered custom property is resolved where var() is used, which
    // broke the sprites in Chromium as soon as the cap's rule sat in another stylesheet.
    const registered = new Map(
      atRuleBlocks(tokensCss, '@property').map((block) => [
        block.prelude.replace('@property', '').trim(),
        parseDeclarations(block.body),
      ]),
    )
    const spriteTokens = [...rootTokens.keys(), ...lightTokens.keys()]
      .filter((name) => /^--(?:keycap|pin|knob)-sprite-/.test(name))
      .sort()
    // Seven keycap sprites (green-glass since 2026-12-08), the base, the lit base and the pin of the
    // lever, and the sheet of the knob.
    expect(spriteTokens).toHaveLength(11)
    expect([...registered.keys()].sort()).toEqual(spriteTokens)
    for (const [name, declarations] of registered) {
      expect(normalizeValue(declarations.get('syntax') ?? ''), name).toBe("'<url>'")
      expect(declarations.get('inherits'), name).toBe('true')
      expect(declarations.get('initial-value'), name).toMatch(/^url\('[^']+\.webp'\)$/)
    }
  })
})

describe('no color literal outside tokens.css', () => {
  it('finds none in src/renderer', () => {
    const files = sourceFiles(rendererDir)
    expect(files.map((file) => file.split(/[\\/]/).pop())).toEqual(
      expect.arrayContaining(['global.css', 'useTheme.ts']),
    )
    const violations = files.flatMap((file) =>
      colorLiteralsIn(file, read(file)).map((literal) => `${file}: ${literal}`),
    )
    expect(violations).toEqual([])
  })

  describe('the scan itself', () => {
    it('flags hex colors, color functions and named colors', () => {
      expect(colorLiteralsInCss('a { color: #fff }')).toEqual(['#fff'])
      expect(colorLiteralsInCss('a { background: #1c1c1e80 }')).toEqual(['#1c1c1e80'])
      expect(colorLiteralsInCss('a { box-shadow: 0 0 0 1px rgba(0,0,0,.3) }')).toEqual(['rgba('])
      expect(colorLiteralsInCss('a { color: hsl(10 20% 30%) }')).toEqual(['hsl('])
      expect(colorLiteralsInCss('a { background: color(display-p3 1 0 0) }')).toEqual(['color('])
      expect(colorLiteralsInCss('a { color: red }')).toEqual(['red'])
      expect(colorLiteralsInCss('a { border: 1px solid Gray }')).toEqual(['gray'])
      expect(colorLiteralsInScript("const c = '#2F6BFF'")).toEqual(['#2F6BFF'])
      expect(colorLiteralsInScript('ctx.fillStyle = `rgb(0 0 0)`')).toEqual(['rgb('])
      expect(colorLiteralsIn('x.vue', '<template><i style="color: #abc" /></template>')).toEqual([
        '#abc',
      ])
      expect(colorLiteralsIn('x.vue', '<style scoped>.a { color: tomato }</style>')).toEqual([
        'tomato',
      ])
    })

    it('accepts tokens, system colors, keywords, comments, url() and ids', () => {
      expect(
        colorLiteralsInCss('a { color: var(--text-primary); outline: 2px solid var(--focus) }'),
      ).toEqual([])
      expect(colorLiteralsInCss('a { background: transparent; color: currentColor }')).toEqual([])
      expect(
        colorLiteralsInCss(
          'a { color: CanvasText; border-color: ButtonBorder; outline-color: Highlight }',
        ),
      ).toEqual([])
      expect(
        colorLiteralsInCss('a { background: color-mix(in srgb, var(--info) 8%, transparent) }'),
      ).toEqual([])
      expect(colorLiteralsInCss('/* #fff rgba(0,0,0,.5) red */ a { x: 1 }')).toEqual([])
      expect(colorLiteralsInCss("a { background: url('#add') }")).toEqual([])
      expect(
        colorLiteralsInCss(
          'a { font-family: var(--font-ui); border-image: var(--keycap-sprite-red-rec) 56 fill }',
        ),
      ).toEqual([])
      expect(colorLiteralsInCss('#add .red { margin: 0 }')).toEqual([])
      expect(
        colorLiteralsInScript('// #fff in a comment\nconst href = "https://example.com/#add"'),
      ).toEqual([])
      expect(colorLiteralsInScript('const rgbValue = 1 // rgb(1,2,3)')).toEqual([])
      expect(colorLiteralsIn('x.vue', '<use href="#icon-x" /><!-- #fff -->')).toEqual([])
    })
  })
})
