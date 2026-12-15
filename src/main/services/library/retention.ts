import type { Logger } from '../../log'
import type { PartialFile } from '../paths'
import type { LibraryService } from './service'
import type { Recording } from './types'
import { SERVICE_LIST_MAX } from './types'

// Retention (STO-04). Two rules of the settings (`storage.retentionDays`, `storage.maxLibraryGB`),
// both off by default:
//   - a recording older than `retentionDays` goes to the trash;
//   - while the library holds more than `maxLibraryGB`, the oldest recordings go to the trash.
// "Goes to the trash" is always the OS trash (PathsService.trashFiles), never a delete: a person can
// put the files back. A recording is removed from the library only after its files moved. A
// failure stops the run and leaves the rest for next time.
//
// `listRecoveryPartials` is the list of `.partial` files the startup recovery prompt shows.

export interface RetentionPolicy {
  readonly retentionDays: number | null
  readonly maxLibraryGB: number | null
}

export interface RetentionDeps {
  readonly trashFiles: (paths: readonly string[]) => Promise<number>
  readonly now?: () => number
  readonly log?: Logger
}

const DAY_MS = 86_400_000
const GB = 1024 ** 3

/** What a recording takes on the disk: its file and, for an imported video, its compact copy. */
function bytesOf(recording: Recording): number {
  return recording.fileSize + (recording.compactSize ?? 0)
}

function allFinished(library: LibraryService): Recording[] {
  const items: Recording[] = []
  for (let offset = 0; ; offset += SERVICE_LIST_MAX) {
    const page = library.listRecordings({
      status: ['finalized', 'missing'],
      order: 'oldest',
      limit: SERVICE_LIST_MAX,
      offset,
    })
    items.push(...page.items)
    if (page.items.length < SERVICE_LIST_MAX) break
  }
  return items
}

/** Applies the policy. Resolves with the ids moved to the trash. */
export async function applyRetention(
  library: LibraryService,
  policy: RetentionPolicy,
  deps: RetentionDeps,
): Promise<string[]> {
  if (policy.retentionDays === null && policy.maxLibraryGB === null) return []
  const now = (deps.now ?? Date.now)()
  const recordings = allFinished(library)
  const chosen = new Set<string>()
  if (policy.retentionDays !== null) {
    const cutoff = now - policy.retentionDays * DAY_MS
    for (const recording of recordings) if (recording.createdAt < cutoff) chosen.add(recording.id)
  }
  if (policy.maxLibraryGB !== null) {
    const limit = policy.maxLibraryGB * GB
    let total = recordings
      .filter((recording) => !chosen.has(recording.id))
      .reduce((sum, recording) => sum + bytesOf(recording), 0)
    for (const recording of recordings) {
      if (total <= limit) break
      if (chosen.has(recording.id)) continue
      chosen.add(recording.id)
      total -= bytesOf(recording)
    }
  }
  const trashed: string[] = []
  for (const recording of recordings) {
    if (!chosen.has(recording.id)) continue
    await deps.trashFiles(library.listRecordingFiles(recording.id))
    library.deleteRecording(recording.id)
    library.recordEvent('retention.trashed', recording.id, { bytes: bytesOf(recording) })
    trashed.push(recording.id)
  }
  if (trashed.length > 0) {
    deps.log?.info('Old recordings were moved to the trash', { count: trashed.length })
  }
  return trashed
}

/** The `.partial` files left by a crash, for the recovery prompt. */
export function listRecoveryPartials(paths: {
  listPartialFiles(): Promise<PartialFile[]>
}): Promise<PartialFile[]> {
  return paths.listPartialFiles()
}
