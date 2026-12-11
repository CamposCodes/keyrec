import { describe, expect, it } from 'vitest'
import type { CaptureSource } from '../../shared/ipc/capture-sources'
import { regionSchema, type RecordingRegion } from '../../shared/ipc/recording'
import { regionPreviewOf } from './regionPreview'

const screenOf = (id: string, displayId: string): CaptureSource => ({
  id,
  kind: 'screen',
  name: `Screen ${id}`,
  displayId,
  thumbnail: null,
})

// Two displays of different sizes: a 1920x1080 one listed first, a 2560x1600 (16:10) one second.
const SOURCES: readonly CaptureSource[] = [
  screenOf('screen:1:0', '101'),
  screenOf('screen:2:0', '202'),
  {
    id: 'window:9:0',
    kind: 'window',
    name: 'Editor',
    displayId: '',
    thumbnail: null,
  },
]
// The window is on the first display, at 100%.
const SCREEN = { width: 1920, height: 1080, ratio: 1 }

describe('regionSchema', () => {
  const rect = { x: 40, y: 20, width: 640, height: 360 }

  it('takes a region with its display', () => {
    const region = { ...rect, displayId: 202, displayWidth: 2560, displayHeight: 1600 }
    expect(regionSchema.parse(region)).toEqual(region)
    expect(regionSchema.safeParse({ ...region, displayId: null }).success).toBe(true)
  })

  it('takes a region from before the display fields', () => {
    expect(regionSchema.parse(rect)).toEqual(rect)
  })

  it('refuses a half or invalid display size', () => {
    expect(regionSchema.safeParse({ ...rect, displayWidth: 2560 }).success).toBe(false)
    expect(regionSchema.safeParse({ ...rect, displayHeight: 1600 }).success).toBe(false)
    expect(regionSchema.safeParse({ ...rect, displayWidth: 0, displayHeight: 1600 }).success).toBe(
      false,
    )
    expect(regionSchema.safeParse({ ...rect, displayId: '202' }).success).toBe(false)
  })
})

describe('regionPreviewOf', () => {
  it('draws the region on the display it was chosen on, in that display’s shape', () => {
    const region: RecordingRegion = {
      x: 1280,
      y: 800,
      width: 640,
      height: 400,
      displayId: 202,
      displayWidth: 2560,
      displayHeight: 1600,
    }
    expect(regionPreviewOf(region, SOURCES, SCREEN)).toEqual({
      tileId: 'screen:2:0',
      x: 0.5,
      y: 0.5,
      width: 0.25,
      height: 0.25,
      aspect: 1.6,
      size: '640 × 400',
    })
  })

  it('tells two displays of different sizes apart', () => {
    const region: RecordingRegion = {
      x: 960,
      y: 540,
      width: 480,
      height: 270,
      displayId: 101,
      displayWidth: 1920,
      displayHeight: 1080,
    }
    const preview = regionPreviewOf(region, SOURCES, { width: 1280, height: 800, ratio: 2 })
    expect(preview).toMatchObject({ tileId: 'screen:1:0', x: 0.5, y: 0.5, width: 0.25 })
    expect(preview?.aspect).toBeCloseTo(16 / 9)
  })

  it('estimates an old region (no display fields) on the first screen, as before', () => {
    const region: RecordingRegion = { x: 960, y: 540, width: 480, height: 270 }
    const preview = regionPreviewOf(region, SOURCES, SCREEN)
    expect(preview).toMatchObject({ tileId: 'screen:1:0', x: 0.5, y: 0.5, width: 0.25 })
    expect(preview?.aspect).toBeCloseTo(16 / 9)
  })

  it('estimates when the display is no longer listed, or is a still frame', () => {
    const gone: RecordingRegion = {
      x: 0,
      y: 0,
      width: 640,
      height: 400,
      displayId: 999,
      displayWidth: 2560,
      displayHeight: 1600,
    }
    expect(regionPreviewOf(gone, SOURCES, SCREEN)?.tileId).toBe('screen:1:0')
    expect(regionPreviewOf({ ...gone, displayId: null }, SOURCES, SCREEN)?.tileId).toBe(
      'screen:1:0',
    )
  })

  it('has no preview without a screen', () => {
    expect(regionPreviewOf({ x: 0, y: 0, width: 2, height: 2 }, [], SCREEN)).toBeNull()
  })
})
