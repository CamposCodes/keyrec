import { getCaptureWindow } from '../capture/capture-window'
import { relayLevels } from '../capture/levels-relay'
import { emit } from '../ipc/router'
import { defineModule } from '../lifecycle'

// The meters of Idle and of the recording pill (DESIGN_SPEC 3.3, 4.1, 4.4): what the capture window
// measures (`recorder.levels`) goes to the pop-up as `recording.levels`, at most 20 times a second
// (../capture/levels-relay.ts). `start` runs after `ready`, where the capture-window module gave the
// controller its host; the controller opens no window to be listened to.

let stop: (() => void) | undefined

export default defineModule({
  name: 'recording-levels',

  start() {
    stop?.()
    stop = relayLevels(getCaptureWindow(), (levels) => {
      emit('recording.levels', levels)
    })
  },

  dispose() {
    stop?.()
    stop = undefined
  },
})
