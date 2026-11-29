import type { TrackId } from './manifest'

// Test chunks for the ChunkWriter (CAP-03). A real MediaRecorder chunk is opaque bytes, and a
// writer that loses, repeats or swaps one would not show. These chunks carry their own position,
// so a test can read a `.part` file back and prove what is in it:
//
//   'KRC1'  track  index   length  payload ...
//   4 B     1 B    u32 BE  u32 BE  `length` bytes, each a function of (track, index, position)
//
// `parseChunks` walks a file and checks every byte it can: the chunks are whole, in order, with no
// gap, no repeat and no foreign byte. Only the very end may be a torn chunk, which is what a kill
// in the middle of a write leaves, and even that must be the beginning of the chunk that comes next.
//
// It runs in the tests' own process and in the child process of the crash tests, which loads it
// through Node's type stripping: no enums, no parameter properties. Nothing in the app imports it.

const MAGIC = [0x4b, 0x52, 0x43, 0x31] // "KRC1"
export const CHUNK_HEADER_BYTES = 13

const TRACK_NUMBER: Readonly<Record<TrackId, number>> = { video: 1, audio: 2 }

/** The payload byte at `position` of chunk `index` of `track`. */
function payloadByte(track: TrackId, index: number, position: number): number {
  return (index * 131 + position * 31 + TRACK_NUMBER[track] * 7) & 0xff
}

/** Chunk `index` of `track` with `payloadBytes` bytes of payload. */
export function makeChunk(track: TrackId, index: number, payloadBytes: number): Uint8Array {
  const chunk = new Uint8Array(CHUNK_HEADER_BYTES + payloadBytes)
  const view = new DataView(chunk.buffer)
  chunk.set(MAGIC, 0)
  chunk[4] = TRACK_NUMBER[track]
  view.setUint32(5, index)
  view.setUint32(9, payloadBytes)
  for (let position = 0; position < payloadBytes; position += 1) {
    chunk[CHUNK_HEADER_BYTES + position] = payloadByte(track, index, position)
  }
  return chunk
}

/** A small deterministic random number generator (mulberry32): the same seed gives the same numbers. */
export function randomSequence(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** A payload size for chunk `index` that depends only on the seed, the track and the index. */
export function payloadSize(
  seed: number,
  track: TrackId,
  index: number,
  min: number,
  max: number,
): number {
  const next = randomSequence(
    (seed ^ Math.imul(index + 1, 2_654_435_761) ^ TRACK_NUMBER[track]) >>> 0,
  )
  return min + Math.floor(next() * (max - min + 1))
}

/** Chunks `0 .. count - 1` of a track, as one array of chunks. */
export function makeChunks(
  track: TrackId,
  count: number,
  size: (index: number) => number = () => 64,
): Uint8Array[] {
  return Array.from({ length: count }, (_, index) => makeChunk(track, index, size(index)))
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
  const joined = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    joined.set(part, offset)
    offset += part.byteLength
  }
  return joined
}

export interface ParsedChunks {
  /** Whole chunks, which are chunks `0 .. complete - 1`. */
  readonly complete: number
  /** Bytes of a torn chunk after them. Zero when the file ends on a chunk boundary. */
  readonly tailBytes: number
  /** Bytes of the whole chunks. */
  readonly completeBytes: number
}

/**
 * Reads `bytes` as the stream that chunk 0, 1, 2 ... of `track` make, and throws an Error that says
 * where it first differs. A torn chunk at the very end is allowed and reported in `tailBytes`.
 */
export function parseChunks(bytes: Uint8Array, track: TrackId): ParsedChunks {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 0
  let index = 0
  const fail = (message: string): never => {
    throw new Error(`${track} stream, chunk ${String(index)}, byte ${String(offset)}: ${message}`)
  }

  while (offset < bytes.byteLength) {
    const remaining = bytes.byteLength - offset
    const expectedHeader = makeChunk(track, index, 0)
    // The header, as far as it is there. Its length field is the only part that is not known.
    const known = Math.min(remaining, CHUNK_HEADER_BYTES - 4)
    for (let position = 0; position < known; position += 1) {
      if (bytes[offset + position] !== expectedHeader[position]) {
        fail(
          `header byte ${String(position)} is ${String(bytes[offset + position])}, expected ${String(expectedHeader[position])}`,
        )
      }
    }
    if (remaining < CHUNK_HEADER_BYTES) return finish(offset, remaining, index)

    const length = view.getUint32(offset + 9)
    const available = Math.min(length, remaining - CHUNK_HEADER_BYTES)
    for (let position = 0; position < available; position += 1) {
      const actual = bytes[offset + CHUNK_HEADER_BYTES + position]
      if (actual !== payloadByte(track, index, position)) {
        fail(
          `payload byte ${String(position)} is ${String(actual)}, expected ${String(payloadByte(track, index, position))}`,
        )
      }
    }
    if (remaining < CHUNK_HEADER_BYTES + length) return finish(offset, remaining, index)
    offset += CHUNK_HEADER_BYTES + length
    index += 1
  }
  return finish(offset, 0, index)
}

function finish(completeBytes: number, tailBytes: number, complete: number): ParsedChunks {
  return { complete, tailBytes, completeBytes }
}
