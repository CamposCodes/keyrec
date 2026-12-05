import { computed, inject, ref, type ComputedRef, type Ref } from 'vue'
import type {
  RecordingCommand,
  RecordingSnapshot,
  RecordingSource,
} from '../../shared/ipc/recording'
import { BOOT_SNAPSHOT, recordingSnapshotKey } from '../plugins/recording'

// The views' handle on the recording machine of main (UI-02): the mirrored snapshot and the way to
// send it a command. There is no second machine here: `send` is an IPC call, and the view changes
// when main publishes the next snapshot.

export interface UseRecording {
  readonly snapshot: Readonly<Ref<RecordingSnapshot>>
  readonly state: ComputedRef<RecordingSnapshot['state']>
  /** The last command failed (its promise rejected). Cleared by the next one. */
  readonly failed: Readonly<Ref<boolean>>
  readonly send: (command: RecordingCommand) => Promise<void>
  readonly chooseSource: (source: RecordingSource) => Promise<void>
}

export function useRecording(): UseRecording {
  const snapshot = inject(recordingSnapshotKey, ref(BOOT_SNAPSHOT))
  const failed = ref(false)
  const run = async (call: () => Promise<void>): Promise<void> => {
    failed.value = false
    try {
      await call()
    } catch {
      failed.value = true
    }
  }
  return {
    snapshot,
    state: computed(() => snapshot.value.state),
    failed,
    send: (command) => run(() => window.keyrec.recording.command(command)),
    chooseSource: (source) => run(() => window.keyrec.recording.chooseSource(source)),
  }
}

/** Milliseconds recorded so far, without the pauses (the pill's timer). */
export function elapsedOf(snapshot: RecordingSnapshot, now: number): number {
  if (snapshot.startedAt === null) return 0
  const end = snapshot.pausedAt ?? now
  return Math.max(0, end - snapshot.startedAt - snapshot.pausedMs)
}
