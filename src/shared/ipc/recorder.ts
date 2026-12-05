import { z } from 'zod'
import {
  AUDIO_SOURCES,
  MAX_CHUNK_BYTES,
  MAX_FRAME_RATE,
  MAX_GAIN,
  MIN_GAIN,
  RECORDER_TRACKS,
  VIDEO_QUALITIES,
  SOURCE_TRACKS,
  SYSTEM_AUDIO_STATES,
  type AudioSource,
  type RecorderTrack,
  type SourceTrack,
  type SystemAudioState,
} from '../capture/vocabulary'
import { errorCodeSchema } from '../errors'
import { defineContract, defineSamples } from './core'

// The `recorder` IPC domain (CAP-06): the conversation between main and the hidden capture window,
// the page that holds the streams, the WebAudio mixer and the two MediaRecorders (docs/plan/02
// section 2). Main side: src/main/capture/capture-window.ts (the controller that CAP-09 uses) and
// src/main/ipc/handlers/recorder.ts. Window side: src/capture-renderer. This file is imported by
// main, the preload and the capture page, so it holds no Node or Electron code.
//
// Nobody else calls these channels. The pop-up has no business with the recorder: it talks to the
// recording machine (CAP-09), which drives the capture window. The handlers check that the caller
// is that window (`context.senderId`), so a page that is not it gets IPC_E_SENDER.
//
// Direction and shape
//
//   main -> window   `recorder.command`  one event, a command with an `id`:
//                      prepare   open the streams, build the mixer and the meters, negotiate the
//                                codecs (nothing is recorded yet: this is the part that runs before
//                                the countdown, and the whole of a "mic test")
//                      start     start the recorders, chunks begin to flow
//                      pause, resume, stop (flush, then everything is released), cancel (release
//                      without recording, also while a `prepare` is still waiting for a picker),
//                      setGain (a live change of the level of the mic or of the system audio)
//   window -> main   `recorder.reply`    the answer to one command, by `id`: its result, or an
//                                        error with a registered code (CAP_E_STREAM, ...)
//                    `recorder.chunk`    one MediaRecorder chunk, as bytes
//                    `recorder.levels`   what the meters read, at most 20 times a second
//                    `recorder.notify`   the window is ready, a track ended, something failed
//
// Commands are an event and the answers an invoke because that is what the typed IPC offers:
// Electron has no call from main to a page that returns a value. Commands run one at a time, in the
// order they were sent, except `cancel` and `setGain`, which act at once.
//
// What crosses, and how (checked on Electron 45.5.0, see also src/renderer/types/keyrec.d.ts)
//  - `bytes` is a `Uint8Array`. A `Blob` does not cross the bridge, so the window sends
//    `new Uint8Array(await blob.arrayBuffer())`. Main receives a `Uint8Array`, not a `Buffer`.
//  - Chunks are in order: the window sends the next one only after the call for the previous one
//    has returned, and main hands each to the writer inside the handler, before any `await`
//    (src/main/capture/chunk-writer.ts needs that, see its header). The handler answers at once,
//    without waiting for the disk, so the writer's own backpressure (CAP-03) is what slows a
//    recording down, and nothing waits on a slow disk inside the page.
//  - A chunk is part of one growing WebM file per track: it is not a file of its own and may be as
//    small as a single byte (Chromium cuts a slice wherever the muxer was when the timer fired).
//    Only an empty slice is left out.
//  - Levels are dBFS, finite, in [-100, 100] (-100 is silence, see src/capture-renderer/audio/
//    meter-core.ts). A level is not clamped to 0: a signal pushed past full scale reads above it.
//  - Times are wall clock, in milliseconds since the epoch, read in the page.

// The names, the limits and the states are in src/shared/capture/vocabulary.ts, so that the capture
// page can use them without loading the schemas and the samples of this file. They are re-exported
// here, for main and the tests.
export {
  AUDIO_SOURCES,
  MAX_CHUNK_BYTES,
  MAX_FRAME_RATE,
  MAX_GAIN,
  MIN_GAIN,
  RECORDER_TRACKS,
  SOURCE_TRACKS,
  SYSTEM_AUDIO_STATES,
  type AudioSource,
  type RecorderTrack,
  type SourceTrack,
  type SystemAudioState,
}

export const recorderTrackSchema = z.enum(RECORDER_TRACKS)

export const gainSchema = z.number().min(MIN_GAIN).max(MAX_GAIN)

// ---------------------------------------------------------------------------------------------
// What to capture
// ---------------------------------------------------------------------------------------------

const evenPixel = z.int().min(0).max(32768).multipleOf(2)
const cropRegionSchema = z
  .strictObject({
    x: evenPixel,
    y: evenPixel,
    width: evenPixel.min(32),
    height: evenPixel.min(32),
    displayWidth: z.int().positive().max(32768),
    displayHeight: z.int().positive().max(32768),
  })
  .refine(
    (region) =>
      region.x + region.width <= region.displayWidth &&
      region.y + region.height <= region.displayHeight,
  )

/**
 * What a recording is made of. A source that is `null` is not recorded.
 *
 *  - `video`        the screen or window that main's display-media handler (CAP-05) hands over.
 *                   `null` is an audio-only recording.
 *  - `mic`          the microphone. `deviceId` is a preference: if that device is gone, the default
 *                   one is used, which is better than a recording that cannot start. Echo
 *                   cancellation is off unless asked for (docs/plan/02 section 1: the raw signal is
 *                   what whisper does best with), and noise suppression and automatic gain are
 *                   always off.
 *  - `systemAudio`  what the computer plays. It comes with the screen stream, so it needs the
 *                   handler to answer with `audio: 'loopback'`, and may turn out not to be there:
 *                   see `PreparedCapture.systemAudio`.
 */
export const captureRequestSchema = z
  .strictObject({
    video: z
      .strictObject({
        frameRate: z.int().min(1).max(MAX_FRAME_RATE),
        region: cropRegionSchema.optional(),
        /** The bit rate of the video (`high` when absent): the Quality of Settings. */
        quality: z.enum(VIDEO_QUALITIES).optional(),
      })
      .nullable(),
    mic: z
      .strictObject({
        deviceId: z.string().min(1).max(512).optional(),
        echoCancellation: z.boolean(),
        gain: gainSchema,
      })
      .nullable(),
    systemAudio: z.strictObject({ gain: gainSchema }).nullable(),
  })
  .refine(
    (request) => request.video !== null || request.mic !== null || request.systemAudio !== null,
    { error: 'asks for nothing to record' },
  )

export type CaptureRequest = z.infer<typeof captureRequestSchema>

const mimeTypeSchema = z.string().min(1).max(200)

const trackInfoSchema = z.strictObject({ mimeType: mimeTypeSchema })

/**
 * What the window found when it opened everything. Hand `tracks` to `ChunkWriter.open`, which needs
 * each track's mime type before the first chunk (src/main/capture/chunk-writer.ts).
 *
 *  - `video`        the size and rate the screen capture really has, in physical pixels. A field the
 *                   browser did not report is left out.
 *  - `mic`          whether the microphone is open.
 *  - `systemAudio`  `active`: the loopback track is live. `unavailable`: it was asked for and is not
 *                   there, either no track came with the screen stream or it had ended at once
 *                   (macOS 14.2 and later give a track that is already ended when "System Audio
 *                   Recording" was refused, with no error). The recording goes on without it. There
 *                   is no fallback to an input device called "Monitor of ...": Chromium does not
 *                   list monitor sources (docs/plan/CHANGE-REQUESTS.md, "From CAP-01"). `off`: it
 *                   was not asked for.
 *  - `tracks`       the recorders that exist, with the mime type each one will write. `video` (the
 *                   screen, with the mixed audio when there is any) exists when a screen was asked
 *                   for. `audio` (the audio-only sidecar, which transcription reads) exists when
 *                   there is any audio. At least one of them exists.
 */
export const preparedCaptureSchema = z.strictObject({
  video: z
    .strictObject({
      width: z.int().positive().max(65_535).optional(),
      height: z.int().positive().max(65_535).optional(),
      frameRate: z.number().positive().max(240).optional(),
    })
    .nullable(),
  mic: z.boolean(),
  systemAudio: z.enum(SYSTEM_AUDIO_STATES),
  tracks: z
    .strictObject({ video: trackInfoSchema.optional(), audio: trackInfoSchema.optional() })
    .refine((tracks) => tracks.video !== undefined || tracks.audio !== undefined, {
      error: 'must hold at least one track',
    }),
})

export type PreparedCapture = z.infer<typeof preparedCaptureSchema>

// ---------------------------------------------------------------------------------------------
// Commands (main -> window)
// ---------------------------------------------------------------------------------------------

/** Names a command, so that its reply finds it. A counter is enough: only main makes them. */
const idSchema = z.string().min(1).max(64)

export const commandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('prepare'), id: idSchema, request: captureRequestSchema }),
  z.strictObject({ type: z.literal('start'), id: idSchema }),
  z.strictObject({ type: z.literal('pause'), id: idSchema }),
  z.strictObject({ type: z.literal('resume'), id: idSchema }),
  z.strictObject({ type: z.literal('stop'), id: idSchema }),
  z.strictObject({ type: z.literal('cancel'), id: idSchema }),
  z.strictObject({
    type: z.literal('setGain'),
    id: idSchema,
    source: z.enum(AUDIO_SOURCES),
    gain: gainSchema,
  }),
])

export type Command = z.infer<typeof commandSchema>

export type CommandType = Command['type']

// ---------------------------------------------------------------------------------------------
// Replies (window -> main)
// ---------------------------------------------------------------------------------------------

/** Milliseconds since the epoch, read in the page when the command took effect. */
const epochMsSchema = z.int().min(0).max(8_640_000_000_000_000)

/**
 * The answer to the command with the same `id`, and the same `type`, or `error`. A failed command
 * carries the registered code when there is one (`CAP_E_PERMISSION_MIC`, `CAP_E_STREAM`,
 * `CAP_E_ENCODER`) and a message for the log: it holds no device name and no window title.
 *
 *  - `refused` is set on the failure of a `prepare` when the screen request ended in an `AbortError`:
 *    that is how `getDisplayMedia` rejects when main's display-media handler refuses the request
 *    (`callback(null)`: no plan was armed, another window asked, the plan expired) and when the
 *    person cancels the picker of a Wayland portal (the header of src/main/capture/display-media.ts).
 *    It is not a permission problem (that is `NotAllowedError`, `CAP_E_PERMISSION_SCREEN`) and not a
 *    stream that failed to open (`CAP_E_STREAM` without it). The code is `CAP_E_STREAM`, and the
 *    recording machine goes back to idle without a word for a cancelled portal and says so otherwise.
 *  - `start`, `pause`, `resume`  `at` is the moment the recorders were started, paused or resumed.
 *    The pause map of the manifest is made from these (docs/plan/02 section 4).
 *  - `stop`  `at` is when the last chunk had been sent. `complete` is false when a recorder did not
 *    finish within 5 s or a chunk could not be sent: what reached main is then all there is, and the
 *    recording is flagged as partial.
 */
export const replySchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('prepare'), id: idSchema, prepared: preparedCaptureSchema }),
  z.strictObject({ type: z.literal('start'), id: idSchema, at: epochMsSchema }),
  z.strictObject({ type: z.literal('pause'), id: idSchema, at: epochMsSchema }),
  z.strictObject({ type: z.literal('resume'), id: idSchema, at: epochMsSchema }),
  z.strictObject({
    type: z.literal('stop'),
    id: idSchema,
    at: epochMsSchema,
    complete: z.boolean(),
  }),
  z.strictObject({ type: z.literal('cancel'), id: idSchema }),
  z.strictObject({ type: z.literal('setGain'), id: idSchema }),
  z.strictObject({
    type: z.literal('error'),
    id: idSchema,
    error: z.strictObject({
      code: errorCodeSchema.optional(),
      message: z.string().max(500),
      refused: z.literal(true).optional(),
    }),
  }),
])

export type Reply = z.infer<typeof replySchema>

// ---------------------------------------------------------------------------------------------
// Chunks, levels and notifications (window -> main)
// ---------------------------------------------------------------------------------------------

export const chunkSchema = z.strictObject({
  track: recorderTrackSchema,
  bytes: z
    .instanceof(Uint8Array)
    .refine((bytes) => bytes.byteLength <= MAX_CHUNK_BYTES, { error: 'is too large for a chunk' }),
})

export type Chunk = z.infer<typeof chunkSchema>

/** A level in dBFS: finite (zod's `number` refuses NaN and infinities), -100 is silence. */
const dbfsSchema = z.number().min(-100).max(100)

export const levelReadingSchema = z.strictObject({ rms: dbfsSchema, peak: dbfsSchema })

export type LevelReading = z.infer<typeof levelReadingSchema>

/** What the meters read: a key for each source that is open, none for one that is not. */
export const levelsSchema = z.strictObject({
  mic: levelReadingSchema.optional(),
  system: levelReadingSchema.optional(),
})

export type Levels = z.infer<typeof levelsSchema>

/**
 *  - `ready`       the page has loaded, installed its listeners and can take commands.
 *  - `trackEnded`  a source ended by itself: the person stopped sharing from the OS, the display went
 *    away, or a device was unplugged. It is not sent for a track that the window stopped itself.
 *  - `failed`      something went wrong that the caller has to act on, while a recording runs: a
 *    recorder reported an encoder error (`CAP_E_ENCODER`), or a chunk could not be sent. `code` is
 *    missing for a failure that has none.
 */
export const notificationSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ready') }),
  z.strictObject({ type: z.literal('trackEnded'), track: z.enum(SOURCE_TRACKS) }),
  z.strictObject({
    type: z.literal('failed'),
    code: errorCodeSchema.optional(),
    message: z.string().max(500),
  }),
])

export type Notification = z.infer<typeof notificationSchema>

// ---------------------------------------------------------------------------------------------
// The contract
// ---------------------------------------------------------------------------------------------

export const contract = defineContract({
  invoke: {
    // All four are notifications that answer with nothing (the IPC convention for a call that only
    // reports), and only the capture window may make them.
    'recorder.chunk': { request: chunkSchema, response: z.void() },
    'recorder.levels': { request: levelsSchema, response: z.void() },
    'recorder.notify': { request: notificationSchema, response: z.void() },
    'recorder.reply': { request: replySchema, response: z.void() },
  },
  events: {
    // Sent to the capture window only (`emitTo`), never broadcast.
    'recorder.command': { payload: commandSchema },
  },
})

// Contract-suite hooks (docs/plan/05 section 6).
const validRequest = {
  video: { frameRate: 30 },
  mic: { echoCancellation: false, gain: 1 },
  systemAudio: { gain: 1 },
}

const validPrepared = {
  video: { width: 1920, height: 1080, frameRate: 30 },
  mic: true,
  systemAudio: 'unavailable',
  tracks: {
    video: { mimeType: 'video/webm;codecs=vp9,opus' },
    audio: { mimeType: 'audio/webm;codecs=opus' },
  },
}

export const samples = defineSamples(contract, {
  'recorder.chunk': {
    valid: [
      { track: 'video', bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]) },
      // A slice can be one byte.
      { track: 'audio', bytes: new Uint8Array([0x1a]) },
    ],
    invalid: [
      undefined,
      null,
      {},
      { track: 'video' },
      // A Blob, an ArrayBuffer and an array of numbers do not make it over the bridge as bytes.
      { track: 'video', bytes: new ArrayBuffer(4) },
      { track: 'video', bytes: [1, 2, 3] },
      { track: 'video', bytes: 'AAAA' },
      { track: 'subtitles', bytes: new Uint8Array(4) },
      { track: 'video', bytes: new Uint8Array(4), seq: 1 },
    ],
  },
  'recorder.levels': {
    valid: [
      {},
      { mic: { rms: -20, peak: -20 } },
      { mic: { rms: -100, peak: -100 }, system: { rms: -31.5, peak: 3.25 } },
    ],
    invalid: [
      undefined,
      null,
      [],
      { mic: { rms: -20 } },
      { mic: { rms: Number.NaN, peak: -20 } },
      { mic: { rms: -20, peak: Number.POSITIVE_INFINITY } },
      { mic: { rms: -101, peak: -20 } },
      { system: { rms: -20, peak: 101 } },
      { other: { rms: -20, peak: -20 } },
    ],
  },
  'recorder.notify': {
    valid: [
      { type: 'ready' },
      { type: 'trackEnded', track: 'video' },
      { type: 'trackEnded', track: 'mic' },
      { type: 'trackEnded', track: 'system' },
      { type: 'failed', code: 'CAP_E_ENCODER', message: 'The media recorder reported an error' },
      { type: 'failed', message: 'A chunk could not be sent' },
    ],
    invalid: [
      undefined,
      null,
      {},
      { type: 'booted' },
      { type: 'trackEnded' },
      { type: 'trackEnded', track: 'audio' },
      { type: 'failed' },
      { type: 'failed', code: 'CAP_E_NOT_A_CODE', message: 'x' },
      { type: 'failed', message: 'x'.repeat(501) },
    ],
  },
  'recorder.reply': {
    valid: [
      { type: 'prepare', id: 'c1', prepared: validPrepared },
      { type: 'start', id: 'c2', at: 1_764_000_000_000 },
      { type: 'pause', id: 'c3', at: 1_764_000_001_000 },
      { type: 'resume', id: 'c4', at: 1_764_000_002_000 },
      { type: 'stop', id: 'c5', at: 1_764_000_003_000, complete: true },
      { type: 'cancel', id: 'c6' },
      { type: 'setGain', id: 'c7' },
      {
        type: 'error',
        id: 'c8',
        error: { code: 'CAP_E_PERMISSION_MIC', message: 'NotAllowedError: Permission denied' },
      },
      { type: 'error', id: 'c9', error: { message: 'start() needs prepare() first' } },
      {
        type: 'error',
        id: 'c10',
        error: { code: 'CAP_E_STREAM', message: 'The screen was refused', refused: true },
      },
    ],
    invalid: [
      undefined,
      null,
      {},
      { type: 'prepare', id: 'c1' },
      { type: 'prepare', id: 'c1', prepared: { ...validPrepared, tracks: {} } },
      { type: 'prepare', id: 'c1', prepared: { ...validPrepared, systemAudio: 'maybe' } },
      { type: 'start', id: 'c2' },
      { type: 'start', id: '', at: 1 },
      { type: 'stop', id: 'c5', at: 1 },
      { type: 'stop', id: 'c5', at: -1, complete: true },
      { type: 'error', id: 'c8' },
      { type: 'error', id: 'c8', error: { code: 'CAP_E_NOT_A_CODE', message: 'x' } },
      // `refused` says yes or says nothing.
      { type: 'error', id: 'c8', error: { message: 'x', refused: false } },
      { type: 'reboot', id: 'c8' },
    ],
  },
  'recorder.command': {
    valid: [
      { type: 'prepare', id: 'c1', request: validRequest },
      { type: 'prepare', id: 'c1', request: { video: null, mic: null, systemAudio: { gain: 2 } } },
      {
        type: 'prepare',
        id: 'c1',
        request: {
          video: null,
          mic: { deviceId: 'default', echoCancellation: true, gain: 0.5 },
          systemAudio: null,
        },
      },
      { type: 'start', id: 'c2' },
      { type: 'pause', id: 'c3' },
      { type: 'resume', id: 'c4' },
      { type: 'stop', id: 'c5' },
      { type: 'cancel', id: 'c6' },
      { type: 'setGain', id: 'c7', source: 'mic', gain: 1.5 },
    ],
    invalid: [
      undefined,
      null,
      {},
      { type: 'start' },
      { type: 'start', id: 'c2', at: 1 },
      { type: 'seek', id: 'c2' },
      { type: 'prepare', id: 'c1' },
      // Nothing to record.
      { type: 'prepare', id: 'c1', request: { video: null, mic: null, systemAudio: null } },
      {
        type: 'prepare',
        id: 'c1',
        request: { video: { frameRate: 0 }, mic: null, systemAudio: null },
      },
      {
        type: 'prepare',
        id: 'c1',
        request: { video: { frameRate: 144 }, mic: null, systemAudio: null },
      },
      {
        type: 'prepare',
        id: 'c1',
        request: { video: null, mic: { echoCancellation: false, gain: 5 }, systemAudio: null },
      },
      { type: 'prepare', id: 'c1', request: { ...validRequest, region: { x: 0, y: 0 } } },
      { type: 'setGain', id: 'c7', source: 'video', gain: 1 },
      { type: 'setGain', id: 'c7', source: 'mic', gain: -1 },
    ],
  },
})

declare module './core' {
  interface IpcContracts {
    recorder: typeof contract
  }
}
