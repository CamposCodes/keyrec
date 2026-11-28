import { defineModule } from '../lifecycle'
import { createNavigationPolicy, installNavigationGuards } from '../security/navigation'

// Navigation, window-open, <webview> and openExternal guards (ARCH-09). What they do and why is in
// ../security/navigation.ts. Refusals are logged under the `security.navigation` scope.
//
// `init` runs before `app` is ready, so no webContents can exist yet and every one that is ever
// created reaches the guards from its first moment. Nothing here needs to wait for `ready`.
export default defineModule({
  name: 'security-nav',
  init() {
    // `import.meta.env.DEV` is fixed at build time, so a production bundle never reads the variable
    // and cannot be pointed at another origin through the environment (the rule of
    // `currentDevServerUrl` in ../security/protocol.ts, which the windows load their page from).
    const devServerUrl = import.meta.env.DEV ? process.env.ELECTRON_RENDERER_URL : undefined
    installNavigationGuards(createNavigationPolicy({ devServerUrl }))
  },
})
