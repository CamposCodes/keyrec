import { createApp, type App } from 'vue'
import { installErrorForwarding } from '../capture-renderer/errors'
import { createAppI18n } from '../renderer/i18n/index.ts'
import type { ErrorEventTarget } from '../shared/errors'
import type { KeyrecApi } from '../shared/ipc/core'
import { OVERLAY_BRIDGE } from './bridge'
import RegionOverlay from './RegionOverlay.vue'

// Starts the overlay page (CAP-08): the code that an overlay window runs when it loads
// (src/renderer/overlay.html -> overlay.ts -> main.ts -> here). In this order:
//
//   1. Errors of the page are forwarded to the main log, the way every page does it
//      (docs/plan/CHANGE-REQUESTS.md, "From ARCH-20" and "From ARCH-12": from the page itself, not the
//      preload, and with the page's own path). They go through the copy of the forwarder that the
//      capture page uses and not through src/shared/errors.ts: that file starts with `import { z } from
//      'zod'`, and zod's probe for whether it may build code from a string is what the production
//      policy (which lets a page generate no code at run time) and the build scan of
//      src/main/security/renderer-build.test.ts refuse wherever it comes from. The change request of
//      CAP-06 asks for the split of the shared file; when it is done, the forwarder is imported from
//      there and the copy goes.
//   2. The page asks main what to draw (`overlay.ready`), and main answers with its setup: the mode, the
//      language, and what that mode needs. Main shows the window only once the page has asked, so the page
//      has not been seen empty.
//   3. The app is made in that language (the settings are main's to read, and the page has no business with
//      them) and mounted. A Vue error is reported to the same place as an uncaught one.
//
// `window.keyrec` is what the preload built from the IPC contracts. `window.keyrec.overlay` is this
// page's own conversation with main (src/shared/ipc/overlay.ts), and the page uses nothing else of it
// but the log.

export interface OverlayPageOptions {
  /** The window of the page: where errors are caught, and what the page path is read from. */
  readonly window: ErrorEventTarget & { readonly location: { readonly pathname: string } }
  readonly keyrec: KeyrecApi
  /** Where the app is mounted. Default: the element with the id `app`. */
  readonly mountPoint?: string | Element
}

export interface OverlayPage {
  readonly app: App
  /** Unmounts the app and stops forwarding errors. */
  dispose(): void
}

export async function startOverlayPage(options: OverlayPageOptions): Promise<OverlayPage> {
  const { keyrec } = options

  const forwarder = installErrorForwarding(
    options.window,
    (report) => keyrec.log.rendererError(report),
    { page: options.window.location.pathname },
  )

  try {
    const setup = await keyrec.overlay.ready()
    const i18n = createAppI18n({ locale: setup.locale })
    const app = createApp(RegionOverlay, { setup })
    app.config.errorHandler = (error, _instance, info) => {
      forwarder.report('vue', error, { info })
    }
    i18n.install(app)
    // The components talk to main through the bridge that this page was started with.
    app.provide(OVERLAY_BRIDGE, keyrec.overlay)
    app.mount(options.mountPoint ?? '#app')
    return {
      app,
      dispose() {
        app.unmount()
        forwarder.dispose()
      },
    }
  } catch (error) {
    forwarder.report('error', error, { info: 'overlay start' })
    forwarder.dispose()
    throw error
  }
}
