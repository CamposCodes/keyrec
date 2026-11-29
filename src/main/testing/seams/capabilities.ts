import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'

// The `capabilities` seam (asked for by CAP-01, docs/plan/CHANGE-REQUESTS.md "From CAP-01"): what the
// capture probe (src/main/capture/capabilities.ts) believes about the machine, chosen by the test.
// The probe is a pure function of four facts, and CAP-01 offers `setCaptureCapabilitiesOverride` to
// replace any of them, so every OS, OS version and Linux session can be faked and the real rules
// still decide. This seam is the thin layer that fills that override from the test config:
//
//   capabilities: { platform: 'darwin', systemVersion: '14.2.1' }       system audio through the CoreAudio tap
//   capabilities: { platform: 'darwin', systemVersion: '15.1' }         ... and the system picker
//   capabilities: { platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' } }
//   capabilities: { platform: 'linux', commandLineSwitches: { 'enable-features': 'PulseaudioLoopbackForScreenShare' } }
//
// Only what the config names is replaced; the rest is the real machine. `env` is the whole
// environment the probe sees (it is not laid over the real one), so that a Wayland test does not
// depend on the session of the machine that runs it.
//
// Unlike the other seams this one is off unless the config has a `capabilities` section: the probe
// only reads, so the real answer does no harm, and a test that does not care keeps it. A test that
// wants the same screen picker or system audio switch on every runner must set it.

export interface CapabilitiesOptions {
  readonly platform?: 'darwin' | 'win32' | 'linux'
  /** `process.getSystemVersion()`: `14.2.1` on macOS. Only macOS reads it. */
  readonly systemVersion?: string
  /** The whole environment of the probe. Only Linux reads it (session type, display sockets). */
  readonly env?: Readonly<Record<string, string>>
  /** Chromium switches, by name. A switch that is not here reads as absent. */
  readonly commandLineSwitches?: Readonly<Record<string, string>>
}

/** The part of CAP-01's `ProbeEnvironment` that the seam fills in. */
export interface CapabilitiesOverride {
  readonly platform?: string
  readonly systemVersion?: string | undefined
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly commandLineSwitch?: (name: string) => string
}

/** The override for these options: a field is there only when the options name it. */
export function buildCapabilitiesOverride(options: CapabilitiesOptions): CapabilitiesOverride {
  const switches = options.commandLineSwitches
  return {
    ...(options.platform === undefined ? {} : { platform: options.platform }),
    ...(options.systemVersion === undefined ? {} : { systemVersion: options.systemVersion }),
    ...(options.env === undefined ? {} : { env: { ...options.env } }),
    ...(switches === undefined
      ? {}
      : { commandLineSwitch: (name: string) => switches[name] ?? '' }),
  }
}

export interface CapabilitiesHandle {
  readonly tag: string
  /** What the config replaced. */
  override(): CapabilitiesOptions
  /** What the probe says now, as plain data. The probe forgets its old answer when the override changes. */
  current(): unknown
}

export interface CapabilitiesDeps {
  /** `setCaptureCapabilitiesOverride` of src/main/capture/capabilities.ts. */
  readonly setOverride: (override: CapabilitiesOverride | undefined) => void
  /** `getCaptureCapabilities` of the same file. */
  readonly getCapabilities: () => unknown
  readonly log: CallLog
}

export interface InstalledCapabilities {
  readonly handle: CapabilitiesHandle
  dispose(): void
}

export function installCapabilitiesSeam(
  options: CapabilitiesOptions,
  deps: CapabilitiesDeps,
): InstalledCapabilities {
  deps.setOverride(buildCapabilitiesOverride(options))
  deps.log.record('capabilities', 'override', options)
  return {
    handle: {
      tag: `${TEST_SEAM_MARKER}:capabilities`,
      override: () => ({ ...options }),
      // The probe's answer is frozen plain data: a copy is what a test brings back.
      current: () => JSON.parse(JSON.stringify(deps.getCapabilities())) as unknown,
    },
    dispose() {
      deps.setOverride(undefined)
    },
  }
}
