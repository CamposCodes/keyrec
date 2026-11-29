import { z } from 'zod'
import { defineContract, defineSamples } from './core'

// The `capture-caps` IPC domain (CAP-01): what this machine, and this Electron build on it, can
// capture. The probe is src/main/capture/capabilities.ts and the handler is
// src/main/ipc/handlers/capture-caps.ts. This file is imported by main, the preload and the
// renderer, so it holds no Node or Electron code. The permissions half of the old CAP-01 is the
// `permissions` domain (ARCH-14): this domain says what the software can do, that one says what the
// person has allowed.
//
// The answer is a fact about the operating system, the session and Chromium's command line, all of
// which are fixed when the app starts, so there is one query and no event. Typical use:
//
//   const caps = await window.keyrec.capture.getCapabilities()
//   if (!caps.systemAudio.available) explain(caps.systemAudio.reason)   // toggle disabled
//   if (caps.displayServer === 'wayland') ...                           // portal picker, no overlay
//
// Main-process callers (the display-media handler, the region overlay, the recording machine) call
// `getCaptureCapabilities()` from src/main/capture/capabilities.ts and get the same value.
//
// The fields, and what was checked for each (Electron 45.5.0 = Chromium 156.0.8078; the sources are
// in the header of capabilities.ts):
//
// `platform`      `win32`, `darwin` or `linux`. Anything else behaves like Linux, the same rule as
//                 `permissions.status` (ARCH-14), so the two domains always agree.
//
// `systemAudio`   Whether the display-media handler can answer `audio: 'loopback'` with the sound
//                 the computer plays. `backend` is the Chromium implementation behind it, which
//                 decides what the OS asks of the person:
//                   wasapi            Windows. WASAPI loopback. No permission.
//                   screencapturekit  macOS 13.0 to 14.1. Needs the Screen Recording permission.
//                   coreaudio-tap     macOS 14.2 and later (Electron 39 and later). Needs
//                                     `NSAudioCaptureUsageDescription` in Info.plist and the
//                                     "System Audio Recording" permission, which is not Screen
//                                     Recording. macOS offers no call to read or request it: the OS
//                                     asks on first use, and a refusal leaves an audio track that is
//                                     already `ended`, with no error. Electron 45 cannot fall back
//                                     to ScreenCaptureKit on these versions.
//                   pulseaudio        Linux, only when Chromium's PulseaudioLoopbackForScreenShare
//                                     feature is on. It is off by default, and Chromium lists no
//                                     monitor ("Monitor of ...") source as an input, so there is no
//                                     other way in.
//                 When it is not available, `reason` says why, for the explanation next to the
//                 disabled toggle: `os-too-old` (macOS before `minOsVersion`), `os-version-unknown`
//                 (the OS version could not be read, so nothing is promised) and
//                 `linux-loopback-disabled`.
//
// `systemPicker`  macOS 15 and later: `setDisplayMediaRequestHandler(handler, { useSystemPicker:
//                 true })` can show the system's own picker (experimental in Electron 45). Whether to
//                 use it is the display-media handler's choice (CAP-05).
//
// `displayServer` Linux only, `null` elsewhere. `wayland` is exactly the case in which Chromium
//                 captures through the xdg-desktop-portal and PipeWire: the portal shows its own
//                 picker, `desktopCapturer.getSources` returns the one source the person picked, and
//                 an overlay drawn over the live screen cannot be used to choose a region, so the
//                 region is cropped from a still frame (CAP-08). `x11` is any other session with a
//                 `DISPLAY`. `unknown` has neither.

export const CAPTURE_PLATFORMS = ['win32', 'darwin', 'linux'] as const

/** `process.platform`, with every platform that is not macOS or Windows reported as `linux`. */
export type CapturePlatform = (typeof CAPTURE_PLATFORMS)[number]

export const SYSTEM_AUDIO_BACKENDS = [
  'wasapi',
  'screencapturekit',
  'coreaudio-tap',
  'pulseaudio',
] as const

export type SystemAudioBackend = (typeof SYSTEM_AUDIO_BACKENDS)[number]

export const SYSTEM_AUDIO_UNAVAILABLE_REASONS = [
  'os-too-old',
  'os-version-unknown',
  'linux-loopback-disabled',
] as const

export type SystemAudioUnavailableReason = (typeof SYSTEM_AUDIO_UNAVAILABLE_REASONS)[number]

export const DISPLAY_SERVERS = ['x11', 'wayland', 'unknown'] as const

export type DisplayServer = (typeof DISPLAY_SERVERS)[number]

/** `13`, `14.2`: a version as a person reads it, for the copy that says what is needed. */
const osVersionSchema = z.string().regex(/^\d+(?:\.\d+)?$/)

export const systemAudioSchema = z.discriminatedUnion('available', [
  z.strictObject({
    available: z.literal(true),
    backend: z.enum(SYSTEM_AUDIO_BACKENDS),
  }),
  z.strictObject({
    available: z.literal(false),
    reason: z.enum(SYSTEM_AUDIO_UNAVAILABLE_REASONS),
    /** The oldest OS version that can do it, with `os-too-old`. `null` for the other reasons. */
    minOsVersion: osVersionSchema.nullable(),
  }),
])

export type SystemAudioCapability = z.infer<typeof systemAudioSchema>

export const captureCapabilitiesSchema = z.strictObject({
  platform: z.enum(CAPTURE_PLATFORMS),
  systemAudio: systemAudioSchema,
  systemPicker: z.boolean(),
  displayServer: z.enum(DISPLAY_SERVERS).nullable(),
})

export type CaptureCapabilities = z.infer<typeof captureCapabilitiesSchema>

export const contract = defineContract({
  invoke: {
    // Cheap and constant for the life of the process, so a view may call it whenever it needs it.
    'capture.getCapabilities': { request: z.void(), response: captureCapabilitiesSchema },
  },
})

// Contract-suite hooks (docs/plan/05 section 6). The one channel takes `undefined` only.
export const samples = defineSamples(contract, {
  'capture.getCapabilities': {
    valid: [undefined],
    invalid: [1, 'capabilities', null, [], {}, { refresh: true }],
  },
})

declare module './core' {
  interface IpcContracts {
    'capture-caps': typeof contract
  }
}
