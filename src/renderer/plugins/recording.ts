import { computed, shallowRef, type App, type InjectionKey, type Ref } from 'vue'
import type { RecordingSnapshot } from '../../shared/ipc/recording'

// Mirrors the snapshot of the recording machine that runs in main (UI-02, BACKLOG rule 2): the
// first answer of `recording.getSnapshot`, then every `recording.changed`, the newest revision
// winning. The renderer runs no machine of its own. `<body data-state>` carries the state for the
// E2E tests (05 section 5.4). Read it through useRecording().

export const recordingSnapshotKey: InjectionKey<Readonly<Ref<RecordingSnapshot>>> =
  Symbol('recordingSnapshot')

export const recordingStateKey: InjectionKey<Readonly<Ref<RecordingSnapshot['state']>>> =
  Symbol('recordingState')

export const recordingErrorKey: InjectionKey<Readonly<Ref<RecordingSnapshot['error']>>> =
  Symbol('recordingError')

export const BOOT_SNAPSHOT: RecordingSnapshot = Object.freeze({
  state: 'boot',
  revision: 0,
  partial: false,
  error: null,
  recordingId: null,
  transcriptError: null,
  startedAt: null,
  pausedMs: 0,
  pausedAt: null,
  countdownEndsAt: null,
  countdownSec: 0,
  source: Object.freeze({ kind: 'screen', id: null }),
  region: null,
  micMuted: false,
  systemMuted: false,
  micAvailable: true,
  systemAvailable: true,
})

export default async function installRecording(app: App): Promise<void> {
  const snapshot = shallowRef<RecordingSnapshot>(BOOT_SNAPSHOT)
  app.provide(recordingSnapshotKey, snapshot)
  app.provide(
    recordingStateKey,
    computed(() => snapshot.value.state),
  )
  app.provide(
    recordingErrorKey,
    computed(() => snapshot.value.error),
  )
  let revision = -1
  const apply = (next: RecordingSnapshot): void => {
    if (next.revision <= revision) return
    revision = next.revision
    snapshot.value = next
    document.body.dataset.state = next.state
  }
  const recording = window.keyrec.recording
  const unsubscribe = recording.onChanged(apply)
  app.onUnmount(unsubscribe)
  try {
    apply(await recording.getSnapshot())
  } catch (error) {
    // The pop-up still mounts, in `boot`, and follows `recording.changed` if main speaks later. Main
    // writes console errors of the page to its log.
    console.error('[keyrec] the first recording snapshot could not be read:', error)
  }
}
