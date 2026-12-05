import type { RecordingWarning } from '../../shared/ipc/recording'

// The warnings of a recording that runs (Jornada 12, "Gravando: avisos"; docs/plan/02 sections 4 and
// 8): the capture (./commands.ts) says them here, and src/main/modules/recording-warnings.ts passes
// them to the pop-up as `recording.warning`, where useRecordingWarnings shows the toast. The capture
// does not import the IPC router, so a test of it listens here instead.
//
//   lowDisk          less than 10 min of recording left on the disk (SM-27, before the stop)
//   diskFull         under 200 MiB free: the recording stopped and what was recorded is kept
//   micDisconnected  the microphone went away; the recording goes on without it

type Listener = (warning: RecordingWarning) => void

const listeners = new Set<Listener>()

/** Hears every warning from now on. Returns the unsubscribe. */
export function onRecordingWarning(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Tells every listener. A listener that throws does not keep the others from hearing it. */
export function emitRecordingWarning(warning: RecordingWarning): void {
  for (const listener of [...listeners]) {
    try {
      listener(warning)
    } catch {
      // A broken listener (a closed window) must not break the recording that warns.
    }
  }
}
