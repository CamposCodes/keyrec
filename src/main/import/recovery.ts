import { readdir, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Logger } from '../log'
import { partialPathFor } from '../services/paths-names'
import { WAV_FILE } from '../transcription/service'
import {
  IMPORT_MANIFEST_FILE,
  manifestPathOf,
  readManifest,
  serializeManifest,
  type ImportManifest,
} from './manifest'

// The startup upkeep of the imports (src/main/modules/library-maintenance.ts): an import that a crash
// or a power cut stopped left a folder with an `import.json` (./manifest.ts) that says how far it got.
//
//   copying, extracting   nothing was registered: the files of this import go (the copy, its
//                         `.partial`, the WAV and its `.tmp`, the manifest), then the folder if that
//                         left it empty. A file the import did not make is left alone, and logged
//   compressing           the recording is registered: the `.tmp` of the compact copy goes, and the
//                         manifest says `done` with the compact copy `interrupted`
//   registered, done      nothing to do
//
// It looks where KEYREC makes the folders: `<root>/<yyyy-MM>/<folder>/import.json`. The capture's own
// recovery looks for `manifest.json`, so the two never take the same folder.

export interface ImportCleanup {
  /** The folder, for the tests; never logged. */
  readonly folder: string
  readonly state: ImportManifest['state']
  readonly action: 'removed' | 'kept-unknown-files' | 'compact-interrupted'
}

export interface CleanupOptions {
  readonly log?: Logger
  readonly writeFileAtomic: (target: string, data: string) => Promise<void>
  readonly now?: () => number
}

async function folderNames(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

async function fileNames(folder: string): Promise<string[]> {
  try {
    return await readdir(folder)
  } catch {
    return []
  }
}

export async function cleanUpInterruptedImports(
  roots: readonly string[],
  options: CleanupOptions,
): Promise<ImportCleanup[]> {
  const done: ImportCleanup[] = []
  for (const root of roots) {
    for (const month of await folderNames(root)) {
      for (const name of await folderNames(join(root, month))) {
        const folder = join(root, month, name)
        if (!(await fileNames(folder)).includes(IMPORT_MANIFEST_FILE)) continue
        const manifest = await readManifest(folder)
        if (manifest === undefined) continue
        const cleanup = await cleanUp(folder, manifest, options)
        if (cleanup !== undefined) done.push(cleanup)
      }
    }
  }
  if (done.length > 0) {
    options.log?.info('Interrupted imports were cleaned up', {
      removed: done.filter((item) => item.action === 'removed').length,
      kept: done.filter((item) => item.action === 'kept-unknown-files').length,
      compactInterrupted: done.filter((item) => item.action === 'compact-interrupted').length,
    })
  }
  return done
}

async function cleanUp(
  folder: string,
  manifest: ImportManifest,
  options: CleanupOptions,
): Promise<ImportCleanup | undefined> {
  const { state } = manifest
  if (state === 'copying' || state === 'extracting') {
    const ours = new Set([
      manifest.original,
      partialPathName(manifest.original),
      WAV_FILE,
      `${WAV_FILE}.tmp`,
      IMPORT_MANIFEST_FILE,
    ])
    const present = await fileNames(folder)
    const unknown = present.filter((file) => !ours.has(file))
    if (unknown.length > 0) {
      options.log?.warn('An interrupted import has files it did not make, and was left alone', {
        files: unknown.length,
      })
      return { folder, state, action: 'kept-unknown-files' }
    }
    for (const file of present) await rm(join(folder, file), { force: true })
    await rmdir(folder).catch(() => undefined)
    return { folder, state, action: 'removed' }
  }
  if (state === 'compressing') {
    if (manifest.compact !== undefined) {
      await rm(join(folder, `${manifest.compact}.tmp`), { force: true })
      await rm(join(folder, manifest.compact), { force: true })
    }
    const finished: ImportManifest = {
      version: manifest.version,
      state: 'done',
      original: manifest.original,
      compactResult: 'interrupted',
      ...(manifest.recordingId === undefined ? {} : { recordingId: manifest.recordingId }),
      startedAt: manifest.startedAt,
      updatedAt: (options.now ?? Date.now)(),
    }
    await options.writeFileAtomic(manifestPathOf(folder), serializeManifest(finished))
    return { folder, state, action: 'compact-interrupted' }
  }
  return undefined
}

function partialPathName(name: string): string {
  return partialPathFor(name)
}
