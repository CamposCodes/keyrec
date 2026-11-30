import { i18n } from '../../shared/i18n/instance'
import { disposeRegionSelector, getRegionSelector, setRegionHost } from '../capture/region'
import { createElectronRegionHost } from '../capture/region-host'
import { defineModule } from '../lifecycle'

// The region overlays (CAP-08).
//
//  - `ready` tells the app how to open the overlay windows. It opens nothing: the windows are made when
//    the recording machine (CAP-09) asks for a selection, and are closed again when the person has chosen.
//    A test build opens them quietly (never given the keyboard, and the mouse goes through them), so that
//    an E2E run does not take the keyboard and the mouse of whoever is working on the machine.
//  - `start`, in a test build only, puts the selector on `globalThis` for an E2E test to drive, because
//    the machine that drives it for real does not exist yet (../capture/region-test-handle.ts).
//  - `dispose` closes whatever is up on quit.
//
// What the selector does is in ../capture/region.ts, the Electron windows in ../capture/region-host.ts,
// and the handlers that answer the pages in ../ipc/handlers/overlay.ts, which find the same selector.
// The language that the pages are told is the one of the main-process translator, which the settings
// module keeps in step with `general.language`.

let removeTestHandle: (() => void) | undefined

export default defineModule({
  name: 'region',

  async ready() {
    const host = createElectronRegionHost({ locale: () => i18n.locale })
    // Test builds only: the mode is fixed when the bundle is built, so a production bundle has neither
    // this branch nor ../capture/region-test-handle.ts.
    if (import.meta.env.MODE === 'test') {
      const { quietRegionHost } = await import('../capture/region-test-handle')
      setRegionHost(quietRegionHost(host))
    } else {
      setRegionHost(host)
    }
  },

  async start() {
    // Test builds only. The mode is fixed when the bundle is built, so a production bundle has neither
    // this call nor ../capture/region-test-handle.ts, and a test build keeps that file in a chunk of its
    // own, as the pop-up does with its handle (../windows/test-handle.ts).
    if (import.meta.env.MODE === 'test') {
      const { exposeRegionForTests } = await import('../capture/region-test-handle')
      removeTestHandle = exposeRegionForTests(getRegionSelector())
    }
  },

  dispose() {
    removeTestHandle?.()
    removeTestHandle = undefined
    disposeRegionSelector()
    setRegionHost(undefined)
  },
})
