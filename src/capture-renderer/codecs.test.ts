import { describe, expect, it } from 'vitest'
import { CaptureError } from './errors'
import { negotiateMimeTypes, videoBitsPerSecond } from './codecs'

// Codec negotiation (docs/plan/02 section 1): VP9, else VP8, with Opus; no H.264.

const supports =
  (...types: string[]) =>
  (mimeType: string): boolean =>
    types.includes(mimeType)

const ALL = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'audio/webm;codecs=opus',
]

describe('negotiateMimeTypes', () => {
  it('picks VP9 with Opus for the screen with sound, and Opus alone for the sidecar', () => {
    expect(negotiateMimeTypes({ video: true, audio: true }, supports(...ALL))).toEqual({
      video: 'video/webm;codecs=vp9,opus',
      audio: 'audio/webm;codecs=opus',
    })
  })

  it('falls back to VP8 when the browser cannot encode VP9', () => {
    const vp8Only = ALL.filter((type) => !type.includes('vp9'))
    expect(negotiateMimeTypes({ video: true, audio: true }, supports(...vp8Only))).toEqual({
      video: 'video/webm;codecs=vp8,opus',
      audio: 'audio/webm;codecs=opus',
    })
    expect(negotiateMimeTypes({ video: true, audio: false }, supports(...vp8Only))).toEqual({
      video: 'video/webm;codecs=vp8',
    })
  })

  it('names no audio codec for a screen without sound, and makes no sidecar', () => {
    expect(negotiateMimeTypes({ video: true, audio: false }, supports(...ALL))).toEqual({
      video: 'video/webm;codecs=vp9',
    })
  })

  it('makes no screen recorder for an audio-only recording', () => {
    expect(negotiateMimeTypes({ video: false, audio: true }, supports(...ALL))).toEqual({
      audio: 'audio/webm;codecs=opus',
    })
  })

  it('never offers H.264, even when the browser says it can encode it', () => {
    const withH264 = [...ALL, 'video/webm;codecs=h264,opus', 'video/mp4;codecs=avc1']
    const plan = negotiateMimeTypes({ video: true, audio: true }, supports(...withH264))
    expect(JSON.stringify(plan)).not.toMatch(/h264|avc1|mp4/iu)
    // And when VP9 and VP8 are both gone, H.264 is not a way out.
    expect(() =>
      negotiateMimeTypes({ video: true, audio: true }, supports('video/webm;codecs=h264,opus')),
    ).toThrow(CaptureError)
  })

  it('rejects with CAP_E_ENCODER when a track that is needed cannot be encoded', () => {
    for (const needed of [
      { video: true, audio: false },
      { video: false, audio: true },
    ] as const) {
      let thrown: unknown
      try {
        negotiateMimeTypes(needed, supports())
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(CaptureError)
      expect((thrown as CaptureError).code).toBe('CAP_E_ENCODER')
    }
    // Opus alone is missing, though the video is fine.
    expect(() =>
      negotiateMimeTypes({ video: true, audio: true }, supports('video/webm;codecs=vp9,opus')),
    ).toThrow(/Opus/u)
  })

  it('asks the browser about nothing it does not need', () => {
    const asked: string[] = []
    negotiateMimeTypes({ video: false, audio: true }, (mimeType) => {
      asked.push(mimeType)
      return true
    })
    expect(asked).toEqual(['audio/webm;codecs=opus'])
  })
})

describe('videoBitsPerSecond', () => {
  it('is about 2.5 Mbit/s for 1080p at 30 fps', () => {
    expect(videoBitsPerSecond(1920, 1080, 30)).toBe(2_488_320)
  })

  it('grows with the size and the rate', () => {
    expect(videoBitsPerSecond(2560, 1440, 30)).toBeGreaterThan(videoBitsPerSecond(1920, 1080, 30))
    expect(videoBitsPerSecond(1920, 1080, 60)).toBeGreaterThan(videoBitsPerSecond(1920, 1080, 30))
  })

  it('gives the Quality of Settings its share: high all of it, medium and low less', () => {
    const high = videoBitsPerSecond(2560, 1440, 30)
    expect(videoBitsPerSecond(2560, 1440, 30, 'high')).toBe(high)
    expect(videoBitsPerSecond(2560, 1440, 30, 'medium')).toBe(Math.round(high * 0.6))
    expect(videoBitsPerSecond(2560, 1440, 30, 'low')).toBe(Math.round(high * 0.35))
    expect(videoBitsPerSecond(320, 180, 30, 'low')).toBe(1_000_000)
  })

  it('keeps a tiny window sharp and a huge screen from filling the disk', () => {
    expect(videoBitsPerSecond(320, 180, 30)).toBe(1_000_000)
    expect(videoBitsPerSecond(7680, 4320, 60)).toBe(8_000_000)
  })

  it('takes the lower end when the browser did not say how big the screen is', () => {
    expect(videoBitsPerSecond(undefined, 1080, 30)).toBe(1_000_000)
    expect(videoBitsPerSecond(1920, undefined, 30)).toBe(1_000_000)
    expect(videoBitsPerSecond(1920, 1080, undefined)).toBe(1_000_000)
  })
})
