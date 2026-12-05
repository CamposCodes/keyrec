import { app, session } from 'electron'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import {
  createOriginMatcher,
  createSessionGuard,
  type DeniedRequest,
} from '../security/permissions'
import { APP_ORIGIN } from '../security/protocol'

// Puts the session permission policy (ARCH-10, ../security/permissions.ts) on the default session
// and on every session Electron creates afterwards, a partition for example. Without it Electron
// approves every permission request. Nothing here may throw while this file is imported, because
// index.ts imports every module before the lifecycle runs: the work happens in the hooks.

const log = createLogger('security.permissions')

function warnDenied({ permission, origin }: DeniedRequest): void {
  // A denied request otherwise fails silently, which is hard to debug from the page's side. The log
  // (ARCH-20) redacts and keeps it; records written before the log file opens are kept until it does.
  log.warn('A permission request was denied', { permission, origin })
}

let guard: ReturnType<typeof createSessionGuard> | undefined

export default defineModule({
  name: 'security-permissions',
  // Ahead of the modules that touch a session in their own `ready` hook.
  order: 10,
  init() {
    // The rule of `currentDevServerUrl` in ../security/protocol.ts, which the windows load their
    // page from: `import.meta.env.DEV` is fixed at build time, so a production bundle never reads
    // the variable and cannot be pointed at another origin through the environment.
    const devServerUrl = import.meta.env.DEV ? process.env.ELECTRON_RENDERER_URL : undefined
    const origins = devServerUrl ? [APP_ORIGIN, devServerUrl] : [APP_ORIGIN]
    guard = createSessionGuard({
      isAppOrigin: createOriginMatcher(origins),
      onRequestDenied: warnDenied,
    })
    // `init` runs before the app is ready, when no session exists yet, so the listener sees every
    // session that will ever be created, the default one included.
    app.on('session-created', guard)
  },
  ready() {
    // The default session is covered by the listener above. Naming it here as well keeps it
    // protected even if an Electron version stops emitting `session-created` for it.
    if (guard === undefined) throw new Error('security-permissions: ready ran before init')
    guard(session.defaultSession)
  },
})
