import { describe, expect, it } from 'vitest'
import { captureRequestSchema } from '../../shared/ipc/recorder'
import { frameCrop } from './crop'

const region = { x: 320, y: 180, width: 640, height: 360, displayWidth: 1920, displayHeight: 1080 }

describe('capture region', () => {
  it('maps physical pixels to a downscaled incoming frame', () => {
    expect(frameCrop(region, 960, 540)).toEqual({ x: 160, y: 90, width: 320, height: 180 })
  })

  it('rejects regions outside the selected source and unaligned edges', () => {
    const request = (x: number) => ({
      video: { frameRate: 30, region: { ...region, x } },
      mic: null,
      systemAudio: null,
    })
    expect(captureRequestSchema.safeParse(request(320)).success).toBe(true)
    expect(captureRequestSchema.safeParse(request(321)).success).toBe(false)
    expect(captureRequestSchema.safeParse(request(1920)).success).toBe(false)
  })
})
