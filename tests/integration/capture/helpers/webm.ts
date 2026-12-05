// A reader of the WebM that a MediaRecorder writes: just enough of EBML and Matroska to say whether
// the chunks that reached main make one whole stream, and what is in it. The capture test uses it
// because the pinned ffmpeg is not always there (CAP-02 fetches it on demand), and because what it
// has to prove is about the stream itself: that no chunk was lost, repeated or swapped on the way
// from the page to the file, which shows as a damaged element, a gap, or timestamps that go back.
//
// What it reads:
//   - the EBML header and its DocType,
//   - the tracks (number, type, codec),
//   - every Cluster, with its Timecode, and every SimpleBlock and Block in it, with the track, the
//     absolute time in milliseconds (cluster time plus the block's own offset, times the timecode
//     scale of the Segment Info) and whether it is a key frame.
// A MediaRecorder writes in live mode: the Segment and the Clusters have no size ("unknown", all
// ones), and a Cluster ends where the next Cluster begins. A file made by ffmpeg has sizes. Both are
// read. A stream that stops in the middle of an element, which is what a crash leaves, is read as far
// as it goes and flagged `truncated`.
//
// This file is for tests: it favours being short and clear over being fast, and it is not a general
// Matroska parser (no lacing, no EBML void checks, no Cues).

const EBML = 0x1a45dfa3
const DOC_TYPE = 0x4282
const SEGMENT = 0x18538067
const INFO = 0x1549a966
const TIMECODE_SCALE = 0x2ad7b1
const TRACKS = 0x1654ae6b
const TRACK_ENTRY = 0xae
const TRACK_NUMBER = 0xd7
const TRACK_TYPE = 0x83
const CODEC_ID = 0x86
const CLUSTER = 0x1f43b675
const TIMECODE = 0xe7
const SIMPLE_BLOCK = 0xa3
const BLOCK_GROUP = 0xa0
const BLOCK = 0xa1

/** The elements that sit directly in a Segment: a Cluster of unknown size ends at the next of them. */
const LEVEL_ONE: ReadonlySet<number> = new Set([
  0x114d9b74, // SeekHead
  INFO,
  TRACKS,
  CLUSTER,
  0x1c53bb6b, // Cues
  0x1043a770, // Chapters
  0x1254c367, // Tags
  0x1941a469, // Attachments
])

export interface WebmTrack {
  readonly number: number
  readonly type: 'video' | 'audio' | 'other'
  readonly width?: number
  readonly height?: number
  readonly codec: string
}

export interface WebmBlock {
  readonly track: number
  /** Absolute time in milliseconds. */
  readonly ms: number
  readonly keyframe: boolean
  readonly bytes: number
}

export interface WebmReport {
  /** The stream starts with an EBML header whose DocType is `webm`. */
  readonly header: boolean
  readonly docType: string | undefined
  readonly tracks: readonly WebmTrack[]
  readonly clusters: number
  readonly blocks: readonly WebmBlock[]
  /** The stream ends in the middle of an element. */
  readonly truncated: boolean
  /** What was found that a whole stream does not have. Empty for a good one. */
  readonly problems: readonly string[]
}

interface Context {
  readonly tracks: WebmTrack[]
  readonly blocks: WebmBlock[]
  readonly problems: string[]
  docType: string | undefined
  clusters: number
  truncated: boolean
  /** Nanoseconds per timecode tick. The default of Matroska is a millisecond. */
  scale: number
  clusterTicks: number
  entry: { number?: number; type?: number; codec?: string; width?: number; height?: number }
}

interface Read<T> {
  readonly value: T
  readonly length: number
}

function leadingZeros(byte: number): number {
  let count = 0
  for (let mask = 0x80; mask > 0 && (byte & mask) === 0; mask >>= 1) count += 1
  return count
}

/** An element ID: 1 to 4 bytes, the length marker kept as part of the value. */
function readId(bytes: Uint8Array, at: number): Read<number> | undefined {
  const first = bytes[at]
  if (first === undefined || first === 0) return undefined
  const length = leadingZeros(first) + 1
  if (length > 4 || at + length > bytes.length) return undefined
  let value = 0
  for (let index = 0; index < length; index += 1) value = value * 256 + (bytes[at + index] ?? 0)
  return { value, length }
}

/** A size or a track number: 1 to 8 bytes, the marker removed. `unknown` is a size of all ones. */
function readVint(
  bytes: Uint8Array,
  at: number,
): Read<{ readonly value: number; readonly unknown: boolean }> | undefined {
  const first = bytes[at]
  if (first === undefined || first === 0) return undefined
  const length = leadingZeros(first) + 1
  if (at + length > bytes.length) return undefined
  let value = first & (0xff >> length)
  let allOnes = value === 0xff >> length
  for (let index = 1; index < length; index += 1) {
    const byte = bytes[at + index] ?? 0
    value = value * 256 + byte
    if (byte !== 0xff) allOnes = false
  }
  return { value: { value, unknown: allOnes }, length }
}

function readUnsigned(bytes: Uint8Array, start: number, end: number): number {
  let value = 0
  for (let index = start; index < end; index += 1) value = value * 256 + (bytes[index] ?? 0)
  return value
}

function readText(bytes: Uint8Array, start: number, end: number): string {
  return Buffer.from(bytes.subarray(start, end)).toString('latin1').replace(/\0+$/u, '')
}

const TRACK_TYPES: Readonly<Record<number, WebmTrack['type']>> = { 1: 'video', 2: 'audio' }

function readBlock(
  bytes: Uint8Array,
  start: number,
  end: number,
  keyframe: boolean,
  ctx: Context,
): void {
  const track = readVint(bytes, start)
  if (track === undefined || start + track.length + 3 > end) {
    ctx.problems.push(`a block at byte ${start} is too short to have a header`)
    return
  }
  const at = start + track.length
  let offset = ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0)
  if (offset >= 0x8000) offset -= 0x10000
  const flags = bytes[at + 2] ?? 0
  ctx.blocks.push({
    track: track.value.value,
    ms: ((ctx.clusterTicks + offset) * ctx.scale) / 1_000_000,
    keyframe: keyframe && (flags & 0x80) !== 0,
    bytes: end - (at + 3),
  })
}

/**
 * Walks the elements from `start` to `end`. Returns where it stopped: `end`, or the start of the
 * element that ended an unknown-size Cluster.
 */
function walk(
  bytes: Uint8Array,
  start: number,
  end: number,
  parent: number | undefined,
  ctx: Context,
): number {
  let at = start
  while (at < end) {
    const id = readId(bytes, at)
    if (id === undefined) {
      ctx.truncated = true
      return end
    }
    // An unknown-size Cluster ends where the next element of the Segment begins.
    if (parent === CLUSTER && LEVEL_ONE.has(id.value)) return at
    const size = readVint(bytes, at + id.length)
    if (size === undefined) {
      ctx.truncated = true
      return end
    }
    const dataStart = at + id.length + size.length
    const declaredEnd = size.value.unknown ? end : dataStart + size.value.value
    const dataEnd = Math.min(declaredEnd, end)
    if (declaredEnd > end) ctx.truncated = true

    switch (id.value) {
      case EBML:
      case TRACKS:
      case INFO:
      case BLOCK_GROUP:
        walk(bytes, dataStart, dataEnd, id.value, ctx)
        break
      case SEGMENT:
        walk(bytes, dataStart, dataEnd, SEGMENT, ctx)
        break
      case TRACK_ENTRY: {
        ctx.entry = {}
        walk(bytes, dataStart, dataEnd, TRACK_ENTRY, ctx)
        const { number, type, codec } = ctx.entry
        if (number !== undefined) {
          ctx.tracks.push({
            ...(ctx.entry.width === undefined ? {} : { width: ctx.entry.width }),
            ...(ctx.entry.height === undefined ? {} : { height: ctx.entry.height }),
            number,
            type: TRACK_TYPES[type ?? 0] ?? 'other',
            codec: codec ?? '',
          })
        } else {
          ctx.problems.push('a track entry has no track number')
        }
        break
      }
      case CLUSTER: {
        ctx.clusters += 1
        ctx.clusterTicks = 0
        const stopped = walk(bytes, dataStart, dataEnd, CLUSTER, ctx)
        // An unknown size ends where the walk stopped; a known one, at its end.
        if (size.value.unknown) {
          at = stopped
          continue
        }
        break
      }
      case DOC_TYPE:
        ctx.docType = readText(bytes, dataStart, dataEnd)
        break
      case TIMECODE_SCALE:
        ctx.scale = readUnsigned(bytes, dataStart, dataEnd)
        break
      case TRACK_NUMBER:
        ctx.entry.number = readUnsigned(bytes, dataStart, dataEnd)
        break
      case TRACK_TYPE:
        ctx.entry.type = readUnsigned(bytes, dataStart, dataEnd)
        break
      case 0xe0: // Video
        walk(bytes, dataStart, dataEnd, 0xe0, ctx)
        break
      case 0xb0: // PixelWidth
        ctx.entry.width = readUnsigned(bytes, dataStart, dataEnd)
        break
      case 0xba: // PixelHeight
        ctx.entry.height = readUnsigned(bytes, dataStart, dataEnd)
        break
      case CODEC_ID:
        ctx.entry.codec = readText(bytes, dataStart, dataEnd)
        break
      case TIMECODE:
        if (parent === CLUSTER) ctx.clusterTicks = readUnsigned(bytes, dataStart, dataEnd)
        break
      // A block that is cut is not a block: its picture or its sound is not whole.
      case SIMPLE_BLOCK:
        if (declaredEnd <= end) readBlock(bytes, dataStart, dataEnd, true, ctx)
        break
      case BLOCK:
        if (declaredEnd <= end) readBlock(bytes, dataStart, dataEnd, false, ctx)
        break
      default:
        break
    }
    at = dataEnd
  }
  return end
}

/** Reads a WebM stream. Never throws: what is wrong with the bytes is in the report. */
export function parseWebm(bytes: Uint8Array): WebmReport {
  const ctx: Context = {
    tracks: [],
    blocks: [],
    problems: [],
    docType: undefined,
    clusters: 0,
    truncated: false,
    scale: 1_000_000,
    clusterTicks: 0,
    entry: {},
  }
  const first = readId(bytes, 0)
  const header = first?.value === EBML
  if (!header) ctx.problems.push('the stream does not start with an EBML header')
  walk(bytes, 0, bytes.length, undefined, ctx)
  if (header && ctx.docType !== 'webm') {
    ctx.problems.push(`the DocType is ${ctx.docType ?? '(missing)'}, not webm`)
  }
  return {
    header,
    docType: ctx.docType,
    tracks: ctx.tracks,
    clusters: ctx.clusters,
    blocks: ctx.blocks,
    truncated: ctx.truncated,
    problems: ctx.problems,
  }
}

/** The blocks of one track, in the order they are in the stream. */
export function blocksOf(report: WebmReport, type: WebmTrack['type']): WebmBlock[] {
  const numbers = new Set(
    report.tracks.filter((track) => track.type === type).map((track) => track.number),
  )
  return report.blocks.filter((block) => numbers.has(block.track))
}

/** True when no block of the track is earlier than the one before it: nothing was swapped or repeated. */
export function isMonotonic(blocks: readonly WebmBlock[]): boolean {
  return blocks.every((block, index) => index === 0 || block.ms >= (blocks[index - 1]?.ms ?? 0))
}
