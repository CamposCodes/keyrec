import {
  app,
  desktopCapturer,
  dialog,
  globalShortcut,
  nativeImage,
  session,
  shell,
  Tray,
  type Session,
} from 'electron'
import fs from 'node:fs'
import { dirname, join } from 'node:path'
import timers from 'node:timers'
import { getCaptureCapabilities, setCaptureCapabilitiesOverride } from '../capture/capabilities'
import { setCaptureFaults, type CaptureFaults } from '../capture/test-faults'
import { getLibrary } from '../services/library'
import { installLibrarySeam, type LibraryLike } from './seams/library'
import { setFirstModelOverride } from '../services/firstRun'
import { setSystemLanguagesOverride } from '../services/systemLanguages'
import { setPermissionsOverride } from '../services/permissions'
import { setWhisperBinaryOverride } from '../transcription/binary'
import { publishBridge } from './bridge'
import { parseTestConfig, TestConfigError, type ResolvedTestConfig } from './config'
import type { TestRun } from './early'
import { CallLog } from './log'
import { TEST_SEAM_MARKER } from './marker'
import { Patches } from './patch'
import {
  FFMPEG_SETTER_NAME,
  installBinariesSeam,
  normalizeChoice,
  type Applier,
  type BinariesDeps,
  type FfmpegApplier,
} from './seams/binaries'
import { installCapabilitiesSeam, type CapabilitiesOverride } from './seams/capabilities'
import { installClockSeam, type TimerHost } from './seams/clock'
import { installDialogsSeam, type DialogLike } from './seams/dialogs'
import {
  FaultRegistry,
  createFaultsHandle,
  installStatfsFault,
  type StatfsHost,
} from './seams/faults'
import { installHotkeysSeam, type GlobalShortcutLike } from './seams/hotkeys'
import {
  installNetworkSeam,
  modelRedirects,
  type FetchLike,
  type ProtocolLike,
} from './seams/network'
import {
  defaultPermissionStatus,
  installPermissionsSeam,
  type PermissionsOverride,
} from './seams/permissions'
import { installShellSeam, type ShellLike } from './seams/shell'
import {
  installSourcesSeam,
  type DesktopCapturerLike,
  type NativeImageFactory,
  type SessionLike,
} from './seams/sources'
import { installTraySeam, type TrayLike } from './seams/tray'
import type { KeyrecTestBridge } from './types'

// The installation of the seams (docs/plan/05-test-strategy.md, section 5.2). It runs in the `ready`
// phase of src/main/modules/testing.ts, which gives it the lowest `order` of all modules: every
// seam is in place before any other module's `ready` hook, so that a service that reads the OS or
// resolves a binary at start-up already meets the fake.
//
// This file is loaded with `import()`, only in a test build, and nothing outside src/main/testing
// imports it. It is the one place that knows both the seams and the real Electron objects they
// replace: each seam in ./seams takes what it replaces as a parameter, so that a unit test passes
// plain objects.
//
// Which seams. All of them, with their defaults, unless the config says `false` for one: a test run
// that did not think of the dialogs must still never open one. `faults` is always there, because a
// fault can be added while the app runs; `clock` only when the config has a `clock` section.

export interface InstallDeps {
  readonly run: TestRun
  readonly electron: {
    readonly dialog: DialogLike
    readonly shell: ShellLike
    readonly desktopCapturer: DesktopCapturerLike
    readonly nativeImage: NativeImageFactory
    readonly globalShortcut: GlobalShortcutLike
    readonly trayPrototype: TrayLike
    /** The prototype of `Session`, where `setDisplayMediaRequestHandler` lives. */
    readonly sessionPrototype: SessionLike
    readonly defaultProtocol: ProtocolLike
    readonly onSessionCreated: (listener: (protocol: ProtocolLike) => void) => () => void
  }
  readonly setWhisperOverride: Applier
  readonly setPermissionsOverride: (override: PermissionsOverride | undefined) => void
  /** `setFirstModelOverride` of src/main/services/firstRun.ts. Optional for a unit test. */
  readonly setFirstModelOverride?: (value: boolean | undefined) => void
  /** `setSystemLanguagesOverride` of src/main/services/systemLanguages.ts. Optional for a unit test. */
  readonly setSystemLanguagesOverride?: (languages: readonly string[] | undefined) => void
  /** `setCaptureCapabilitiesOverride` and `getCaptureCapabilities` of src/main/capture/capabilities.ts (CAP-01). */
  readonly setCapabilitiesOverride: (override: CapabilitiesOverride | undefined) => void
  readonly getCapabilities: () => unknown
  /**
   * `setCaptureFaults` of src/main/capture/test-faults.ts: the capture reads `stopTimeout`,
   * `trackEnded@ms` and `enospc@chunk:N` from the registry. Optional for a unit test.
   */
  readonly setCaptureFaults?: (faults: CaptureFaults | undefined) => void
  /** `getLibrary` of src/main/services/library, for the `library` seam. Optional for a unit test. */
  readonly getLibrary?: () => LibraryLike | undefined
  /** `src/main/ffmpeg/locate.ts`, if CAP-02 has written it: the module's exports, by name. */
  readonly ffmpegModule?: Readonly<Record<string, unknown>> | undefined
  readonly statfsHost: StatfsHost
  readonly timerHosts: readonly TimerHost[]
  readonly fetchHost: { fetch: FetchLike }
  readonly execPath: string
  readonly platform: NodeJS.Platform
  /** The bridge goes here when `publish` is given, `globalThis` otherwise. */
  readonly publish?: (bridge: KeyrecTestBridge) => () => void
  readonly warn?: (message: string) => void
}

export interface TestSession {
  readonly bridge: KeyrecTestBridge
  readonly config: ResolvedTestConfig
  /** Puts every function back and removes the bridge. */
  dispose(): void
}

type Platform = 'darwin' | 'win32' | 'linux'

function permissionPlatform(platform: NodeJS.Platform): Platform {
  return platform === 'darwin' || platform === 'win32' ? platform : 'linux'
}

export function installTestSeams(deps: InstallDeps): TestSession {
  const { run } = deps
  const config = parseTestConfig(run.raw, run.configFile)
  const warn =
    deps.warn ??
    ((message: string): void => {
      console.warn(message)
    })
  const log = new CallLog()
  const cleanups: (() => void)[] = []
  // The registry of faults is always there, and so is the statfs fault, which needs no help from
  // anyone. Built first, because the bridge holds it and the ffmpeg stub reads it.
  const faults = new FaultRegistry(config.faults ?? [])
  const bridge: { -readonly [K in keyof KeyrecTestBridge]: KeyrecTestBridge[K] } = {
    seam: TEST_SEAM_MARKER,
    version: 1,
    userDataDir: run.userDataDir,
    config,
    events: (filter) => log.list(filter),
    clearEvents: () => {
      log.clear()
    },
    faults: createFaultsHandle(faults, log),
  }

  try {
    if (deps.setCaptureFaults !== undefined) {
      const setFaults = deps.setCaptureFaults
      setFaults(faults)
      cleanups.push(() => {
        setFaults(undefined)
      })
    }

    if (deps.getLibrary !== undefined) {
      bridge.library = installLibrarySeam({ getLibrary: deps.getLibrary, log }).handle
    }

    const statfsPatches = new Patches()
    installStatfsFault(deps.statfsHost, faults, statfsPatches, log)
    cleanups.push(() => {
      statfsPatches.restoreAll()
    })

    if (config.clock !== undefined && config.clock !== false) {
      const clock = installClockSeam(deps.timerHosts, config.clock.speed ?? 1, log)
      bridge.clock = clock.handle
      cleanups.push(() => {
        clock.dispose()
      })
    }

    if (config.binaries !== false) {
      const options = config.binaries ?? {}
      const ffmpeg = normalizeChoice(options.ffmpeg)
      const binariesDeps: BinariesDeps = {
        execPath: deps.execPath,
        whisperApplier: deps.setWhisperOverride,
        ffmpegApplier: ffmpegApplier(deps.ffmpegModule, warn),
        faults,
        log,
      }
      const binaries = installBinariesSeam(
        {
          whisper: normalizeChoice(options.whisper),
          ffmpeg,
          // The stubs share their modes: the ffprobe stub takes `fail:<ffmpeg job>` as `ok`.
          ffprobe: options.ffprobe === undefined ? ffmpeg : normalizeChoice(options.ffprobe),
          stubsDir: options.stubsDir ?? join(run.appPath, 'tests', 'fixtures', 'bin'),
          callsFile: options.callsFile ?? join(run.userDataDir, 'stub-calls.jsonl'),
        },
        binariesDeps,
      )
      fs.mkdirSync(dirname(binaries.handle.callsFile), { recursive: true })
      fs.writeFileSync(binaries.handle.callsFile, '', { flag: 'a' })
      bridge.binaries = binaries.handle
      cleanups.push(() => {
        binaries.dispose()
      })
      if (binaries.handle.status().ffmpeg === 'pending') {
        warn(
          `${TEST_SEAM_MARKER}: the ffmpeg and ffprobe stubs are not used yet: src/main/ffmpeg/locate.ts must export ${FFMPEG_SETTER_NAME}`,
        )
      }
    }

    // The first-run model screen: skipped unless the test asks for it (`firstRun: { model: 'ask' }`).
    if (config.firstRun !== false && deps.setFirstModelOverride !== undefined) {
      const setFirstModel = deps.setFirstModelOverride
      setFirstModel((config.firstRun?.model ?? 'skip') === 'ask')
      cleanups.push(() => {
        setFirstModel(undefined)
      })
    }

    // The OS language list of main, for the `system` app language.
    if (config.systemLanguages !== undefined && deps.setSystemLanguagesOverride !== undefined) {
      const setLanguages = deps.setSystemLanguagesOverride
      setLanguages(config.systemLanguages)
      cleanups.push(() => {
        setLanguages(undefined)
      })
    }

    if (config.permissions !== false) {
      const options = config.permissions ?? {}
      if (options.mic !== undefined && options.microphone !== undefined) {
        throw new TestConfigError('permissions: give mic or microphone, not both')
      }
      // The permissions that can be missing are macOS's: with a `permissions` section the service
      // behaves as macOS on every OS, so that one scenario reads the same on all three runners.
      const platform: Platform =
        options.platform ??
        (config.permissions === undefined ? permissionPlatform(deps.platform) : 'darwin')
      const fallback = defaultPermissionStatus(platform)
      const permissions = installPermissionsSeam(
        {
          platform,
          screen: options.screen ?? fallback,
          microphone: options.mic ?? options.microphone ?? fallback,
          microphonePrompt: options.microphonePrompt ?? 'allow',
        },
        { setOverride: deps.setPermissionsOverride, log },
      )
      bridge.permissions = permissions.handle
      cleanups.push(() => {
        permissions.dispose()
      })
    }

    if (config.sources !== false) {
      const options = config.sources ?? {}
      const sources = installSourcesSeam(
        { screens: options.screens ?? 2, windows: options.windows ?? 3 },
        {
          desktopCapturer: deps.electron.desktopCapturer,
          nativeImage: deps.electron.nativeImage,
          session: deps.electron.sessionPrototype,
          log,
        },
      )
      bridge.sources = sources.handle
      cleanups.push(() => {
        sources.dispose()
      })
    }

    // Off unless the config has the section: the probe only reads.
    if (config.capabilities !== undefined && config.capabilities !== false) {
      const capabilities = installCapabilitiesSeam(config.capabilities, {
        setOverride: deps.setCapabilitiesOverride,
        getCapabilities: deps.getCapabilities,
        log,
      })
      bridge.capabilities = capabilities.handle
      cleanups.push(() => {
        capabilities.dispose()
      })
    }

    if (config.dialogs !== false) {
      const options = config.dialogs ?? {}
      const dialogs = installDialogsSeam(
        deps.electron.dialog,
        {
          dir: options.dir ?? join(run.userDataDir, 'test-dialogs'),
          save: { cancel: options.save?.cancel ?? false },
          open: { cancel: options.open?.cancel ?? false, paths: options.open?.paths },
          message: {
            response: options.message?.response ?? 0,
            checkboxChecked: options.message?.checkboxChecked ?? false,
          },
        },
        log,
      )
      bridge.dialogs = dialogs.handle
      cleanups.push(() => {
        dialogs.dispose()
      })
    }

    if (config.shell !== false) {
      const shellSeam = installShellSeam(deps.electron.shell, log)
      bridge.shell = shellSeam.handle
      cleanups.push(() => {
        shellSeam.dispose()
      })
    }

    if (config.hotkeys !== false) {
      const hotkeys = installHotkeysSeam(
        deps.electron.globalShortcut,
        { conflicts: config.hotkeys?.conflicts ?? [] },
        { platform: deps.platform, log },
      )
      bridge.hotkeys = hotkeys.handle
      cleanups.push(() => {
        hotkeys.dispose()
      })
    }

    if (config.tray !== false) {
      const tray = installTraySeam(deps.electron.trayPrototype, log)
      bridge.tray = tray.handle
      cleanups.push(() => {
        tray.dispose()
      })
    }

    if (config.network !== false) {
      const options = config.network ?? {}
      const network = installNetworkSeam(
        {
          redirects: {
            ...(options.modelBaseUrl === undefined ? {} : modelRedirects(options.modelBaseUrl)),
            ...options.redirects,
          },
          allow: options.allow ?? [],
        },
        {
          protocol: deps.electron.defaultProtocol,
          onSessionCreated: deps.electron.onSessionCreated,
          fetchHost: deps.fetchHost,
          log,
        },
      )
      bridge.network = network.handle
      cleanups.push(() => {
        network.dispose()
      })
    }

    const unpublish = (deps.publish ?? publishBridge)(bridge)
    cleanups.push(unpublish)
  } catch (error) {
    // A seam that failed to start must not leave the others half installed.
    for (const cleanup of cleanups.reverse()) cleanup()
    throw error
  }

  return {
    bridge,
    config,
    dispose() {
      for (const cleanup of cleanups.splice(0).reverse()) cleanup()
    },
  }
}

/**
 * The setter that src/main/ffmpeg/locate.ts (CAP-02) exports for the stubs of ffmpeg and ffprobe,
 * found by name. Without the module, or without the export, ffmpeg and ffprobe stay `pending` and the
 * seam says so (see the warning in `installTestSeams`).
 */
export function ffmpegApplier(
  module: Readonly<Record<string, unknown>> | undefined,
  warn: (message: string) => void,
): FfmpegApplier | undefined {
  if (module === undefined) return undefined
  const setter = module[FFMPEG_SETTER_NAME]
  if (typeof setter !== 'function') {
    warn(`${TEST_SEAM_MARKER}: src/main/ffmpeg/locate.ts exports no ${FFMPEG_SETTER_NAME}`)
    return undefined
  }
  return setter as FfmpegApplier
}

// `import.meta.glob` is how the seams reach a file by its path without importing it by name. It
// finds src/main/ffmpeg/locate.ts (CAP-02), and finds nothing, without an error, where a checkout has
// no such file.
const ffmpegLocators = import.meta.glob<Record<string, unknown>>('../ffmpeg/locate.ts')

/** The seams, installed on the real Electron. Called from src/main/modules/testing.ts. */
export async function installOnElectron(run: TestRun): Promise<TestSession> {
  const locate = Object.values(ffmpegLocators)[0]
  const sessionPrototype = Object.getPrototypeOf(session.defaultSession) as SessionLike
  return installTestSeams({
    run,
    electron: {
      dialog,
      shell,
      desktopCapturer,
      nativeImage,
      globalShortcut,
      trayPrototype: Tray.prototype,
      sessionPrototype,
      defaultProtocol: session.defaultSession.protocol,
      onSessionCreated: (listener) => {
        const onCreated = (created: Session): void => {
          listener(created.protocol)
        }
        app.on('session-created', onCreated)
        return () => {
          app.off('session-created', onCreated)
        }
      },
    },
    setWhisperOverride: setWhisperBinaryOverride,
    setPermissionsOverride,
    setFirstModelOverride,
    setSystemLanguagesOverride,
    setCapabilitiesOverride: setCaptureCapabilitiesOverride,
    getCapabilities: getCaptureCapabilities,
    setCaptureFaults,
    getLibrary,
    ffmpegModule: locate === undefined ? undefined : await locate(),
    statfsHost: fs,
    timerHosts: [globalThis, timers],
    fetchHost: globalThis,
    execPath: process.execPath,
    platform: process.platform,
  })
}
