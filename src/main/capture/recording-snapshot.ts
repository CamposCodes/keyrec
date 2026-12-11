import type { CaptureRegion } from '../../shared/capture/region'
import type {
  RecordingRegion,
  RecordingSnapshot,
  RecordingSource,
} from '../../shared/ipc/recording'

// The snapshot of the recording machine that main publishes to the pop-up (`recording.changed`).
// The machine's actor gives the state and its context (with the confirmed region, see
// `regionOfContext`); the recording commands add what only they know (the chosen source, the
// countdown). Every publish bumps the revision, so a page that reloads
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
  region: null,
  micMuted: false,
  systemMuted: false,
  micAvailable: true,
  systemAvailable: true,
}

let current: RecordingSnapshot = { ...INITIAL, source: { ...INITIAL.source } }
const listeners = new Set<(snapshot: RecordingSnapshot) => void>()

export function getRecordingSnapshot(): RecordingSnapshot {
  return {
    ...current,
    source: { ...current.source },
    region: current.region && { ...current.region },
  }
}

/**
 * The region of the snapshot: the rectangle of the area the machine keeps (`context.region`), in
 * physical pixels of its display, with that display's id and size (same unit), or null. The
 * renderer draws the preview on the right display, in its shape. The scale factor stays in main.
 */
export function regionOfContext(region: CaptureRegion | null): RecordingRegion | null {
  return (
    region && {
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      displayId: region.displayId,
      displayWidth: region.displayWidth,
      displayHeight: region.displayHeight,
    }
  )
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

/**
 * What the recording that runs has to mute (DESIGN_SPEC 4.4): its microphone, while it works, and
 * its system audio. The pill shows the mic button "unavailable" when `micAvailable` is false.
 */
export function setRecordingInputs(inputs: {
  readonly micAvailable: boolean
  readonly systemAvailable: boolean
}): RecordingSnapshot {
  return publishRecordingSnapshot({ ...inputs })
}

/** For tests: back to the boot snapshot, with no listener. */
export function resetRecordingSnapshot(): void {
  current = { ...INITIAL, source: { ...INITIAL.source } }
  listeners.clear()
}
