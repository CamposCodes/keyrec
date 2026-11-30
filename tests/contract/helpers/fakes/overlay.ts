import { vi } from 'vitest'
import { setRegionSelector, type RegionSelector } from '../../../../src/main/capture/region'
import type { OverlaySetup } from '../../../../src/shared/ipc/overlay'
import { defineDomainFake, type Scenario } from '../domain-fake'

// The `overlay` domain (CAP-08): what the region overlay pages report. Each handler hands the call to
// the region selector (`getRegionSelector()`) with the id of the sender, and the selector decides
// whether that sender is an overlay window of main's. `setRegionSelector` replaces it with a stand-in
// that has the four calls the handlers make and accepts every sender, which is the state of an
// overlay that main has opened; what the real selector does with a selection is the job of
// src/main/capture/region.test.ts, and a page that is not an overlay is the router's sender check here.
//
// `overlay.ready` is the one call that answers, and its answer is a union of three setups (a window over
// the live screen, a still frame on Wayland, the frame drawn around a recording), so there is one
// scenario for each, and every valid sample is run under all three.

function scenario(name: string, answer: OverlaySetup): Scenario {
  return {
    name,
    setup() {
      const selector = {
        receiveReady: vi.fn((): OverlaySetup => answer),
        receiveBegin: vi.fn(),
        receiveConfirm: vi.fn(),
        receiveCancel: vi.fn(),
        dispose: vi.fn(),
      }
      setRegionSelector(selector as unknown as RegionSelector)
      return () => {
        setRegionSelector(undefined)
      }
    },
  }
}

export default defineDomainFake({
  scenarios: [
    scenario('a window over the live screen', {
      mode: 'select',
      locale: 'en',
      scaleFactor: 2,
      initialBox: true,
    }),
    scenario('a still frame, as on Wayland', {
      mode: 'still',
      locale: 'pt-BR',
      still: {
        mimeType: 'image/png',
        width: 1920,
        height: 1080,
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      },
      initialBox: false,
    }),
    scenario('the frame around a recording', {
      mode: 'frame',
      locale: 'en',
      outline: { x: 0, y: 0, width: 640, height: 360 },
    }),
  ],
})
