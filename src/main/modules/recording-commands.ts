import { powerMonitor } from 'electron'
import { RecordingCommands } from '../capture/commands'
import { onHotkeyEvent } from '../hotkeys/events'
import { emit } from '../ipc/router'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { getRecordingActor } from './recording'

let commands: RecordingCommands | undefined
let unsubscribe: (() => void) | undefined
let onSuspend: (() => void) | undefined
const log = createLogger('capture.commands')

export function getRecordingCommands(): RecordingCommands {
  if (!commands) throw new Error('Recording commands have not started')
  return commands
}

export default defineModule({
  name: 'recording-commands',
  order: 200,
  start() {
    const controller = new RecordingCommands(getRecordingActor())
    commands = controller
    onSuspend = () => {
      void controller.pauseIfRecording().catch((err: unknown) => {
        log.error('Could not pause before suspend', { err })
      })
    }
    powerMonitor.on('suspend', onSuspend)
    unsubscribe = onHotkeyEvent((event) => {
      if (event.type === 'HOTKEY_MARKER') {
        // The pill flashes the marker as it does for the ⋯ menu's (DESIGN_SPEC 4.4 and 5).
        void controller
          .addMarkerFromHotkey()
          .then((added) => {
            if (added) emit('recording.marker', added)
          })
          .catch((err: unknown) => {
            log.error('Adding a marker failed', { err })
          })
        return
      }
      const action =
        event.type === 'HOTKEY_MIC_MUTE'
          ? controller.toggleMicMuted()
          : event.type === 'HOTKEY_PAUSE'
            ? controller.togglePause()
            : controller.toggle()
      void action.catch((err: unknown) => {
        log.error('Recording command failed', { err })
      })
    })
  },
  async dispose() {
    if (onSuspend) powerMonitor.off('suspend', onSuspend)
    onSuspend = undefined
    unsubscribe?.()
    unsubscribe = undefined
    const controller = commands
    commands = undefined
    await controller?.dispose()
  },
})
