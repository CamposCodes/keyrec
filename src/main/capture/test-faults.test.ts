import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { captureFaults, faultyChunkFs, setCaptureFaults, type CaptureFaults } from './test-faults'

const dirs: string[] = []

afterEach(async () => {
  setCaptureFaults(undefined)
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function folder(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'keyrec-faults-'))
  dirs.push(dir)
  return dir
}

describe('the faults of a test run', () => {
  it('are there only once the seams hand them over', () => {
    expect(captureFaults()).toBeUndefined()
    const faults: CaptureFaults = {
      stopTimeout: () => true,
      trackEndedAfterMs: () => undefined,
      enospcChunk: () => undefined,
    }
    setCaptureFaults(faults)
    expect(captureFaults()).toBe(faults)
  })
})

describe('faultyChunkFs', () => {
  it('fails the n-th chunk written to a track file with ENOSPC, counting both tracks', async () => {
    const dir = await folder()
    const fs = faultyChunkFs(3)
    const video = await fs.open(join(dir, 'video.part.webm'), 'a')
    const audio = await fs.open(join(dir, 'audio.part.webm'), 'a')
    const bytes = Uint8Array.from([1, 2, 3])
    await video.write(bytes, 0, 3, null)
    await audio.write(bytes, 0, 3, null)
    await expect(video.write(bytes, 0, 3, null)).rejects.toMatchObject({ code: 'ENOSPC' })
    await video.write(bytes, 0, 3, null)
    await video.close()
    await audio.close()
    expect((await readFile(join(dir, 'video.part.webm'))).byteLength).toBe(6)
  })

  it('leaves the manifest and other files alone', async () => {
    const dir = await folder()
    const fs = faultyChunkFs(1)
    const manifest = await fs.open(join(dir, 'manifest.json.tmp'), 'w')
    await manifest.write(Uint8Array.from([123, 125]), 0, 2, null)
    await manifest.close()
    expect(await fs.readFile(join(dir, 'manifest.json.tmp'), 'utf8')).toBe('{}')
  })
})
