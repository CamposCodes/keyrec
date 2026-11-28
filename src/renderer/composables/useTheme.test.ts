import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { installMediaStub, type MediaStub } from './mediaStub.testkit'
import { disposeTheme, isThemePreference, useTheme } from './useTheme'

// jsdom has no matchMedia, so the tests stub it (mediaStub.testkit.ts) and flip the conditions the
// way the OS settings would. What the CSS does with them is checked in
// tests/unit/theme-tokens.test.ts.

const root = document.documentElement
const themeAttributes = (element: HTMLElement): string[] => [
  element.dataset.theme ?? '-',
  element.dataset.themePreference ?? '-',
]

let media: MediaStub
let wrapper: VueWrapper | undefined

beforeEach(() => {
  disposeTheme()
  media = installMediaStub()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  disposeTheme()
  media.remove()
  document.body.replaceChildren()
})

describe('useTheme', () => {
  it('starts light and sets the attributes on <html> and <body>', () => {
    const theme = useTheme()

    expect(theme.theme.value).toBe('light')
    expect(theme.isDark.value).toBe(false)
    expect(theme.preference.value).toBe('system')
    expect(themeAttributes(root)).toEqual(['light', 'system'])
    expect(themeAttributes(document.body)).toEqual(['light', 'system'])
  })

  it('starts dark when the OS already prefers dark', () => {
    media.set('dark', true)
    const theme = useTheme()

    expect(theme.theme.value).toBe('dark')
    expect(theme.isDark.value).toBe(true)
    expect(themeAttributes(root)).toEqual(['dark', 'system'])
  })

  it('follows the OS while the preference is system', () => {
    const theme = useTheme()

    media.set('dark', true)
    expect(theme.theme.value).toBe('dark')
    expect(themeAttributes(root)).toEqual(['dark', 'system'])
    expect(themeAttributes(document.body)).toEqual(['dark', 'system'])

    media.set('dark', false)
    expect(theme.theme.value).toBe('light')
    expect(themeAttributes(root)).toEqual(['light', 'system'])
  })

  it('lets an explicit preference win over the OS, and system hands control back', () => {
    const theme = useTheme()

    theme.setPreference('dark')
    expect(theme.theme.value).toBe('dark')
    expect(themeAttributes(root)).toEqual(['dark', 'dark'])
    expect(themeAttributes(document.body)).toEqual(['dark', 'dark'])

    media.set('dark', true)
    theme.setPreference('light')
    expect(theme.theme.value).toBe('light')
    expect(themeAttributes(root)).toEqual(['light', 'light'])

    media.set('dark', false)
    expect(theme.theme.value).toBe('light')
    theme.setPreference('system')
    media.set('dark', true)
    expect(theme.theme.value).toBe('dark')
    expect(themeAttributes(root)).toEqual(['dark', 'system'])
  })

  it('exposes the accessibility media queries as flags that follow changes', () => {
    const theme = useTheme()
    const flags = {
      reducedMotion: theme.reducedMotion,
      reducedTransparency: theme.reducedTransparency,
      forcedColors: theme.forcedColors,
      highContrast: theme.highContrast,
    }
    expect(Object.values(flags).map((flag) => flag.value)).toEqual([false, false, false, false])

    for (const condition of Object.keys(flags) as (keyof typeof flags)[]) {
      media.set(condition, true)
      expect(flags[condition].value, condition).toBe(true)
      expect(
        Object.entries(flags)
          .filter(([, flag]) => flag.value)
          .map(([name]) => name),
      ).toEqual([condition])
      media.set(condition, false)
      expect(flags[condition].value, condition).toBe(false)
    }
  })

  it('shares one state between callers', () => {
    expect(useTheme()).toBe(useTheme())
    useTheme().setPreference('dark')
    expect(useTheme().theme.value).toBe('dark')
  })

  it('keeps the light defaults where matchMedia does not exist', () => {
    media.remove()
    const theme = useTheme()

    expect(theme.theme.value).toBe('light')
    expect(theme.reducedMotion.value).toBe(false)
    expect(themeAttributes(root)).toEqual(['light', 'system'])
    theme.setPreference('dark')
    expect(themeAttributes(root)).toEqual(['dark', 'dark'])
  })

  it('still themes <html> when it runs before <body> exists (a script in <head>)', () => {
    const body = document.body
    body.remove()
    try {
      const theme = useTheme()
      theme.setPreference('dark')
      expect(themeAttributes(root)).toEqual(['dark', 'dark'])
      disposeTheme()
      expect(themeAttributes(root)).toEqual(['-', '-'])
    } finally {
      root.append(body)
    }
  })

  it('detaches the listeners and removes the attributes on dispose', () => {
    useTheme()
    expect(media.listenerCount()).toBe(5)

    disposeTheme()

    expect(media.listenerCount()).toBe(0)
    expect(themeAttributes(root)).toEqual(['-', '-'])
    expect(themeAttributes(document.body)).toEqual(['-', '-'])
    media.set('dark', true)
    expect(themeAttributes(root)).toEqual(['-', '-'])
  })

  it('accepts exactly the three preferences', () => {
    expect(['system', 'light', 'dark'].every((value) => isThemePreference(value))).toBe(true)
    for (const value of ['auto', '', 'Dark', 1, null, undefined]) {
      expect(isThemePreference(value), String(value)).toBe(false)
    }
  })
})

const Probe = defineComponent({
  name: 'ThemeProbe',
  setup() {
    const theme = useTheme()
    return () =>
      h('p', { 'data-testid': 'probe' }, [
        `${theme.theme.value}/${String(theme.reducedMotion.value)}/${String(theme.forcedColors.value)}`,
      ])
  },
})

describe('a component that uses useTheme', () => {
  it('re-renders when the OS settings change', async () => {
    wrapper = mount(Probe, { attachTo: document.body })
    expect(wrapper.text()).toBe('light/false/false')

    media.set('dark', true)
    media.set('reducedMotion', true)
    await nextTick()
    expect(wrapper.text()).toBe('dark/true/false')

    media.set('forcedColors', true)
    await nextTick()
    expect(wrapper.text()).toBe('dark/true/true')
  })
})
