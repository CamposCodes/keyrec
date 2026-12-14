import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  IMPORT_MANIFEST_FILE,
  importManifestSchema,
  readManifest,
  serializeManifest,
  type ImportManifest,
} from './manifest'

const folders: string[] = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

const manifest: ImportManifest = {
  version: 1,
  state: 'copying',
  original: 'aula 3.mov',
  startedAt: 1_000,
  updatedAt: 1_000,
}

describe('import.json', () => {
  it('is written and read back', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'keyrec-import-manifest-'))
    folders.push(folder)
    await writeFile(join(folder, IMPORT_MANIFEST_FILE), serializeManifest(manifest))

    expect(await readManifest(folder)).toEqual(manifest)
  })

  it('holds names inside the folder, never a path', () => {
    for (const original of ['C:\\Users\\Ana\\aula.mov', '/home/ana/aula.mov', '..', 'a/b.mp4']) {
      expect(importManifestSchema.safeParse({ ...manifest, original }).success, original).toBe(
        false,
      )
    }
    expect(() => serializeManifest({ ...manifest, compact: '../x.webm' })).toThrow()
  })

  it('is undefined when the folder has none, or one that is not valid', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'keyrec-import-manifest-'))
    folders.push(folder)

    expect(await readManifest(folder)).toBeUndefined()
    await writeFile(join(folder, IMPORT_MANIFEST_FILE), '{ not json')
    expect(await readManifest(folder)).toBeUndefined()
    await writeFile(join(folder, IMPORT_MANIFEST_FILE), JSON.stringify({ ...manifest, version: 9 }))
    expect(await readManifest(folder)).toBeUndefined()
  })
})
