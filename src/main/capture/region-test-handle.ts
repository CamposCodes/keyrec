import { BrowserWindow, webContents } from 'electron'
import type { CaptureRegion } from '../../shared/capture/region'
import type { RegionHost, RegionSelection, RegionSelector, SelectOptions } from './region'

// The handle that an E2E test uses to drive the region overlays (CAP-08). It is for test builds only:
// the module that starts the selector loads this file with `import()` inside
// `if (import.meta.env.MODE === 'test')`, so a production build has neither the call nor this file. The
// name starts with the one that tests/unit/testing/build.test.ts refuses anywhere in a production bundle,
// so that test also fails if the handle ever leaks into one.
//
// Why a handle at all. The recording machine (CAP-09) will ask for a selection for real, and does not
// exist yet. Until it does, an E2E test reaches the selector from the main process with
// `electronApp.evaluate`:
//
//   await app.evaluate(() => Reflect.get(globalThis, '__keyrecTestRegion').begin())
//   ... press Enter in the overlay page ...
//   const selection = await app.evaluate(() => Reflect.get(globalThis, '__keyrecTestRegion').result())
//
// `begin` starts a selection and does not wait for it, because the test has to press the keys while it is
// open, and `result` waits for how it ended. What they return is plain data, which Playwright can carry.
//
// The quiet host. An overlay is a full-screen window on top of everything that takes the keyboard, which
// is what it is for, and not what a test run should do to a machine that a person is working on (a
// developer's desktop, another agent's session). A test build therefore opens the same windows through
// `quietRegionHost`: in their place, at their size, on top, shown, with the pages doing everything that
// they do, but never given the keyboard focus and with every mouse event passing through to the windows
// below. Playwright drives the pages through the DevTools protocol, which reaches a page whatever the
// system thinks has the focus, so the specs press Enter and drag with the mouse as they would anyway.

export const REGION_TEST_HANDLE = '__keyrecTestRegion'

export interface RegionTestHandle {
  /** Starts a selection. Resolves at once, with nothing: the selection is open. */
  begin(options?: SelectOptions): void
  /** Waits for the selection that `begin` started, and says how it ended. */
  result(): Promise<RegionSelection>
  /** Ends the selection, as the machine does when it leaves the state. */
  cancel(): void
  /** Draws the frame around a region. Resolves true when it is up. */
  showFrame(region: CaptureRegion): Promise<boolean>
  hideFrame(): void
  readonly isSelecting: boolean
  readonly hasFrame: boolean
}

/** The part of an Electron window that the quiet host uses. */
export interface QuietWindow {
  setIgnoreMouseEvents(ignore: boolean): void
}

export interface QuietHostOptions {
  /** The window of a web contents, by its id. Default: Electron's. */
  readonly windowOf?: (webContentsId: number) => QuietWindow | undefined
}

function electronWindowOf(webContentsId: number): QuietWindow | undefined {
  const contents = webContents.fromId(webContentsId)
  return contents === undefined ? undefined : (BrowserWindow.fromWebContents(contents) ?? undefined)
}

/**
 * `host` with its windows made harmless to a person at the machine: they take no focus, and the mouse goes
 * through them. Everything else is the host's own, so what a test sees is what the app does.
 */
export function quietRegionHost(host: RegionHost, options: QuietHostOptions = {}): RegionHost {
  const windowOf = options.windowOf ?? electronWindowOf
  return {
    displays: () => host.displays(),
    cursorDisplayId: () => host.cursorDisplayId(),
    isWayland: () => host.isWayland(),
    canDrawFrame: () => host.canDrawFrame(),
    locale: () => host.locale(),
    onDisplaysChanged: (listener) => host.onDisplaysChanged(listener),
    openOverlay(spec) {
      const inner = host.openOverlay(spec)
      windowOf(inner.id)?.setIgnoreMouseEvents(true)
      return {
        id: inner.id,
        loaded: inner.loaded,
        contentBounds: () => inner.contentBounds(),
        setBounds: (bounds) => {
          inner.setBounds(bounds)
        },
        // Shown in its place and on top, but never given the keyboard.
        show: () => {
          inner.show({ focus: false })
        },
        send: (command) => inner.send(command),
        onGone: (listener) => {
          inner.onGone(listener)
        },
        close: () => {
          inner.close()
        },
      }
    },
  }
}

/** Puts the handle on `globalThis`, out of sight of `for...in`. Returns the function that removes it. */
export function exposeRegionForTests(selector: RegionSelector): () => void {
  let pending: Promise<RegionSelection> | undefined
  const handle: RegionTestHandle = {
    begin(options) {
      pending = selector.select(options)
      // A selection that fails is reported by `result`; this keeps it from being an unhandled rejection
      // in the meantime.
      pending.catch(() => undefined)
    },
    result() {
      if (pending === undefined) return Promise.reject(new Error('No selection was begun'))
      return pending
    },
    cancel: () => {
      selector.cancel()
    },
    showFrame: (region) => selector.showFrame(region),
    hideFrame: () => {
      selector.hideFrame()
    },
    get isSelecting() {
      return selector.isSelecting
    },
    get hasFrame() {
      return selector.hasFrame
    },
  }
  Object.defineProperty(globalThis, REGION_TEST_HANDLE, {
    value: handle,
    configurable: true,
    enumerable: false,
    writable: false,
  })
  return () => {
    Reflect.deleteProperty(globalThis, REGION_TEST_HANDLE)
  }
}
