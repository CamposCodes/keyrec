import { z } from 'zod'
import { defineContract, defineSamples } from './core'

// The `permissions` IPC domain (ARCH-14): what the operating system lets KEYREC record, and how a
// person fixes what it does not. The service is src/main/services/permissions.ts and the handlers
// are src/main/ipc/handlers/permissions.ts. This file is imported by main, the preload and the
// renderer, so it holds no Node or Electron code.
//
// What the OS asks for, per platform (docs/plan/01 section 5, docs/plan/02 section 3):
//
//   macOS    Screen Recording and Microphone are privacy (TCC) permissions, and `status` reads both.
//            The microphone can be asked for with the system's own dialog while the person has not
//            answered it (`action: 'prompt'`). Screen Recording cannot be asked for in code, so
//            `request` opens System Settings (`action: 'settings'`). A grant of Screen Recording
//            (or of a microphone that was denied before) reaches a running app only after it
//            relaunches: `relaunchRequired`.
//   Windows  Screen capture needs no permission (`granted`). The microphone follows the privacy
//            setting "Let desktop apps access your microphone", and `request` opens that page.
//   Linux    The OS has no permission API for either. Both read `unknown` with `action: 'none'`:
//            there is nothing to grant ahead of time, and a failure shows when the stream is opened
//            (`CAP_E_PERMISSION_*` from the capture code). On Wayland the screen picker comes from
//            the desktop's portal and PipeWire, which `notes` says (`pipewire-portal`).
//
// The renderer names a permission (`kind`) and never a URL or a path: the settings links are
// constants in main, so a page cannot make main open anything it likes. Polling runs in main, once a
// second while a view asks for it, and stops by itself when nothing is left to grant. Every change
// is pushed as `permissions.changed`, so a view needs no timer of its own.
//
// The Permissions view (UI-07) and the recording machine (CAP-09) are the callers. Typical use in
// the renderer:
//
//   const snapshot = await window.keyrec.permissions.startPolling()   // when the view appears
//   const stop = window.keyrec.permissions.onChanged((next) => { ... })
//   await window.keyrec.permissions.request({ kind: 'screen' })       // the ALLOW button
//   if (snapshot.relaunchRequired) await window.keyrec.permissions.relaunch()
//   await window.keyrec.permissions.stopPolling()                     // when it goes away

export const PERMISSION_KINDS = ['microphone', 'screen'] as const

/**
 * The things KEYREC needs the OS's consent for. System audio is not a kind of its own, because the
 * OS has no status to read for it. Windows needs no consent for it (WASAPI loopback). On macOS 13.0
 * to 14.1 it rides on `screen` (ScreenCaptureKit); from 14.2 it is a separate "System Audio
 * Recording" grant that macOS asks for on first use and that cannot be read ahead of time, so a
 * denial shows as a system audio track that has already ended. Linux has none in v1. What a machine
 * can do is `systemAudio` of the capture capabilities (./capture-caps.ts).
 */
export type PermissionKind = (typeof PERMISSION_KINDS)[number]

export const permissionKindSchema = z.enum(PERMISSION_KINDS)

export const PERMISSION_STATUSES = [
  'granted',
  'denied',
  'not-determined',
  'restricted',
  'unknown',
] as const

/**
 * What the OS says. `granted`, `denied`, `not-determined` and `restricted` (a profile or parental
 * control forbids it) are Electron's own words for `systemPreferences.getMediaAccessStatus`.
 * `unknown` is KEYREC's: the OS has no API to ask (Linux), or it said something unexpected. Treat
 * it as "usable, and handle the failure when the stream opens".
 */
export type PermissionStatus = (typeof PERMISSION_STATUSES)[number]

export const permissionStatusSchema = z.enum(PERMISSION_STATUSES)

export const PERMISSION_ACTIONS = ['none', 'prompt', 'settings'] as const

/**
 * What `request` does for a permission right now, so a view knows whether to draw an ALLOW button:
 *
 * - `none`      nothing to do: it is granted, or this OS offers no way to change it
 * - `prompt`    the system's own dialog answers it (macOS microphone that was never asked)
 * - `settings`  only the OS settings can change it, and `request` opens the right page
 */
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number]

export const permissionActionSchema = z.enum(PERMISSION_ACTIONS)

export const PERMISSION_PLATFORMS = ['darwin', 'win32', 'linux'] as const

/** `process.platform`, with every platform that is not macOS or Windows reported as `linux`. */
export type PermissionPlatform = (typeof PERMISSION_PLATFORMS)[number]

export const permissionPlatformSchema = z.enum(PERMISSION_PLATFORMS)

export const PERMISSION_NOTES = ['pipewire-portal'] as const

/**
 * A fact the view may want to explain. `pipewire-portal`: screen capture goes through the desktop's
 * ScreenCast portal and PipeWire (a Wayland session), which shows its own picker every time.
 */
export type PermissionNote = (typeof PERMISSION_NOTES)[number]

export const permissionNoteSchema = z.enum(PERMISSION_NOTES)

export const permissionEntrySchema = z.strictObject({
  status: permissionStatusSchema,
  action: permissionActionSchema,
})

export type PermissionEntry = z.infer<typeof permissionEntrySchema>

export const permissionsSnapshotSchema = z.strictObject({
  platform: permissionPlatformSchema,
  microphone: permissionEntrySchema,
  screen: permissionEntrySchema,
  /**
   * macOS only. A permission was blocked earlier in this run and is granted now, and macOS applies
   * that to a running app only after it relaunches. The view offers "Relaunch KEYREC".
   */
  relaunchRequired: z.boolean(),
  notes: z.array(permissionNoteSchema),
})

export type PermissionsSnapshot = z.infer<typeof permissionsSnapshotSchema>

export const REQUEST_OUTCOMES = ['granted', 'denied', 'settings-opened', 'unavailable'] as const

/**
 * What `request` came to:
 *
 * - `granted`          it is granted now (it was already, or the person just allowed it)
 * - `denied`           the system dialog was answered No
 * - `settings-opened`  the OS settings page is open, and the person has to switch it on there
 * - `unavailable`      this OS offers no way to change it from here, or the page could not be opened
 */
export type RequestOutcome = (typeof REQUEST_OUTCOMES)[number]

export const permissionRequestResultSchema = z.strictObject({
  outcome: z.enum(REQUEST_OUTCOMES),
  /** The state after the request. The same value also goes out as `permissions.changed` if it moved. */
  snapshot: permissionsSnapshotSchema,
})

export type PermissionRequestResult = z.infer<typeof permissionRequestResultSchema>

const kindRequestSchema = z.strictObject({ kind: permissionKindSchema })

export const contract = defineContract({
  invoke: {
    // Reads the OS now. Cheap, so a view may call it whenever it needs a fresh answer.
    'permissions.status': { request: z.void(), response: permissionsSnapshotSchema },
    // The ALLOW button: the system dialog when `action` is `prompt`, the OS settings page when it is
    // `settings` (after making macOS list KEYREC under Screen Recording), nothing when it is `none`.
    'permissions.request': { request: kindRequestSchema, response: permissionRequestResultSchema },
    // The OS settings page of a permission, for a "check your privacy settings" link. `opened` is
    // false where the OS has no such page (Linux, and screen capture on Windows).
    'permissions.openSettings': {
      request: kindRequestSchema,
      response: z.strictObject({ opened: z.boolean() }),
    },
    // Starts the 1 s poll (a no-op when it is running or nothing is left to grant) and answers with
    // the current state. It stops by itself once every permission is granted.
    'permissions.startPolling': { request: z.void(), response: permissionsSnapshotSchema },
    'permissions.stopPolling': { request: z.void(), response: z.void() },
    // Relaunches the app through the normal quit path (so recordings are flushed), once.
    'permissions.relaunch': { request: z.void(), response: z.void() },
  },
  events: {
    // Sent when a status, an action or `relaunchRequired` changed, from the poll or from a request.
    'permissions.changed': { payload: permissionsSnapshotSchema },
  },
})

const macFirstRun: PermissionsSnapshot = {
  platform: 'darwin',
  microphone: { status: 'not-determined', action: 'prompt' },
  screen: { status: 'denied', action: 'settings' },
  relaunchRequired: false,
  notes: [],
}

const macGrantedScreen: PermissionsSnapshot = {
  platform: 'darwin',
  microphone: { status: 'granted', action: 'none' },
  screen: { status: 'granted', action: 'none' },
  relaunchRequired: true,
  notes: [],
}

const windowsMicOff: PermissionsSnapshot = {
  platform: 'win32',
  microphone: { status: 'denied', action: 'settings' },
  screen: { status: 'granted', action: 'none' },
  relaunchRequired: false,
  notes: [],
}

const linuxWayland: PermissionsSnapshot = {
  platform: 'linux',
  microphone: { status: 'unknown', action: 'none' },
  screen: { status: 'unknown', action: 'none' },
  relaunchRequired: false,
  notes: ['pipewire-portal'],
}

// Values that match no schema above: not a snapshot, not a request, and not `undefined` either.
const notAPayload = [1, 'x', null, [], {}] as const

// Contract-suite hooks (docs/plan/05 section 6). A channel without a request takes `undefined` only.
export const samples = defineSamples(contract, {
  'permissions.status': { valid: [undefined], invalid: [...notAPayload] },
  'permissions.request': {
    valid: [{ kind: 'microphone' }, { kind: 'screen' }],
    invalid: [
      undefined,
      ...notAPayload,
      { kind: 'camera' },
      { kind: 'Screen' },
      { kind: 'screen', url: 'x-apple.systempreferences:' },
    ],
  },
  'permissions.openSettings': {
    valid: [{ kind: 'microphone' }, { kind: 'screen' }],
    invalid: [
      undefined,
      ...notAPayload,
      { kind: 'systemAudio' },
      { kind: 'screen', pane: 'Privacy_ScreenCapture' },
    ],
  },
  'permissions.startPolling': { valid: [undefined], invalid: [...notAPayload] },
  'permissions.stopPolling': { valid: [undefined], invalid: [...notAPayload] },
  'permissions.relaunch': { valid: [undefined], invalid: [...notAPayload] },
  'permissions.changed': {
    valid: [macFirstRun, macGrantedScreen, windowsMicOff, linuxWayland],
    invalid: [
      undefined,
      ...notAPayload,
      { ...macFirstRun, platform: 'freebsd' },
      { ...macFirstRun, microphone: { status: 'allowed', action: 'none' } },
      { ...macFirstRun, microphone: { status: 'granted', action: 'open' } },
      { ...macFirstRun, microphone: { status: 'granted' } },
      { ...macFirstRun, relaunchRequired: 'yes' },
      { ...macFirstRun, notes: ['x11'] },
      { ...macFirstRun, extra: true },
      { platform: 'darwin', microphone: macFirstRun.microphone, screen: macFirstRun.screen },
    ],
  },
})

declare module './core' {
  interface IpcContracts {
    permissions: typeof contract
  }
}
