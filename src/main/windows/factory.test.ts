import type { BrowserWindowConstructorOptions, WebPreferences } from 'electron'
import { isAbsolute, normalize, sep } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

// Stands in for Electron's BrowserWindow (a real one needs the Electron binary and a display). It
// only records the options it was constructed with, which is all the factory decides.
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

vi.mock('electron', () => ({ BrowserWindow: electron.BrowserWindow }))

import {
  createWindow,
  webPreferencesFor,
  WINDOW_KINDS,
  type WindowKind,
  type WindowOptions,
} from './factory'

/** What `new BrowserWindow(...)` received last. */
function constructedWith(): BrowserWindowConstructorOptions {
  const options = electron.constructed.at(-1)
  if (options === undefined) throw new Error('no window was constructed')
  return options
}

/**
 * The preferences of a kind with the preload path made machine-independent: its shape is asserted
 * here, and the snapshots below show every other value as it is.
 */
function snapshotOf(kind: WindowKind): WebPreferences {
  const { preload, ...rest } = webPreferencesFor(kind)
  expect(preload).toBeTypeOf('string')
  expect(isAbsolute(preload ?? '')).toBe(true)
  expect(
    normalize(preload ?? '')
      .split(sep)
      .slice(-2),
  ).toEqual(['preload', 'index.js'])
  return { ...rest, preload: '<absolute path>/preload/index.js' }
}

function differingKeys(a: WebPreferences, b: WebPreferences): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((key) => a[key as keyof WebPreferences] !== b[key as keyof WebPreferences])
    .sort()
}

// A decision for every webPreference of the installed Electron, so that an Electron upgrade cannot
// add one that nobody looked at. `satisfies Record<keyof WebPreferences, ...>` makes the compiler
// require an entry for each key of Electron's `WebPreferences` and reject one that no longer
// exists: after a bump, `npm run typecheck` fails here until the new option is decided.
//   pinned:  the factory sets it explicitly, with the same key in every kind of window
//   default: the factory leaves it out on purpose, so Electron's default applies
type Decision = 'pinned' | 'default'

const DECISIONS = {
  // Pinned for every window: the security posture (the reasons are in factory.ts).
  nodeIntegration: 'pinned',
  nodeIntegrationInWorker: 'pinned',
  nodeIntegrationInSubFrames: 'pinned',
  contextIsolation: 'pinned',
  sandbox: 'pinned',
  webSecurity: 'pinned',
  allowRunningInsecureContent: 'pinned',
  experimentalFeatures: 'pinned',
  webviewTag: 'pinned',
  plugins: 'pinned',
  enableWebSQL: 'pinned',
  navigateOnDragDrop: 'pinned',
  spellcheck: 'pinned',
  disableDialogs: 'pinned',
  preload: 'pinned',
  // Pinned, with a value that depends on the kind of window.
  backgroundThrottling: 'pinned',
  autoplayPolicy: 'pinned',

  // Must stay unset. Every window uses the default session, which is the only one that has the
  // app:// protocol handler (and, by plan, the display-media handler).
  partition: 'default',
  session: 'default',
  // Must stay unset: the security checklist says not to use the Blink feature switches, and
  // nothing is passed to the preload on its command line.
  enableBlinkFeatures: 'default',
  disableBlinkFeatures: 'default',
  additionalArguments: 'default',
  // Off by default and not used: offscreen rendering, and the deprecated `paste` command.
  offscreen: 'default',
  enableDeprecatedPaste: 'default',
  // Superseded: `disableDialogs` overrides `safeDialogs`, so it has no message to show.
  safeDialogs: 'default',
  safeDialogsMessage: 'default',
  // On by default and needed: the page runs scripts and paints images, and canvas or WebGL work
  // (the region crop) may use the GPU. Not a checklist item.
  javascript: 'default',
  images: 'default',
  webgl: 'default',
  // DevTools stay available for development and QA builds. Not a checklist item.
  devTools: 'default',
  // Look and feel, not security: fonts and sizes come from the bundle's CSS, the layout is fixed,
  // and nothing relies on zoom, scroll bounce, encoding or window-title tweaks.
  accessibleTitle: 'default',
  defaultEncoding: 'default',
  defaultFontFamily: 'default',
  defaultFontSize: 'default',
  defaultMonospaceFontSize: 'default',
  minimumFontSize: 'default',
  imageAnimationPolicy: 'default',
  scrollBounce: 'default',
  textAreasAreResizable: 'default',
  transparent: 'default',
  zoomFactor: 'default',
  zoomMode: 'default',
  // Behaviour left alone: HTML fullscreen, wake locks, preferred-size events, focus on navigation
  // and V8 code caching have no security impact and nothing in the app depends on them.
  disableHtmlFullscreenWindowResize: 'default',
  disableWakeLocks: 'default',
  enablePreferredSizeMode: 'default',
  focusOnNavigation: 'default',
  v8CacheOptions: 'default',
} as const satisfies Record<keyof WebPreferences, Decision>

const PINNED = Object.entries(DECISIONS)
  .filter(([, decision]) => decision === 'pinned')
  .map(([key]) => key)
  .sort()

describe('webPreferences of every window kind', () => {
  // Snapshots of the whole object: any added, removed or changed preference shows up as a diff
  // that a reviewer has to read. They are not enough alone, because `vitest -u` accepts a weaker
  // snapshot without a word, so the flags that matter are also asserted by name further down.
  it('snapshot: popup', () => {
    expect(snapshotOf('popup')).toMatchInlineSnapshot(`
      {
        "allowRunningInsecureContent": false,
        "autoplayPolicy": "document-user-activation-required",
        "backgroundThrottling": true,
        "contextIsolation": true,
        "disableDialogs": true,
        "enableWebSQL": false,
        "experimentalFeatures": false,
        "navigateOnDragDrop": false,
        "nodeIntegration": false,
        "nodeIntegrationInSubFrames": false,
        "nodeIntegrationInWorker": false,
        "plugins": false,
        "preload": "<absolute path>/preload/index.js",
        "sandbox": true,
        "spellcheck": false,
        "webSecurity": true,
        "webviewTag": false,
      }
    `)
  })

  it('snapshot: capture', () => {
    expect(snapshotOf('capture')).toMatchInlineSnapshot(`
      {
        "allowRunningInsecureContent": false,
        "autoplayPolicy": "no-user-gesture-required",
        "backgroundThrottling": false,
        "contextIsolation": true,
        "disableDialogs": true,
        "enableWebSQL": false,
        "experimentalFeatures": false,
        "navigateOnDragDrop": false,
        "nodeIntegration": false,
        "nodeIntegrationInSubFrames": false,
        "nodeIntegrationInWorker": false,
        "plugins": false,
        "preload": "<absolute path>/preload/index.js",
        "sandbox": true,
        "spellcheck": false,
        "webSecurity": true,
        "webviewTag": false,
      }
    `)
  })

  it('snapshot: overlay', () => {
    expect(snapshotOf('overlay')).toMatchInlineSnapshot(`
      {
        "allowRunningInsecureContent": false,
        "autoplayPolicy": "document-user-activation-required",
        "backgroundThrottling": true,
        "contextIsolation": true,
        "disableDialogs": true,
        "enableWebSQL": false,
        "experimentalFeatures": false,
        "navigateOnDragDrop": false,
        "nodeIntegration": false,
        "nodeIntegrationInSubFrames": false,
        "nodeIntegrationInWorker": false,
        "plugins": false,
        "preload": "<absolute path>/preload/index.js",
        "sandbox": true,
        "spellcheck": false,
        "webSecurity": true,
        "webviewTag": false,
      }
    `)
  })

  it('has a decision for every webPreference of the installed Electron, and sets exactly the pinned ones', () => {
    for (const kind of WINDOW_KINDS) {
      expect(Object.keys(webPreferencesFor(kind)).sort(), kind).toEqual(PINNED)
    }
  })

  it('differs between kinds only in throttling and autoplay, and the pop-up and overlay match', () => {
    const popup = webPreferencesFor('popup')
    expect(webPreferencesFor('overlay')).toEqual(popup)
    expect(differingKeys(popup, webPreferencesFor('capture'))).toEqual([
      'autoplayPolicy',
      'backgroundThrottling',
    ])
  })

  it('lets the hidden capture window run unthrottled and start audio without a click', () => {
    expect(webPreferencesFor('capture')).toMatchObject({
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    })
  })

  it('keeps Chromium throttling and the autoplay gate for the pop-up and the overlay', () => {
    for (const kind of ['popup', 'overlay'] as const) {
      expect(webPreferencesFor(kind), kind).toMatchObject({
        backgroundThrottling: true,
        autoplayPolicy: 'document-user-activation-required',
      })
    }
  })

  it('hands out a new object on every call, so one caller cannot change another window', () => {
    const pristine = webPreferencesFor('popup')
    const first = webPreferencesFor('popup')
    first.sandbox = false
    delete first.contextIsolation
    first.preload = 'elsewhere.js'

    expect(webPreferencesFor('popup')).toEqual(pristine)
    expect(webPreferencesFor('popup')).toMatchObject({ sandbox: true, contextIsolation: true })
  })

  it('rejects a kind it does not know', () => {
    expect(() => webPreferencesFor('settings' as WindowKind)).toThrow(TypeError)
    expect(() => webPreferencesFor('settings' as WindowKind)).toThrow(/"settings".*popup, capture/)
    expect(() => webPreferencesFor('__proto__' as WindowKind)).toThrow(TypeError)
  })
})

describe.each(WINDOW_KINDS)('%s window: the checklist, one flag at a time', (kind) => {
  const prefs = webPreferencesFor(kind)

  it('has no Node.js in the page, a worker or a sub-frame', () => {
    expect(prefs.nodeIntegration).toBe(false)
    expect(prefs.nodeIntegrationInWorker).toBe(false)
    expect(prefs.nodeIntegrationInSubFrames).toBe(false)
  })

  it('isolates the preload and sandboxes the renderer', () => {
    expect(prefs.contextIsolation).toBe(true)
    expect(prefs.sandbox).toBe(true)
  })

  it('keeps web security on, with no insecure content, experimental or Blink feature flags', () => {
    expect(prefs.webSecurity).toBe(true)
    expect(prefs.allowRunningInsecureContent).toBe(false)
    expect(prefs.experimentalFeatures).toBe(false)
    expect(prefs).not.toHaveProperty('enableBlinkFeatures')
    expect(prefs).not.toHaveProperty('disableBlinkFeatures')
  })

  it('has no <webview>, plugins or WebSQL, and no navigation on drag and drop', () => {
    expect(prefs.webviewTag).toBe(false)
    expect(prefs.plugins).toBe(false)
    expect(prefs.enableWebSQL).toBe(false)
    expect(prefs.navigateOnDragDrop).toBe(false)
  })

  it('opens no dialogs and downloads no spellcheck dictionaries', () => {
    expect(prefs.disableDialogs).toBe(true)
    expect(prefs.spellcheck).toBe(false)
  })

  it('uses the default session: no partition and no session of its own', () => {
    expect(prefs).not.toHaveProperty('partition')
    expect(prefs).not.toHaveProperty('session')
  })

  it('loads the one preload bridge, by absolute path', () => {
    expect(snapshotOf(kind).preload).toBe('<absolute path>/preload/index.js')
  })

  it('reaches BrowserWindow exactly as webPreferencesFor returns it', () => {
    createWindow(kind)
    expect(constructedWith().webPreferences).toEqual(prefs)
  })
})

describe('createWindow', () => {
  it('returns the window Electron created', () => {
    const window = createWindow('popup')
    expect(window).toBeInstanceOf(electron.BrowserWindow)
    expect(window).toHaveProperty('options', constructedWith())
  })

  it('creates every window hidden, off the taskbar and not full-screenable', () => {
    for (const kind of WINDOW_KINDS) {
      createWindow(kind)
      const { webPreferences, ...windowOptions } = constructedWith()
      expect(webPreferences, kind).toBeDefined()
      expect(windowOptions, kind).toEqual({ show: false, skipTaskbar: true, fullscreenable: false })
    }
  })

  it('lets the caller set and override every other window option', () => {
    createWindow('popup', { width: 360, height: 220, frame: false, show: true })
    const { webPreferences, ...windowOptions } = constructedWith()
    expect(windowOptions).toEqual({
      show: true,
      skipTaskbar: true,
      fullscreenable: false,
      width: 360,
      height: 220,
      frame: false,
    })
    expect(webPreferences).toEqual(webPreferencesFor('popup'))
  })

  it('does not change the options object it was given', () => {
    const options = Object.freeze({ width: 360 })
    createWindow('overlay', options)
    expect(options).toEqual({ width: 360 })
  })

  describe('with webPreferences from a caller', () => {
    // The compiler refuses both of these, which the `@ts-expect-error` lines check (they turn
    // into compile errors if `WindowOptions` ever accepts `webPreferences`). The tests then pass
    // them anyway, the way a cast or a JavaScript caller could.
    const literal = (): WindowOptions => ({
      // @ts-expect-error webPreferences is `never` in WindowOptions
      webPreferences: { nodeIntegration: true, sandbox: false },
    })
    const full: BrowserWindowConstructorOptions = {
      width: 360,
      webPreferences: { nodeIntegration: true, sandbox: false },
    }
    const variable = (kind: WindowKind): unknown =>
      // @ts-expect-error a variable of the full options type is refused too, not only a literal
      createWindow(kind, full)

    it('throws instead of building the window, for every kind', () => {
      const before = electron.constructed.length
      for (const kind of WINDOW_KINDS) {
        expect(() => createWindow(kind, literal()), kind).toThrow(/webPreferences cannot be passed/)
        expect(() => variable(kind), kind).toThrow(/webPreferences cannot be passed/)
      }
      expect(electron.constructed).toHaveLength(before)
    })

    it('throws even when the value is empty', () => {
      const empty = { webPreferences: {} } as unknown as WindowOptions
      expect(() => createWindow('capture', empty)).toThrow(/webPreferences cannot be passed/)
    })

    it('ignores an undefined value, which the fixed preferences replace anyway', () => {
      createWindow('capture', { webPreferences: undefined, width: 1 })
      const { webPreferences, width } = constructedWith()
      expect(width).toBe(1)
      expect(webPreferences).toEqual(webPreferencesFor('capture'))
    })
  })

  it('throws on a kind it does not know, without building a window', () => {
    const before = electron.constructed.length
    expect(() => createWindow('settings' as WindowKind)).toThrow(TypeError)
    expect(electron.constructed).toHaveLength(before)
  })
})
