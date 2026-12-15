import { KeyrecError } from '../../shared/errors'
import { START_MIN_BYTES } from '../capture/disk-guard'
import type { FfmpegProgress, MediaProbe } from '../ffmpeg/jobs'

// The rules of the "Import video" feature, as pure functions: what is imported, when a compact copy
// is made, how much disk an import needs and when a compact copy is not worth keeping.

const GIB = 1024 ** 3
const KIB = 1024

/** A video this large or larger gets a compact copy (what Windows Explorer shows as 2,00 GB). */
export const COMPRESS_MIN_BYTES = 2 * GIB
/** A video this long or longer gets a compact copy. */
export const COMPRESS_MIN_DURATION_MS = 2 * 60 * 60 * 1000
/** A video whose average rate is this or lower is already about as small as the copy would be. */
export const COMPRESS_SKIP_BELOW_BPS = 1_000_000
/** The longest video KEYREC imports: whisper holds the whole sound in memory (about 1.4 GB in 6 h). */
export const MAX_IMPORT_DURATION_MS = 6 * 60 * 60 * 1000
/** A compact copy that is, or is on its way to be, more than this share of the original is dropped. */
export const COMPACT_ABANDON_RATIO = 0.9
/** The projection of the size of the copy is trusted after this share of the video... */
export const COMPACT_PROJECTION_MIN_FRACTION = 0.1
/** ...and this much media. */
export const COMPACT_PROJECTION_MIN_MEDIA_MS = 60_000
/** The WAV of a video of unknown length is counted as this much. */
const UNKNOWN_WAV_BYTES = GIB
/** 16 kHz, mono, 16 bits. */
const WAV_BYTES_PER_SECOND = 32_000

/** The video codecs of the probe that KEYREC decodes (ffmpeg's codec names). */
export const IMPORT_VIDEO_CODECS: ReadonlySet<string> = new Set([
  'h264',
  'hevc',
  'vp8',
  'vp9',
  'av1',
])

/** The audio codecs of the probe that KEYREC decodes (ffmpeg's codec names). */
export const IMPORT_AUDIO_CODECS: ReadonlySet<string> = new Set([
  'aac',
  'mp3',
  'opus',
  'vorbis',
  'flac',
  'alac',
  'ac3',
  'eac3',
  'pcm_s16le',
  'pcm_s16be',
  'pcm_s24le',
  'pcm_s24be',
  'pcm_f32le',
  'pcm_f32be',
])

/**
 * Throws the refusal of a probed file, or returns: one video stream at least (IMP_E_FORMAT), one
 * audio stream at least (IMP_E_NO_AUDIO), every stream in a codec of the lists above (IMP_E_CODEC),
 * and no longer than MAX_IMPORT_DURATION_MS (IMP_E_TOO_LONG). The details carry no name.
 */
export function checkProbe(probe: MediaProbe): void {
  if (probe.video.length === 0) {
    throw new KeyrecError('IMP_E_FORMAT', 'The file has no video stream')
  }
  if (probe.audio.length === 0) throw new KeyrecError('IMP_E_NO_AUDIO')
  const unknown = [
    ...probe.video.filter((stream) => !IMPORT_VIDEO_CODECS.has(stream.codec)),
    ...probe.audio.filter((stream) => !IMPORT_AUDIO_CODECS.has(stream.codec)),
  ]
  if (unknown.length > 0) {
    throw new KeyrecError('IMP_E_CODEC', undefined, {
      details: { codecs: unknown.map((stream) => stream.codec) },
    })
  }
  checkDuration(probe.durationMs)
}

/** IMP_E_TOO_LONG for a length over MAX_IMPORT_DURATION_MS; an unknown length passes. */
export function checkDuration(durationMs: number | null): void {
  if (durationMs !== null && durationMs > MAX_IMPORT_DURATION_MS) {
    throw new KeyrecError('IMP_E_TOO_LONG', undefined, { details: { durationMs } })
  }
}

/** The audio stream to transcribe, counted among the audio streams: the default one, or the first. */
export function pickAudioTrack(probe: MediaProbe): number {
  const index = probe.audio.findIndex((stream) => stream.isDefault)
  return index === -1 ? 0 : index
}

/** The average rate of a file in bits per second, or `null` when its length is not known. */
export function averageBitsPerSecond(bytes: number, durationMs: number | null): number | null {
  if (durationMs === null || durationMs <= 0) return null
  return (bytes * 8) / (durationMs / 1000)
}

/** What decides whether a video gets a compact copy. */
export interface CompressionFacts {
  readonly bytes: number
  readonly durationMs: number | null
  /** The average rate that ffmpeg reads from the file (`Duration: ..., bitrate:`), when it says one. */
  readonly bitRateKbps?: number | null
}

/**
 * Whether a video gets a compact copy: 2 GiB or 2 h and more, unless its average rate (the one ffmpeg
 * reads, or the size over the length) is COMPRESS_SKIP_BELOW_BPS or less. A video of unknown length
 * and rate is judged by its size only.
 */
export function shouldCompress(facts: CompressionFacts): boolean {
  const { bytes, durationMs } = facts
  const large = bytes >= COMPRESS_MIN_BYTES
  const long = durationMs !== null && durationMs >= COMPRESS_MIN_DURATION_MS
  if (!large && !long) return false
  const rate =
    facts.bitRateKbps === undefined || facts.bitRateKbps === null
      ? averageBitsPerSecond(bytes, durationMs)
      : facts.bitRateKbps * 1000
  return rate === null || rate > COMPRESS_SKIP_BELOW_BPS
}

/**
 * The free space an import needs on the volume of the recordings: the copy, the WAV (1 GiB when the
 * length is not known), the compact copy at most COMPACT_ABANDON_RATIO of the original when one is
 * made, and the 500 MiB that a recording needs to start.
 */
export function requiredDiskBytes(facts: CompressionFacts): number {
  const { bytes, durationMs } = facts
  const wav =
    durationMs === null
      ? UNKNOWN_WAV_BYTES
      : Math.ceil((durationMs / 1000) * WAV_BYTES_PER_SECOND) + 64 * KIB
  const compact = shouldCompress(facts) ? Math.ceil(COMPACT_ABANDON_RATIO * bytes) : 0
  return bytes + wav + compact + START_MIN_BYTES
}

/**
 * Whether a compact copy that is being made is not worth keeping: it has already written more than
 * COMPACT_ABANDON_RATIO of the original, or, past the first tenth and the first minute, it is on its
 * way to.
 */
export function compactNotWorthIt(
  progress: Pick<FfmpegProgress, 'bytes' | 'fraction' | 'outTimeMs'>,
  originalBytes: number,
): boolean {
  const limit = COMPACT_ABANDON_RATIO * originalBytes
  if (progress.bytes === null) return false
  if (progress.bytes > limit) return true
  const { fraction } = progress
  if (fraction === null || fraction < COMPACT_PROJECTION_MIN_FRACTION) return false
  if (progress.outTimeMs < COMPACT_PROJECTION_MIN_MEDIA_MS) return false
  return progress.bytes / fraction > limit
}
