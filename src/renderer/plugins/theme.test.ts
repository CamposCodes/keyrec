import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installMediaStub, type MediaStub } from '../composables/mediaStub.testkit'
import { disposeTheme, useTheme } from '../composables/useTheme'
import installTheme from './theme'

// src/renderer/main.ts runs this plugin before it mounts the app. The theme logic itself is tested
// in src/renderer/composables/useTheme.test.ts.

const attributesOf = (element: HTMLElement): string[] => [
  element.dataset.theme ?? '-',
  element.dataset.themePreference ?? '-',
]

let media: MediaStub

beforeEach(() => {
  disposeTheme()
  media = installMediaStub()
})

afterEach(() => {
  disposeTheme()
  media.remove()
})

describe('the theme plugin', () => {
  it('puts the OS theme on <html> and <body> when it runs, before anything is mounted', () => {
    media.set('dark', true)
    expect(attributesOf(document.documentElement)).toEqual(['-', '-'])
    expect(attributesOf(document.body)).toEqual(['-', '-'])

    installTheme()

    expect(attributesOf(document.documentElement)).toEqual(['dark', 'system'])
    expect(attributesOf(document.body)).toEqual(['dark', 'system'])
  })

  it('starts the shared state that useTheme hands to every component', () => {
    installTheme()

    const theme = useTheme()
    expect(theme.theme.value).toBe('light')
    theme.setPreference('dark')
    expect(attributesOf(document.body)).toEqual(['dark', 'dark'])
  })

  it('is a plugin of main.ts: a default-exported function that needs no argument', () => {
    // main.ts throws a TypeError for a plugin file whose default export is not a function, and
    // calls it as `setup(app)`: this one takes no parameter and ignores the app it is given.
    expect(typeof installTheme).toBe('function')
    expect(installTheme).toHaveLength(0)
  })
})
