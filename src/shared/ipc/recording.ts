import { z } from 'zod'
import { errorCodeSchema } from '../errors'
import { RECORDING_STATES } from '../machine/states'
import { recordingIdSchema } from '../transcription/types'
import { captureSourceIdSchema } from './capture-sources'
import { defineContract, defineSamples } from './core'
import { levelsSchema } from './recorder'

// The `recording` IPC domain (CAP-09, navigation by UI-02/UI-06/UI-07). The actor of the recording
// machine runs in main; the pop-up mirrors its snapshot and sends commands. The snapshot carries what
// the views draw and nothing that names a file: no path crosses to the page.
//
//   startedAt / pausedMs / pausedAt   the timer of the pill: elapsed = (pausedAt ?? now) - startedAt
//                                     - pausedMs, in wall-clock milliseconds of the same machine
//   countdownEndsAt                   when the countdown ends (wall clock), or null outside it
//   countdownSec                      the length of the countdown, for its ring
//   source                            what the next recording captures (Sources, 4.2)
//   region                            the area confirmed in the region overlay (Enter, Jornada 08),
//                                     in physical pixels of its display, or null. It holds through
//                                     Idle and Sources until another source is chosen, and the next
//                                     recording captures it while `source.kind` is `region`
//   recordingId                       the library id of the recording of Done (trx.get): the one
//                                     that was just finalized, or the one `recording.openRecording`
//                                     opened
//   transcriptError                   why that recording has no transcript (Done "not transcribed",
//                                     Jornada 16: no model, whisper failed), or null
//
// `recording.levels` carries what the capture meters read (the `recorder.levels` of the capture
// window, passed on by main at most 20 times a second), for the meters of Idle and of the pill. A key
// is there for each source that is open.

/** Which way the pill's window grows for its ⋯ menu and its toasts (`recording.setPillSpace`). */
export const PILL_GROWTHS = ['down', 'up'] as const
export type PillGrowthAnswer = (typeof PILL_GROWTHS)[number]

export const SOURCE_KINDS = ['screen', 'window', 'region'] as const
const sourceSchema = z.strictObject({
  kind: z.enum(SOURCE_KINDS),
  /** The `sources.list` id of the chosen screen or window, or null for the default. */
  id: captureSourceIdSchema.nullable(),
})
export type RecordingSource = z.infer<typeof sourceSchema>

const wallClock = z.number().nonnegative()

/**
 * The confirmed region of the snapshot: its rectangle on its display, in physical pixels, and the
 * display it was chosen on: `displayId` is its `Display.id` (null for a still frame, see
 * `CaptureRegion`), `displayWidth` and `displayHeight` its size in the same physical pixels as the
 * rectangle. The three are optional: a region from before they existed has none, and the preview
 * then estimates the display (see `regionPreviewOf`). The size comes as a pair or not at all.
 */
export const regionSchema = z
  .strictObject({
    x: z.int().nonnegative(),
    y: z.int().nonnegative(),
    width: z.int().positive(),
    height: z.int().positive(),
    displayId: z.int().nullable().optional(),
    displayWidth: z.int().positive().max(65536).optional(),
    displayHeight: z.int().positive().max(65536).optional(),
  })
  .refine(
    (region) => (region.displayWidth === undefined) === (region.displayHeight === undefined),
    {
      error: 'displayWidth and displayHeight come together',
    },
  )
export type RecordingRegion = z.infer<typeof regionSchema>

const snapshotSchema = z.strictObject({
  state: z.enum(RECORDING_STATES),
  revision: z.int().nonnegative(),
  partial: z.boolean(),
  error: errorCodeSchema.nullable(),
  recordingId: z.string().min(1).max(64).nullable(),
  transcriptError: errorCodeSchema.nullable(),
  startedAt: wallClock.nullable(),
  pausedMs: z.number().nonnegative(),
  pausedAt: wallClock.nullable(),
  countdownEndsAt: wallClock.nullable(),
  countdownSec: z.int().nonnegative().max(60),
  source: sourceSchema,
  region: regionSchema.nullable(),
  /** Whether the microphone of the recording that runs is muted (`recording.setMicMuted`). */
  micMuted: z.boolean(),
  /** Whether the system audio of the recording that runs is muted (`recording.setSystemMuted`). */
  systemMuted: z.boolean(),
  /**
   * Whether the recording that runs has a microphone that still works: false when the mic was off in
   * Idle or went away (Jornada 12). The pill's mic button is then "unavailable" (DESIGN_SPEC 4.4).
   * True while nothing records.
   */
  micAvailable: z.boolean(),
  /** Whether the recording that runs has system audio (Mute system acts on it). True while nothing records. */
  systemAvailable: z.boolean(),
})
export type RecordingSnapshot = z.infer<typeof snapshotSchema>

/**
 * The warnings of a recording that runs (`recording.warning`, Jornada 12; docs/plan/02 sections 4
 * and 8). The pop-up shows each as a toast.
 *   lowDisk          less than 10 min of recording left on the disk: about `minutesLeft` (SM-27)
 *   diskFull         under 200 MiB free: the recording stopped by itself and what it has is saved
 *   micDisconnected  the microphone went away; the recording goes on, with the system audio when
 *                    `systemAudio` is true
 */
const warningSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('lowDisk'), minutesLeft: z.int().min(1).max(10) }),
  z.strictObject({ kind: z.literal('diskFull') }),
  z.strictObject({ kind: z.literal('micDisconnected'), systemAudio: z.boolean() }),
])
export type RecordingWarning = z.infer<typeof warningSchema>

/**
 * Commands of the pop-up. The first three drive the capture (also reachable by hotkey); the others
 * only move between views of the machine:
 *   selectSource  Idle → Sources        back          Sources/Settings/Error → where it came from
 *   openSettings  → Settings            newRecording  Done → Idle
 *   continue      Permissions → Idle, once both grants are there
 *   hide          the ✕ of a panel: hides the pop-up (the tray brings it back)
 */
export const RECORDING_COMMANDS = [
  'toggleRecording',
  'togglePause',
  'startRegion',
  'selectSource',
  'back',
  'openSettings',
  'newRecording',
  'continue',
  'hide',
] as const
export type RecordingCommand = (typeof RECORDING_COMMANDS)[number]

export const contract = defineContract({
  invoke: {
    'recording.getSnapshot': { request: z.void(), response: snapshotSchema },
    'recording.command': { request: z.enum(RECORDING_COMMANDS), response: z.void() },
    /** Chooses what the next recording captures. `region` opens the crosshair overlay at once. */
    'recording.chooseSource': { request: sourceSchema, response: z.void() },
    /**
     * Shows Done for a recording of the library (a row of the library). Does nothing while a
     * recording runs or the machine is busy: only Idle, Done and Settings can open it.
     */
    'recording.openRecording': {
      request: z.strictObject({ recordingId: recordingIdSchema }),
      response: z.void(),
    },
    /**
     * The mute of the ⋯ menu of the pill: silences the microphone of the recording that runs (the
     * other tracks go on), or brings it back. The snapshot says it in `micMuted`. Does nothing when
     * nothing records or the recording has no microphone.
     */
    'recording.setMicMuted': {
      request: z.strictObject({ muted: z.boolean() }),
      response: z.void(),
    },
    /**
     * Mute system of the pill (its ⋯ menu, or the controls kept open, DESIGN_SPEC 4.4): silences the
     * system audio of the recording that runs, or brings it back, like `recording.setMicMuted` for the
     * microphone. The snapshot says it in `systemMuted`. Does nothing when nothing records or the
     * recording has no system audio.
     */
    'recording.setSystemMuted': {
      request: z.strictObject({ muted: z.boolean() }),
      response: z.void(),
    },
    /**
     * Add marker of the ⋯ menu: writes a marker into the manifest of the recording that runs, at the
     * time of the media (pauses left out). Answers that time in milliseconds, or `null` when nothing
     * records.
     */
    'recording.addMarker': {
      request: z.void(),
      response: z.strictObject({ atMs: z.int().nonnegative() }).nullable(),
    },
    /**
     * Discard of the ⋯ menu, once confirmed: stops the recording that runs without finalizing it,
     * moves what it wrote to the OS trash and returns to Idle (the machine's `discarded`). Nothing is
     * added to the library and nothing is deleted for good. Does nothing when nothing records.
     */
    'recording.discard': { request: z.void(), response: z.void() },
    /**
     * What the pill needs under it, in CSS pixels, 0 for nothing (DESIGN_SPEC 4.4, Jornadas 10 and
     * 12): `menu` is the height of the open ⋯ menu, which opens 8px under the pill, below the ⋯, and
     * `toasts` the height of the toasts, 12px under it. The pill's window grows to hold them and
     * shrinks back (src/main/windows/popup.ts, "Room under the pill"). Ignored while the pop-up is a
     * panel, which draws its menus and toasts inside itself.
     *
     * The answer says which way the window grows: `down`, as the design draws it, or `up` for a pill
     * in the lower half of its work area, whose menu and toasts the page then draws ABOVE the pill,
     * mirrored. While nothing is open it is the way the room would open now, so a page that asks with
     * zeros before it sends a height knows where to draw before the window grows.
     */
    'recording.setPillSpace': {
      request: z.strictObject({
        menu: z.number().nonnegative().max(2000),
        toasts: z.number().nonnegative().max(2000),
      }),
      response: z.strictObject({ growth: z.enum(PILL_GROWTHS) }),
    },
  },
  events: {
    'recording.changed': { payload: snapshotSchema },
    'recording.levels': { payload: levelsSchema },
    'recording.warning': { payload: warningSchema },
    /**
     * A marker added by the global hotkey `hotkeys.marker` (DESIGN_SPEC 5, Ctrl+Shift+M): its time in
     * the media, for the pill to flash it as it does for Add marker of the ⋯ menu (4.4).
     */
    'recording.marker': { payload: z.strictObject({ atMs: z.int().nonnegative() }) },
  },
})

const idle: RecordingSnapshot = {
  state: 'idle',
  revision: 1,
  partial: false,
  error: null,
  recordingId: null,
  transcriptError: null,
  startedAt: null,
  pausedMs: 0,
  pausedAt: null,
  countdownEndsAt: null,
  countdownSec: 3,
  source: { kind: 'screen', id: null },
  region: null,
  micMuted: false,
  systemMuted: false,
  micAvailable: true,
  systemAvailable: true,
}
export const samples = defineSamples(contract, {
  'recording.getSnapshot': { valid: [undefined], invalid: [null, {}, 'idle'] },
  'recording.command': {
    valid: [...RECORDING_COMMANDS],
    invalid: [null, {}, 'finalized', 'failed'],
  },
  'recording.chooseSource': {
    valid: [
      { kind: 'screen', id: null },
      { kind: 'window', id: 'window:42:0' },
      { kind: 'region', id: null },
    ],
    invalid: [null, {}, { kind: 'tab', id: null }, { kind: 'screen' }, { kind: 'screen', id: '' }],
  },
  'recording.openRecording': {
    valid: [{ recordingId: '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11' }],
    invalid: [
      null,
      {},
      '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11',
      { recordingId: '' },
      { recordingId: '../etc/passwd' },
      { recordingId: 'rec-1', videoPath: 'private.webm' },
    ],
  },
  'recording.setMicMuted': {
    valid: [{ muted: true }, { muted: false }],
    invalid: [null, {}, true, { muted: 'yes' }, { muted: true, track: 'mic' }],
  },
  'recording.setSystemMuted': {
    valid: [{ muted: true }, { muted: false }],
    invalid: [null, {}, false, { muted: 1 }, { muted: true, track: 'system' }],
  },
  'recording.addMarker': { valid: [undefined], invalid: [null, {}, 1000] },
  'recording.discard': { valid: [undefined], invalid: [null, {}, 'all'] },
  'recording.setPillSpace': {
    valid: [
      { menu: 0, toasts: 0 },
      { menu: 95, toasts: 0 },
      { menu: 0, toasts: 61.5 },
      { menu: 95, toasts: 72 },
    ],
    invalid: [
      null,
      {},
      72,
      { height: 72 },
      { menu: 95 },
      { menu: -1, toasts: 0 },
      { menu: 0, toasts: Number.NaN },
      { menu: 0, toasts: 3000 },
      { menu: 0, toasts: 0, width: 280 },
    ],
  },
  'recording.levels': {
    valid: [
      {},
      { mic: { rms: -20, peak: -6 } },
      { mic: { rms: -100, peak: -100 }, system: { rms: -30, peak: -12 } },
    ],
    invalid: [
      null,
      { mic: { rms: 'loud', peak: 0 } },
      { mic: { rms: Number.NaN, peak: 0 } },
      { tab: { rms: 0, peak: 0 } },
    ],
  },
  'recording.marker': {
    valid: [{ atMs: 0 }, { atMs: 767_000 }],
    invalid: [null, {}, { atMs: -1 }, { atMs: 1.5 }, { atMs: 1000, extra: true }],
  },
  'recording.warning': {
    valid: [
      { kind: 'lowDisk', minutesLeft: 8 },
      { kind: 'lowDisk', minutesLeft: 1 },
      { kind: 'diskFull' },
      { kind: 'micDisconnected', systemAudio: true },
      { kind: 'micDisconnected', systemAudio: false },
    ],
    invalid: [
      null,
      {},
      'lowDisk',
      { kind: 'lowDisk' },
      { kind: 'lowDisk', minutesLeft: 0 },
      { kind: 'lowDisk', minutesLeft: 2.5 },
      { kind: 'lowDisk', minutesLeft: 11 },
      { kind: 'diskFull', path: 'C:/Users/x/Videos' },
      { kind: 'micDisconnected' },
      { kind: 'trackEnded', track: 'video' },
    ],
  },
  'recording.changed': {
    valid: [
      idle,
      { ...idle, state: 'error', error: 'CAP_E_STREAM' },
      { ...idle, state: 'paused', startedAt: 1000, pausedMs: 200, pausedAt: 5000 },
      { ...idle, state: 'recording', startedAt: 1000, micMuted: true },
      {
        ...idle,
        source: { kind: 'region', id: null },
        region: { x: 40, y: 20, width: 640, height: 360 },
      },
      {
        ...idle,
        source: { kind: 'region', id: null },
        region: {
          x: 40,
          y: 20,
          width: 640,
          height: 360,
          displayId: 9,
          displayWidth: 2560,
          displayHeight: 1440,
        },
      },
      {
        ...idle,
        source: { kind: 'region', id: null },
        region: {
          x: 0,
          y: 0,
          width: 640,
          height: 360,
          displayId: null,
          displayWidth: 1280,
          displayHeight: 720,
        },
      },
      { ...idle, state: 'done', recordingId: '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11' },
      {
        ...idle,
        state: 'done',
        recordingId: '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11',
        transcriptError: 'TRX_E_MODEL_MISSING',
      },
    ],
    invalid: [
      null,
      {},
      { ...idle, revision: -1 },
      { ...idle, state: 'unknown' },
      { ...idle, videoPath: 'private.webm' },
      { ...idle, pausedMs: -1 },
      { ...idle, transcriptError: 'NO_MODEL' },
      { ...idle, source: { kind: 'tab', id: null } },
      { ...idle, micMuted: 'yes' },
      { ...idle, region: { x: 0, y: 0, width: 0, height: 360 } },
      { ...idle, region: { x: 1.5, y: 0, width: 640, height: 360 } },
      { ...idle, region: { x: 0, y: 0, width: 640, height: 360, displayId: '1' } },
      { ...idle, region: { x: 0, y: 0, width: 640, height: 360, displayWidth: 1920 } },
      {
        ...idle,
        region: { x: 0, y: 0, width: 640, height: 360, displayWidth: 0, displayHeight: 9 },
      },
      { ...idle, region: { x: 0, y: 0, width: 640, height: 360, scaleFactor: 1 } },
    ],
  },
})

declare module './core' {
  interface IpcContracts {
    recording: typeof contract
  }
}
