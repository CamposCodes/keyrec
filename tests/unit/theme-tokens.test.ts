// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { installMediaStub, type MediaStub } from '../../src/renderer/composables/mediaStub.testkit'
import { disposeTheme, useTheme } from '../../src/renderer/composables/useTheme'
import { normalizeValue, resolveMedia } from '../../src/renderer/styles/cssTokens.testkit'

// UI-01 acceptance: a mounted component toggles prefers-color-scheme, prefers-reduced-motion and
// forced-colors (and the other two queries tokens.css handles) through a matchMedia stub, and the
// token values change as DESIGN_SPEC 2 and 6 say.
//
// jsdom evaluates no @media condition except `screen`, so tokens.css goes through resolveMedia
// with the stub first: the blocks whose condition holds stay in place, the rest go. jsdom's own
// getComputedStyle then does the cascade (selectors, specificity, order, inheritance, var()).
// This lives in tests/unit and not next to the renderer code because Vitest turns every imported
// .css file, even with ?raw, into an empty string.

const tokensCss = readFileSync(
  join(resolve(import.meta.dirname, '../..'), 'src/renderer/styles/tokens.css'),
  'utf8',
)

const root = document.documentElement

let media: MediaStub
let wrapper: VueWrapper | undefined

const Probe = defineComponent({
  name: 'ThemeProbe',
  setup() {
    const theme = useTheme()
    return () =>
      h('p', [
        `${theme.theme.value} motion:${String(theme.reducedMotion.value)} forced:${String(theme.forcedColors.value)}`,
      ])
  },
})

beforeEach(() => {
  disposeTheme()
  media = installMediaStub()
  wrapper = mount(Probe, { attachTo: document.body })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  disposeTheme()
  media.remove()
  document.head.querySelectorAll('style[data-test-tokens]').forEach((style) => {
    style.remove()
  })
  document.body.replaceChildren()
})

/** What the browser computes for `name` on `element` under the current stub state. */
function token(name: string, element: HTMLElement = root): string {
  document.head.querySelectorAll('style[data-test-tokens]').forEach((style) => {
    style.remove()
  })
  const style = document.createElement('style')
  style.dataset.testTokens = ''
  style.textContent = resolveMedia(tokensCss, (condition) => window.matchMedia(condition).matches)
  document.head.append(style)
  return normalizeValue(window.getComputedStyle(element).getPropertyValue(name))
}

// v1.6.15 (point 13): the light panel is #f3f3f2, the ring has its own darker blue and the neutral
// caps a 1px contour; the dark theme keeps its values (no contour, the ring in the focus blue).
const LIGHT = {
  text: '#1c1c1e',
  solid: '#f3f3f2',
  focus: '#2f6bff',
  focusRing: '#2058e0',
  keycapEdge: '#7e8085',
  legend: '#2a2a2a',
}
const DARK = {
  text: '#f2f2f4',
  solid: '#161618',
  focus: '#5c8bff',
  focusRing: '#5c8bff',
  keycapEdge: 'transparent',
  legend: '#e8e6e1',
}

function expectTheme(expected: typeof LIGHT, element: HTMLElement = root): void {
  expect(token('--text-primary', element)).toBe(expected.text)
  expect(token('--surface-popup-solid', element)).toBe(expected.solid)
  expect(token('--focus', element)).toBe(expected.focus)
  expect(token('--focus-ring', element)).toBe(expected.focusRing)
  expect(token('--keycap-edge', element)).toBe(expected.keycapEdge)
  expect(token('--keycap-neutral-legend', element)).toBe(expected.legend)
}

describe('light and dark follow prefers-color-scheme, and the override', () => {
  it('is light, with no glow on the colored caps, while nothing is set', () => {
    expect(wrapper?.text()).toContain('light')
    expectTheme(LIGHT)
    expect(token('--keycap-sprite-neutral')).toContain('white.webp')
    expect(token('--keycap-red-rec-glow')).toBe('transparent')
    expect(token('--shadow-popup')).toBe(
      '0 0 0 0.5px rgba(0,0,0,0.12),0 12px 32px rgba(0,0,0,0.18),0 2px 6px rgba(0,0,0,0.08)',
    )
  })

  it('switches to the dark tokens, the dark sprite and the glow when the OS prefers dark', async () => {
    media.set('dark', true)
    await nextTick()

    expect(wrapper?.text()).toContain('dark')
    expectTheme(DARK)
    expect(token('--keycap-sprite-neutral')).toContain('dark.webp')
    expect(token('--keycap-red-rec-glow')).toBe('rgba(255,59,48,0.45)')
    expect(token('--shadow-popup')).toBe(
      '0 0 0 0.5px rgba(255,255,255,0.1),0 16px 40px rgba(0,0,0,0.6)',
    )

    media.set('dark', false)
    await nextTick()
    expect(wrapper?.text()).toContain('light')
    expectTheme(LIGHT)
  })

  it('applies the dark tokens from the attribute alone while the OS stays light', () => {
    useTheme().setPreference('dark')
    expectTheme(DARK)
  })

  it('stays light when the preference is light and the OS prefers dark', () => {
    media.set('dark', true)
    useTheme().setPreference('light')
    expectTheme(LIGHT)
    useTheme().setPreference('system')
    expectTheme(DARK)
  })

  it('themes a nested scope on its own, in both directions', () => {
    const dark = document.body.appendChild(document.createElement('div'))
    dark.dataset.theme = 'dark'
    const inner = dark.appendChild(document.createElement('span'))
    expectTheme(LIGHT)
    expectTheme(DARK, dark)
    expectTheme(DARK, inner)

    media.set('dark', true)
    const light = document.body.appendChild(document.createElement('div'))
    light.dataset.theme = 'light'
    expectTheme(DARK)
    expectTheme(LIGHT, light)
  })
})

describe('prefers-reduced-motion', () => {
  it('turns springs into linear, removes the key travel and the REC pulse', async () => {
    expect(token('--ease-spring')).toBe('cubic-bezier(0.34,1.2,0.64,1)')
    expect(token('--keycap-press-travel')).toBe('2px')
    expect(token('--keycap-hover-lift')).toBe('-1px')
    expect(token('--duration-release')).toBe('200ms')
    expect(token('--duration-slow')).toBe('360ms')
    expect(token('--animation-rec-pulse')).toContain('keyrec-rec-pulse')
    expect(token('--animation-digit-in')).toContain('keyrec-digit-in')

    media.set('reducedMotion', true)
    await nextTick()
    expect(wrapper?.text()).toContain('motion:true')
    expect(token('--ease-spring')).toBe('linear')
    expect(token('--keycap-press-travel')).toBe('0px')
    expect(token('--keycap-hover-lift')).toBe('0px')
    expect(token('--duration-release')).toBe('120ms')
    expect(token('--duration-slow')).toBe('0ms')
    expect(token('--animation-rec-pulse')).toBe('none')
    expect(token('--animation-digit-in')).toContain('keyrec-fade-in')

    media.set('reducedMotion', false)
    expect(token('--keycap-press-travel')).toBe('2px')
  })

  it('does not depend on the theme', () => {
    media.set('reducedMotion', true)
    useTheme().setPreference('dark')
    expect(token('--keycap-press-travel')).toBe('0px')
    expect(token('--text-primary')).toBe(DARK.text)
  })
})

describe('forced-colors', () => {
  it('maps the palette to system colors, in either theme', async () => {
    media.set('forcedColors', true)
    await nextTick()
    expect(wrapper?.text()).toContain('forced:true')
    expect(token('--text-primary')).toBe('canvastext')
    expect(token('--text-tertiary')).toBe('graytext')
    expect(token('--surface-popup')).toBe('canvas')
    expect(token('--border-hairline')).toBe('buttonborder')
    expect(token('--focus')).toBe('highlight')

    useTheme().setPreference('dark')
    expect(token('--text-primary')).toBe('canvastext')
    expect(token('--focus')).toBe('highlight')

    media.set('forcedColors', false)
    expect(token('--text-primary')).toBe(DARK.text)
    expect(token('--focus')).toBe(DARK.focus)
  })
})

describe('prefers-reduced-transparency and prefers-contrast', () => {
  it('reduced transparency uses the solid surface and drops the backdrop blur', () => {
    expect(token('--surface-popup')).toBe('rgba(243,243,242,0.8)')
    expect(token('--backdrop-popup')).toContain('blur(')

    media.set('reducedTransparency', true)
    expect(token('--surface-popup')).toBe(LIGHT.solid)
    expect(token('--backdrop-popup')).toBe('none')

    useTheme().setPreference('dark')
    expect(token('--surface-popup')).toBe(DARK.solid)
  })

  it('increased contrast darkens the hairline and outlines the surfaces, per theme', () => {
    expect(token('--outline-contrast')).toBe('none')

    media.set('highContrast', true)
    expect(token('--outline-contrast')).toBe('1px solid rgba(0,0,0,0.3)')
    expect(token('--border-hairline')).toBe('rgba(0,0,0,0.3)')

    useTheme().setPreference('dark')
    expect(token('--outline-contrast')).toBe('1px solid rgba(255,255,255,0.3)')
    expect(token('--border-hairline')).toBe('rgba(255,255,255,0.3)')
  })
})
