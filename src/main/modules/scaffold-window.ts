import { app, BrowserWindow } from 'electron'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { rendererUrl } from '../security/protocol'
import { createWindow } from '../windows/factory'

// Placeholder window (ARCH-02) so that `npm run dev` shows the renderer before the real window
// owner exists. It only opens a window when no other module has created one by the end of the
// `start` phase, so it steps aside once the pop-up module (UI-05) lands. UI-05 deletes this file:
// it has its own `activate` handler, and a second one would open a second window.
//
// It is built like every real window. The hardened factory (ARCH-07, `createWindow`) makes it, and
// the page loads through `rendererUrl` (ARCH-08): the Vite dev server in development,
// `app://keyrec/` in a build. That gives the page the Content-Security-Policy header and a frame
// URL that the IPC router (ARCH-06) accepts as a sender. `loadFile` would put the page on
// `file://`, where every IPC call is rejected with IPC_E_SENDER.

const log = createLogger('scaffold-window')

function openPlaceholderWindow(): void {
  const window = createWindow('popup', {
    width: 360,
    height: 220,
    // The factory leaves the taskbar button off, because the real windows belong to a tray app.
    // This one has no tray to bring it back, so a developer needs the button to find it.
    skipTaskbar: false,
  })
  window.once('ready-to-show', () => {
    window.show()
  })
  window.loadURL(rendererUrl('index.html')).catch((err: unknown) => {
    // Without a catch a failed load is an unhandled rejection. A navigation that another load
    // replaced (ERR_ABORTED) reaches here too, and the window stays usable.
    log.error('the placeholder window could not load its page', { err })
  })
}

export default defineModule({
  name: 'scaffold-window',
  // After every module that could own a window.
  order: 1000,
  start() {
    if (BrowserWindow.getAllWindows().length === 0) openPlaceholderWindow()
  },
  ready() {
    // macOS: clicking the dock icon with no window open.
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) openPlaceholderWindow()
    })
  },
})
