import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import { defineModule } from '../lifecycle'
import { emit } from '../ipc/router'
import { createLogger } from '../log'
import { getSettingsService } from '../services/settings'
import {
  createUpdateService,
  setUpdateService,
  type UpdaterLike,
  type UpdateService,
} from '../services/updater'
import { getRecordingActor } from './recording'

// The updater (PKG-06): starts src/main/services/updater.ts, feeds it the `updates` settings and the
// state of the recording machine, and broadcasts its status as `updates.changed`.
//
// OFF BY DEFAULT (docs/plan/00-decisions.md, 2026-12-04): the repository CamposCodes/keyrec is
// private and updates are manual, from the GitHub Release page. The app holds no token and never
// talks to GitHub. electron-updater is switched on only when the build-time flag
// MAIN_VITE_KEYREC_AUTO_UPDATE=1 was set for `npm run build` (electron-vite inlines MAIN_VITE_*
// variables into the main bundle), which is for the day the repository can be public. Even with the
// flag it stays off in a test build (MODE === 'test': E2E runs never reach GitHub) and in an app
// that is not packaged (`npm run dev` has no resources/app-update.yml). Off means a disabled
// service: the handlers still answer, with `phase: 'disabled'`, autoUpdater is never touched, and
// nothing is checked, downloaded or installed.
//
// When on, it checks a little after start-up and then every 6 hours (docs/plan/04 section 5.3), and
// again when the channel changes. It runs after the recording module (order 10) so that the guard
// can read the machine from the first status on.

const log = createLogger('updater')

/** First check, after the windows are up and the start-up work is done. */
export const FIRST_CHECK_DELAY_MS = 30_000
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

/**
 * The states in which an install is allowed. Every other state is part of a recording session
 * (choosing a source or a region, the countdown, recording, paused, stopping, finalizing,
 * transcribing), and quitAndInstall would close the windows in the middle of it.
 */
export const INSTALL_SAFE_STATES = [
  'boot',
  'permissions',
  'idle',
  'done',
  'error',
  'settings',
] as const

/** True while the recording machine is in a session. Throws when the machine has not started. */
export function isRecordingSessionActive(): boolean {
  const snapshot = getRecordingActor().getSnapshot()
  return !INSTALL_SAFE_STATES.some((state) => snapshot.matches(state))
}

declare global {
  interface ImportMetaEnv {
    /** "1" turns auto-update on at build time (see the top of this file). */
    readonly MAIN_VITE_KEYREC_AUTO_UPDATE?: string
  }
}

/** The build-time switch of auto-update. Unset in every build today: updates are manual. */
export function autoUpdateFlag(): boolean {
  return import.meta.env.MAIN_VITE_KEYREC_AUTO_UPDATE === '1'
}

export function updatesEnabled(
  mode: string = import.meta.env.MODE,
  packaged = app.isPackaged,
  flag = autoUpdateFlag(),
): boolean {
  return flag && mode !== 'test' && packaged
}

let service: UpdateService | undefined
const cleanups: (() => void)[] = []

export default defineModule({
  name: 'updater',
  order: 20,
  start() {
    const settings = getSettingsService()
    const { updates } = settings.get()
    const enabled = updatesEnabled()
    const updater: UpdaterLike | undefined = enabled ? autoUpdater : undefined
    if (updater !== undefined) {
      autoUpdater.logger = {
        info: (message?: unknown) => {
          log.info(String(message))
        },
        warn: (message?: unknown) => {
          log.warn(String(message))
        },
        error: (message?: unknown) => {
          log.error(String(message))
        },
      }
    }
    const created = createUpdateService({
      updater,
      currentVersion: app.getVersion(),
      channel: updates.channel,
      autoDownload: updates.autoDownload,
      isSessionActive: isRecordingSessionActive,
      logger: log,
    })
    service = created
    setUpdateService(created)
    cleanups.push(
      created.subscribe((status) => {
        emit('updates.changed', status)
      }),
    )
    cleanups.push(
      settings.onDidChange((next, previous) => {
        if (next.updates.autoDownload !== previous.updates.autoDownload)
          created.setAutoDownload(next.updates.autoDownload)
        if (next.updates.channel !== previous.updates.channel) {
          created.setChannel(next.updates.channel)
          void created.check()
        }
      }),
    )
    try {
      const subscription = getRecordingActor().subscribe(() => {
        created.refreshGuard()
      })
      cleanups.push(() => {
        subscription.unsubscribe()
      })
    } catch (err) {
      log.warn('The recording machine is not running; installs stay blocked', { err })
    }
    if (!enabled) return
    const first = setTimeout(() => void created.check(), FIRST_CHECK_DELAY_MS)
    const every = setInterval(() => void created.check(), CHECK_INTERVAL_MS)
    cleanups.push(() => {
      clearTimeout(first)
      clearInterval(every)
    })
  },
  dispose() {
    for (const cleanup of cleanups.splice(0)) cleanup()
    service?.dispose()
    service = undefined
    setUpdateService(undefined)
  },
})
