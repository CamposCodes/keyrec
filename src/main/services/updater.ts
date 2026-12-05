import type { UpdateChannel } from '../../shared/settingsSchema'
import type {
  UpdateErrorKind,
  UpdateInstallResult,
  UpdateInstallMode,
  UpdateStatus,
} from '../../shared/ipc/updates'
import type { Logger } from '../log'

// The update service (PKG-06): electron-updater driven by hand. Updates come from the GitHub
// Releases of CamposCodes/keyrec (docs/plan/00-decisions.md, 2026-11-27), whose feed electron-builder
// writes into resources/app-update.yml at release time (.github/workflows/release.yml).
//
// DORMANT TODAY (docs/plan/00-decisions.md, 2026-12-04): the repository is private and updates are
// manual, by release. src/main/modules/updater.ts creates this service without an updater unless
// the build flag MAIN_VITE_KEYREC_AUTO_UPDATE=1 is set, so every build answers `phase: 'disabled'`.
// The code stays for the day the repository can be public.
//
// What it decides, and why
//  - electron-updater never acts by itself: `autoDownload` and `autoInstallOnAppQuit` are off. A
//    download starts from `download()`, or from the `updates.autoDownload` setting once an update is
//    found; an install starts from `install()` only. Quitting the app never installs anything.
//  - The channel is the `updates.channel` setting. `stable` reads the newest published release that
//    is not a pre-release (GitHub's "latest"); `beta` also takes pre-releases (allowPrerelease). The
//    update files keep the name latest*.yml on both channels: with the github provider
//    electron-builder never names them after the channel. Downgrades are never allowed, so a person
//    who leaves beta keeps the beta build until a newer stable release exists.
//  - THE GUARD: `install()` refuses while a recording session is active (`isSessionActive`, which
//    src/main/modules/updater.ts answers from the recording machine: recording, paused and every
//    other state between choosing a source and the end of the transcription). quitAndInstall closes
//    every window, so it would cut a recording short.
//  - No code signing (docs/plan/00-decisions.md, 2026-12-04). Windows: app-update.yml has no
//    publisherName, so the NSIS updater skips the Authenticode check and relies on the SHA-512 of
//    latest.yml, as on Linux. macOS: Squirrel.Mac installs only a signed app, so there the service
//    checks and reports, and the person downloads the new version from the release page
//    (`installMode: 'manual'`, `releaseUrl`).
//  - Errors never escape: a check that fails (no network, ERR_FAILED in a test build, no release
//    yet) becomes `phase: 'error'` with a coarse kind, and the next check starts over.

/** The part of electron-updater's AppUpdater that this service uses. Tests pass a fake. */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  allowDowngrade: boolean
  on(event: string, listener: (...args: unknown[]) => void): unknown
  removeAllListeners(event?: string): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface UpdateServiceOptions {
  /** electron-updater's autoUpdater; undefined when updates are off (test build, not packaged). */
  readonly updater: UpdaterLike | undefined
  readonly currentVersion: string
  readonly channel: UpdateChannel
  readonly autoDownload: boolean
  /** True while a recording session is active: install is refused. */
  readonly isSessionActive: () => boolean
  readonly logger: Logger
  readonly platform?: NodeJS.Platform
  readonly now?: () => number
}

export interface UpdateService {
  status(): UpdateStatus
  check(): Promise<UpdateStatus>
  download(): Promise<UpdateStatus>
  install(): UpdateInstallResult
  setChannel(channel: UpdateChannel): void
  setAutoDownload(autoDownload: boolean): void
  /** Re-reads the guard, after the recording machine moved. */
  refreshGuard(): void
  subscribe(listener: (status: UpdateStatus) => void): () => void
  dispose(): void
}

/** Where a person downloads a version by hand (macOS). Built here, never taken from a page. */
export const RELEASES_URL = 'https://github.com/CamposCodes/keyrec/releases'

export function releaseUrlOf(version: string): string {
  return `${RELEASES_URL}/tag/v${encodeURIComponent(version)}`
}

/** Squirrel.Mac refuses to update an app that is not signed, and KEYREC is not (2026-12-04). */
export function installModeFor(platform: NodeJS.Platform): UpdateInstallMode {
  return platform === 'darwin' ? 'manual' : 'in-app'
}

const NETWORK_ERROR =
  /ERR_(?:FAILED|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|NETWORK_CHANGED|CONNECTION_\w+|TIMED_OUT|ADDRESS_UNREACHABLE|PROXY_\w+)|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|net::/

/** A coarse kind for the page: what went wrong in words a person can act on. */
export function errorKindOf(error: unknown): UpdateErrorKind {
  const text =
    error instanceof Error
      ? `${(error as { code?: unknown }).code === undefined ? '' : String((error as { code?: unknown }).code)} ${error.message}`
      : String(error)
  return NETWORK_ERROR.test(text) ? 'network' : 'failed'
}

function versionOf(info: unknown): string | null {
  if (typeof info !== 'object' || info === null) return null
  const version = (info as { version?: unknown }).version
  return typeof version === 'string' && version.length > 0 && version.length <= 64 ? version : null
}

export function createUpdateService(options: UpdateServiceOptions): UpdateService {
  const { updater, logger, isSessionActive } = options
  const now = options.now ?? Date.now
  const installMode = installModeFor(options.platform ?? process.platform)
  const listeners = new Set<(status: UpdateStatus) => void>()
  let channel = options.channel
  let autoDownload = options.autoDownload
  let current: UpdateStatus = {
    phase: updater === undefined ? 'disabled' : 'idle',
    channel,
    currentVersion: options.currentVersion,
    version: null,
    percent: null,
    installMode,
    blocked: false,
    error: null,
    checkedAt: null,
    releaseUrl: null,
  }
  let disposed = false

  const busy = (): boolean => {
    try {
      return isSessionActive()
    } catch (err) {
      // The machine cannot be read (not started yet): do not install blind.
      logger.warn('Could not read the recording state; install stays blocked', { err })
      return true
    }
  }

  const publish = (patch: Partial<UpdateStatus>): void => {
    if (disposed) return
    const next = { ...current, ...patch, channel }
    current = { ...next, blocked: next.phase === 'disabled' ? false : busy() }
    for (const listener of listeners) listener(current)
  }

  const applyChannel = (): void => {
    if (updater === undefined) return
    updater.allowPrerelease = channel === 'beta'
    // After allowPrerelease, which may turn it on: never go back to an older version.
    updater.allowDowngrade = false
  }

  const startDownload = async (): Promise<void> => {
    if (updater === undefined) return
    publish({ phase: 'downloading', percent: 0, error: null })
    try {
      await updater.downloadUpdate()
    } catch (err) {
      logger.warn('The update download failed', { err })
      publish({ phase: 'error', percent: null, error: errorKindOf(err) })
    }
  }

  if (updater !== undefined) {
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    applyChannel()
    updater.on('checking-for-update', () => {
      publish({ phase: 'checking', error: null })
    })
    updater.on('update-available', (info: unknown) => {
      const version = versionOf(info)
      publish({
        phase: 'available',
        version,
        percent: null,
        checkedAt: now(),
        releaseUrl: version === null ? RELEASES_URL : releaseUrlOf(version),
      })
      if (autoDownload && installMode === 'in-app') void startDownload()
    })
    updater.on('update-not-available', () => {
      publish({ phase: 'not-available', version: null, percent: null, checkedAt: now() })
    })
    updater.on('download-progress', (progress: unknown) => {
      const percent = (progress as { percent?: unknown } | null)?.percent
      if (typeof percent === 'number' && Number.isFinite(percent)) {
        publish({ phase: 'downloading', percent: Math.min(100, Math.max(0, percent)) })
      }
    })
    updater.on('update-downloaded', (event: unknown) => {
      const version = versionOf(event) ?? current.version
      publish({ phase: 'downloaded', version, percent: 100 })
    })
    updater.on('error', (err: unknown) => {
      logger.warn('The updater reported an error', { err })
      publish({ phase: 'error', percent: null, error: errorKindOf(err) })
    })
  }

  return {
    status: () => current,

    async check() {
      if (updater === undefined || disposed) return current
      if (current.phase === 'checking' || current.phase === 'downloading') return current
      if (current.phase === 'downloaded') return current
      try {
        await updater.checkForUpdates()
      } catch (err) {
        logger.warn('The update check failed', { err })
        publish({ phase: 'error', error: errorKindOf(err), checkedAt: now() })
      }
      return current
    },

    async download() {
      if (updater === undefined || disposed || installMode === 'manual') return current
      if (current.phase !== 'available' && current.phase !== 'error') return current
      if (current.version === null) return current
      await startDownload()
      return current
    },

    install() {
      if (updater === undefined || disposed) return { ok: false, reason: 'disabled' }
      if (installMode === 'manual') return { ok: false, reason: 'manual' }
      if (current.phase !== 'downloaded') return { ok: false, reason: 'not-downloaded' }
      // THE GUARD, read now and not from the last status: the machine may have moved since.
      if (busy()) {
        publish({ blocked: true })
        logger.info('Install refused: a recording session is active')
        return { ok: false, reason: 'busy' }
      }
      logger.info('Installing the update and restarting', { version: current.version })
      // Silent on Windows (the NSIS installer of a per-user app needs no question), then start again.
      updater.quitAndInstall(true, true)
      return { ok: true }
    },

    setChannel(next) {
      if (next === channel) return
      channel = next
      applyChannel()
      publish({})
    },

    setAutoDownload(next) {
      autoDownload = next
    },

    refreshGuard() {
      const blocked = current.phase === 'disabled' ? false : busy()
      if (blocked !== current.blocked) publish({ blocked })
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    dispose() {
      disposed = true
      listeners.clear()
      if (updater !== undefined) {
        for (const event of [
          'checking-for-update',
          'update-available',
          'update-not-available',
          'download-progress',
          'update-downloaded',
          'error',
        ]) {
          updater.removeAllListeners(event)
        }
      }
    },
  }
}

// The one service of the running app. Handlers read it on each call, so a test build, where the
// module never creates an updater, answers with a disabled status instead of failing.
let active: UpdateService | undefined

export function setUpdateService(service: UpdateService | undefined): void {
  active = service
}

const noopLogger: Logger = {
  scope: 'updater',
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => noopLogger,
}

let fallback: UpdateService | undefined

/** The active service, or a disabled one when updates are off. Never throws. */
export function getUpdateService(): UpdateService {
  if (active !== undefined) return active
  fallback ??= createUpdateService({
    updater: undefined,
    currentVersion: '0.0.0',
    channel: 'stable',
    autoDownload: false,
    isSessionActive: () => false,
    logger: noopLogger,
  })
  return fallback
}
