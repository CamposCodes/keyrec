import type { RecordingSnapshot, RecordingSource } from '../../shared/ipc/recording'

// The snapshot of the recording machine that main publishes to the pop-up (`recording.changed`).
// The machine's actor gives the state and its context; the recording commands add what only they
// know (the chosen source, the countdown). Every publish bumps the revision, so a page that reloads
// keeps the newest one.

type Published = Omit<RecordingSnapshot, 'revision'>

const INITIAL: RecordingSnapshot = {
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
  source: { kind: 'screen', id: null },
  micMuted: false,
}

let current: RecordingSnapshot = { ...INITIAL, source: { ...INITIAL.source } }
const listeners = new Set<(snapshot: RecordingSnapshot) => void>()

export function getRecordingSnapshot(): RecordingSnapshot {
  return { ...current, source: { ...current.source } }
}

/** Replaces the published fields (all but the revision) and tells the listeners. */
export function publishRecordingSnapshot(next: Partial<Published>): RecordingSnapshot {
  current = { ...current, ...next, revision: current.revision + 1 }
  const snapshot = getRecordingSnapshot()
  for (const listener of listeners) listener(snapshot)
  return snapshot
}

/** Called with every new snapshot. Returns the unsubscribe function. */
export function onRecordingSnapshot(listener: (snapshot: RecordingSnapshot) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setRecordingSource(source: RecordingSource): RecordingSnapshot {
  return publishRecordingSnapshot({ source: { ...source } })
}

export function setCountdown(endsAt: number | null, seconds?: number): RecordingSnapshot {
  return publishRecordingSnapshot(
    seconds === undefined
      ? { countdownEndsAt: endsAt }
      : { countdownEndsAt: endsAt, countdownSec: seconds },
  )
}

/** For tests: back to the boot snapshot, with no listener. */
export function resetRecordingSnapshot(): void {
  current = { ...INITIAL, source: { ...INITIAL.source } }
  listeners.clear()
}
