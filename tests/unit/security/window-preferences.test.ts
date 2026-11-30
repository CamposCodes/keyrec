import type { BrowserWindowConstructorOptions, WebPreferences } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DANGEROUS_PREFERENCES } from './policy'

// Always mock electron in unit tests: an unmocked import tries to download the binary. The fake only
// records the options that a window is built with, which is the whole decision of the factory.
const electron = vi.hoisted(() => {
  const constructed: BrowserWindowConstructorOptions[] = []
  class FakeBrowserWindow {
    readonly options: BrowserWindowConstructorOptions
    constructor(options: BrowserWindowConstructorOptions) {
      this.options = options
      constructed.push(options)
    }
  }
  return { constructed, BrowserWindow: FakeBrowserWindow }
})

// `app` is there for the factory that reads `app.isPackaged` to decide the developer tools (UI-05,
// CHANGE-REQUESTS "From UI-05"): the mock then answers whichever way the factory is written.
vi.mock('electron', () => ({
  BrowserWindow: electron.BrowserWindow,
  app: { isPackaged: false },
}))

import {
  createWindow,
  webPreferencesFor,
  WINDOW_KINDS,
  type WindowKind,
  type WindowOptions,
} from '../../../src/main/windows/factory'

// ARCH-18, items 2, 3, 4, 6, 8, 9, 10 and 11 of the Electron security checklist
// (docs/plan/01-architecture-security.md, section 4): the preferences that every window of the app is
// built with. They are read off what reaches `new BrowserWindow` (the last thing that the app can
// still change), for every kind of window, and not off the table in the factory. The factory's own
// test (src/main/windows/factory.test.ts) snapshots the whole object, and `vitest -u` accepts a weaker
// snapshot without a word, so the flags that matter are restated here by name, as the plan words them.
//
// That only the factory builds windows is source-policy.test.ts. That nobody turns a Chromium switch
// on that has the same effect as a preference is the same file.

/** The webPreferences that the app hands to Electron for a window of this kind. */
function builtWith(kind: WindowKind, options: WindowOptions = {}): WebPreferences {
  const before = electron.constructed.length
  createWindow(kind, options)
  expect(electron.constructed).toHaveLength(before + 1)
  const built = electron.constructed.at(-1)
  if (built?.webPreferences === undefined)
    throw new Error('the window was built with no webPreferences')
  return built.webPreferences
}

beforeEach(() => {
  electron.constructed.length = 0
})

describe('SEC-02 nodeIntegration is off', () => {
  it.each(WINDOW_KINDS)('%s window: no Node in the page, a worker or a sub-frame', (kind) => {
    const preferences = builtWith(kind)
    expect(preferences.nodeIntegration).toBe(false)
    expect(preferences.nodeIntegrationInWorker).toBe(false)
    expect(preferences.nodeIntegrationInSubFrames).toBe(false)
  })

  it('has no way in through the old remote module either', () => {
    for (const kind of WINDOW_KINDS) {
      expect(builtWith(kind), kind).not.toHaveProperty('enableRemoteModule')
    }
  })
})

describe('SEC-03 contextIsolation is on', () => {
  it.each(WINDOW_KINDS)('%s window: the preload runs in an isolated world', (kind) => {
    expect(builtWith(kind).contextIsolation).toBe(true)
  })
})

describe('SEC-04 every renderer is sandboxed', () => {
  it.each(WINDOW_KINDS)('%s window: sandbox is true', (kind) => {
    expect(builtWith(kind).sandbox).toBe(true)
  })

  // app.enableSandbox() before ready is checked in source-policy.test.ts, by reading src/main/index.ts.
})

describe('SEC-06 webSecurity is never disabled', () => {
  it.each(WINDOW_KINDS)('%s window: the same-origin policy stays on', (kind) => {
    expect(builtWith(kind).webSecurity).toBe(true)
  })
})

describe('SEC-08 insecure content is never allowed to run', () => {
  it.each(WINDOW_KINDS)('%s window: allowRunningInsecureContent is false', (kind) => {
    expect(builtWith(kind).allowRunningInsecureContent).toBe(false)
  })
})

describe('SEC-09 experimental features are off', () => {
  it.each(WINDOW_KINDS)('%s window: experimentalFeatures is false', (kind) => {
    expect(builtWith(kind).experimentalFeatures).toBe(false)
  })
})

describe('SEC-10 no Blink feature switches', () => {
  it.each(WINDOW_KINDS)(
    '%s window: enableBlinkFeatures and disableBlinkFeatures are not set',
    (kind) => {
      const preferences = builtWith(kind)
      expect(preferences.enableBlinkFeatures).toBeUndefined()
      expect(preferences.disableBlinkFeatures).toBeUndefined()
    },
  )
})

describe('SEC-11 <webview> is not available', () => {
  // The guard that cancels an attach (will-attach-webview) is in navigation.test.ts.
  it.each(WINDOW_KINDS)('%s window: webviewTag is false', (kind) => {
    expect(builtWith(kind).webviewTag).toBe(false)
  })
})

describe('SEC-02 SEC-03 SEC-04 SEC-06 SEC-08 SEC-09 SEC-10 SEC-11 a caller cannot weaken a window', () => {
  // The type refuses `webPreferences` (the factory test checks the `@ts-expect-error` lines). These
  // are the cases that the type does not stop: a cast, a JavaScript caller, a value built at run time.
  const unsafe = DANGEROUS_PREFERENCES.map((preference) => ({
    name: preference.name,
    value: preference.value === undefined ? 'anything' : !preference.value,
  }))

  it.each(unsafe.map((preference) => [preference.name, preference.value] as const))(
    'refuses to build a window with %s set to %j, in every kind',
    (name, value) => {
      const before = electron.constructed.length
      for (const kind of WINDOW_KINDS) {
        const options = { webPreferences: { [name]: value } } as unknown as WindowOptions
        expect(() => createWindow(kind, options), kind).toThrow(/webPreferences cannot be passed/)
      }
      expect(electron.constructed).toHaveLength(before)
    },
  )

  it('refuses a window of a kind it does not know, instead of guessing preferences for it', () => {
    expect(() => createWindow('settings' as WindowKind)).toThrow(TypeError)
    expect(() => webPreferencesFor('__proto__' as WindowKind)).toThrow(TypeError)
    expect(electron.constructed).toEqual([])
  })

  it('hands every window its own preferences, so that changing one object weakens no other window', () => {
    const first = webPreferencesFor('popup')
    first.sandbox = false
    first.contextIsolation = false
    first.nodeIntegration = true
    for (const kind of WINDOW_KINDS) {
      expect(builtWith(kind), kind).toMatchObject({
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      })
    }
  })

  it('puts the preferences of the factory last, after anything else a caller passes', () => {
    // Window options such as `show` and `frame` are the caller's. Nothing a caller can say replaces
    // the preferences: they are spread after the caller's options, so that a stray key cannot win.
    const preferences = builtWith('popup', { show: true, frame: false, alwaysOnTop: true })
    expect(electron.constructed.at(-1)).toMatchObject({
      show: true,
      frame: false,
      alwaysOnTop: true,
    })
    expect(preferences.sandbox).toBe(true)
  })

  it('uses the default session in every window: no partition, no session of its own', () => {
    // The app:// handler, the permission policy and the display-media handler are installed on the
    // default session. A window with a session of its own would run without them.
    for (const kind of WINDOW_KINDS) {
      const preferences = builtWith(kind)
      expect(preferences, kind).not.toHaveProperty('partition')
      expect(preferences, kind).not.toHaveProperty('session')
    }
  })
})
