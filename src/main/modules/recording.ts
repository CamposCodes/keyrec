import { createActor, type ActorRefFrom, type SnapshotFrom } from 'xstate'
import { recordingMachine } from '../../shared/machine/recordingMachine'
import { defineModule } from '../lifecycle'
import {
  onRecordingSnapshot,
  publishRecordingSnapshot,
  regionOfContext,
} from '../capture/recording-snapshot'
import type { RecordingSnapshot } from '../../shared/ipc/recording'
import { emit } from '../ipc/router'
import { getModelDownloader, type ModelDownloader } from '../models/downloader'
import { hasInstalledModel, needsFirstModel } from '../services/firstRun'
import { getPermissionsService } from '../services/permissions'
import { getPopup } from '../windows/popup'

let recording: ActorRefFrom<typeof recordingMachine> | undefined
let unsubscribePermissions: (() => void) | undefined
let unsubscribeSnapshot: (() => void) | undefined
let permissionsReady = false

export function getRecordingActor() {
  if (!recording) throw new Error('Recording actor has not started')
  return recording
}

/**
 * The CONTINUE cap of the permissions view (DESIGN_SPEC 4.9): leaves the view once both grants are
 * there and no relaunch is pending. Does nothing otherwise.
 */
export function continueFromPermissions(): void {
  const actor = recording
  if (actor?.getSnapshot().matches('permissions') && permissionsReady) actor.send({ type: 'ready' })
}

/** The model downloader, or none before the transcription module has made it (unit tests). */
function modelsOrNone(): ModelDownloader | undefined {
  try {
    return getModelDownloader()
  } catch {
    return undefined
  }
}

/**
 * The CONTINUE cap of the first-run model screen (DESIGN_SPEC 4.9): leaves it for Idle once a model
 * is installed. Does nothing otherwise.
 */
export async function continueFromFirstModel(): Promise<void> {
  const actor = recording
  if (!actor?.getSnapshot().matches('firstModel')) return
  const models = modelsOrNone()
  if (models === undefined || !(await hasInstalledModel(models))) return
  if (actor.getSnapshot().matches('firstModel')) actor.send({ type: 'ready' })
}

/**
 * Shows Done for a recording of the library (the tray, a row of the library). The machine takes it
 * from Idle, Done and Settings only, so a recording that runs is never left. Returns whether it did.
 */
export function openRecording(recordingId: string): boolean {
  const actor = recording
  if (!actor) return false
  actor.send({ type: 'openRecording', recordingId })
  return (
    actor.getSnapshot().matches('done') && actor.getSnapshot().context.recordingId === recordingId
  )
}

type Published = Parameters<typeof publishRecordingSnapshot>[0]

/** What the views need from the machine's snapshot: no file path crosses to the page. */
export function describeMachine(snapshot: SnapshotFrom<typeof recordingMachine>): Published {
  const { context } = snapshot
  let pausedMs = 0
  let pausedAt: number | null = null
  for (const pause of context.pauses) {
    if (pause.wallEnd === null) pausedAt = pause.wallStart
    else pausedMs += Math.max(0, pause.wallEnd - pause.wallStart)
  }
  return {
    state: snapshot.value,
    partial: context.partial,
    error: context.error,
    recordingId: context.recordingId,
    transcriptError: context.transcriptError,
    startedAt: context.startedAt > 0 ? context.startedAt : null,
    pausedMs,
    pausedAt,
    region: regionOfContext(context.region),
    micMuted: context.micMuted,
    systemMuted: context.systemMuted,
  }
}

export default defineModule({
  name: 'recording',
  order: 10,
  async start() {
    const popup = getPopup()
    const permissions = getPermissionsService()
    const actor = createActor(recordingMachine)
    recording = actor
    let state: RecordingSnapshot['state'] | undefined
    unsubscribeSnapshot = onRecordingSnapshot((snapshot) => {
      emit('recording.changed', snapshot)
      if (snapshot.state !== state) {
        state = snapshot.state
        popup.setState(snapshot.state)
      }
    })
    actor.subscribe((snapshot) => {
      publishRecordingSnapshot({
        ...describeMachine(snapshot),
        ...(snapshot.value === 'countdown' ? {} : { countdownEndsAt: null }),
      })
    })
    actor.start()
    // Windows and Linux: no model installed means the first-run model screen (4.9). The answer
    // takes a read of the models folder, so boot waits for it; one read per launch.
    let checkingModel: Promise<void> | undefined
    const leaveBoot = (platform: string): void => {
      if (platform === 'darwin') {
        actor.send({ type: 'ready' })
        return
      }
      checkingModel ??= needsFirstModel(platform, modelsOrNone()).then((needed) => {
        if (actor.getSnapshot().matches('boot'))
          actor.send({ type: needed ? 'modelRequired' : 'ready' })
      })
    }
    const syncPermissions = (snapshot: ReturnType<typeof permissions.status>): void => {
      const ready =
        snapshot.platform !== 'darwin' ||
        (snapshot.microphone.status === 'granted' &&
          snapshot.screen.status === 'granted' &&
          !snapshot.relaunchRequired)
      permissionsReady = ready
      // From boot the machine moves by itself; the permissions view waits for CONTINUE.
      if (!actor.getSnapshot().matches('boot')) return
      if (ready) leaveBoot(snapshot.platform)
      else actor.send({ type: 'permissionsRequired' })
    }
    unsubscribePermissions = permissions.subscribe(syncPermissions)
    syncPermissions(permissions.status())
    if (actor.getSnapshot().matches('permissions')) permissions.startPolling()
    // The start of the app waits for the first view, so the pop-up never opens on boot.
    await checkingModel
  },
  dispose() {
    unsubscribePermissions?.()
    unsubscribePermissions = undefined
    unsubscribeSnapshot?.()
    unsubscribeSnapshot = undefined
    recording?.stop()
    recording = undefined
    permissionsReady = false
  },
})
