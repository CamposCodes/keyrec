// The words of the conversation between main and the capture window (CAP-06), without the schemas
// that check them. src/shared/ipc/recorder.ts is the contract; it imports these and re-exports them.
// The capture page imports them from here and not from the contract: the contract file also holds
// the test samples, and a page has no use for them or for the schemas (docs/plan/05 section 6, and
// src/shared/ipc/core.ts: `samples` stays out of the renderer bundles).
//
// This file imports nothing, so main, the preload and the page can all load it.

/** The two recorders: `video` is the screen with the mixed audio, `audio` is the audio-only sidecar. */
export const RECORDER_TRACKS = ['video', 'audio'] as const

/** The same two names as `TRACK_IDS` of src/main/capture/manifest.ts, which a test keeps in step. */
export type RecorderTrack = (typeof RECORDER_TRACKS)[number]

/** The sources that can end on their own: the screen or window, the microphone, the system audio. */
export const SOURCE_TRACKS = ['video', 'mic', 'system'] as const

export type SourceTrack = (typeof SOURCE_TRACKS)[number]

/** The two sources of audio that are mixed, and that have a level and a meter each. */
export const AUDIO_SOURCES = ['mic', 'system'] as const

export type AudioSource = (typeof AUDIO_SOURCES)[number]

/**
 * What the window found of the system audio: `active` (a live loopback track), `unavailable` (it was
 * asked for and is not there) or `off` (it was not asked for).
 */
export const SYSTEM_AUDIO_STATES = ['active', 'unavailable', 'off'] as const

export type SystemAudioState = (typeof SYSTEM_AUDIO_STATES)[number]

/**
 * The most bytes one chunk may hold. A slice of a second is a few hundred KiB, so this is far above
 * anything real: it only keeps a broken page from handing main something absurd. A chunk that big is
 * refused, not cut, because half a chunk would corrupt the file.
 */
export const MAX_CHUNK_BYTES = 64 * 1024 * 1024

/** Linear gain of a source: 1 leaves the signal alone, 0 mutes it, 4 is +12 dB. */
export const MIN_GAIN = 0
export const MAX_GAIN = 4

/** Frames per second asked of the screen capture. */
export const MAX_FRAME_RATE = 60

/**
 * How much bit rate the video gets (the Quality of Settings, DESIGN_SPEC 4.8): `high` is the full
 * figure of src/capture-renderer/codecs.ts, the others less. The same three words as the MP4 export.
 */
export const VIDEO_QUALITIES = ['high', 'medium', 'low'] as const
export type VideoQuality = (typeof VIDEO_QUALITIES)[number]

/**
 * The file a recording ends as (the Format of Settings, DESIGN_SPEC 4.8). `webm` is the remux of what
 * was recorded (docs/plan/02 section 1, the default); `mp4` is that remux exported to H.264 and AAC.
 */
export const OUTPUT_FORMATS = ['webm', 'mp4'] as const
export type OutputFormat = (typeof OUTPUT_FORMATS)[number]
