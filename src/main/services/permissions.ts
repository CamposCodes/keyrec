import { app, desktopCapturer, shell, systemPreferences, type SystemPreferences } from 'electron'
import { KeyrecError } from '../../shared/errors'
import {
  PERMISSION_KINDS,
  PERMISSION_STATUSES,
  type PermissionAction,
  type PermissionKind,
  type PermissionPlatform,
  type PermissionRequestResult,
  type PermissionsSnapshot,
  type PermissionStatus,
} from '../../shared/ipc/permissions'
import { isWaylandSession } from '../capture/capabilities'
import { createLogger, type Logger } from '../log'

// OS permission service (ARCH-14, absorbs the permissions half of CAP-01). It tells the rest of the
// app what the operating system lets KEYREC record, helps a person fix what it does not, and says
// when the answer changes. The IPC side is src/shared/ipc/permissions.ts (the contract and the
// meaning of every field) and src/main/ipc/handlers/permissions.ts. Callers in main (the recording
// machine, CAP-09) use the service directly:
//
//   const permissions = getPermissionsService()
//   permissions.assertGranted(['screen', 'microphone'])   // throws CAP_E_PERMISSION_SCREEN / _MIC
//   const stop = permissions.subscribe((snapshot) => { ... })
//   permissions.startPolling()                            // 1 s, stops by itself once granted
//
// What each OS answers (checked against the Electron 45.5.0 typings, the Electron documentation of
// `systemPreferences`, and a probe of the real binary on Windows 11; macOS and Linux could not be
// probed on the machine that wrote this):
//
//   macOS    `getMediaAccessStatus('microphone' | 'screen')` reads the two privacy (TCC) grants. The
//            microphone has a system dialog (`askForMediaAccess`) until the person answers it.
//            Screen Recording has none: the first capture attempt makes macOS list the app under
//            Screen Recording, so `request('screen')` makes one (`desktopCapturer.getSources`, no
//            thumbnails) and then opens the pane. Both grants live in System Settings, reached by a
//            deep link (below).
//   Windows  `getMediaAccessStatus` reads the global setting "Let desktop apps access your
//            microphone", and answers `granted` for `screen` (probed: both `granted`, and
//            `askForMediaAccess` is undefined). The microphone page opens by `ms-settings:` link.
//   Linux    `getMediaAccessStatus` is not there (the documentation lists Windows and macOS), so
//            both permissions read `unknown`. A Wayland session says `pipewire-portal` in `notes`.
//            "Wayland session" is the test that the capture probe makes (`isWaylandSession`, in
//            ../capture/capabilities.ts, the one Chromium itself makes before it uses the portal),
//            so the note appears exactly when the portal picker does.
//
// Relaunch. macOS applies a changed grant to a running process only after a restart: DESIGN_SPEC
// 4.9 asks for a "Relaunch KEYREC" action once Screen Recording is granted, and Electron documents
// the same for a microphone that was denied and later switched on in System Settings
// (`askForMediaAccess`). The service therefore remembers whether Screen Recording was ever short of
// granted in this run, or the microphone was denied, and reports `relaunchRequired` once it reads
// `granted`. A new process starts without that memory, which is what makes the flag go away after
// the relaunch. A microphone that was answered Allow in the system dialog needs no relaunch, so
// `not-determined` does not count.
//
// Settings links. `shell.openExternal` is called directly, with the constants below, and not
// through `openExternalSafely` (src/main/security/navigation.ts), which refuses anything but vetted
// https URLs. That is safe here for the reason the header of navigation.ts gives: the URL is
// written by main and is never page input. The renderer can only name a `PermissionKind`, so no
// path through this file lets a page choose what the OS opens. (docs/plan/CHANGE-REQUESTS.md,
// "From ARCH-09".)
//
// Polling. `startPolling` reads the OS every second and pushes a change to the subscribers. It stops
// by itself once nothing is left to grant (every permission `granted`, or `unknown`, which polling
// cannot improve), when `stopPolling` or `dispose` is called, and never runs twice at once. Reading
// is a handful of synchronous OS calls, so a view that forgets to stop it costs next to nothing.
//
// The test override. TEST-02's `permissions` seam calls `setPermissionsOverride` with the parts of
// `PermissionsHost` it wants to replace: `readMediaAccess` for configured statuses (and a status that
// changes after N reads), `platform` to behave as macOS on any OS, and `askForMicrophone`,
// `registerScreenCapture` and `relaunch` so that nothing real happens. The default host reads
// `shell.openExternal` when a link is opened, not when this file loads, so a `shell` seam that
// replaces it on Electron's object sees the links too. Production code must never call the
// override, and nothing may feed it from the environment, a setting or IPC. Install it before the
// `permissions` module's `ready` hook creates the service, so that the first reading is the faked one.

/** How often the poll reads the OS. The design spec asks for one second (DESIGN_SPEC 4.9). */
export const POLL_INTERVAL_MS = 1_000

/**
 * How long `request('screen')` waits for the capture attempt that makes macOS list the app, before it
 * opens System Settings without it. The attempt is a hint and normally returns at once.
 */
export const REGISTER_TIMEOUT_MS = 3_000

const MACOS_MICROPHONE_LINK =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
const MACOS_SCREEN_LINK =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
const WINDOWS_MICROPHONE_LINK = 'ms-settings:privacy-microphone'

type Env = Readonly<Record<string, string | undefined>>
type Readings = Readonly<Record<PermissionKind, PermissionStatus>>

// ---------------------------------------------------------------------------------------------
// Pure rules
// ---------------------------------------------------------------------------------------------

/** macOS and Windows are themselves; anything else behaves like Linux (no permission API). */
export function platformOf(platform: NodeJS.Platform): PermissionPlatform {
  return platform === 'darwin' || platform === 'win32' ? platform : 'linux'
}

function isStatus(value: unknown): value is PermissionStatus {
  return typeof value === 'string' && (PERMISSION_STATUSES as readonly string[]).includes(value)
}

/** What the OS said, in the vocabulary of the contract. Anything unexpected reads `unknown`. */
export function normalizeStatus(raw: unknown): PermissionStatus {
  return isStatus(raw) ? raw : 'unknown'
}

/**
 * The OS settings page of a permission: the constants of this file, chosen by platform and kind.
 * `undefined` where the OS has no such page (Linux, and screen capture on Windows).
 */
export function settingsLink(
  platform: PermissionPlatform,
  kind: PermissionKind,
): string | undefined {
  switch (platform) {
    case 'darwin':
      return kind === 'microphone' ? MACOS_MICROPHONE_LINK : MACOS_SCREEN_LINK
    case 'win32':
      return kind === 'microphone' ? WINDOWS_MICROPHONE_LINK : undefined
    case 'linux':
      return undefined
  }
}

/** What `request` would do for a permission in this state: the contract documents the three. */
export function actionFor(
  platform: PermissionPlatform,
  kind: PermissionKind,
  status: PermissionStatus,
): PermissionAction {
  if (status === 'granted') return 'none'
  switch (platform) {
    case 'darwin':
      // The microphone has a system dialog until it is answered. Screen Recording never has one.
      return kind === 'microphone' && status === 'not-determined' ? 'prompt' : 'settings'
    case 'win32':
      // Only the microphone has a privacy page that a desktop app can be sent to.
      return kind === 'microphone' ? 'settings' : 'none'
    case 'linux':
      return 'none'
  }
}

// Whether this reading proves that macOS will want a relaunch once the permission is granted. Screen
// Recording: any reading short of granted, because enabling it in System Settings always asks for
// one. Microphone: only a denial. A microphone that was answered Allow in the system dialog (from
// `not-determined`) works at once, while Electron documents that one denied earlier and switched on
// in System Settings needs a restart.
function blockedUntilRelaunch(kind: PermissionKind, status: PermissionStatus): boolean {
  if (kind === 'screen') return status !== 'granted' && status !== 'unknown'
  return status === 'denied' || status === 'restricted'
}

export interface SnapshotInput {
  readonly platform: PermissionPlatform
  readonly env: Env
  /** What the OS says right now. */
  readonly current: Readings
  /** Per permission, whether a reading in this run was `blockedUntilRelaunch`. */
  readonly latch: Readonly<Record<PermissionKind, boolean>>
}

/** The contract's snapshot, from what the OS said and what this run has seen. */
export function buildSnapshot({
  platform,
  env,
  current,
  latch,
}: SnapshotInput): PermissionsSnapshot {
  const entry = (kind: PermissionKind): PermissionsSnapshot['microphone'] => ({
    status: current[kind],
    action: actionFor(platform, kind, current[kind]),
  })
  return {
    platform,
    microphone: entry('microphone'),
    screen: entry('screen'),
    relaunchRequired:
      platform === 'darwin' &&
      PERMISSION_KINDS.some((kind) => latch[kind] && current[kind] === 'granted'),
    notes: platform === 'linux' && isWaylandSession(env) ? ['pipewire-portal'] : [],
  }
}

/**
 * Whether polling has nothing left to improve: every permission is granted, or `unknown` (Linux,
 * where no reading will ever say more). A denied, restricted or undecided one keeps the poll going.
 */
export function isSettled(snapshot: PermissionsSnapshot): boolean {
  return PERMISSION_KINDS.every(
    (kind) => snapshot[kind].status === 'granted' || snapshot[kind].status === 'unknown',
  )
}

// ---------------------------------------------------------------------------------------------
// What the service needs from the machine
// ---------------------------------------------------------------------------------------------

/**
 * Everything the service touches outside itself, so that a unit test passes plain functions and
 * TEST-02's seam replaces the parts it fakes (see the note at the top of this file).
 */
export interface PermissionsHost {
  /** `process.platform`. */
  readonly platform: NodeJS.Platform
  /** The environment, for the Wayland check. */
  readonly env: Env
  /**
   * The OS's answer for one permission, as Electron words it, or `undefined` when the OS has no way
   * to ask (Linux). The service normalizes it, so a surprise reads `unknown`.
   */
  readMediaAccess(kind: PermissionKind): unknown
  /** macOS: shows the system's microphone dialog and resolves with the answer. */
  askForMicrophone(): Promise<boolean>
  /** macOS: attempts a screen capture, which makes the system list the app under Screen Recording. */
  registerScreenCapture(): Promise<void>
  /** Hands a link to the OS. Only ever called with the constants of this file. */
  openExternal(url: string): Promise<void>
  /** Relaunches the app through the normal quit path. */
  relaunch(): void
}

// The typings declare `getMediaAccessStatus` on every platform, the documentation lists Windows and
// macOS. The narrower type makes the check for its absence (Linux) meaningful to the compiler.
type MediaAccessReader = Partial<Pick<SystemPreferences, 'getMediaAccessStatus'>>

function readElectronMediaAccess(kind: PermissionKind): unknown {
  const preferences: MediaAccessReader = systemPreferences
  if (typeof preferences.getMediaAccessStatus !== 'function') return undefined
  // Electron's media types for these two are spelled the same.
  return preferences.getMediaAccessStatus(kind)
}

// Every Electron export is read when a function runs, never when this module loads, so that the
// module can be imported (and its handler file loaded) under a mock that lacks some of them.
function electronHost(): PermissionsHost {
  return {
    platform: process.platform,
    env: process.env,
    readMediaAccess: readElectronMediaAccess,
    askForMicrophone: () => systemPreferences.askForMediaAccess('microphone'),
    registerScreenCapture: async () => {
      // No thumbnails (a size of 0 skips them): the call only has to reach the capture backend.
      await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 0, height: 0 },
      })
    },
    openExternal: (url) => shell.openExternal(url),
    relaunch: () => {
      app.relaunch()
      app.quit()
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------------------------

export type PermissionsListener = (snapshot: PermissionsSnapshot) => void

export class PermissionsService {
  private readonly hostOf: () => PermissionsHost
  private readonly log: Logger
  private readonly listeners = new Set<PermissionsListener>()
  private readonly latch: Record<PermissionKind, boolean> = { microphone: false, screen: false }
  private readonly readFailed = new Set<PermissionKind>()
  // The last snapshot as JSON, to tell a change from a repeat without keeping an object a caller
  // could modify.
  private lastKey: string | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private relaunching = false
  private disposed = false

  /**
   * Reads the OS once, which is also what starts the memory of what this run has seen (see
   * `relaunchRequired`): create the service at startup, as src/main/modules/permissions.ts does.
   */
  constructor(hostOf: () => PermissionsHost, log: Logger = createLogger('permissions')) {
    this.hostOf = hostOf
    this.log = log
    const first = this.refresh()
    this.log.info('Permission status at startup', {
      platform: first.platform,
      microphone: first.microphone.status,
      screen: first.screen.status,
    })
  }

  /** What the OS says now. Pushes `subscribe` listeners if it differs from the last reading. */
  status(): PermissionsSnapshot {
    return this.refresh()
  }

  /**
   * Throws `CAP_E_PERMISSION_SCREEN` or `CAP_E_PERMISSION_MIC` (screen first) when a permission in
   * `kinds` is denied, restricted or never answered. `granted` and `unknown` pass: Linux cannot say,
   * and the stream fails by itself if it must. A caller that wants the system's microphone dialog
   * first calls `request('microphone')` and then this. Returns the snapshot it checked.
   */
  assertGranted(kinds: readonly PermissionKind[]): PermissionsSnapshot {
    const snapshot = this.refresh()
    for (const kind of ['screen', 'microphone'] as const) {
      const { status } = snapshot[kind]
      if (!kinds.includes(kind) || status === 'granted' || status === 'unknown') continue
      throw new KeyrecError(
        kind === 'screen' ? 'CAP_E_PERMISSION_SCREEN' : 'CAP_E_PERMISSION_MIC',
        undefined,
        { details: { kind, status, platform: snapshot.platform } },
      )
    }
    return snapshot
  }

  /**
   * The ALLOW button. Does what the permission's `action` says: shows the system dialog (macOS
   * microphone, not yet answered), opens the settings page (after making macOS list the app, for
   * Screen Recording), or nothing. It never throws for a failure of the OS: the outcome says so.
   */
  async request(kind: PermissionKind): Promise<PermissionRequestResult> {
    const host = this.hostOf()
    const before = this.refresh()
    const { action, status } = before[kind]

    if (action === 'none') {
      return { outcome: status === 'granted' ? 'granted' : 'unavailable', snapshot: before }
    }

    if (action === 'prompt') {
      const answered = await this.ask(host)
      const snapshot = this.refresh()
      const granted = answered || snapshot[kind].status === 'granted'
      return { outcome: granted ? 'granted' : 'denied', snapshot }
    }

    if (kind === 'screen' && platformOf(host.platform) === 'darwin') await this.register(host)
    const opened = await this.openSettings(kind)
    const snapshot = this.refresh()
    if (snapshot[kind].status === 'granted') return { outcome: 'granted', snapshot }
    return { outcome: opened ? 'settings-opened' : 'unavailable', snapshot }
  }

  /**
   * Opens the OS settings page of a permission. Resolves with whether it did: false where the OS has
   * no such page, or when it refused. Never rejects.
   */
  async openSettings(kind: PermissionKind): Promise<boolean> {
    const host = this.hostOf()
    const platform = platformOf(host.platform)
    const url = settingsLink(platform, kind)
    if (url === undefined) return false
    try {
      await host.openExternal(url)
      return true
    } catch (err) {
      this.log.warn('The system could not open a privacy settings page', { platform, kind, err })
      return false
    }
  }

  /**
   * Starts reading the OS every `POLL_INTERVAL_MS` and answers with the state now. Changes go to the
   * `subscribe` listeners. A second call while it runs, and a call when nothing is left to grant,
   * start nothing.
   */
  startPolling(): PermissionsSnapshot {
    const snapshot = this.refresh()
    if (this.timer === undefined && !this.disposed && !isSettled(snapshot)) {
      this.timer = setInterval(() => {
        this.tick()
      }, POLL_INTERVAL_MS)
    }
    return snapshot
  }

  stopPolling(): void {
    if (this.timer === undefined) return
    clearInterval(this.timer)
    this.timer = undefined
  }

  get polling(): boolean {
    return this.timer !== undefined
  }

  /** Calls `listener` whenever a status, an action or `relaunchRequired` changes. Returns the unsubscribe. */
  subscribe(listener: PermissionsListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Relaunches the app through the normal quit path, so that the modules' `dispose` hooks run. Only
   * the first call does anything: `app.relaunch` called twice would start two instances.
   */
  relaunch(): void {
    if (this.relaunching) return
    this.relaunching = true
    this.stopPolling()
    try {
      this.hostOf().relaunch()
    } catch (err) {
      this.relaunching = false
      throw err
    }
  }

  /** Stops the poll and forgets the listeners. The service can still be asked, but never polls again. */
  dispose(): void {
    this.disposed = true
    this.stopPolling()
    this.listeners.clear()
  }

  // -- internals ---------------------------------------------------------------------------------

  private refresh(): PermissionsSnapshot {
    const host = this.hostOf()
    const current: Readings = {
      microphone: this.readOne(host, 'microphone'),
      screen: this.readOne(host, 'screen'),
    }
    for (const kind of PERMISSION_KINDS) {
      if (blockedUntilRelaunch(kind, current[kind])) this.latch[kind] = true
    }
    const snapshot = buildSnapshot({
      platform: platformOf(host.platform),
      env: host.env,
      current,
      latch: this.latch,
    })
    const key = JSON.stringify(snapshot)
    if (key !== this.lastKey) {
      const isFirst = this.lastKey === undefined
      this.lastKey = key
      if (!isFirst) {
        this.log.info('Permission status changed', {
          microphone: snapshot.microphone.status,
          screen: snapshot.screen.status,
          relaunchRequired: snapshot.relaunchRequired,
        })
        this.notify(snapshot)
      }
    }
    return snapshot
  }

  private readOne(host: PermissionsHost, kind: PermissionKind): PermissionStatus {
    try {
      const status = normalizeStatus(host.readMediaAccess(kind))
      this.readFailed.delete(kind)
      return status
    } catch (err) {
      // Once per failure streak: the poll would otherwise repeat it every second.
      if (!this.readFailed.has(kind)) {
        this.readFailed.add(kind)
        this.log.warn('Could not read a permission status from the OS', { kind, err })
      }
      return 'unknown'
    }
  }

  private notify(snapshot: PermissionsSnapshot): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot)
      } catch (err) {
        this.log.error('A permissions listener threw', { err })
      }
    }
  }

  private tick(): void {
    try {
      if (isSettled(this.refresh())) this.stopPolling()
    } catch (err) {
      this.log.error('A permission poll failed', { err })
    }
  }

  private async ask(host: PermissionsHost): Promise<boolean> {
    try {
      return await host.askForMicrophone()
    } catch (err) {
      this.log.warn('The system microphone dialog failed', { err })
      return false
    }
  }

  private async register(host: PermissionsHost): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      // The attempt only has to reach the capture backend, so a stall must not hold back the
      // settings page: the race gives up after `REGISTER_TIMEOUT_MS` and the attempt carries on.
      const winner = await Promise.race([
        host.registerScreenCapture().then(() => 'done' as const),
        new Promise<'slow'>((resolve) => {
          timer = setTimeout(() => {
            resolve('slow')
          }, REGISTER_TIMEOUT_MS)
        }),
      ])
      if (winner === 'slow') {
        this.log.warn(
          'The screen capture attempt for macOS is slow, opening System Settings without it',
        )
      }
    } catch (err) {
      // Only a hint to macOS to list the app. The settings page opens either way.
      this.log.warn('Could not make a screen capture attempt for macOS to list the app', { err })
    } finally {
      clearTimeout(timer)
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------------------------

export interface PermissionsServiceOptions {
  /** Parts of the host to replace. Default: Electron and `process`. */
  readonly host?: Partial<PermissionsHost>
  /** Default: the app logger, scope `permissions`. */
  readonly logger?: Logger
}

/** A service of its own, for tests and for code that must not share the app's one. */
export function createPermissionsService(
  options: PermissionsServiceOptions = {},
): PermissionsService {
  const { host, logger } = options
  return new PermissionsService(() => ({ ...electronHost(), ...host }), logger)
}

let override: Partial<PermissionsHost> | undefined
let instance: PermissionsService | undefined

/**
 * The test override described at the top of this file. Takes effect for the app's service at its
 * next read, whether the service exists yet or not; `undefined` removes it.
 */
export function setPermissionsOverride(next: Partial<PermissionsHost> | undefined): void {
  override = next
}

/** The app's service, created on first use. src/main/modules/permissions.ts creates it at startup. */
export function getPermissionsService(): PermissionsService {
  instance ??= new PermissionsService(() => ({ ...electronHost(), ...override }))
  return instance
}

/** Stops the app's service, and starts afresh at the next `getPermissionsService`. */
export function disposePermissionsService(): void {
  instance?.dispose()
  instance = undefined
}
