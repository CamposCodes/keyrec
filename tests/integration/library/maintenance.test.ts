import { mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import { createPathsService } from '../../../src/main/services/paths'
import { pruneCorruptBackups, reconcileLibrary } from '../../../src/main/services/library/reconcile'
import { applyRetention, listRecoveryPartials } from '../../../src/main/services/library/retention'
import { useLibraryHarness } from './helpers'

// STO-04: reconciliation and retention on temporary folders (missing file, trash only, partials).

const harness = useLibraryHarness()
const DAY = 86_400_000

describe('reconcileLibrary', () => {
  it('marks a deleted file missing, and finalized again when it is back', async () => {
    const { library, file } = await harness.open()
    const path = file('a.webm')
    await writeFile(path, 'x')
    const { id } = library.createRecording({ filePath: path })
    await rm(path)
    expect(await reconcileLibrary(library)).toEqual({ missing: [id], restored: [] })
    expect(library.getRecording(id)?.status).toBe('missing')
    await writeFile(path, 'x')
    expect(await reconcileLibrary(library)).toEqual({ missing: [], restored: [id] })
    expect(library.getRecording(id)?.status).toBe('finalized')
  })

  it('prunes old library.corrupt-*.db backups', async () => {
    const dir = await harness.tempDir()
    for (const [index, stamp] of ['1', '2', '3'].entries()) {
      const path = join(dir, `library.corrupt-${stamp}.db`)
      await writeFile(path, '')
      await writeFile(`${path}-wal`, '')
      const time = new Date(Date.now() - (3 - index) * 60_000)
      await utimes(path, time, time)
    }
    const removed = await pruneCorruptBackups(dir, 2)
    expect(removed.map((path) => path.slice(dir.length + 1)).sort()).toEqual([
      'library.corrupt-1.db',
      'library.corrupt-1.db-wal',
    ])
  })
})

describe('applyRetention', () => {
  it('moves old recordings to the trash only, and removes them from the library after', async () => {
    const { library, file } = await harness.open()
    const now = Date.now()
    const old = library.createRecording({ filePath: file('old.webm'), createdAt: now - 40 * DAY })
    const fresh = library.createRecording({ filePath: file('new.webm'), createdAt: now - DAY })
    const trashFiles = vi.fn(() => Promise.resolve(1))
    const trashed = await applyRetention(
      library,
      { retentionDays: 30, maxLibraryGB: null },
      { trashFiles, now: () => now },
    )
    expect(trashed).toEqual([old.id])
    expect(trashFiles).toHaveBeenCalledWith([file('old.webm')])
    expect(library.getRecording(old.id)).toBeUndefined()
    expect(library.getRecording(fresh.id)).toBeDefined()
  })

  it('trims the oldest while the library is over its size', async () => {
    const { library, file } = await harness.open()
    const GB = 1024 ** 3
    const a = library.createRecording({ filePath: file('a.webm'), createdAt: 1, fileSize: GB })
    library.createRecording({ filePath: file('b.webm'), createdAt: 2, fileSize: GB })
    const trashed = await applyRetention(
      library,
      { retentionDays: null, maxLibraryGB: 1 },
      { trashFiles: () => Promise.resolve(1) },
    )
    expect(trashed).toEqual([a.id])
  })

  it('counts the compact copy of an imported video, and trashes it with its original', async () => {
    const { library, file } = await harness.open()
    const GB = 1024 ** 3
    const imported = library.createRecording({
      filePath: file('aula.mp4'),
      createdAt: 1,
      fileSize: GB / 2,
      sourceKind: 'import',
      compactPath: file('aula-compact.webm'),
      compactSize: GB / 2,
      audioPath: file('audio-16k.wav'),
    })
    library.createRecording({ filePath: file('b.webm'), createdAt: 2, fileSize: GB / 2 })
    const trashFiles = vi.fn(() => Promise.resolve(3))

    const trashed = await applyRetention(
      library,
      { retentionDays: null, maxLibraryGB: 1 },
      { trashFiles },
    )

    expect(trashed).toEqual([imported.id])
    expect(trashFiles).toHaveBeenCalledWith([
      file('aula.mp4'),
      file('aula-compact.webm'),
      file('audio-16k.wav'),
    ])
  })

  it('keeps the recording when the trash fails', async () => {
    const { library, file } = await harness.open()
    const old = library.createRecording({ filePath: file('old.webm'), createdAt: 1 })
    await expect(
      applyRetention(
        library,
        { retentionDays: 1, maxLibraryGB: null },
        { trashFiles: () => Promise.reject(new Error('no trash')) },
      ),
    ).rejects.toThrow()
    expect(library.getRecording(old.id)).toBeDefined()
  })

  it('does nothing without a policy', async () => {
    const { library, file } = await harness.open()
    library.createRecording({ filePath: file('x.webm'), createdAt: 1 })
    expect(
      await applyRetention(
        library,
        { retentionDays: null, maxLibraryGB: null },
        { trashFiles: vi.fn() },
      ),
    ).toEqual([])
  })
})

describe('listRecoveryPartials', () => {
  it('lists the .partial files left in the library folder', async () => {
    const root = await harness.tempDir()
    const paths = createPathsService({ outputDirSetting: () => root, userDataDir: () => root })
    const partial = join(root, 'KEYREC_X', 'video.webm.partial')
    await mkdir(join(root, 'KEYREC_X'))
    await writeFile(partial, 'abc')
    const found = await listRecoveryPartials(paths)
    expect(found.map((item) => item.path)).toContain(partial)
  })
})
