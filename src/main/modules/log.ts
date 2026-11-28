import { app } from 'electron'
import { release } from 'node:os'
import { defineModule } from '../lifecycle'
import {
  isLogLevel,
  startLogging,
  type LoggingHandle,
  type LogLevel,
  type RedactionRoot,
} from '../log'

// Logging (ARCH-20). Opens the log file, hooks crashes and renderer problems, and keeps the log
// open until every other module has been disposed. How to log: src/main/log/index.ts.

let handle: LoggingHandle | undefined

function logsDirectory(): string | undefined {
  try {
    return app.getPath('logs')
  } catch {
    return undefined
  }
}

/** Electron's folders as labels, so that a path in a record reads `<userData>\settings.json`. */
function electronRoots(): RedactionRoot[] {
  const roots: RedactionRoot[] = []
  const add = (resolve: () => string, label: string): void => {
    try {
      roots.push({ path: resolve(), label })
    } catch {
      // A folder Electron cannot resolve is simply not labelled.
    }
  }
  add(() => app.getPath('userData'), '<userData>')
  add(() => app.getPath('logs'), '<logs>')
  add(() => app.getPath('appData'), '<appData>')
  add(() => app.getAppPath(), '<app>')
  return roots
}

function configuredLevel(): LogLevel {
  const fromEnvironment = process.env.KEYREC_LOG_LEVEL
  if (isLogLevel(fromEnvironment)) return fromEnvironment
  return app.isPackaged ? 'info' : 'debug'
}

export default defineModule({
  name: 'log',
  // First of every phase it takes part in. `dispose` runs in reverse order, so the log is also the
  // last thing to close: what the other modules log while they shut down is still written.
  order: -1000,

  // `ready`, not `init`: every `init` hook has run by now, so a module that moved `userData`
  // (the test harness does) has done so before the log file is placed. Records logged in `init`
  // are buffered and written first.
  ready() {
    handle = startLogging({
      logsDir: logsDirectory(),
      level: configuredLevel(),
      console: !app.isPackaged,
      roots: electronRoots(),
      session: {
        app: app.getVersion(),
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        os: release(),
        packaged: app.isPackaged,
      },
      app,
      process,
    })
  },

  dispose() {
    handle?.dispose()
    handle = undefined
  },
})
