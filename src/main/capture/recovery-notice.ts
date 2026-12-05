import { MAX_RECOVERED, type LibraryRecovered } from '../../shared/ipc/library'
import type { RecoveryResult } from './recovery'

// The notice of the crash recovery (CAP-12, Jornada 06): the recordings that the startup upkeep
// (src/main/modules/library-maintenance.ts) brought back, kept until a page takes them. The upkeep
// runs in the background, so it can end before the pop-up has loaded (the page asks with
// `library.takeRecovered` when it starts) or after (it hears `library.recovered`, and asks then).
// Taking empties the list, so the notice shows once.
//
// The notice can decline a recovery (FR-06, `library.discardRecovered`): only for a recording that the
// recovery of this run brought back, which `isDiscardable` says, until it is discarded.

type Recovered = LibraryRecovered['recordings'][number]

let pending: Recovered[] = []
const discardable = new Set<string>()

/** Keeps the recordings that were recovered and are in the library. Returns what is now pending. */
export function noteRecovered(results: readonly RecoveryResult[]): LibraryRecovered {
  for (const result of results) {
    if (!result.recovered || result.recordingId === null) continue
    discardable.add(result.recordingId)
    pending.push({
      id: result.recordingId,
      durationMs: Math.max(0, Math.round(result.durationMs)),
      truncated: result.truncated,
    })
  }
  pending = pending.slice(-MAX_RECOVERED)
  return { recordings: [...pending] }
}

/** The recordings no page has been told about, and forgets them. */
export function takeRecovered(): LibraryRecovered {
  const recordings = pending
  pending = []
  return { recordings }
}

/** Whether the recovery of this run brought this recording back, and it was not discarded. */
export function isDiscardable(id: string): boolean {
  return discardable.has(id)
}

/** The recording was discarded: it can no longer be. */
export function forgetDiscardable(id: string): void {
  discardable.delete(id)
}

/** Forgets everything: for tests, which share the module. */
export function clearRecovered(): void {
  pending = []
  discardable.clear()
}
