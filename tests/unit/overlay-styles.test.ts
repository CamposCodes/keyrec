import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  normalizeValue,
  parseRules,
  stripComments,
  topLevelBlocks,
} from '../../src/renderer/styles/cssTokens.testkit'
const prototype = readFileSync('docs/design/prototype/index.html', 'utf8')
const globalCss = readFileSync('src/renderer/styles/global.css', 'utf8')
const tokensCss = readFileSync('src/renderer/styles/tokens.css', 'utf8')
const overlayHtml = readFileSync('src/renderer/overlay.html', 'utf8')
const overlayCss = readFileSync('src/overlay/overlay.css', 'utf8')
const frameSfc = readFileSync('src/overlay/FrameBorder.vue', 'utf8')
const selectionSfc = readFileSync('src/overlay/SelectionLayer.vue', 'utf8')
const rootSfc = readFileSync('src/overlay/RegionOverlay.vue', 'utf8')

// The look of the overlay (CAP-08) is CSS, which jsdom does not apply, so these tests read the stylesheet
// and pin what DESIGN_SPEC 4.2 and the prototype say, rule by rule, and what the content security policy
// of the app needs (no static style attribute, no inline script). The pictures themselves are looked at in
// Chromium (the task report), and compared with the Figma frame by UI-11.

const sfcs = {
  'SelectionLayer.vue': selectionSfc,
  'FrameBorder.vue': frameSfc,
  'RegionOverlay.vue': rootSfc,
}

/** The markup between <template> and its closing tag. */
function templateOf(sfc: string): string {
  const withoutStyles = sfc.replace(/<style[\s\S]*?<\/style>/g, '')
  return /<template>([\s\S]*)<\/template>/.exec(withoutStyles)?.[1] ?? ''
}

const rules = parseRules(overlayCss)

/** What the rules for `selector` declare, merged in source order, outside any @media. */
function declared(selector: string, media?: string): ReadonlyMap<string, string> {
  const merged = new Map<string, string>()
  for (const rule of rules) {
    const sameMedia =
      media === undefined
        ? rule.media.length === 0
        : rule.media.length === 1 && normalizeValue(rule.media[0] ?? '') === normalizeValue(media)
    if (sameMedia && rule.selectors.some((candidate) => normalizeValue(candidate) === selector)) {
      for (const [name, value] of rule.declarations) merged.set(name, value)
    }
  }
  return merged
}

function expectValue(selector: string, property: string, expected: string, media?: string): void {
  const found = declared(selector, media).get(property)
  expect(
    found === undefined ? undefined : normalizeValue(found),
    `${selector} { ${property} }`,
  ).toBe(normalizeValue(expected))
}

describe('the page of the overlay', () => {
  it('has no static style attribute in a template: the policy has none, and Vue drops it (bind it)', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      // `:style` and `v-bind:style` are bound and set through the CSSOM, which the policy allows.
      expect(templateOf(sfc), name).not.toMatch(/(?<![:\w-])style\s*=/)
    }
    expect(overlayHtml).not.toMatch(/\sstyle\s*=/)
  })

  it('has no scoped styles and no styles of its own in a component: the rules are in overlay.css', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      expect(sfc, name).not.toMatch(/<style/)
    }
  })

  it('is a page that loads one module script and has no inline script, style or handler', () => {
    expect(overlayHtml).toMatch(/<script type="module" src="\.\/overlay\.ts"><\/script>/)
    expect(overlayHtml.match(/<script\b/g)).toHaveLength(1)
    expect(overlayHtml).not.toMatch(/<style\b/)
    expect(overlayHtml).not.toMatch(/\son[a-z]+\s*=/)
    expect(overlayHtml).toMatch(/<div id="app"><\/div>/)
    expect(overlayHtml).toMatch(/<title>[^<]+<\/title>/)
    expect(overlayHtml).toMatch(/<html lang="en">/)
  })

  it('does not use the words that the build scan of the renderer looks for', () => {
    // src/main/security/renderer-build.test.ts greps the built scripts, and a comment ends up in them.
    for (const [name, text] of Object.entries({ ...sfcs, css: overlayCss })) {
      expect(text, name).not.toMatch(/\beval\b/)
      expect(text, name).not.toMatch(/new\s+Function/)
    }
  })
})

describe('the colours of the overlay', () => {
  const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi
  const FUNCTION = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi

  /** The stylesheet without comments and without the palette block, which is where the literals live. */
  function withoutPalette(css: string): string {
    const blocks = topLevelBlocks(stripComments(css))
    return blocks
      .filter((block) => block.prelude !== ':root')
      .map((block) => `${block.prelude} {${block.body}}`)
      .join('\n')
  }

  it('are literals only in the palette block: every rule below it names a custom property', () => {
    const rest = withoutPalette(overlayCss)
    expect(rest.match(HEX) ?? []).toEqual([])
    expect(rest.match(FUNCTION) ?? []).toEqual([])
    // and the palette is there: it is what a change request moves into tokens.css.
    const palette = topLevelBlocks(stripComments(overlayCss)).find(
      (block) => block.prelude === ':root',
    )
    expect(palette).toBeDefined()
  })

  it('are no literals at all in the scripts and templates of the components', () => {
    for (const [name, sfc] of Object.entries(sfcs)) {
      expect(sfc.match(HEX) ?? [], name).toEqual([])
      expect(sfc.match(FUNCTION) ?? [], name).toEqual([])
    }
  })

  it('are only custom properties that exist: tokens.css, global.css or the palette block', () => {
    const defined = new Set(
      [...`${tokensCss}\n${globalCss}\n${overlayCss}`.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]),
    )
    const used = [...stripComments(overlayCss).matchAll(/var\(\s*(--[\w-]+)/g)].map(
      (m) => m[1] ?? '',
    )
    expect(used.length).toBeGreaterThan(10)
    for (const name of used) expect(defined.has(name), name).toBe(true)
  })

  it('are those of the prototype, which is the reference (".region" in docs/design/prototype)', () => {
    const palette = new Map<string, string>()
    const block = topLevelBlocks(stripComments(overlayCss)).find((b) => b.prelude === ':root')
    for (const [, name = '', value = ''] of (block?.body ?? '').matchAll(
      /(--region-[\w-]+)\s*:\s*([^;]+);/g,
    )) {
      palette.set(name, normalizeValue(value))
    }
    const reference = normalizeValue(prototype)
    // The dim layer is `.18`, the dim outside the box `.34`, the black outer line `.7`, the crosshair `.55`,
    // the chip `.82` and the hint `.78`: the prototype writes them without the leading zero.
    const wants: readonly [string, string][] = [
      ['--region-scrim', 'rgba(0,0,0,.18)'],
      ['--region-dim', 'rgba(0,0,0,.34)'],
      ['--region-outline', 'rgba(0,0,0,.7)'],
      ['--region-crosshair', 'rgba(255,255,255,.55)'],
      ['--region-chip-surface', 'rgba(20,20,22,.82)'],
      ['--region-hint-surface', 'rgba(20,20,22,.78)'],
    ]
    for (const [name, inPrototype] of wants) {
      const expected = normalizeValue(inPrototype)
      expect(reference.includes(expected), `${name} is in the prototype as ${inPrototype}`).toBe(
        true,
      )
      expect(palette.get(name), name).toBe(expected)
    }
    // White comes from the one white of the tokens.
    expect(palette.get('--region-line')).toBe('var(--text-on-color)')
  })
})

describe('the selection (DESIGN_SPEC 4.2 and the prototype)', () => {
  it('is a layer over the whole window that takes the pointer, with a crosshair cursor', () => {
    expectValue('.kr-region', 'position', 'fixed')
    expectValue('.kr-region', 'inset', '0')
    expectValue('.kr-region', 'cursor', 'crosshair')
    expectValue('.kr-region', 'touch-action', 'none')
    expectValue('.kr-region', 'user-select', 'none')
  })

  it('dims the screen a little, and a lot outside the box, which keeps the screen clear inside', () => {
    expectValue('.kr-region__scrim', 'background', 'var(--region-scrim)')
    expectValue('.kr-region__scrim', 'pointer-events', 'none')
    expectValue(
      '.kr-region__box',
      'box-shadow',
      '0 0 0 0.5px var(--region-outline), 0 0 0 9999px var(--region-dim)',
    )
    // No fill: the screen shows through the box.
    expect(declared('.kr-region__box').get('background')).toBeUndefined()
  })

  it('draws the box with a 1px white line, and a 0.5px black outer line (the box-shadow above)', () => {
    expectValue('.kr-region__box', 'border', '1px solid var(--region-line)')
  })

  it('draws the crosshair with lines of 1px that the pointer goes through', () => {
    expectValue('.kr-region__line--h', 'height', '1px')
    expectValue('.kr-region__line--v', 'width', '1px')
    expectValue('.kr-region__line', 'pointer-events', 'none')
    expectValue('.kr-region__line', 'background', 'var(--region-crosshair)')
  })

  it('puts the size chip above the top-left corner of the box, in DM Mono, 500, 11px', () => {
    expectValue('.kr-region__chip', 'top', '-26px')
    expectValue('.kr-region__chip', 'left', '0')
    expectValue('.kr-region__chip', 'padding', '3px 7px')
    expectValue('.kr-region__chip', 'font', '500 11px/14px var(--font-mono)')
    expectValue('.kr-region__chip', 'background', 'var(--region-chip-surface)')
    expectValue('.kr-region__chip', 'border-radius', 'var(--radius-xs)')
    expectValue('.kr-region__chip', 'white-space', 'nowrap')
    expectValue('.kr-region__chip', 'font-variant-numeric', 'tabular-nums')
  })

  it('keeps the chip on screen: inside the box at the top, at the right edge at the right', () => {
    expectValue('.kr-region__chip--inside', 'top', '6px')
    expectValue('.kr-region__chip--inside', 'left', '6px')
    expectValue('.kr-region__chip--end', 'right', '0')
    expectValue('.kr-region__chip--end', 'left', 'auto')
    expectValue('.kr-region__chip--inside.kr-region__chip--end', 'right', '6px')
    expectValue('.kr-region__chip--invalid', 'color', 'var(--warning)')
  })

  it('has the hint at the bottom centre, a pill, in the UI font, and not in the way of the pointer', () => {
    expectValue('.kr-region__hint', 'bottom', '22px')
    expectValue('.kr-region__hint', 'left', '50%')
    expectValue('.kr-region__hint', 'transform', 'translateX(-50%)')
    expectValue('.kr-region__hint', 'padding', '6px 12px')
    expectValue('.kr-region__hint', 'border-radius', 'var(--radius-pill)')
    expectValue('.kr-region__hint', 'font', '500 12px/16px var(--font-ui)')
    expectValue('.kr-region__hint', 'pointer-events', 'none')
  })

  it('has eight handles on the edges and corners of the box, which are not targets themselves', () => {
    const where: Record<string, [string, string]> = {
      nw: ['0', '0'],
      n: ['50%', '0'],
      ne: ['100%', '0'],
      e: ['100%', '50%'],
      se: ['100%', '100%'],
      s: ['50%', '100%'],
      sw: ['0', '100%'],
      w: ['0', '50%'],
    }
    for (const [name, [left, top]] of Object.entries(where)) {
      expectValue(`.kr-region__handle--${name}`, 'left', left)
      expectValue(`.kr-region__handle--${name}`, 'top', top)
    }
    expectValue('.kr-region__handle', 'pointer-events', 'none')
    expectValue('.kr-region__handle', 'transform', 'translate(-50%, -50%)')
  })

  it('shows the cursor of what is under the pointer', () => {
    expectValue('.kr-region--move', 'cursor', 'move')
    expectValue('.kr-region--ns', 'cursor', 'ns-resize')
    expectValue('.kr-region--ew', 'cursor', 'ew-resize')
    expectValue('.kr-region--nwse', 'cursor', 'nwse-resize')
    expectValue('.kr-region--nesw', 'cursor', 'nesw-resize')
  })

  it('has black bars around the picture of a still frame, and the picture does not take the pointer', () => {
    expectValue('.kr-region--still', 'background', 'var(--region-letterbox)')
    expectValue('.kr-region__still', 'pointer-events', 'none')
  })
})

describe('the frame around a recording', () => {
  it('is a line of 1px white with 0.5px black on each side of it, drawn by the box that main places', () => {
    expectValue('.kr-region__frame', 'border', '1px solid var(--region-line)')
    expectValue(
      '.kr-region__frame',
      'box-shadow',
      '0 0 0 0.5px var(--region-outline), inset 0 0 0 0.5px var(--region-outline)',
    )
    expectValue('.kr-region__frame', 'position', 'absolute')
    expect(declared('.kr-region__frame').get('background')).toBeUndefined()
  })

  it('takes no mouse: the window is click-through, and so is the page', () => {
    expectValue('.kr-region--frame', 'pointer-events', 'none')
    expectValue('.kr-region__frame', 'pointer-events', 'none')
  })
})

describe('what the system asks of a page', () => {
  it('keeps its own colours in forced colors, because it is a drawing and not text on a surface', () => {
    expectValue('.kr-region', 'forced-color-adjust', 'none')
  })

  it('fades in over --duration-fade with the shared keyframes, and not at all with reduced motion', () => {
    expectValue('.kr-region', 'animation', 'keyrec-fade-in var(--duration-fade) linear both')
    expect(stripComments(globalCss)).toContain('@keyframes keyrec-fade-in')
    expectValue('.kr-region', 'animation', 'none', '(prefers-reduced-motion: reduce)')
  })

  it('has no page background of its own: the window is transparent, global.css makes the page so', () => {
    expect(declared('html, body').get('background')).toBeUndefined()
    const globalRules = parseRules(globalCss)
    const base = globalRules.find(
      (rule) => rule.selectors.includes('body') && rule.selectors.includes('html'),
    )
    expect(base?.declarations.get('background')).toBe('transparent')
  })

  it('does not scroll: nothing of it can be reached by a scrollbar', () => {
    expectValue('html', 'overflow', 'hidden')
    expectValue('body', 'overflow', 'hidden')
    expectValue('.kr-region', 'overflow', 'hidden')
  })
})
