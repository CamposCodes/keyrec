import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  net: { fetch: vi.fn() },
  app: { getPath: vi.fn((): string => '') },
}))
vi.mock('electron', () => electron)

import { isKeyrecError } from '../../shared/errors'
import {
  modelInfoSchema,
  modelProgressSchema,
  type ModelInfo,
  type ModelProgress,
} from '../../shared/transcription/types'
import { createMemoryLogger, type MemoryLogger } from '../log'
import {
  createModelDownloader,
  driveOf,
  getModelDownloader,
  setModelDownloader,
  type ModelCatalog,
  type ModelDownloader,
  type ModelFetch,
} from './downloader'
import {
  FakeServer,
  FaultyModelsFs,
  fileOf,
  modelOf,
  payload,
  type FakeServerOptions,
} from './downloader.testkit'
import { getManifest } from './manifest'
import { createModelStore, type ModelStore } from './store'

// The manager of the downloader (TRX-05): the queue, the five states of a row, the events of the
// models.* channels, `ensure`. The engine under it is tested in downloader.test.ts.

// These tests do real file I/O, and a machine that runs a whole suite next to other work is slow at it.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

let root: string
let dir: string
let memory: MemoryLogger
let faulty: FaultyModelsFs
let store: ModelStore
let downloads: ModelDownloader | undefined

const SIZE = 12_000
const data = {
  one: payload(SIZE, 31),
  two: payload(SIZE, 32),
  three: payload(SIZE, 33),
  four: payload(SIZE, 34),
  five: payload(SIZE, 35),
  vad: payload(3_000, 36),
}
const one = modelOf(data.one, 'one')
const two = modelOf(data.two, 'two', { multilingual: false, quant: 'q5_1' })
const three = modelOf(data.three, 'three')
const four = modelOf(data.four, 'four')
const five = modelOf(data.five, 'five')
const vad = fileOf(data.vad, 'silero')
const catalog: ModelCatalog = { models: [one, two, three, four, five], vad }

const servers = new Map<string, FakeServer>()
const route: ModelFetch = (url, init) => {
  const server = servers.get(url)
  return server === undefined
    ? Promise.reject(new Error('net::ERR_NAME_NOT_RESOLVED'))
    : server.fetch(url, init)
}

function serve(
  file: { url: string },
  bytes: Uint8Array,
  options: Partial<FakeServerOptions> = {},
): FakeServer {
  const server = new FakeServer(bytes, { chunkBytes: 3_000, ...options })
  servers.set(file.url, server)
  return server
}

const changed: ModelInfo[] = []
const progress: ModelProgress[] = []
/** What happened, in order, across the events and the requests that tests mark. */
let order: string[] = []

function make(over: Parameters<typeof createModelDownloader>[0] = {}): ModelDownloader {
  const created = createModelDownloader({
    manifest: catalog,
    store,
    fetch: route,
    log: memory.logger,
    ...over,
  })
  created.onChanged((info) => {
    changed.push(info)
    order.push(`${info.name}:${info.status}`)
  })
  created.onProgress((p) => progress.push(p))
  downloads = created
  return created
}

function gate(): { wait: Promise<void>; open: () => void } {
  let open: () => void = () => undefined
  const wait = new Promise<void>((resolve) => {
    open = resolve
  })
  return { wait, open }
}

/**
 * Waits until `assertion` stops throwing. The default of `vi.waitFor` is a second, which real file
 * operations on a machine that is busy with other work can take.
 */
async function eventually(assertion: () => void): Promise<void> {
  await vi.waitFor(assertion, { timeout: 15_000, interval: 10 })
}

/** Waits until a row of `name` has been announced with `status`. */
async function announced(name: string, status: ModelInfo['status']): Promise<ModelInfo> {
  let found: ModelInfo | undefined
  await eventually(() => {
    found = changed.findLast((info) => info.name === name && info.status === status)
    expect(found).toBeDefined()
  })
  return found as ModelInfo
}

function statuses(name: string): string[] {
  return changed.filter((info) => info.name === name).map((info) => info.status)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'keyrec-models-mgr-'))
  dir = join(root, 'models')
  memory = createMemoryLogger()
  faulty = new FaultyModelsFs()
  store = createModelStore({ dir: () => dir, fs: faulty, log: memory.logger, platform: 'linux' })
  servers.clear()
  changed.length = 0
  progress.length = 0
  order = []
  downloads = undefined
})

afterEach(async () => {
  // Everything the manager announced is something the contract of the IPC domain accepts.
  for (const info of changed) expect(modelInfoSchema.safeParse(info).success).toBe(true)
  for (const p of progress) expect(modelProgressSchema.safeParse(p).success).toBe(true)
  await downloads?.dispose()
  setModelDownloader(undefined)
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

function seedInstalled(file: { file: string }, bytes: Uint8Array): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, file.file), bytes)
}

function seedPartial(
  model: ReturnType<typeof modelOf>,
  bytes: Uint8Array,
  count: number,
  etag = '"v1"',
): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${model.file}.part`), bytes.subarray(0, count))
  writeFileSync(
    join(dir, `${model.file}.part.json`),
    JSON.stringify({
      version: 1,
      sha256: model.sha256,
      total: model.bytes,
      bytes: count,
      etag,
    }),
  )
}

describe('list', () => {
  it('shows the five states, in the order of the manifest, each a row that the IPC contract accepts', async () => {
    seedInstalled(one, data.one)
    seedPartial(two, data.two, 4_000)
    // `three` has nothing. `four` fails: the server is down. `five` is being downloaded.
    serve(four, data.four, { status: 503 })
    const hold = gate()
    serve(five, data.five, { beforeChunk: () => hold.wait })
    const manager = make()

    await manager.download('four')
    await announced('four', 'failed')
    await manager.download('five')
    await eventually(() => {
      expect(servers.get(five.url)?.requests).toHaveLength(1)
    })

    const rows = await manager.list()
    expect(rows.map((row) => [row.name, row.status, row.downloadedBytes])).toEqual([
      ['one', 'installed', SIZE],
      ['two', 'resumable', 4_000],
      ['three', 'not-downloaded', 0],
      ['four', 'failed', 0],
      ['five', 'downloading', 0],
    ])
    expect(rows[3]?.error).toEqual({
      code: 'TRX_E_MODEL_DOWNLOAD',
      message: 'The server answered 503 for ggml-four.bin',
    })
    expect(rows.every((row) => row.status === 'failed' || row.error === null)).toBe(true)
    expect(rows[1]).toMatchObject({ name: 'two', multilingual: false, quant: 'q5_1', bytes: SIZE })
    for (const row of rows) expect(modelInfoSchema.safeParse(row).success).toBe(true)
    hold.open()
    await announced('five', 'installed')
  })

  it('has one row, or none for a name that the manifest does not list', async () => {
    const manager = make()
    expect(await manager.get('one')).toMatchObject({ name: 'one', status: 'not-downloaded' })
    expect(await manager.get('nope')).toBeUndefined()
  })

  it('reads the bundled manifest when it is given none', async () => {
    const manager = createModelDownloader({ store, fetch: route, log: memory.logger })
    downloads = manager
    const rows = await manager.list()
    expect(rows.map((row) => row.name)).toEqual(getManifest().models.map((model) => model.name))
    expect(rows.every((row) => row.status === 'not-downloaded')).toBe(true)
    for (const row of rows) expect(modelInfoSchema.safeParse(row).success).toBe(true)
  })

  it('still lists a model whose files cannot be read, as not downloaded, and logs it', async () => {
    faulty.before = (op) => {
      if (op.kind === 'stat') throw Object.assign(new Error('denied'), { code: 'EACCES' })
    }
    const manager = make()
    expect((await manager.get('one'))?.status).toBe('not-downloaded')
    expect(memory.records.map((record) => record.msg)).toContain(
      'A model file could not be inspected',
    )
  })
})

describe('download', () => {
  it('returns once the model is queued, and announces the rest: downloading, then installed', async () => {
    const hold = gate()
    const server = serve(one, data.one, { beforeChunk: () => hold.wait })
    const manager = make()

    await manager.download('one')
    // Back already, with the download still held at its first chunk.
    expect(statuses('one')).toEqual(['downloading'])
    expect(changed[0]).toMatchObject({ downloadedBytes: 0, error: null })
    await eventually(() => {
      expect(server.requests).toHaveLength(1)
    })
    expect(await manager.get('one')).toMatchObject({ status: 'downloading' })

    hold.open()
    const done = await announced('one', 'installed')
    expect(done).toMatchObject({ downloadedBytes: SIZE, error: null })
    expect(await manager.pathOf('one')).toBe(join(dir, 'ggml-one.bin'))
    expect(readdirSync(dir)).toEqual(['ggml-one.bin'])
    expect(statuses('one')).toEqual(['downloading', 'installed'])
  })

  it('sends progress, at most four events a second, with the name of the model', async () => {
    const clock = { t: 0 }
    serve(one, data.one, {
      chunkBytes: 600,
      beforeChunk: () => {
        clock.t += 25
      },
    })
    const manager = make({ now: () => clock.t })
    await manager.download('one')
    await announced('one', 'installed')

    // 20 chunks of 25 ms: half a second of the clock.
    expect(progress.length).toBeGreaterThanOrEqual(2)
    expect(progress.length).toBeLessThanOrEqual(3)
    expect(new Set(progress.map((p) => p.name))).toEqual(new Set(['one']))
    expect(progress[0]).toEqual({ name: 'one', bytes: 0, total: SIZE, bps: 0 })
  })

  it('downloads one model at a time and keeps the others waiting, as "downloading"', async () => {
    const holdOne = gate()
    const serverOne = serve(one, data.one, { beforeChunk: () => holdOne.wait })
    const serverTwo = serve(two, data.two, {
      beforeResponse: () => {
        order.push('two:requested')
      },
    })
    const manager = make()

    await manager.download('one')
    await manager.download('two')
    await eventually(() => {
      expect(serverOne.requests).toHaveLength(1)
    })
    expect((await manager.get('two'))?.status).toBe('downloading')
    expect(serverTwo.requests).toHaveLength(0)

    holdOne.open()
    await announced('two', 'installed')
    expect(order).toEqual([
      'one:downloading',
      'two:downloading',
      'one:installed',
      'two:requested',
      'two:installed',
    ])
  })

  it('does nothing for a model that is installed or already queued, and for two calls at once', async () => {
    seedInstalled(one, data.one)
    const server = serve(two, data.two)
    const manager = make()

    await manager.download('one')
    expect(changed).toEqual([])

    await Promise.all([manager.download('two'), manager.download('two')])
    await announced('two', 'installed')
    expect(server.requests).toHaveLength(1)
    expect(statuses('two')).toEqual(['downloading', 'installed'])
  })

  it('resumes the partial file of a model', async () => {
    seedPartial(one, data.one, 6_000)
    const server = serve(one, data.one)
    const manager = make()
    await manager.download('one')
    expect(changed[0]).toMatchObject({ status: 'downloading', downloadedBytes: 6_000 })
    await announced('one', 'installed')
    expect(server.requests[0]).toMatchObject({ range: 'bytes=6000-', ifRange: '"v1"' })
    expect(progress[0]).toMatchObject({ bytes: 6_000 })
  })

  it('refuses at once when the disk is too small, and leaves the row as it was', async () => {
    faulty.freeBytes = 1_000
    const server = serve(one, data.one)
    const manager = make()
    const failure = await manager.download('one').catch((error: unknown) => error)
    expect(isKeyrecError(failure) && failure.code).toBe('TRX_E_MODEL_DISK')
    expect(changed).toEqual([])
    expect(server.requests).toHaveLength(0)
    expect((await manager.get('one'))?.status).toBe('not-downloaded')

    // Space was freed: the same call goes through.
    faulty.freeBytes = undefined
    await manager.download('one')
    await announced('one', 'installed')
  })

  it('fails at once, with the code of a failed download, when the disk cannot be read', async () => {
    faulty.before = (op) => {
      if (op.kind === 'stat') throw Object.assign(new Error('denied'), { code: 'EACCES' })
    }
    const manager = make()
    const failure = await manager.download('one').catch((error: unknown) => error)
    expect(isKeyrecError(failure) && failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(isKeyrecError(failure) && failure.message).toBe(
      'The file system failed while reading ggml-one.bin',
    )
    expect(changed).toEqual([])
  })

  it('reports an error that nothing foresaw as a failed download, with the plain message of its code', async () => {
    serve(one, data.one)
    let calls = 0
    const odd: ModelStore = {
      ...store,
      locate: (file) => {
        calls += 1
        // The first call is the check of the disk in `download`; the second is the download itself.
        if (calls > 1) throw new Error('something that is a bug, with /a/private/path in it')
        return store.locate(file)
      },
    }
    const manager = make({ store: odd })
    await manager.download('one')
    const row = await announced('one', 'failed')
    expect(row.error).toEqual({
      code: 'TRX_E_MODEL_DOWNLOAD',
      message: 'A whisper model could not be downloaded',
    })
  })

  it('throws TRX_E_MODEL_MISSING for a name that the manifest does not list', async () => {
    const manager = make()
    for (const call of [
      () => manager.download('nope'),
      () => manager.delete('nope'),
      () => manager.pathOf('nope'),
    ]) {
      const failure = await call().catch((error: unknown) => error)
      expect(isKeyrecError(failure) && failure.code).toBe('TRX_E_MODEL_MISSING')
    }
  })

  it('fails the row, with the code and a message for the log, when the download fails', async () => {
    const server = serve(one, data.one, { failAfterBytes: 6_000 })
    const manager = make()
    await manager.download('one')
    const row = await announced('one', 'failed')
    expect(row.error?.code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(row.error?.message).toContain('net::ERR_CONTENT_LENGTH_MISMATCH')
    // What was received stays, and the row says so.
    expect(row.downloadedBytes).toBe(6_000)
    expect(memory.records.some((record) => record.code === 'TRX_E_MODEL_DOWNLOAD')).toBe(true)

    // The next call resumes it, and the failure is gone.
    server.options.failAfterBytes = undefined
    await manager.download('one')
    expect(changed.at(-1)).toMatchObject({
      status: 'downloading',
      error: null,
      downloadedBytes: 6_000,
    })
    await announced('one', 'installed')
    expect(server.requests[1]?.range).toBe('bytes=6000-')
    expect((await manager.get('one'))?.status).toBe('installed')
  })

  it('fails the row with the checksum code, and deletes the file, when the content is not the pinned one', async () => {
    const tampered = Uint8Array.from(data.one)
    tampered[3_000] = (tampered[3_000] ?? 0) ^ 1
    serve(one, tampered)
    const manager = make()
    await manager.download('one')
    const row = await announced('one', 'failed')
    expect(row).toMatchObject({ downloadedBytes: 0 })
    expect(row.error?.code).toBe('TRX_E_MODEL_CHECKSUM')
    expect(readdirSync(dir)).toEqual([])
  })

  it('goes on with the next model after one fails', async () => {
    serve(one, data.one, { status: 404 })
    serve(two, data.two)
    const manager = make()
    await manager.download('one')
    await manager.download('two')
    await announced('two', 'installed')
    expect(statuses('one')).toEqual(['downloading', 'failed'])
  })

  it('does not let a listener that throws stop the download or the other listeners', async () => {
    serve(one, data.one)
    const manager = make()
    const seen: string[] = []
    manager.onChanged(() => {
      throw new Error('a listener that fails')
    })
    manager.onChanged((info) => seen.push(info.status))
    const stop = manager.onProgress(() => {
      throw new Error('another one')
    })
    await manager.download('one')
    await announced('one', 'installed')
    expect(seen).toEqual(['downloading', 'installed'])
    expect(
      memory.records.filter((record) => record.msg === 'A model download listener failed'),
    ).not.toHaveLength(0)
    stop()
  })

  it('stops telling a listener that has been removed', async () => {
    serve(one, data.one)
    const manager = make()
    const seen: string[] = []
    const stop = manager.onChanged((info) => seen.push(info.status))
    stop()
    await manager.download('one')
    await announced('one', 'installed')
    expect(seen).toEqual([])
  })
})

describe('cancel', () => {
  it('stops a download, waits until it has stopped, and leaves the partial file to resume', async () => {
    const hold = gate()
    const server = serve(one, data.one, {
      beforeChunk: async (sent) => {
        if (sent === 3_000) await hold.wait
      },
    })
    const manager = make()
    await manager.download('one')
    await eventually(() => {
      expect(server.requests[0]?.sent).toBe(3_000)
    })

    await manager.cancel('one')
    hold.open()
    // Back with the row already announced, and the partial file on disk.
    const row = changed.at(-1)
    expect(row).toMatchObject({
      name: 'one',
      status: 'resumable',
      downloadedBytes: 3_000,
      error: null,
    })
    expect(readdirSync(dir).sort()).toEqual(['ggml-one.bin.part', 'ggml-one.bin.part.json'])
    expect(await manager.get('one')).toMatchObject({ status: 'resumable', downloadedBytes: 3_000 })

    await manager.download('one')
    await announced('one', 'installed')
    expect(server.requests[1]?.range).toBe('bytes=3000-')
    expect(statuses('one')).toEqual(['downloading', 'resumable', 'downloading', 'installed'])
  })

  it('takes a model out of the queue, and its row goes back to what the disk says', async () => {
    const hold = gate()
    serve(one, data.one, { beforeChunk: () => hold.wait })
    const waiting = serve(two, data.two)
    seedPartial(two, data.two, 2_000)
    const manager = make()

    await manager.download('one')
    await manager.download('two')
    await manager.cancel('two')
    expect(changed.at(-1)).toMatchObject({
      name: 'two',
      status: 'resumable',
      downloadedBytes: 2_000,
    })

    hold.open()
    await announced('one', 'installed')
    expect(waiting.requests).toHaveLength(0)
  })

  it('does nothing for a model that is not downloading, or one that does not exist', async () => {
    const manager = make()
    await manager.cancel('one')
    await manager.cancel('nope')
    expect(changed).toEqual([])
  })

  it('stops a download that was asked for a moment ago and has not started yet', async () => {
    const server = serve(one, data.one)
    const manager = make()
    const asked = manager.download('one')
    await manager.cancel('one')
    await asked
    expect(statuses('one')).toEqual(['not-downloaded'])
    expect(server.requests).toHaveLength(0)
    expect((await manager.get('one'))?.status).toBe('not-downloaded')
  })
})

describe('delete', () => {
  it('removes the model, announces it, and the row goes back to not downloaded', async () => {
    seedInstalled(one, data.one)
    const manager = make()
    await manager.delete('one')
    expect(readdirSync(dir)).toEqual([])
    expect(changed).toEqual([
      {
        name: 'one',
        bytes: SIZE,
        multilingual: true,
        quant: 'f16',
        status: 'not-downloaded',
        downloadedBytes: 0,
        error: null,
      },
    ])
    expect(await manager.pathOf('one')).toBeUndefined()
  })

  it('removes the partial file of a model, and the failure that was remembered', async () => {
    serve(one, data.one, { status: 500 })
    const manager = make()
    await manager.download('one')
    await announced('one', 'failed')
    seedPartial(one, data.one, 1_000)
    expect((await manager.get('one'))?.status).toBe('failed')
    await manager.delete('one')
    expect(readdirSync(dir)).toEqual([])
    expect((await manager.get('one'))?.status).toBe('not-downloaded')
  })

  it('cancels a download that is running, and then removes what it left', async () => {
    const hold = gate()
    const server = serve(one, data.one, {
      beforeChunk: async (sent) => {
        if (sent === 3_000) await hold.wait
      },
    })
    const manager = make()
    await manager.download('one')
    await eventually(() => {
      expect(server.requests[0]?.sent).toBe(3_000)
    })
    await manager.delete('one')
    hold.open()
    expect(readdirSync(dir)).toEqual([])
    expect(statuses('one')).toEqual(['downloading', 'resumable', 'not-downloaded'])
    expect((await manager.get('one'))?.status).toBe('not-downloaded')
  })

  it('is fine for a model that has nothing on disk', async () => {
    const manager = make()
    await manager.delete('one')
    expect(statuses('one')).toEqual(['not-downloaded'])
  })
})

describe('space (the first-run model screen, DESIGN_SPEC 4.9)', () => {
  it('asks for the model plus 10 %, says what is free, and counts a partial file as there', async () => {
    faulty.freeBytes = 4096 * 3
    const manager = make()
    expect(await manager.space('one')).toEqual({
      requiredBytes: Math.ceil(SIZE * 1.1),
      freeBytes: 4096 * 3,
      drive: driveOf(dir),
    })
    serve(one, data.one)
    faulty.freeBytes = undefined
    await manager.download('one')
    await announced('one', 'installed')
    expect((await manager.space('one')).requiredBytes).toBe(0)
  })

  it('has no free figure when the disk cannot say, and refuses a name it does not list', async () => {
    faulty.before = (op) => {
      if (op.kind === 'statfs') throw new Error('not supported')
    }
    const manager = make()
    expect(await manager.space('two')).toMatchObject({ freeBytes: null })
    const failure = await manager.space('nope').catch((error: unknown) => error)
    expect(isKeyrecError(failure) && failure.code).toBe('TRX_E_MODEL_MISSING')
  })

  it('names the drive of a Windows folder, and none elsewhere', () => {
    expect(driveOf('c:\\Users\\someone\\AppData')).toBe('C:')
    expect(driveOf('D:/models')).toBe('D:')
    expect(driveOf('/home/someone/.config/KEYREC')).toBeNull()
    expect(driveOf('\\\\server\\share')).toBeNull()
  })
})

describe('ensure', () => {
  it('downloads a file that is not a listed model, and returns its path, with no events', async () => {
    const server = serve(vad, data.vad)
    const manager = make()
    expect(await manager.ensure(vad)).toBe(join(dir, 'ggml-silero.bin'))
    expect(readdirSync(dir)).toEqual(['ggml-silero.bin'])
    expect(server.requests).toHaveLength(1)
    expect(changed).toEqual([])
    expect(progress).toEqual([])
  })

  it('returns the path of an installed file without a request', async () => {
    seedInstalled(vad, data.vad)
    const server = serve(vad, data.vad)
    expect(await make().ensure(vad)).toBe(join(dir, 'ggml-silero.bin'))
    expect(server.requests).toHaveLength(0)
  })

  it('does not wait behind a model that is downloading', async () => {
    const hold = gate()
    serve(one, data.one, { beforeChunk: () => hold.wait })
    serve(vad, data.vad)
    const manager = make()
    await manager.download('one')
    expect(await manager.ensure(vad)).toBe(join(dir, 'ggml-silero.bin'))
    hold.open()
    await announced('one', 'installed')
  })

  it('waits for a download of the same file, and then finds it installed', async () => {
    const hold = gate()
    const server = serve(one, data.one, { beforeChunk: () => hold.wait })
    const manager = make()
    await manager.download('one')
    await eventually(() => {
      expect(server.requests).toHaveLength(1)
    })
    const ensured = manager.ensure(one)
    hold.open()
    expect(await ensured).toBe(join(dir, 'ggml-one.bin'))
    expect(server.requests).toHaveLength(1)
  })

  it('runs two calls for one file one after the other, the second finding it installed', async () => {
    const server = serve(vad, data.vad)
    const manager = make()
    const [first, second] = await Promise.all([manager.ensure(vad), manager.ensure(vad)])
    expect(first).toBe(second)
    expect(server.requests).toHaveLength(1)
  })

  it('rejects with the reason of the signal when it is cancelled, and keeps the partial file', async () => {
    const stop = new AbortController()
    const server = serve(vad, data.vad, {
      chunkBytes: 1_000,
      beforeChunk: (sent) => {
        if (sent === 1_000) stop.abort(new Error('the job was cancelled'))
      },
    })
    const manager = make()
    await expect(manager.ensure(vad, { signal: stop.signal })).rejects.toThrow(
      'the job was cancelled',
    )
    expect(server.requests).toHaveLength(1)
    expect(readdirSync(dir).sort()).toEqual(['ggml-silero.bin.part', 'ggml-silero.bin.part.json'])
    // And the next call resumes it.
    server.options.beforeChunk = undefined
    expect(await manager.ensure(vad)).toBe(join(dir, 'ggml-silero.bin'))
    expect(server.requests[1]?.range).toBe('bytes=1000-')
  })

  it('rejects with an AbortError for a signal that is aborted already and gave no reason', async () => {
    const stop = new AbortController()
    stop.abort()
    const failure = await make()
      .ensure(vad, { signal: stop.signal })
      .catch((error: unknown) => error)
    expect(failure).toMatchObject({ name: 'AbortError' })
  })

  it('throws the errors of the download', async () => {
    serve(vad, data.vad, { status: 404 })
    const failure = await make()
      .ensure(vad)
      .catch((error: unknown) => error)
    expect(isKeyrecError(failure) && failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
  })
})

describe('dispose', () => {
  it('stops what is running, saves the partial file, forgets the queue, and refuses new work', async () => {
    const hold = gate()
    const server = serve(one, data.one, {
      beforeChunk: async (sent) => {
        if (sent === 3_000) await hold.wait
      },
    })
    const waiting = serve(two, data.two)
    const manager = make()
    await manager.download('one')
    await manager.download('two')
    await eventually(() => {
      expect(server.requests[0]?.sent).toBe(3_000)
    })

    await manager.dispose()
    hold.open()
    expect(waiting.requests).toHaveLength(0)
    expect(readdirSync(dir).sort()).toEqual(['ggml-one.bin.part', 'ggml-one.bin.part.json'])

    await manager.download('three')
    expect(statuses('three')).toEqual([])
    await expect(manager.ensure(vad)).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('stops an ensure that is running', async () => {
    const hold = gate()
    serve(vad, data.vad, {
      chunkBytes: 1_000,
      beforeChunk: async (sent) => {
        if (sent === 1_000) await hold.wait
      },
    })
    const manager = make()
    const ensured = manager.ensure(vad).catch((error: unknown) => error)
    await eventually(() => {
      expect(servers.get(vad.url)?.requests[0]?.sent).toBe(1_000)
    })
    await manager.dispose()
    hold.open()
    expect(await ensured).toMatchObject({ name: 'AbortError' })
  })

  it('is fine when nothing ever ran', async () => {
    await make().dispose()
  })
})

describe('the one downloader of the app', () => {
  it('is registered with setModelDownloader, and found with getModelDownloader', () => {
    expect(() => getModelDownloader()).toThrow(/not available/)
    const manager = make()
    setModelDownloader(manager)
    expect(getModelDownloader()).toBe(manager)
    setModelDownloader(undefined)
    expect(() => getModelDownloader()).toThrow(/not available/)
  })
})

describe('with the real defaults', () => {
  it('fetches with net.fetch, which follows redirects, and keeps the files in the store it is given', async () => {
    const server = serve(one, data.one)
    electron.net.fetch.mockImplementation((url: string, init: Parameters<ModelFetch>[1]) =>
      server.fetch(url, init),
    )
    const manager = createModelDownloader({ manifest: catalog, store, log: memory.logger })
    downloads = manager
    manager.onChanged((info) => changed.push(info))
    await manager.download('one')
    await announced('one', 'installed')
    expect(electron.net.fetch).toHaveBeenCalledOnce()
    const [url, init] = electron.net.fetch.mock.calls[0] as unknown as [string, object]
    expect(url).toBe(one.url)
    expect(init).toMatchObject({ cache: 'no-store', credentials: 'omit' })
    expect(init).not.toHaveProperty('redirect')
    expect(existsSync(join(dir, 'ggml-one.bin'))).toBe(true)
  })
})
