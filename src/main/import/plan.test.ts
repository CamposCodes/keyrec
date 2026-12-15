import { describe, expect, it } from 'vitest'
import { isKeyrecError, type ErrorCode } from '../../shared/errors'
import { START_MIN_BYTES } from '../capture/disk-guard'
import type { MediaProbe } from '../ffmpeg/jobs'
import {
  averageBitsPerSecond,
  checkProbe,
  COMPRESS_MIN_BYTES,
  COMPRESS_MIN_DURATION_MS,
  compactNotWorthIt,
  MAX_IMPORT_DURATION_MS,
  pickAudioTrack,
  requiredDiskBytes,
  shouldCompress,
} from './plan'

const HOUR = 3_600_000

function probe(change: Partial<MediaProbe> = {}): MediaProbe {
  return {
    demuxer: 'mov,mp4,m4a,3gp,3g2,mj2',
    durationMs: HOUR,
    bitRateKbps: 4000,
    video: [
      {
        index: 0,
        codec: 'h264',
        width: 1920,
        height: 1080,
        fps: 30,
        pixelFormat: 'yuv420p',
        rotation: 0,
        color: null,
        isDefault: true,
      },
    ],
    audio: [{ index: 1, codec: 'aac', sampleRate: 48_000, channels: 2, isDefault: true }],
    otherStreams: 0,
    ...change,
  }
}

function refusal(input: MediaProbe): ErrorCode | undefined {
  try {
    checkProbe(input)
  } catch (error) {
    return isKeyrecError(error) ? error.code : undefined
  }
  return undefined
}

describe('checkProbe', () => {
  it('accepts H.264 + AAC, HEVC + AC-3, VP9 + Opus, AV1 + FLAC, and PCM', () => {
    expect(refusal(probe())).toBeUndefined()
    for (const [video, audio] of [
      ['hevc', 'ac3'],
      ['vp9', 'opus'],
      ['av1', 'flac'],
      ['vp8', 'vorbis'],
      ['h264', 'pcm_s24le'],
      ['h264', 'mp3'],
      ['hevc', 'eac3'],
      ['h264', 'alac'],
    ]) {
      const input = probe()
      expect(
        refusal({
          ...input,
          video: input.video.map((stream) => ({ ...stream, codec: video ?? '' })),
          audio: input.audio.map((stream) => ({ ...stream, codec: audio ?? '' })),
        }),
      ).toBeUndefined()
    }
  })

  it('IMP_E_FORMAT without a video stream', () => {
    expect(refusal(probe({ video: [] }))).toBe('IMP_E_FORMAT')
  })

  it('IMP_E_NO_AUDIO without an audio stream', () => {
    expect(refusal(probe({ audio: [] }))).toBe('IMP_E_NO_AUDIO')
  })

  it('IMP_E_CODEC for a codec outside the lists, video or audio', () => {
    const input = probe()
    expect(
      refusal({ ...input, video: input.video.map((stream) => ({ ...stream, codec: 'mpeg4' })) }),
    ).toBe('IMP_E_CODEC')
    expect(
      refusal({
        ...input,
        audio: [...input.audio, { ...input.audio[0], index: 2, codec: 'dts' } as never],
      }),
    ).toBe('IMP_E_CODEC')
  })

  it('IMP_E_TOO_LONG over 6 h, and 6 h itself or an unknown length pass', () => {
    expect(refusal(probe({ durationMs: MAX_IMPORT_DURATION_MS + 1 }))).toBe('IMP_E_TOO_LONG')
    expect(refusal(probe({ durationMs: MAX_IMPORT_DURATION_MS }))).toBeUndefined()
    expect(refusal(probe({ durationMs: null }))).toBeUndefined()
  })
})

describe('pickAudioTrack', () => {
  it('takes the default track, or the first', () => {
    const input = probe()
    const track = input.audio[0]
    if (track === undefined) throw new Error('no track')
    expect(
      pickAudioTrack({
        ...input,
        audio: [
          { ...track, isDefault: false },
          { ...track, index: 2, isDefault: true },
        ],
      }),
    ).toBe(1)
    expect(
      pickAudioTrack({
        ...input,
        audio: [
          { ...track, isDefault: false },
          { ...track, index: 2, isDefault: false },
        ],
      }),
    ).toBe(0)
  })
})

describe('shouldCompress', () => {
  const twoHoursAt = (bitsPerSecond: number): number => (bitsPerSecond / 8) * 7200

  it('from 2 GiB, and not one byte under', () => {
    expect(shouldCompress({ bytes: COMPRESS_MIN_BYTES - 1, durationMs: HOUR })).toBe(false)
    expect(shouldCompress({ bytes: COMPRESS_MIN_BYTES, durationMs: HOUR })).toBe(true)
  })

  it('from 2 h, and not one millisecond under', () => {
    const bytes = twoHoursAt(1_500_000)
    expect(shouldCompress({ bytes, durationMs: COMPRESS_MIN_DURATION_MS - 1 })).toBe(false)
    expect(shouldCompress({ bytes, durationMs: COMPRESS_MIN_DURATION_MS })).toBe(true)
  })

  it('not at 1 Mbit/s or less on average, which the copy would not beat', () => {
    expect(
      shouldCompress({ bytes: twoHoursAt(1_000_000), durationMs: COMPRESS_MIN_DURATION_MS }),
    ).toBe(false)
    expect(
      shouldCompress({ bytes: twoHoursAt(1_000_008), durationMs: COMPRESS_MIN_DURATION_MS }),
    ).toBe(true)
    expect(averageBitsPerSecond(twoHoursAt(1_000_000), COMPRESS_MIN_DURATION_MS)).toBe(1_000_000)
  })

  it('takes the average rate that ffmpeg reads from the file over the size over the length', () => {
    const small = { bytes: 1000, durationMs: COMPRESS_MIN_DURATION_MS }
    expect(shouldCompress({ ...small, bitRateKbps: 4000 })).toBe(true)
    expect(shouldCompress({ ...small, bitRateKbps: 1000 })).toBe(false)
    expect(shouldCompress({ ...small, bitRateKbps: null })).toBe(false)
  })

  it('judges a video of unknown length by its size', () => {
    expect(shouldCompress({ bytes: COMPRESS_MIN_BYTES, durationMs: null })).toBe(true)
    expect(shouldCompress({ bytes: COMPRESS_MIN_BYTES - 1, durationMs: null })).toBe(false)
    expect(averageBitsPerSecond(1, null)).toBeNull()
  })
})

describe('requiredDiskBytes', () => {
  it('the copy, the WAV and the 500 MiB of a recording, for a short video', () => {
    expect(requiredDiskBytes({ bytes: 100_000_000, durationMs: 60_000 })).toBe(
      100_000_000 + 60 * 32_000 + 64 * 1024 + START_MIN_BYTES,
    )
  })

  it('and 90% of the original for the compact copy of a long one', () => {
    const bytes = 3_000_000_000
    expect(requiredDiskBytes({ bytes, durationMs: 2 * HOUR })).toBe(
      bytes + 7200 * 32_000 + 64 * 1024 + Math.ceil(0.9 * bytes) + START_MIN_BYTES,
    )
  })

  it('1 GiB for the WAV of a video of unknown length', () => {
    expect(requiredDiskBytes({ bytes: 1000, durationMs: null })).toBe(
      1000 + 1024 ** 3 + START_MIN_BYTES,
    )
  })
})

describe('compactNotWorthIt', () => {
  const original = 1_000_000

  it('once the copy has written more than 90% of the original', () => {
    expect(compactNotWorthIt({ bytes: 900_001, fraction: 0.05, outTimeMs: 1000 }, original)).toBe(
      true,
    )
    expect(
      compactNotWorthIt({ bytes: 900_000, fraction: 0.99, outTimeMs: 600_000 }, original),
    ).toBe(true)
  })

  it('by its projection, only past a tenth and a minute of media', () => {
    const halfway = { bytes: 460_000, fraction: 0.5 }
    expect(compactNotWorthIt({ ...halfway, outTimeMs: 60_000 }, original)).toBe(true)
    expect(compactNotWorthIt({ ...halfway, outTimeMs: 59_999 }, original)).toBe(false)
    expect(
      compactNotWorthIt({ bytes: 95_000, fraction: 0.099, outTimeMs: 600_000 }, original),
    ).toBe(false)
    expect(compactNotWorthIt({ bytes: 300_000, fraction: 0.5, outTimeMs: 600_000 }, original)).toBe(
      false,
    )
  })

  it('never without the bytes', () => {
    expect(compactNotWorthIt({ bytes: null, fraction: 0.9, outTimeMs: 600_000 }, original)).toBe(
      false,
    )
  })
})
