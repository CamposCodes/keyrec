import type { PopupManager } from './popup'

// The handle that an E2E test uses to drive the pop-up (UI-05). It is for test builds only: the module
// that starts the window loads this file with `import()` inside `if (import.meta.env.MODE === 'test')`,
// so a production build has neither the call nor this file, and a test build holds it in a chunk of its
// own, away from the entry, as TEST-02 does with the seams. The name starts with the one that
// tests/unit/testing/build.test.ts refuses anywhere in a production bundle, so that test also fails if
// the handle ever leaks into one.
//
// Why a handle at all. The recording machine (CAP-09) and the tray (UI-08) will move the window for
// real, and do not exist yet. Until they do, an E2E test reaches the window manager from the main
// process with `electronApp.evaluate`:
//
//   await app.evaluate(() => Reflect.get(globalThis, '__keyrecTestPopup').setState('recording'))
//
// TEST-03 and TEST-10 may fold it into the `globalThis` bridge of TEST-02.

export const POPUP_TEST_HANDLE = '__keyrecTestPopup'

/** Puts the manager on `globalThis`, out of sight of `for...in`. Returns the function that removes it. */
export function exposePopupForTests(manager: PopupManager): () => void {
  Object.defineProperty(globalThis, POPUP_TEST_HANDLE, {
    value: manager,
    configurable: true,
    enumerable: false,
    writable: false,
  })
  return () => {
    Reflect.deleteProperty(globalThis, POPUP_TEST_HANDLE)
  }
}
