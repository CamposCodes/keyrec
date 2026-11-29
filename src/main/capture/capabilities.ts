import { app } from 'electron'
import type {
  CaptureCapabilities,
  CapturePlatform,
  DisplayServer,
  SystemAudioCapability,
} from '../../shared/ipc/capture-caps'
import { createLogger, type LogFields } from '../log'

// Capture capability probe (CAP-01). It says what this machine can capture: whether system audio is
// possible and through what, whether macOS offers its own picker, and whether a Linux session is
// Wayland. The IPC side is src/shared/ipc/capture-caps.ts (the contract, and the meaning of every
// field) and src/main/ipc/handlers/capture-caps.ts. Callers in main (the display-media handler, the
// region overlay, the recording machine) use it directly:
//
//   const caps = getCaptureCapabilities()
//   callback({ video, ...(caps.systemAudio.available ? { audio: 'loopback' } : {}) })
//
// The probe is a pure function of four facts (`ProbeEnvironment`), so every branch is unit-tested
// with made-up inputs. It asks the OS nothing that can change or fail, so there is no cache to keep
// across runs: `getCaptureCapabilities` remembers the first answer for the life of the process.
// (docs/plan/02 section 8 asks for a probe "cached per OS version", which only a probe that tries a
// capture would need.) Permissions are not here: they are ARCH-14's, in src/main/services/.
//
// What each answer rests on. It was checked against the Electron 45 documentation (desktop-capturer,
// session and breaking-changes, 45-x-y branch), the Chromium 156 sources (branch 8078, the one in
// Electron 45.5.0) and, for the Electron calls this file makes, a probe of the real 45.5.0 binary on
// Windows 11. macOS and Linux could not be probed on the machine that wrote this: their rows rest on
// the documentation and the sources, and the manual cells of CAP-14 are what confirms them.
//
//   Windows  `audio: 'loopback'` is WASAPI loopback. It needs no permission and no version check:
//            Electron 45 runs on Windows 10 and later only.
//   macOS    Electron 45 itself needs macOS 13 (breaking changes, 44.0), so `os-too-old` is a guard
//            and not a case a shipped build meets. Chromium's AudioManagerMac opens a loopback stream
//            with the CoreAudio Tap where the OS has it, which is 14.2 and later (Electron 39
//            switched to it, and Electron 45 removed the flag that opted out, so there is no fallback
//            on these versions), and with ScreenCaptureKit otherwise, 13.0 to 14.1. They ask for
//            different permissions: "System Audio Recording" (`NSAudioCaptureUsageDescription`,
//            which electron-builder.yml has) for the tap, Screen Recording for ScreenCaptureKit.
//            `useSystemPicker` is "available for MacOS 15+ only" (session documentation).
//   Linux    The plan's fallback, an audio input called "Monitor of <sink>", cannot work: Chromium's
//            PulseAudio input list leaves monitor sources out ("Exclude output monitor (i.e.
//            loopback) devices", audio_manager_pulse.cc) and an input that is a monitor is refused.
//            Chromium does implement a PulseAudio loopback behind `audio: 'loopback'`
//            (`PulseLoopbackManager`), but only under the feature PulseaudioLoopbackForScreenShare,
//            `FEATURE_DISABLED_BY_DEFAULT` in media_switches.cc. So Linux reports system audio only
//            when that feature is on in this process's command line (`--enable-features`, or
//            `app.commandLine.appendSwitch` before `ready`, as the Electron documentation describes)
//            and not named in `--disable-features`. Nothing in the app turns it on yet, which is a
//            decision for whoever owns the display-media handler. They must merge with the list that
//            is there: a second `appendSwitch('enable-features', ...)` replaces the first value
//            (seen on the real binary). That it then works on a machine with PulseAudio or
//            pipewire-pulse has not been seen.
//   Wayland  Chromium sends capture to the xdg-desktop-portal when WebRTC's
//            `DesktopCapturer::IsRunningUnderWayland()` is true: `XDG_SESSION_TYPE` begins with
//            "wayland" and `WAYLAND_DISPLAY` is set, to anything. `detectDisplayServer` makes the same
//            test, on purpose: a probe that disagrees with Chromium would promise a picker that never
//            appears. Electron 38 and later also runs as a native Wayland app in such a session
//            (`--ozone-platform=auto`), which does not change the answer.
//
// The test override. TEST-02's seam calls `setCaptureCapabilitiesOverride` with the parts of
// `ProbeEnvironment` it wants to replace (the platform, the OS version, the environment, Chromium's
// command line), so that any OS and session can be faked and the real rules still run. It forgets
// the remembered answer. Production code must never call it, and nothing may feed it from the
// environment, a setting or IPC.

const log = createLogger('capture.capabilities')

/** Everything the probe reads, so that a unit test passes plain values. */
export interface ProbeEnvironment {
  /** `process.platform`. */
  readonly platform: string
  /**
   * `process.getSystemVersion()`: `10.0.26200` on Windows 11, `14.2.1` on macOS, the kernel release
   * on Linux. `undefined` when it cannot be read, which only happens outside Electron. Only macOS
   * reads it.
   */
  readonly systemVersion: string | undefined
  /** `process.env`, for the session type and the display sockets. Only Linux reads it. */
  readonly env: Readonly<Record<string, string | undefined>>
  /**
   * `app.commandLine.getSwitchValue`: a switch of Chromium's command line, `''` when it is absent.
   * Only Linux reads it, so the other platforms never touch `app.commandLine`.
   */
  readonly commandLineSwitch: (name: string) => string
}

// ---------------------------------------------------------------------------------------------
// Pure rules
// ---------------------------------------------------------------------------------------------

/** macOS and Windows are themselves; anything else behaves like Linux. The rule of ARCH-14's service. */
export function platformOf(platform: string): CapturePlatform {
  return platform === 'darwin' || platform === 'win32' ? platform : 'linux'
}

export type Version = readonly [major: number, minor: number]

const VERSION = /^(\d+)(?:\.(\d+))?/

/** `14.2.1` is `[14, 2]` and `15` is `[15, 0]`. `undefined` for anything that does not start with a number. */
export function parseVersion(text: string | undefined): Version | undefined {
  const match = VERSION.exec(text?.trim() ?? '')
  const major = match?.[1]
  if (major === undefined) return undefined
  return [Number(major), Number(match?.[2] ?? 0)]
}

function isAtLeast(version: Version, minimum: Version): boolean {
  return version[0] !== minimum[0] ? version[0] > minimum[0] : version[1] >= minimum[1]
}

/** `[13, 0]` is `13` and `[14, 2]` is `14.2`: a version as a person reads it. */
export function formatVersion([major, minor]: Version): string {
  return minor === 0 ? String(major) : `${major}.${minor}`
}

// The macOS versions that change the answer.
const MACOS_SYSTEM_AUDIO_MIN: Version = [13, 0] // ScreenCaptureKit audio
const MACOS_CORE_AUDIO_TAP_MIN: Version = [14, 2] // AudioHardwareCreateProcessTap
const MACOS_SYSTEM_PICKER_MIN: Version = [15, 0] // useSystemPicker

/** The Chromium feature that switches on `audio: 'loopback'` through PulseAudio. Off by default. */
export const LINUX_LOOPBACK_FEATURE = 'PulseaudioLoopbackForScreenShare'

/** Freezes one level of a result, so that the answer that everyone shares cannot be edited. */
function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value)
}

/**
 * The feature names in a `--enable-features` or `--disable-features` value. An entry is `Name`,
 * `Name:param/value` or `Name<Trial`, and all three name the feature `Name`.
 */
function featureNames(list: string): ReadonlySet<string> {
  const names = new Set<string>()
  for (const entry of list.split(',')) {
    const name = entry.split(/[:<]/, 1)[0]?.trim()
    if (name !== undefined && name !== '') names.add(name)
  }
  return names
}

/**
 * Whether a Chromium feature is on in this process: named in `--enable-features` and not in
 * `--disable-features`. (A feature named in both reads as off, the safe side.) Names are case
 * sensitive, as they are in Chromium.
 */
export function isChromiumFeatureEnabled(
  commandLineSwitch: (name: string) => string,
  feature: string,
): boolean {
  const enabled = featureNames(commandLineSwitch('enable-features'))
  const disabled = featureNames(commandLineSwitch('disable-features'))
  return enabled.has(feature) && !disabled.has(feature)
}

/**
 * Which display server a Linux session has, by the test Chromium makes itself (WebRTC's
 * `DesktopCapturer::IsRunningUnderWayland`, which decides whether capture goes through the portal):
 * `wayland` when `XDG_SESSION_TYPE` begins with "wayland" (case sensitive) and `WAYLAND_DISPLAY` is
 * set, even to an empty value. Otherwise `x11` when there is a `DISPLAY`, and `unknown` when there
 * is nothing to draw on.
 */
export function detectDisplayServer(env: ProbeEnvironment['env']): DisplayServer {
  if (env.XDG_SESSION_TYPE?.startsWith('wayland') === true && env.WAYLAND_DISPLAY !== undefined) {
    return 'wayland'
  }
  return env.DISPLAY !== undefined && env.DISPLAY !== '' ? 'x11' : 'unknown'
}

/**
 * Whether Chromium will capture through the portal, which is when `detectDisplayServer` says
 * `wayland`. This is the one test of a Wayland session in the app: the permissions service (ARCH-14)
 * calls it for its `pipewire-portal` note instead of keeping a looser rule of its own, so that the
 * note appears exactly when the portal picker does.
 */
export function isWaylandSession(env: ProbeEnvironment['env']): boolean {
  return detectDisplayServer(env) === 'wayland'
}

function macosSystemAudio(version: Version | undefined): SystemAudioCapability {
  if (version === undefined) {
    // Nothing is promised about a machine that could not say what it is.
    return frozen<SystemAudioCapability>({
      available: false,
      reason: 'os-version-unknown',
      minOsVersion: null,
    })
  }
  if (!isAtLeast(version, MACOS_SYSTEM_AUDIO_MIN)) {
    return frozen<SystemAudioCapability>({
      available: false,
      reason: 'os-too-old',
      minOsVersion: formatVersion(MACOS_SYSTEM_AUDIO_MIN),
    })
  }
  return frozen<SystemAudioCapability>({
    available: true,
    backend: isAtLeast(version, MACOS_CORE_AUDIO_TAP_MIN) ? 'coreaudio-tap' : 'screencapturekit',
  })
}

function linuxSystemAudio(commandLineSwitch: (name: string) => string): SystemAudioCapability {
  return isChromiumFeatureEnabled(commandLineSwitch, LINUX_LOOPBACK_FEATURE)
    ? frozen<SystemAudioCapability>({ available: true, backend: 'pulseaudio' })
    : frozen<SystemAudioCapability>({
        available: false,
        reason: 'linux-loopback-disabled',
        minOsVersion: null,
      })
}

function systemAudioOf(
  platform: CapturePlatform,
  version: Version | undefined,
  commandLineSwitch: ProbeEnvironment['commandLineSwitch'],
): SystemAudioCapability {
  switch (platform) {
    case 'win32':
      return frozen<SystemAudioCapability>({ available: true, backend: 'wasapi' })
    case 'darwin':
      return macosSystemAudio(version)
    case 'linux':
      return linuxSystemAudio(commandLineSwitch)
  }
}

/**
 * What a machine can capture, from the facts in `environment`. Pure: it reads nothing but its
 * argument (the command line only through `commandLineSwitch`, and only on Linux), and the result
 * is frozen, so every caller can share it. An unreadable fact never throws, it makes the answer
 * cautious (`os-version-unknown`, `displayServer: 'unknown'`).
 */
export function probeCaptureCapabilities(environment: ProbeEnvironment): CaptureCapabilities {
  const platform = platformOf(environment.platform)
  // Only macOS has an answer that depends on the version.
  const version = platform === 'darwin' ? parseVersion(environment.systemVersion) : undefined
  return frozen<CaptureCapabilities>({
    platform,
    systemAudio: systemAudioOf(platform, version, environment.commandLineSwitch),
    systemPicker: version !== undefined && isAtLeast(version, MACOS_SYSTEM_PICKER_MIN),
    displayServer: platform === 'linux' ? detectDisplayServer(environment.env) : null,
  })
}

// ---------------------------------------------------------------------------------------------
// This process
// ---------------------------------------------------------------------------------------------

// `getSystemVersion` is something Electron adds to `process`. A plain Node process (a script, a
// unit test, the IPC contract suite) has none, so it is looked for and not assumed.
function readSystemVersion(): string | undefined {
  const read = (process as { getSystemVersion?: () => string }).getSystemVersion
  return typeof read === 'function' ? read.call(process) : undefined
}

/** The facts of this process. Electron is touched when a function runs, never when this file loads. */
export function currentProbeEnvironment(): ProbeEnvironment {
  return {
    platform: process.platform,
    systemVersion: readSystemVersion(),
    env: process.env,
    commandLineSwitch: (name) => app.commandLine.getSwitchValue(name),
  }
}

let override: Partial<ProbeEnvironment> | undefined
let remembered: CaptureCapabilities | undefined

function describeForLog(
  environment: ProbeEnvironment,
  capabilities: CaptureCapabilities,
): LogFields {
  const { systemAudio } = capabilities
  return {
    platform: capabilities.platform,
    osVersion: environment.systemVersion,
    systemAudio: systemAudio.available ? systemAudio.backend : systemAudio.reason,
    systemPicker: capabilities.systemPicker,
    displayServer: capabilities.displayServer,
  }
}

/**
 * What this machine can capture, found out on the first call and the same object afterwards. It is
 * frozen: copy it before changing anything. Logs the answer once (a warning when the OS version or
 * the display server could not be read, which makes system audio or the picker choice a guess).
 */
export function getCaptureCapabilities(): CaptureCapabilities {
  if (remembered !== undefined) return remembered
  const environment: ProbeEnvironment = { ...currentProbeEnvironment(), ...override }
  const capabilities = probeCaptureCapabilities(environment)
  remembered = capabilities

  const fields = describeForLog(environment, capabilities)
  const guessed =
    (!capabilities.systemAudio.available &&
      capabilities.systemAudio.reason === 'os-version-unknown') ||
    capabilities.displayServer === 'unknown'
  if (guessed) log.warn('Capture capabilities probed from an incomplete environment', fields)
  else log.info('Capture capabilities probed', fields)
  return capabilities
}

/**
 * The test override described at the top of this file: parts of the environment to replace, or
 * `undefined` to go back to the real one. Either way the remembered answer is dropped, so the next
 * `getCaptureCapabilities` probes again.
 */
export function setCaptureCapabilitiesOverride(next: Partial<ProbeEnvironment> | undefined): void {
  override = next
  remembered = undefined
}
