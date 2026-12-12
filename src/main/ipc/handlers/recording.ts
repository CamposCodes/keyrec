import { defineHandlers, type HandlerContext } from '../../../shared/ipc/core'
import { contract, type RecordingCommand } from '../../../shared/ipc/recording'
import { getRecordingSnapshot } from '../../capture/recording-snapshot'
import { findPopup } from '../../windows/popup'
import { KeyrecError } from '../../../shared/errors'
import { getRecordingCommands } from '../../modules/recording-commands'
import {
  continueFromFirstModel,
  continueFromPermissions,
  getRecordingActor,
  openRecording,
} from '../../modules/recording'

// Only the pop-up drives the recording: another page of the app gets IPC_E_SENDER.
function assertPopup(context: HandlerContext): void {
  if (findPopup()?.getWindow()?.webContents.id !== context.senderId)
    throw new KeyrecError('IPC_E_SENDER')
}

/** The commands that only move between views: sent to the machine as they are. */
const NAVIGATION = new Set<RecordingCommand>([
  'selectSource',
  'back',
  'openSettings',
  'newRecording',
])

export function runRecordingCommand(command: RecordingCommand): Promise<void> | void {
  if (command === 'hide') {
    findPopup()?.hide()
    return
  }
  if (command === 'continue') {
    continueFromPermissions()
    return continueFromFirstModel()
  }
  if (NAVIGATION.has(command)) {
    getRecordingActor().send({ type: command as 'selectSource' })
    return
  }
  const controller = getRecordingCommands()
  if (command === 'startRegion') return controller.startRegion()
  return command === 'togglePause' ? controller.togglePause() : controller.toggle()
}

export default defineHandlers(contract, {
  'recording.getSnapshot': getRecordingSnapshot,
  'recording.command': (command, context) => {
    assertPopup(context)
    return runRecordingCommand(command)
  },
  'recording.chooseSource': (source, context) => {
    assertPopup(context)
    return getRecordingCommands().chooseSource(source)
  },
  'recording.openRecording': ({ recordingId }, context) => {
    assertPopup(context)
    openRecording(recordingId)
  },
  'recording.setPillSpace': ({ menu, toasts }, context) => {
    assertPopup(context)
    const popup = findPopup()
    popup?.setPillSpace({ menu, toasts })
    return { growth: popup?.pillGrowth ?? 'down' }
  },
  'recording.setMicMuted': ({ muted }, context) => {
    assertPopup(context)
    return getRecordingCommands().setMicMuted(muted)
  },
  'recording.setSystemMuted': ({ muted }, context) => {
    assertPopup(context)
    return getRecordingCommands().setSystemMuted(muted)
  },
  'recording.addMarker': (_request, context) => {
    assertPopup(context)
    return getRecordingCommands().addMarker()
  },
  'recording.discard': (_request, context) => {
    assertPopup(context)
    return getRecordingCommands().discard()
  },
})
