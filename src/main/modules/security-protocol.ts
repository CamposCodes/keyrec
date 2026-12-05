import { protocol, session } from 'electron'
import { join } from 'node:path'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { installDevCsp } from '../security/csp'
import { currentDevServerUrl, installAppProtocol, registerAppScheme } from '../security/protocol'

// ARCH-08: serves the renderer from `app://keyrec/` in a production build and sends the
// Content-Security-Policy header with it (./security/protocol.ts, ./security/csp.ts). In
// development the page comes from the Vite dev server, which gets the same policy from a session
// hook, widened only for what that server needs.
//
// A window loads its page with `window.loadURL(rendererUrl('index.html'))` (./security/protocol.ts),
// which picks the dev server or `app://` by itself.

export default defineModule({
  name: 'security-protocol',

  // A custom scheme has to be registered as privileged before `ready`, and only once per app.
  init() {
    registerAppScheme(protocol)
  },

  // Before any window exists (windows open in `start`), so the first page load is already served.
  ready() {
    const { defaultSession } = session
    // out/main/index.js and out/renderer sit side by side (see electron.vite.config.ts), also
    // inside app.asar. The folder is read through Electron's asar-aware fs.
    // A refused request goes to the log (ARCH-20) instead of the console default of protocol.ts.
    const log = createLogger('security.protocol')
    installAppProtocol(defaultSession, {
      root: join(__dirname, '../renderer'),
      onDenied: ({ status, reason, path }) => {
        log.warn('An app:// request was refused', { status, reason, path })
      },
    })

    const devServerUrl = currentDevServerUrl()
    if (devServerUrl !== undefined) installDevCsp(defaultSession, devServerUrl)
  },
})
