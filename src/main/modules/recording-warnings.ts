import { onRecordingWarning } from '../capture/recording-warnings'
import { emit } from '../ipc/router'
import { defineModule } from '../lifecycle'

// The warnings of a recording that runs (low disk, disk full, microphone gone: Jornada 12) go to the
// pop-up as `recording.warning` (../capture/recording-warnings.ts has the list).

let stop: (() => void) | undefined

export default defineModule({
  name: 'recording-warnings',

  start() {
    stop?.()
    stop = onRecordingWarning((warning) => {
      emit('recording.warning', warning)
    })
  },

  dispose() {
    stop?.()
    stop = undefined
  },
})
