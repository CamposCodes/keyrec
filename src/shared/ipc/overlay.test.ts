import { describe, expect, expectTypeOf, it } from 'vitest'
import { SUPPORTED_LOCALES } from '../i18n/locales'
import { buildRegistry, checkSamples, expectedApiKeys, type KeyrecApi } from './core'
import { registry } from './index'
import * as overlayDomain from './overlay'
import {
  MAX_STILL_BYTES,
  MAX_STILL_SIDE,
  OVERLAY_CANCEL_REASONS,
  overlayCancelSchema,
  overlayCommandSchema,
  overlayConfirmSchema,
  overlayRectSchema,
  overlaySetupSchema,
  STILL_MIME_TYPES,
  stillFrameSchema,
  viewportSchema,
  type OverlayCommand,
  type OverlaySetup,
} from './overlay'

// The `overlay` IPC domain (CAP-08). The generic contract suite (TEST-05) checks every domain; this
// is the check for this one with the checker that ARCH-06 ships, plus what no generic suite knows:
// the three setups a page can get, the limits of a still frame, and what a confirm may carry.

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

const still = { mimeType: 'image/png', width: 1920, height: 1080, bytes: PNG }

describe('the overlay IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './overlay.ts': overlayDomain })).toEqual([])
  })

  it('declares the calls of a page and one command event', () => {
    const own = buildRegistry({ './overlay.ts': overlayDomain.contract })
    expect([...own.invoke.keys()].sort()).toEqual([
      'overlay.begin',
      'overlay.cancel',
      'overlay.confirm',
      'overlay.ready',
    ])
    expect([...own.events.keys()]).toEqual(['overlay.command'])
    expect(expectedApiKeys(own)).toEqual({
      overlay: ['begin', 'cancel', 'confirm', 'onCommand', 'ready'],
    })
  })

  it('answers a ready with a setup, and the other three with nothing', () => {
    const own = buildRegistry({ './overlay.ts': overlayDomain.contract })
    expect(own.invoke.get('overlay.ready')?.response).toBe(overlaySetupSchema)
    for (const channel of ['overlay.begin', 'overlay.confirm', 'overlay.cancel']) {
      const info = own.invoke.get(channel)
      expect(info?.response.safeParse(undefined).success, channel).toBe(true)
      expect(info?.response.safeParse({}).success, channel).toBe(false)
    }
  })

  it('is part of the registry of the app, and its names clash with no other domain', () => {
    expect(registry.domains.has('overlay')).toBe(true)
    expect(registry.invoke.has('overlay.confirm')).toBe(true)
    expect(registry.events.has('overlay.command')).toBe(true)
  })

  it('types the page API: ready gives a setup, onCommand hands over the command', () => {
    type Api = KeyrecApi['overlay']
    expectTypeOf<Awaited<ReturnType<Api['ready']>>>().toEqualTypeOf<OverlaySetup>()
    expectTypeOf<Parameters<Parameters<Api['onCommand']>[0]>[0]>().toEqualTypeOf<OverlayCommand>()
    expectTypeOf<Parameters<Api['cancel']>[0]>().toEqualTypeOf<{ reason: 'escape' | 'pointer' }>()
  })

  it('names the two ways to leave a selection', () => {
    expect([...OVERLAY_CANCEL_REASONS]).toEqual(['escape', 'pointer'])
    expect(overlayCancelSchema.safeParse({ reason: 'escape' }).success).toBe(true)
    expect(overlayCancelSchema.safeParse({ reason: 'displays-changed' }).success).toBe(false)
  })
})

describe('the setup of a page', () => {
  const locale = 'pt-BR'

  it('is a live selection for one display: its scale, and whether to start with a box', () => {
    const setup = { mode: 'select', locale, scaleFactor: 1.25, initialBox: true }
    expect(overlaySetupSchema.safeParse(setup).success).toBe(true)
    expect(overlaySetupSchema.safeParse({ ...setup, scaleFactor: 0 }).success).toBe(false)
    expect(overlaySetupSchema.safeParse({ ...setup, scaleFactor: 17 }).success).toBe(false)
    expect(overlaySetupSchema.safeParse({ ...setup, scaleFactor: Number.NaN }).success).toBe(false)
    expect(overlaySetupSchema.safeParse({ ...setup, initialBox: undefined }).success).toBe(false)
    // The page is not told which display it is on.
    expect(overlaySetupSchema.safeParse({ ...setup, displayId: 2 }).success).toBe(false)
  })

  it('is a selection on a still frame, with the picture and the size of the screen it came from', () => {
    const setup = { mode: 'still', locale, still, initialBox: false }
    expect(overlaySetupSchema.safeParse(setup).success).toBe(true)
    expect(overlaySetupSchema.safeParse({ ...setup, still: undefined }).success).toBe(false)
    expect(overlaySetupSchema.safeParse({ ...setup, scaleFactor: 1 }).success).toBe(false)
  })

  it('is the outline of a recording frame', () => {
    const setup = { mode: 'frame', locale, outline: { x: 10, y: 10, width: 500, height: 300 } }
    expect(overlaySetupSchema.safeParse(setup).success).toBe(true)
    expect(overlaySetupSchema.safeParse({ ...setup, outline: undefined }).success).toBe(false)
    expect(overlaySetupSchema.safeParse({ ...setup, initialBox: true }).success).toBe(false)
  })

  it('names one of the languages of the app, and one of three modes', () => {
    for (const language of SUPPORTED_LOCALES) {
      expect(
        overlaySetupSchema.safeParse({
          mode: 'select',
          locale: language,
          scaleFactor: 1,
          initialBox: false,
        }).success,
      ).toBe(true)
    }
    expect(
      overlaySetupSchema.safeParse({
        mode: 'select',
        locale: 'fr',
        scaleFactor: 1,
        initialBox: false,
      }).success,
    ).toBe(false)
    expect(overlaySetupSchema.safeParse({ mode: 'record', locale }).success).toBe(false)
  })
})

describe('a still frame', () => {
  it('is a picture that an <img> shows, with the pixels of its screen', () => {
    for (const mimeType of STILL_MIME_TYPES) {
      expect(stillFrameSchema.safeParse({ ...still, mimeType }).success, mimeType).toBe(true)
    }
    expect(stillFrameSchema.safeParse({ ...still, mimeType: 'image/gif' }).success).toBe(false)
    expect(stillFrameSchema.safeParse({ ...still, mimeType: 'text/html' }).success).toBe(false)
  })

  it('has bytes that are a Uint8Array, not empty, and not above the limit', () => {
    expect(stillFrameSchema.safeParse({ ...still, bytes: new Uint8Array(0) }).success).toBe(false)
    expect(stillFrameSchema.safeParse({ ...still, bytes: new Uint8Array(1) }).success).toBe(true)
    expect(
      stillFrameSchema.safeParse({ ...still, bytes: new Uint8Array(MAX_STILL_BYTES) }).success,
    ).toBe(true)
    expect(
      stillFrameSchema.safeParse({ ...still, bytes: new Uint8Array(MAX_STILL_BYTES + 1) }).success,
    ).toBe(false)
    // What does not cross the bridge as bytes.
    expect(stillFrameSchema.safeParse({ ...still, bytes: new ArrayBuffer(4) }).success).toBe(false)
    expect(stillFrameSchema.safeParse({ ...still, bytes: [1, 2, 3] }).success).toBe(false)
    expect(stillFrameSchema.safeParse({ ...still, bytes: 'AAAA' }).success).toBe(false)
  })

  it('has a size in whole pixels, from 1 to the limit on each side', () => {
    expect(stillFrameSchema.safeParse({ ...still, width: 0 }).success).toBe(false)
    expect(stillFrameSchema.safeParse({ ...still, height: 1.5 }).success).toBe(false)
    expect(stillFrameSchema.safeParse({ ...still, width: MAX_STILL_SIDE }).success).toBe(true)
    expect(stillFrameSchema.safeParse({ ...still, width: MAX_STILL_SIDE + 1 }).success).toBe(false)
  })
})

describe('what a page sends', () => {
  const rect = { x: 12.5, y: 40, width: 640, height: 360 }
  const viewport = { width: 1280, height: 800 }

  it('confirms a rectangle in DIP of its window, and the size of the window it saw', () => {
    expect(overlayConfirmSchema.safeParse({ rect, viewport }).success).toBe(true)
  })

  it('is not allowed to say which display it is on, or to send anything else', () => {
    expect(overlayConfirmSchema.safeParse({ rect, viewport, displayId: 1 }).success).toBe(false)
    expect(overlayConfirmSchema.safeParse({ rect: { ...rect, scale: 2 }, viewport }).success).toBe(
      false,
    )
  })

  it('refuses numbers that a screen cannot have', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e9]) {
      expect(overlayRectSchema.safeParse({ ...rect, x: bad }).success, String(bad)).toBe(false)
      expect(overlayRectSchema.safeParse({ ...rect, width: bad }).success, String(bad)).toBe(false)
    }
    expect(overlayRectSchema.safeParse({ ...rect, width: -0.5 }).success).toBe(false)
    expect(viewportSchema.safeParse({ width: 0, height: 10 }).success).toBe(false)
    expect(viewportSchema.safeParse({ width: 10, height: -10 }).success).toBe(false)
  })
})

describe('what main sends', () => {
  it('can tell a page to drop its selection, and nothing else yet', () => {
    expect(overlayCommandSchema.safeParse({ type: 'clear' }).success).toBe(true)
    expect(overlayCommandSchema.safeParse({ type: 'close' }).success).toBe(false)
  })
})
