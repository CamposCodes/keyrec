import { MAX_RECOVERED, type LibraryRecovered } from '../../shared/ipc/library'
import type { RecoveryResult } from './recovery'

// The notice of the crash recovery (CAP-12, Jornada 06): the recordings that the startup upkeep
// (src/main/modules/library-maintenance.ts) brought back, kept until a page takes them. The upkeep
// runs in the background, so it can end before the pop-up has loaded (the page asks with
// `library.takeRecovered` when it starts) or after (it hears `library.recovered`, and asks then).
// Taking empties the list, so the notice shows once.

type Recovered = LibraryRecovered['recordings'][number]

let pending: Recovered[] = []

/** Keeps the recordings that were recovered and are in the library. Returns what is now pending. */
export function noteRecovered(results: readonly RecoveryResult[]): LibraryRecovered {
  for (const result of results) {
    if (!result.recovered || result.recordingId === null) continue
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
