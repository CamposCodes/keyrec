import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { errorCodeSchema } from '../../shared/errors'

// `import.json`, in the folder of an import: what the import has done so far, so that the startup
// upkeep can clean up after a crash (./recovery.ts). It holds names inside the folder, never a path,
// and is written whole or not at all (PathsService.writeFileAtomic).

export const IMPORT_MANIFEST_FILE = 'import.json'
export const IMPORT_MANIFEST_VERSION = 1

export const IMPORT_STATES = ['copying', 'extracting', 'registered', 'compressing', 'done'] as const
export type ImportState = (typeof IMPORT_STATES)[number]

/** What became of the compact copy. `interrupted` is the word of the recovery for a crash. */
export const COMPACT_RESULTS = [
  'saved',
  'not-needed',
  'already-compact',
  'failed',
  'cancelled',
  'interrupted',
] as const
export type CompactResult = (typeof COMPACT_RESULTS)[number]

/** A name inside the folder: no separator, no `..`. */
const nameSchema = z
  .string()
  .min(1)
  .max(300)
  .refine((name) => !/[\\/]/.test(name) && name !== '.' && name !== '..', {
    error: 'must be a name inside the folder',
  })

export const importManifestSchema = z.strictObject({
  version: z.literal(IMPORT_MANIFEST_VERSION),
  state: z.enum(IMPORT_STATES),
  /** The copy of the original. */
  original: nameSchema,
  /** The compact copy, while it is made and once it is saved. */
  compact: nameSchema.optional(),
  compactResult: z.enum(COMPACT_RESULTS).optional(),
  recordingId: z.string().min(1).max(64).optional(),
  code: errorCodeSchema.optional(),
  startedAt: z.int().min(0),
  updatedAt: z.int().min(0),
})

export type ImportManifest = z.infer<typeof importManifestSchema>

export function manifestPathOf(folder: string): string {
  return join(folder, IMPORT_MANIFEST_FILE)
}

/** The manifest as text, for `writeFileAtomic`. */
export function serializeManifest(manifest: ImportManifest): string {
  return `${JSON.stringify(importManifestSchema.parse(manifest), null, 2)}\n`
}

/** The manifest of a folder, or `undefined` when it has none or one that is not valid. */
export async function readManifest(folder: string): Promise<ImportManifest | undefined> {
  let text: string
  try {
    text = await readFile(manifestPathOf(folder), 'utf8')
  } catch {
    return undefined
  }
  try {
    const parsed = importManifestSchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}
