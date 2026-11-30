import { defineModule } from '../lifecycle'
import { disposeDisplayMediaController, getDisplayMediaController } from '../capture/display-media'

// The display-media handler (CAP-05): registers it on the default session, which every window of the
// app uses (src/main/windows/factory.ts), and puts Electron's default back on quit. What the handler
// does, and how the recording machine arms it, is in ../capture/display-media.ts.
//
// `ready` is early enough: the capture window does not exist yet, and a request that arrives with no
// plan armed is refused. It runs after the `testing` module (order -2000) in a test build, so that
// TEST-02's `sources` seam, which wraps `session.setDisplayMediaRequestHandler`, sees the
// registration. It does not touch Chromium's command line: the flags that capture needs (fake
// devices in a test run) belong to the `testing` module, and Linux v1 has no system audio, so no
// Chromium feature is switched on for it.

export default defineModule({
  name: 'display-media',

  ready() {
    getDisplayMediaController().install()
  },

  dispose() {
    disposeDisplayMediaController()
  },
})
