import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { blocksOf, isMonotonic, parseWebm } from './webm'

// The WebM reader of the capture test, tested on streams made by hand, in the two shapes that exist
// (a MediaRecorder's, in live mode with no sizes; and one with sizes), and on the real files of
// tests/fixtures/media that ffmpeg made.

const fixtures = resolve(import.meta.dirname, '..', '..', '..', 'fixtures', 'media')

function idBytes(id: number): number[] {
  const bytes: number[] = []
  for (let rest = id; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256)
  return bytes
}

/** An element of known size (4 bytes of size) or, with `unknown`, of the "all ones" size. */
function el(id: number, payload: readonly number[], unknown = false): number[] {
  const size = unknown
    ? [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]
    : [
        0x10 | (payload.length >>> 24),
        (payload.length >>> 16) & 0xff,
        (payload.length >>> 8) & 0xff,
        payload.length & 0xff,
      ]
  return [...idBytes(id), ...size, ...payload]
}

const text = (value: string): number[] => [...Buffer.from(value, 'latin1')]

/** A small unsigned number, in as many bytes as it needs (at least `width`). */
function uint(value: number, width = 1): number[] {
  const bytes: number[] = []
  for (let rest = value; rest > 0 || bytes.length < width; rest = Math.floor(rest / 256)) {
    bytes.unshift(rest % 256)
  }
  return bytes
}

const EBML_HEADER = el(0x1a45dfa3, el(0x4282, text('webm')))

function trackEntry(number: number, type: number, codec: string): number[] {
  return el(0xae, [...el(0xd7, uint(number)), ...el(0x83, uint(type)), ...el(0x86, text(codec))])
}

const TRACKS = el(0x1654ae6b, [...trackEntry(1, 1, 'V_VP9'), ...trackEntry(2, 2, 'A_OPUS')])

/** A SimpleBlock for `track` with an offset of `offset` ms in its cluster. */
function simpleBlock(track: number, offset: number, keyframe: boolean, data = [1, 2, 3]): number[] {
  const wire = offset < 0 ? offset + 0x10000 : offset
  return el(0xa3, [0x80 | track, wire >> 8, wire & 0xff, keyframe ? 0x80 : 0, ...data])
}

function cluster(time: number, blocks: readonly number[], unknown = false): number[] {
  return el(0x1f43b675, [...el(0xe7, uint(time, 2)), ...blocks], unknown)
}

/** A whole stream with sizes. */
function sized(): number[] {
  const clusters = [
    ...cluster(0, [
      ...simpleBlock(1, 0, true),
      ...simpleBlock(2, 10, true),
      ...simpleBlock(1, 33, false),
    ]),
    ...cluster(1000, [...simpleBlock(2, -5, true), ...simpleBlock(1, 0, true)]),
  ]
  return [...EBML_HEADER, ...el(0x18538067, [...TRACKS, ...clusters])]
}

/** A MediaRecorder's stream: no size on the Segment, none on the Clusters. */
function live(): number[] {
  return [
    ...EBML_HEADER,
    ...el(
      0x18538067,
      [
        ...TRACKS,
        ...cluster(0, [...simpleBlock(1, 0, true), ...simpleBlock(2, 20, true)], true),
        ...cluster(1000, [...simpleBlock(2, 0, true), ...simpleBlock(1, 33, false)], true),
        ...cluster(2000, [...simpleBlock(1, 0, true)], true),
      ],
      true,
    ),
  ]
}

describe('a stream with sizes', () => {
  const report = parseWebm(Uint8Array.from(sized()))

  it('has the header of a WebM file, and nothing wrong with it', () => {
    expect(report.header).toBe(true)
    expect(report.docType).toBe('webm')
    expect(report.truncated).toBe(false)
    expect(report.problems).toEqual([])
  })

  it('names the tracks by number, type and codec', () => {
    expect(report.tracks).toEqual([
      { number: 1, type: 'video', codec: 'V_VP9' },
      { number: 2, type: 'audio', codec: 'A_OPUS' },
    ])
  })

  it('reads every block with its absolute time, a negative offset included, and its key frame flag', () => {
    expect(report.clusters).toBe(2)
    expect(report.blocks).toEqual([
      { track: 1, ms: 0, keyframe: true, bytes: 3 },
      { track: 2, ms: 10, keyframe: true, bytes: 3 },
      { track: 1, ms: 33, keyframe: false, bytes: 3 },
      { track: 2, ms: 995, keyframe: true, bytes: 3 },
      { track: 1, ms: 1000, keyframe: true, bytes: 3 },
    ])
  })

  it('splits the blocks by the type of the track, in the order of the stream', () => {
    expect(blocksOf(report, 'video').map((block) => block.ms)).toEqual([0, 33, 1000])
    expect(blocksOf(report, 'audio').map((block) => block.ms)).toEqual([10, 995])
    expect(blocksOf(report, 'other')).toEqual([])
  })
})

describe('a MediaRecorder stream, which has no sizes', () => {
  const report = parseWebm(Uint8Array.from(live()))

  it('reads the clusters although nothing says where they end', () => {
    expect(report.header).toBe(true)
    expect(report.clusters).toBe(3)
    expect(report.problems).toEqual([])
    expect(report.truncated).toBe(false)
    expect(report.blocks.map((block) => [block.track, block.ms])).toEqual([
      [1, 0],
      [2, 20],
      [2, 1000],
      [1, 1033],
      [1, 2000],
    ])
  })

  it('reads the same stream when it is cut between two clusters', () => {
    const bytes = live()
    const cut = bytes.length - cluster(2000, simpleBlock(1, 0, true), true).length
    const partial = parseWebm(Uint8Array.from(bytes.slice(0, cut)))
    expect(partial.clusters).toBe(2)
    expect(partial.blocks).toHaveLength(4)
  })
})

describe('a stream that is cut', () => {
  it('is read as far as it goes, and says that it ended in the middle of an element', () => {
    const bytes = sized()
    // In the middle of the last block.
    const partial = parseWebm(Uint8Array.from(bytes.slice(0, bytes.length - 2)))
    expect(partial.truncated).toBe(true)
    expect(partial.blocks.map((block) => block.ms)).toEqual([0, 10, 33, 995])
    expect(partial.tracks).toHaveLength(2)
  })

  it('is read as far as it goes when it is cut inside an element id or a size', () => {
    const bytes = live()
    for (const length of [1, 3, 5, 9, 12, 20]) {
      const partial = parseWebm(Uint8Array.from(bytes.slice(0, length)))
      expect(partial.truncated || partial.blocks.length === 0).toBe(true)
    }
  })

  it('has no header when it is empty', () => {
    const report = parseWebm(new Uint8Array())
    expect(report.header).toBe(false)
    expect(report.problems).toContain('the stream does not start with an EBML header')
  })
})

describe('what is not a good stream', () => {
  it('says so for bytes that are not EBML at all', () => {
    const report = parseWebm(Uint8Array.from([0x00, 0x01, 0x02, 0x03]))
    expect(report.header).toBe(false)
    expect(report.blocks).toEqual([])
  })

  it('says so for a file that is Matroska and not WebM', () => {
    const matroska = [...el(0x1a45dfa3, el(0x4282, text('matroska'))), ...el(0x18538067, TRACKS)]
    const report = parseWebm(Uint8Array.from(matroska))
    expect(report.problems).toEqual(['the DocType is matroska, not webm'])
  })

  it('says so for a track entry without a number, and for a block too short to have a header', () => {
    const entry = el(0xae, [...el(0x83, uint(1)), ...el(0x86, text('V_VP8'))])
    const shortBlock = el(0xa3, [0x81, 0x00])
    const report = parseWebm(
      Uint8Array.from([
        ...EBML_HEADER,
        ...el(0x18538067, [...el(0x1654ae6b, entry), ...cluster(0, shortBlock)]),
      ]),
    )
    expect(report.problems).toEqual([
      'a track entry has no track number',
      expect.stringContaining('too short to have a header'),
    ])
  })

  it('reads a track that has no type or codec as another kind of track', () => {
    const entry = el(0xae, el(0xd7, uint(7)))
    const report = parseWebm(
      Uint8Array.from([...EBML_HEADER, ...el(0x18538067, el(0x1654ae6b, entry))]),
    )
    expect(report.tracks).toEqual([{ number: 7, type: 'other', codec: '' }])
  })
})

describe('the timecode scale', () => {
  it('turns ticks into milliseconds', () => {
    const info = el(0x1549a966, el(0x2ad7b1, uint(500_000, 3)))
    const bytes = [
      ...EBML_HEADER,
      ...el(0x18538067, [...info, ...TRACKS, ...cluster(2000, simpleBlock(1, 10, true))]),
    ]
    // 2010 ticks of half a millisecond.
    expect(parseWebm(Uint8Array.from(bytes)).blocks.map((block) => block.ms)).toEqual([1005])
  })
})

describe('time that goes back', () => {
  it('is found: a chunk that was swapped or repeated shows as a block that is earlier than the one before', () => {
    const blocks = (times: number[]): ReturnType<typeof blocksOf> =>
      times.map((ms) => ({ track: 1, ms, keyframe: false, bytes: 1 }))
    expect(isMonotonic(blocks([0, 33, 33, 66]))).toBe(true)
    expect(isMonotonic(blocks([0, 66, 33]))).toBe(false)
    expect(isMonotonic([])).toBe(true)
  })
})

describe('the files that ffmpeg made (tests/fixtures/media)', () => {
  it('reads sample.webm: VP8 and Opus, whole, in time order', () => {
    const report = parseWebm(readFileSync(join(fixtures, 'sample.webm')))
    expect(report.header).toBe(true)
    expect(report.docType).toBe('webm')
    expect(report.problems).toEqual([])
    expect(report.truncated).toBe(false)
    expect(report.tracks.map((track) => [track.type, track.codec])).toEqual(
      expect.arrayContaining([
        ['video', 'V_VP8'],
        ['audio', 'A_OPUS'],
      ]),
    )
    expect(blocksOf(report, 'video').length).toBeGreaterThan(10)
    expect(blocksOf(report, 'audio').length).toBeGreaterThan(10)
    expect(isMonotonic(blocksOf(report, 'video'))).toBe(true)
    expect(isMonotonic(blocksOf(report, 'audio'))).toBe(true)
  })

  it('reads truncated.webm as far as it goes, and says that it was cut', () => {
    const report = parseWebm(readFileSync(join(fixtures, 'truncated.webm')))
    expect(report.header).toBe(true)
    expect(report.truncated).toBe(true)
    expect(report.blocks.length).toBeGreaterThan(0)
  })
})
