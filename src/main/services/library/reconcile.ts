import { access, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Logger } from '../../log'
import type { LibraryService } from './service'
import { SERVICE_LIST_MAX } from './types'

// Reconciliation of the library with the disk (STO-04). A recording whose file is gone is marked
// `missing` (it stays in the list, so the person sees what happened, and can trash it); a missing
// one whose file is back is `finalized` again. Nothing is deleted here. It also prunes the
// `library.corrupt-<time>.db` backups that database.ts sets aside, keeping the newest few.

export interface ReconcileOptions {
  /** Whether a file exists. Default: `fs.access`. */
  readonly exists?: (path: string) => Promise<boolean>
  readonly log?: Logger
}

export interface ReconcileReport {
  /** Ids that were marked missing. */
  readonly missing: string[]
  /** Ids whose file came back. */
  readonly restored: string[]
}

async function defaultExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

export async function reconcileLibrary(
  library: LibraryService,
  options: ReconcileOptions = {},
): Promise<ReconcileReport> {
  const exists = options.exists ?? defaultExists
  const report: ReconcileReport = { missing: [], restored: [] }
  const recordings = []
  for (let offset = 0; ; offset += SERVICE_LIST_MAX) {
    const page = library.listRecordings({
      status: ['finalized', 'missing'],
      limit: SERVICE_LIST_MAX,
      offset,
    })
    recordings.push(...page.items)
    if (page.items.length < SERVICE_LIST_MAX) break
  }
  for (const recording of recordings) {
    const present = await exists(recording.filePath)
    if (recording.status === 'finalized' && !present) {
      library.updateRecording(recording.id, { status: 'missing' })
      library.recordEvent('reconcile.missing', recording.id)
      report.missing.push(recording.id)
    } else if (recording.status === 'missing' && present) {
      library.updateRecording(recording.id, { status: 'finalized' })
      library.recordEvent('reconcile.restored', recording.id)
      report.restored.push(recording.id)
    }
  }
  if (report.missing.length > 0 || report.restored.length > 0) {
    options.log?.info('The library was reconciled with the disk', {
      missing: report.missing.length,
      restored: report.restored.length,
    })
  }
  return report
}

const CORRUPT_BACKUP = /^library\.corrupt-(.+?)\.db(-wal|-shm)?$/

/** Removes all but the `keep` newest `library.corrupt-*.db` backups (with their -wal/-shm). */
export async function pruneCorruptBackups(dir: string, keep = 2): Promise<string[]> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const stamps = new Map<string, number>()
  for (const name of names) {
    const match = CORRUPT_BACKUP.exec(name)
    if (match?.[1] === undefined || match[2] !== undefined) continue
    const time = await stat(join(dir, name)).then(
      (info) => info.mtimeMs,
      () => 0,
    )
    stamps.set(match[1], time)
  }
  const old = [...stamps.entries()].sort((a, b) => b[1] - a[1]).slice(keep)
  const removed: string[] = []
  for (const [stamp] of old) {
    for (const suffix of ['', '-wal', '-shm']) {
      const path = join(dir, `library.corrupt-${stamp}.db${suffix}`)
      if (names.includes(`library.corrupt-${stamp}.db${suffix}`)) {
        await rm(path, { force: true })
        removed.push(path)
      }
    }
  }
  return removed
}
