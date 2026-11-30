import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  userData: '',
  app: { getPath: vi.fn((): string => '') },
}))
vi.mock('electron', () => ({ app: electron.app }))

import { isKeyrecError } from '../../shared/errors'
import { createMemoryLogger } from '../log'
import { createMemorySettingsService } from '../services/settings.testkit'
import { setSettingsService } from '../services/settings'
import { fileOf, FaultyModelsFs, fsError, payload, sha256Hex } from './downloader.testkit'
import {
  createModelStore,
  defaultModelsDir,
  errnoOf,
  feedHash,
  META_SUFFIX,
  nodeFs,
  PART_SUFFIX,
  resolveModelsDir,
  type ModelLocation,
  type ModelStore,
  type PartFile,
} from './store'

// These tests do real file I/O, and a machine that runs a whole suite next to other work is slow at it.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

let root: string
let dir: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'keyrec-models-store-'))
  dir = join(root, 'models')
  electron.userData = join(root, 'user-data')
  electron.app.getPath.mockImplementation(() => electron.userData)
})

afterEach(() => {
  setSettingsService(undefined)
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

const data = payload(10_000, 7)
const file = fileOf(data, 'tiny')

function makeStore(overrides: Parameters<typeof createModelStore>[0] = {}): ModelStore {
  return createModelStore({ dir: () => dir, log: createMemoryLogger().logger, ...overrides })
}

function metaFor(
  bytes: number,
  etag: string | null = '"v1"',
  over: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    version: 1,
    sha256: file.sha256,
    total: file.bytes,
    bytes,
    etag,
    ...over,
  })
}

function seedPartial(where: ModelLocation, bytes: number, meta: string | null): void {
  mkdirSync(where.dir, { recursive: true })
  writeFileSync(where.partPath, data.subarray(0, bytes))
  if (meta !== null) writeFileSync(where.metaPath, meta)
}

describe('locate', () => {
  it('puts the model, its partial file and its sidecar side by side in the folder', () => {
    const where = makeStore().locate(file)
    expect(where.dir).toBe(dir)
    expect(where.file).toBe('ggml-tiny.bin')
    expect(where.path).toBe(join(dir, 'ggml-tiny.bin'))
    expect(where.partPath).toBe(`${where.path}${PART_SUFFIX}`)
    expect(where.metaPath).toBe(`${where.path}${META_SUFFIX}`)
    expect(where.partPath).toBe(join(dir, 'ggml-tiny.bin.part'))
    expect(where.metaPath).toBe(join(dir, 'ggml-tiny.bin.part.json'))
    expect(where.metaTmpPath).toBe(join(dir, 'ggml-tiny.bin.part.json.tmp'))
  })

  it('reads the folder at each call, so that a change of folder reaches the next operation', () => {
    let current = join(root, 'a')
    const store = makeStore({ dir: () => current })
    expect(store.dir()).toBe(current)
    expect(store.locate(file).dir).toBe(current)
    current = join(root, 'b')
    expect(store.dir()).toBe(current)
    expect(store.locate(file).path).toBe(join(current, 'ggml-tiny.bin'))
  })

  it.each([
    '',
    '.',
    '..',
    '../ggml-x.bin',
    'sub/ggml-x.bin',
    'sub\\ggml-x.bin',
    '/etc/passwd',
    'C:ggml-x.bin',
    'a\0b.bin',
  ])('refuses %j as a file name, so that nothing is written outside the folder', (name) => {
    const store = makeStore()
    let thrown: unknown
    try {
      store.locate({ file: name })
    } catch (error) {
      thrown = error
    }
    expect(isKeyrecError(thrown) && thrown.code).toBe('STO_E_PATH_INVALID')
  })
})

describe('inspect', () => {
  it('says absent for a file that is not there, and for a folder that does not exist', async () => {
    expect(await makeStore().inspect(file)).toEqual({ kind: 'absent' })
  })

  it('says installed for a file with the final name and the size of the manifest, without reading it', async () => {
    const where = makeStore().locate(file)
    mkdirSync(dir, { recursive: true })
    writeFileSync(where.path, new Uint8Array(file.bytes))
    expect(await makeStore().inspect(file)).toEqual({ kind: 'installed' })
  })

  it('does not call a file of another size installed, nor a folder with the name', async () => {
    const where = makeStore().locate(file)
    mkdirSync(dir, { recursive: true })
    writeFileSync(where.path, new Uint8Array(file.bytes - 1))
    expect(await makeStore().inspect(file)).toEqual({ kind: 'absent' })
    rmSync(where.path)
    mkdirSync(where.path)
    expect(await makeStore().inspect(file)).toEqual({ kind: 'absent' })
  })

  it('reports a partial file by what its sidecar vouches for', async () => {
    const store = makeStore()
    const where = store.locate(file)
    seedPartial(where, 4_000, metaFor(4_000))
    expect(await store.inspect(file)).toEqual({ kind: 'partial', bytes: 4_000, etag: '"v1"' })
  })

  it('trusts the shorter of the file and the sidecar: bytes the sidecar does not vouch for are not counted', async () => {
    const store = makeStore()
    const where = store.locate(file)
    seedPartial(where, 6_000, metaFor(2_500))
    expect(await store.inspect(file)).toMatchObject({ kind: 'partial', bytes: 2_500 })
    seedPartial(where, 1_000, metaFor(2_500))
    expect(await store.inspect(file)).toMatchObject({ kind: 'partial', bytes: 1_000 })
  })

  it('keeps a missing validator as null', async () => {
    const store = makeStore()
    seedPartial(store.locate(file), 100, metaFor(100, null))
    expect(await store.inspect(file)).toEqual({ kind: 'partial', bytes: 100, etag: null })
  })

  it('says absent for a partial file with nothing in it', async () => {
    const store = makeStore()
    seedPartial(store.locate(file), 0, metaFor(0))
    expect(await store.inspect(file)).toEqual({ kind: 'absent' })
  })

  it('says absent for a partial file without a sidecar, since nothing says what it holds', async () => {
    const store = makeStore()
    seedPartial(store.locate(file), 500, null)
    expect(await store.inspect(file)).toEqual({ kind: 'absent' })
  })

  it('says absent for a partial file that belongs to other content', async () => {
    const store = makeStore()
    const where = store.locate(file)
    seedPartial(where, 500, metaFor(500, '"v1"', { sha256: 'a'.repeat(64) }))
    expect(await store.inspect(file)).toEqual({ kind: 'absent' })
    seedPartial(where, 500, metaFor(500, '"v1"', { total: file.bytes + 1 }))
    expect(await store.inspect(file)).toEqual({ kind: 'absent' })
  })

  it.each([
    ['not JSON', '{"version":1,'],
    ['an array', '[]'],
    ['a version this code does not know', metaFor(100, '"v1"', { version: 2 })],
    ['a field it does not know', metaFor(100, '"v1"', { extra: true })],
    ['more bytes than the file has', metaFor(file.bytes + 1)],
    ['a negative length', metaFor(-1)],
    ['an empty validator', metaFor(100, '')],
  ])('says absent for a sidecar that is %s, and logs it', async (_name, text) => {
    const memory = createMemoryLogger()
    const store = createModelStore({ dir: () => dir, log: memory.logger })
    seedPartial(store.locate(file), 100, text)
    expect(await store.inspect(file)).toEqual({ kind: 'absent' })
    expect(memory.records.map((record) => record.msg)).toContain(
      'A model download sidecar is not readable, so its partial file will be discarded',
    )
  })

  it('prefers the installed file, whatever else is left behind', async () => {
    const store = makeStore()
    const where = store.locate(file)
    seedPartial(where, 500, metaFor(500))
    writeFileSync(where.path, new Uint8Array(file.bytes))
    expect(await store.inspect(file)).toEqual({ kind: 'installed' })
  })

  it('passes on a sidecar that cannot be read, which is not the same as one that is not there', async () => {
    const faulty = new FaultyModelsFs()
    faulty.before = (op) => {
      if (op.kind === 'readFile') throw fsError('EACCES', 'open')
    }
    const store = makeStore({ fs: faulty })
    seedPartial(store.locate(file), 500, metaFor(500))
    await expect(store.inspect(file)).rejects.toMatchObject({ code: 'EACCES' })
  })

  it('passes on a failure that is not "there is nothing"', async () => {
    const faulty = new FaultyModelsFs()
    faulty.before = (op) => {
      if (op.kind === 'stat') throw fsError('EACCES', 'stat')
    }
    await expect(makeStore({ fs: faulty }).inspect(file)).rejects.toMatchObject({ code: 'EACCES' })
  })
})

describe('the partial file', () => {
  it('creates it empty, writes at positions, reads back, and cuts it', async () => {
    const store = makeStore()
    const where = store.locate(file)
    await store.prepare(where)
    const part = await store.openPart(where, 'create')
    await part.writeAt(data.subarray(0, 100), 0)
    await part.writeAt(data.subarray(100, 250), 100)
    await part.datasync()
    const back = new Uint8Array(250)
    expect(await part.readInto(back, 0)).toBe(250)
    expect(Buffer.from(back).equals(Buffer.from(data.subarray(0, 250)))).toBe(true)
    await part.truncate(120)
    await part.close()
    expect(readFileSync(where.partPath).byteLength).toBe(120)
  })

  it('create empties what was there, and resume keeps it', async () => {
    const store = makeStore()
    const where = store.locate(file)
    seedPartial(where, 300, metaFor(300))
    const resumed = await store.openPart(where, 'resume')
    expect(await resumed.readInto(new Uint8Array(300), 0)).toBe(300)
    await resumed.close()
    const created = await store.openPart(where, 'create')
    expect(await created.readInto(new Uint8Array(10), 0)).toBe(0)
    await created.close()
  })

  it('cannot resume a file that is not there', async () => {
    const store = makeStore()
    const where = store.locate(file)
    await store.prepare(where)
    await expect(store.openPart(where, 'resume')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('writes all of a chunk that the file system takes in pieces', async () => {
    const written: number[] = []
    const faulty = new FaultyModelsFs()
    const store = makeStore({
      fs: {
        ...nodeFs,
        open: async (path, flags) => {
          const raw = await nodeFs.open(path, flags)
          return {
            ...raw,
            write: (buffer, offset, length, position) => {
              // Takes at most 40 bytes of what it is given.
              const length40 = Math.min(length, 40)
              written.push(length40)
              return raw.write(buffer, offset, length40, position)
            },
            read: (...args) => raw.read(...args),
            truncate: (length) => raw.truncate(length),
            datasync: () => raw.datasync(),
            close: () => raw.close(),
          }
        },
      },
    })
    expect(faulty.journal).toEqual([])
    const where = store.locate(file)
    await store.prepare(where)
    const part = await store.openPart(where, 'create')
    await part.writeAt(data.subarray(0, 100), 0)
    await part.close()
    expect(written).toEqual([40, 40, 20])
    expect(
      Buffer.from(readFileSync(where.partPath)).equals(Buffer.from(data.subarray(0, 100))),
    ).toBe(true)
  })

  it('reports a write that takes nothing as a full disk, instead of looping', async () => {
    const store = makeStore({
      fs: {
        ...nodeFs,
        open: async (path, flags) => {
          const raw = await nodeFs.open(path, flags)
          return { ...raw, write: () => Promise.resolve({ bytesWritten: 0 }) }
        },
      },
    })
    const where = store.locate(file)
    await store.prepare(where)
    const part = await store.openPart(where, 'create')
    const failure = await part.writeAt(data.subarray(0, 10), 0).catch((error: unknown) => error)
    expect(errnoOf(failure)).toBe('ENOSPC')
    await part.close()
  })
})

describe('feedHash', () => {
  function source(bytes: Uint8Array, reads: number[] = []): Pick<PartFile, 'readInto'> {
    return {
      readInto: (buffer, position) => {
        const part = bytes.subarray(position, position + buffer.byteLength)
        buffer.set(part)
        reads.push(part.byteLength)
        return Promise.resolve(part.byteLength)
      },
    }
  }

  it('hashes the first bytes of a file, in pieces, like one buffer', async () => {
    const big = payload(2_500_000, 3)
    const hash = createHash('sha256')
    const reads: number[] = []
    expect(await feedHash(source(big, reads), 2_400_000, hash)).toBe(true)
    expect(hash.digest('hex')).toBe(sha256Hex(big.subarray(0, 2_400_000)))
    // A megabyte at a time, so that the event loop turns in between.
    expect(reads).toEqual([1_048_576, 1_048_576, 302_848])
  })

  it('says false when the file ends sooner than asked', async () => {
    const hash = createHash('sha256')
    expect(await feedHash(source(data.subarray(0, 100)), 200, hash)).toBe(false)
  })

  it('says false when the signal aborts, and stops reading', async () => {
    const controller = new AbortController()
    const reads: number[] = []
    const aborting: Pick<PartFile, 'readInto'> = {
      readInto: (buffer, position) => {
        controller.abort()
        return source(payload(5_000_000), reads).readInto(buffer, position)
      },
    }
    expect(await feedHash(aborting, 4_000_000, createHash('sha256'), controller.signal)).toBe(false)
    expect(reads).toHaveLength(1)
  })

  it('has nothing to read for a length of 0', async () => {
    const hash = createHash('sha256')
    expect(await feedHash(source(data), 0, hash)).toBe(true)
    expect(hash.digest('hex')).toBe(sha256Hex(new Uint8Array()))
  })
})

describe('saveMeta', () => {
  it('writes the sidecar by replacing it, and leaves no temporary file', async () => {
    const store = makeStore()
    const where = store.locate(file)
    await store.prepare(where)
    await store.saveMeta(where, file, { bytes: 10, etag: '"a"' })
    await store.saveMeta(where, file, { bytes: 20, etag: '"b"' })
    expect(JSON.parse(readFileSync(where.metaPath, 'utf8'))).toEqual({
      version: 1,
      sha256: file.sha256,
      total: file.bytes,
      bytes: 20,
      etag: '"b"',
    })
    expect(existsSync(where.metaTmpPath)).toBe(false)
  })

  it('retries a rename that Windows refuses for a moment, and only there', async () => {
    const sleeps: number[] = []
    let failures = 2
    const faulty = new FaultyModelsFs()
    faulty.before = (op) => {
      if (op.kind === 'rename' && failures > 0) {
        failures -= 1
        throw fsError('EPERM', 'rename')
      }
    }
    const store = makeStore({
      fs: faulty,
      platform: 'win32',
      sleep: (ms) => {
        sleeps.push(ms)
        return Promise.resolve()
      },
    })
    const where = store.locate(file)
    await store.prepare(where)
    await store.saveMeta(where, file, { bytes: 5, etag: null })
    expect(sleeps).toEqual([25, 50])
    expect(JSON.parse(readFileSync(where.metaPath, 'utf8'))).toMatchObject({ bytes: 5 })

    failures = 1
    const posix = makeStore({ fs: faulty, platform: 'linux', sleep: () => Promise.resolve() })
    await expect(posix.saveMeta(where, file, { bytes: 6, etag: null })).rejects.toMatchObject({
      code: 'EPERM',
    })
  })

  it('waits with a real timer by default, which Windows needs for a moment', async () => {
    let failures = 1
    const faulty = new FaultyModelsFs()
    faulty.before = (op) => {
      if (op.kind === 'rename' && failures > 0) {
        failures -= 1
        throw fsError('EACCES', 'rename')
      }
    }
    const store = makeStore({ fs: faulty, platform: 'win32' })
    const where = store.locate(file)
    await store.prepare(where)
    const startedAt = performance.now()
    await store.saveMeta(where, file, { bytes: 7, etag: null })
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(20)
    expect(JSON.parse(readFileSync(where.metaPath, 'utf8'))).toMatchObject({ bytes: 7 })
  })

  it('gives up on a rename that keeps failing', async () => {
    const faulty = new FaultyModelsFs()
    let tries = 0
    faulty.before = (op) => {
      if (op.kind === 'rename') {
        tries += 1
        throw fsError('EBUSY', 'rename')
      }
    }
    const store = makeStore({ fs: faulty, platform: 'win32', sleep: () => Promise.resolve() })
    const where = store.locate(file)
    await store.prepare(where)
    await expect(store.saveMeta(where, file, { bytes: 1, etag: null })).rejects.toMatchObject({
      code: 'EBUSY',
    })
    expect(tries).toBe(7)
  })
})

describe('discarding, finalizing and removing', () => {
  it('discards the partial file and its sidecar, and nothing else', async () => {
    const store = makeStore()
    const where = store.locate(file)
    seedPartial(where, 500, metaFor(500))
    writeFileSync(where.metaTmpPath, 'x')
    writeFileSync(join(dir, 'ggml-other.bin'), 'keep')
    await store.discardPartial(where)
    expect(existsSync(where.partPath)).toBe(false)
    expect(existsSync(where.metaPath)).toBe(false)
    expect(existsSync(where.metaTmpPath)).toBe(false)
    expect(existsSync(join(dir, 'ggml-other.bin'))).toBe(true)
    // Nothing there is not an error.
    await store.discardPartial(where)
  })

  it('finalizes by renaming the partial file, replacing a file with the name, and drops the sidecar', async () => {
    const store = makeStore()
    const where = store.locate(file)
    seedPartial(where, data.byteLength, metaFor(data.byteLength))
    writeFileSync(where.path, 'an older, wrong file')
    await store.finalize(where)
    expect(Buffer.from(readFileSync(where.path)).equals(Buffer.from(data))).toBe(true)
    expect(existsSync(where.partPath)).toBe(false)
    expect(existsSync(where.metaPath)).toBe(false)
    expect(await store.inspect(file)).toEqual({ kind: 'installed' })
  })

  it('does not fail a finished download because its sidecar could not be deleted', async () => {
    const memory = createMemoryLogger()
    const faulty = new FaultyModelsFs()
    faulty.before = (op) => {
      if (op.kind === 'rm') throw fsError('EPERM', 'unlink')
    }
    const store = createModelStore({ dir: () => dir, fs: faulty, log: memory.logger })
    const where = store.locate(file)
    seedPartial(where, data.byteLength, metaFor(data.byteLength))
    await store.finalize(where)
    expect(existsSync(where.path)).toBe(true)
    expect(memory.records.map((record) => record.msg)).toContain(
      'The sidecar of a finished model download could not be deleted',
    )
  })

  it('removes everything of a file: the model, the partial file, the sidecar', async () => {
    const store = makeStore()
    const where = store.locate(file)
    seedPartial(where, 500, metaFor(500))
    writeFileSync(where.path, new Uint8Array(file.bytes))
    await store.remove(where)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('deletes a file with the final name only when its size is not the manifest`s', async () => {
    const memory = createMemoryLogger()
    const store = createModelStore({ dir: () => dir, log: memory.logger })
    const where = store.locate(file)
    mkdirSync(dir, { recursive: true })
    await store.removeStaleFinal(where, file)
    writeFileSync(where.path, new Uint8Array(file.bytes))
    await store.removeStaleFinal(where, file)
    expect(existsSync(where.path)).toBe(true)
    writeFileSync(where.path, new Uint8Array(3))
    await store.removeStaleFinal(where, file)
    expect(existsSync(where.path)).toBe(false)
    expect(memory.records.map((record) => record.msg)).toContain(
      'A model file has the wrong size, so it was deleted',
    )
  })
})

describe('freeBytes', () => {
  it('multiplies the blocks that are free to this user by their size', async () => {
    const faulty = new FaultyModelsFs()
    faulty.freeBytes = 1_000_000
    const store = makeStore({ fs: faulty })
    expect(await store.freeBytes(store.locate(file))).toBe(Math.floor(1_000_000 / 4096) * 4096)
  })

  it('accepts the bigints of statfs({ bigint: true }) and the real file system', async () => {
    const store = makeStore({
      fs: { ...nodeFs, statfs: () => Promise.resolve({ bavail: 10n, bsize: 4096n }) },
    })
    expect(await store.freeBytes(store.locate(file))).toBe(40_960)
    const real = makeStore()
    mkdirSync(dir, { recursive: true })
    expect(await real.freeBytes(real.locate(file))).toBeGreaterThan(0)
  })

  it('refuses a number that is not one', async () => {
    const store = makeStore({
      fs: { ...nodeFs, statfs: () => Promise.resolve({ bavail: Number.NaN, bsize: 4096 }) },
    })
    await expect(store.freeBytes(store.locate(file))).rejects.toThrow(/did not say how much/)
  })

  it('asks `fs.promises.statfs` at each call, so that the `statfs` fault of the test seams reaches it', async () => {
    mkdirSync(dir, { recursive: true })
    const real = fs.promises.statfs.bind(fs.promises)
    const store = makeStore()
    const where = store.locate(file)
    const before = await store.freeBytes(where)
    const spy = vi
      .spyOn(fs.promises, 'statfs')
      .mockImplementation(() => Promise.resolve({ bavail: 3, bsize: 4096 } as never))
    expect(await store.freeBytes(where)).toBe(12_288)
    expect(spy).toHaveBeenCalledOnce()
    spy.mockRestore()
    expect(await store.freeBytes(where)).toBeGreaterThan(0)
    expect(before).toBeGreaterThan(0)
    expect(typeof real).toBe('function')
  })
})

describe('verify', () => {
  it('hashes the installed file against the manifest', async () => {
    const store = makeStore()
    const where = store.locate(file)
    mkdirSync(dir, { recursive: true })
    expect(await store.verify(where, file)).toBe(false)
    writeFileSync(where.path, data)
    expect(await store.verify(where, file)).toBe(true)
  })

  it('says false for a file of the right size with other content, and for one of another size', async () => {
    const store = makeStore()
    const where = store.locate(file)
    mkdirSync(dir, { recursive: true })
    const wrong = Uint8Array.from(data)
    wrong[5_000] = (wrong[5_000] ?? 0) ^ 1
    writeFileSync(where.path, wrong)
    expect(await store.verify(where, file)).toBe(false)
    writeFileSync(where.path, data.subarray(0, 100))
    expect(await store.verify(where, file)).toBe(false)
  })

  it('closes the file when it was read, and says false for a folder', async () => {
    const faulty = new FaultyModelsFs()
    const store = makeStore({ fs: faulty })
    const where = store.locate(file)
    mkdirSync(dir, { recursive: true })
    writeFileSync(where.path, data)
    await store.verify(where, file)
    expect(faulty.journal.at(-1)).toBe('close ggml-tiny.bin')
    rmSync(where.path)
    mkdirSync(where.path)
    expect(await store.verify(where, file)).toBe(false)
  })
})

describe('the models folder', () => {
  it('is <userData>/models by default', () => {
    expect(defaultModelsDir()).toBe(join(electron.userData, 'models'))
  })

  it('is the transcription.modelsDir setting when there is one, and the default when there is not', () => {
    const { service } = createMemorySettingsService()
    setSettingsService(service)
    expect(resolveModelsDir()).toBe(join(electron.userData, 'models'))
    const elsewhere = join(root, 'big-drive', 'models')
    service.set({ transcription: { modelsDir: elsewhere } })
    expect(resolveModelsDir()).toBe(elsewhere)
    service.set({ transcription: { modelsDir: null } })
    expect(resolveModelsDir()).toBe(join(electron.userData, 'models'))
  })

  it('is what a store made without a folder uses', () => {
    const { service } = createMemorySettingsService()
    setSettingsService(service)
    expect(createModelStore().dir()).toBe(join(electron.userData, 'models'))
  })

  it('needs the settings service, which says so before the app is ready', () => {
    expect(() => resolveModelsDir()).toThrow(/settings service is not available/)
  })
})

describe('errnoOf', () => {
  it('reads the code of an error from the file system, and nothing else', () => {
    expect(errnoOf(fsError('ENOSPC'))).toBe('ENOSPC')
    expect(errnoOf(new Error('x'))).toBeUndefined()
    expect(errnoOf({ code: 5 })).toBeUndefined()
    expect(errnoOf(null)).toBeUndefined()
    expect(errnoOf('ENOSPC')).toBeUndefined()
  })
})
