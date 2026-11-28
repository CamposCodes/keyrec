import { join } from 'node:path'
import { BrowserWindow, type BrowserWindowConstructorOptions, type WebPreferences } from 'electron'

/**
 * The hardened window factory (ARCH-07). Every KEYREC window is made by
 * `createWindow(kind, options)` and nothing else calls `new BrowserWindow`: the pop-up (UI-05), the
 * hidden capture window (CAP-06) and the region overlays (CAP-08). That keeps every `webPreferences`
 * decision of the Electron security checklist in this one file, under one test (factory.test.ts).
 *
 *   const popup = createWindow('popup', { width: 360, height: 220, frame: false })
 *   popup.once('ready-to-show', () => popup.show())
 *
 * Callers pass ordinary window options (size, position, frame, transparency, vibrancy, ...). They
 * cannot pass `webPreferences`: the type refuses it and `createWindow` throws if one arrives
 * anyway. A window that needs another preference is a change to this file, so that it is reviewed
 * against the checklist and the snapshot test instead of slipping in at a call site.
 *
 * Every window uses the default session. The `app://` protocol handler (ARCH-08) is installed on
 * `session.defaultSession` only, so a page in another session could not even load, and the
 * display-media handler (CAP-05) is meant for the same session. Never add `partition` or `session`
 * here.
 *
 * Not done here, because another task owns it and a second copy would compete with the first
 * (`setWindowOpenHandler`, for one, keeps a single handler, so the last one set wins):
 *   - navigation, window.open and <webview> guards: ARCH-09, on `web-contents-created`
 *   - permission handlers: ARCH-10. The `app://` protocol and the CSP header: ARCH-08.
 *   - loading the page (`window.loadURL(rendererUrl('index.html'))`, from ARCH-08's
 *     security/protocol.ts), bounds, always-on-top level, vibrancy and content protection: the
 *     window's owner.
 */

export const WINDOW_KINDS = ['popup', 'capture', 'overlay'] as const

/**
 * `popup`: the pop-up and the recording pill. `capture`: the hidden window that records.
 * `overlay`: the full-screen region selector, one per display.
 */
export type WindowKind = (typeof WINDOW_KINDS)[number]

/**
 * What a caller may set. `webPreferences` is `never`, so the compiler refuses it in an object
 * literal and also in a variable of the full `BrowserWindowConstructorOptions` type, which an
 * `Omit` alone would let through.
 */
export type WindowOptions = Omit<BrowserWindowConstructorOptions, 'webPreferences'> & {
  webPreferences?: never
}

// The preload is built next to the main bundle (out/main/index.js and out/preload/index.js), so
// this relies on `__dirname` being out/main. Keep this file in the main entry bundle: if a bundler
// moved it into a chunk (through a dynamic import, or an import from a `?modulePath` utility
// process), `__dirname` would change and every window would open without `window.keyrec`. All
// kinds share the one preload, because the bridge (ARCH-12) is generated from the one IPC contract.
const PRELOAD_PATH = join(__dirname, '../preload/index.js')

// What every window gets. Names in the comments are the items of the Electron security checklist,
// https://www.electronjs.org/docs/latest/tutorial/security (its numbering changes between
// versions, so the items are named and not numbered).
const COMMON_WEB_PREFERENCES: Readonly<WebPreferences> = Object.freeze({
  // No Node.js in a page, a worker or a sub-frame, the preload runs in its own isolated world, and
  // the renderer is sandboxed. The pages are our own bundle, but the sandbox is what contains a
  // bug in it, and the preload bridge is the page's only way out.
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  contextIsolation: true,
  sandbox: true,

  // "Do not disable webSecurity", "Do not enable allowRunningInsecureContent", "Do not enable
  // experimental features", "Do not use enableBlinkFeatures": the same-origin policy and the
  // mixed-content block stay on, and Chromium's experimental features and the Blink feature
  // switches stay off (`enableBlinkFeatures` and `disableBlinkFeatures` are left unset).
  webSecurity: true,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,

  // There is no <webview> (ARCH-09 still refuses to attach one). Plugins are legacy attack surface
  // the app never needs, and WebSQL is a deprecated API.
  webviewTag: false,
  plugins: false,
  enableWebSQL: false,

  // Dropping a file or a link on a window must not navigate it away from the app.
  navigateOnDragDrop: false,

  // On Windows and Linux the spellchecker downloads its Hunspell dictionaries from a Google CDN.
  // KEYREC makes no network request of its own, and its few text fields (the transcript search,
  // the hotkey capture) have nothing to correct.
  spellcheck: false,

  // alert and confirm return at once instead of opening a dialog (Electron does not support prompt
  // at all). The UI has its own components and main opens the native dialogs, and a modal dialog
  // would freeze a renderer that nobody can see (the capture window).
  disableDialogs: true,

  preload: PRELOAD_PATH,
})

// The only preferences that differ between kinds.
const KIND_WEB_PREFERENCES: Readonly<Record<WindowKind, Readonly<WebPreferences>>> = Object.freeze({
  // The pop-up and the overlays are on screen while they are in use and play no sound (the design
  // has none). They keep Chromium's throttling, which is Electron's default (a hidden pop-up has
  // nothing to animate), written down so that the snapshot shows the decision. They also refuse
  // autoplay until the page has had a click, which is stricter than Electron's default of
  // `no-user-gesture-required`.
  popup: Object.freeze({
    backgroundThrottling: true,
    autoplayPolicy: 'document-user-activation-required',
  }),
  overlay: Object.freeze({
    backgroundThrottling: true,
    autoplayPolicy: 'document-user-activation-required',
  }),

  // The hidden recorder. It is never shown and has to keep working whatever the OS does with an
  // invisible window:
  //  - Throttling off: MediaRecorder slices, the meter worklet's messages and any
  //    requestAnimationFrame crop loop must not be slowed down. With throttling off,
  //    `document.visibilityState` stays "visible" even when the window is hidden, minimized or
  //    occluded (Electron docs, BrowserWindow, Page Visibility).
  //  - Autoplay without a gesture: the AudioContext that mixes the microphone and the system audio
  //    is created when main starts a recording (a hotkey, the tray, a button), not inside a click
  //    on this page, and Chromium would leave it suspended.
  capture: Object.freeze({
    backgroundThrottling: false,
    autoplayPolicy: 'no-user-gesture-required',
  }),
})

// Defaults for every window, all overridable. Look and placement (frame, transparency, vibrancy,
// bounds, always-on-top level) belong to the window's owner, because they differ per platform.
// These are the lifecycle-safe ones: a window is not shown until its owner says so (no flash of an
// unloaded page, no focus taken from the app being recorded), it gets no taskbar button (KEYREC
// lives in the tray) and it is not offered full-screen mode.
const BASE_WINDOW_OPTIONS: Readonly<WindowOptions> = Object.freeze({
  show: false,
  skipTaskbar: true,
  fullscreenable: false,
})

/**
 * The complete, fixed `webPreferences` of a kind of window. Every call returns a new object, so a
 * caller that changes it cannot affect another window. Exported for the security tests (ARCH-18);
 * windows are made by `createWindow`, never by passing this to `new BrowserWindow`.
 */
export function webPreferencesFor(kind: WindowKind): WebPreferences {
  if (!WINDOW_KINDS.includes(kind)) {
    throw new TypeError(`unknown window kind "${kind}", expected one of ${WINDOW_KINDS.join(', ')}`)
  }
  return { ...COMMON_WEB_PREFERENCES, ...KIND_WEB_PREFERENCES[kind] }
}

// The type already refuses `webPreferences`; this is for a JavaScript caller or a cast. An
// `undefined` value is harmless, because the fixed preferences replace it.
function suppliesWebPreferences(options: object): boolean {
  return 'webPreferences' in options && options.webPreferences !== undefined
}

/**
 * Creates a window of the given kind. It starts hidden (`show: false`): the owner shows it, usually
 * on `ready-to-show`. `options` override the defaults above, but never `webPreferences`.
 */
export function createWindow(kind: WindowKind, options: WindowOptions = {}): BrowserWindow {
  if (suppliesWebPreferences(options)) {
    throw new Error(
      `createWindow("${kind}"): webPreferences cannot be passed. They are fixed per kind of window ` +
        'in src/main/windows/factory.ts, and a window that needs another one needs a reviewed ' +
        'change there.',
    )
  }
  return new BrowserWindow({
    ...BASE_WINDOW_OPTIONS,
    ...options,
    // Last, so that nothing above can replace it.
    webPreferences: webPreferencesFor(kind),
  })
}
