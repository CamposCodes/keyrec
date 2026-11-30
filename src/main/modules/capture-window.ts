import { app } from 'electron'
import { disposeCaptureWindow, setCaptureHost } from '../capture/capture-window'
import { applyCaptureSwitches, createElectronCaptureHost } from '../capture/capture-window-host'
import { defineModule } from '../lifecycle'

// The hidden capture window (CAP-06).
//
//  - `init` puts on Chromium's command line the switch that keeps the renderer of a hidden window from
//    being given less time, which a recorder cannot do without (what it is and what was measured:
//    ../capture/capture-window-host.ts, `CAPTURE_SWITCHES`). Chromium reads its switches when it
//    starts, so it cannot wait for `ready`.
//  - `ready` tells the app how to open the window, which opens nothing: the window is made by the
//    first `prepare` (or by `warmUp`) of the recording machine (CAP-09), and closes a minute after
//    the last recording.
//  - `dispose` closes it on quit, after the recording machine's own `dispose` has stopped a recording
//    that is still running: dispose runs in reverse order, and `recording` sorts after
//    `capture-window`.
//
// What the controller does is in ../capture/capture-window.ts, the Electron window in
// ../capture/capture-window-host.ts, and the handlers that answer the page in
// ../ipc/handlers/recorder.ts, which find the same controller.

export default defineModule({
  name: 'capture-window',

  init() {
    applyCaptureSwitches(app.commandLine)
  },

  ready() {
    setCaptureHost(createElectronCaptureHost())
  },

  dispose() {
    disposeCaptureWindow()
    setCaptureHost(undefined)
  },
})
