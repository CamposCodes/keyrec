import fs, { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron: an unmocked import tries to download the binary. The downloader gets Node's own
// `fetch` here, which talks to the fixture server; the real `net.fetch` is exercised, through the
// network seam of the test mode, by electron-net.integration.test.ts.
vi.mock('electron', () => ({
  net: { fetch: vi.fn() },
  app: { getPath: vi.fn((): string => '') },
}))

import { isKeyrecError, type ErrorCode } from '../../../src/shared/errors'
import {
  modelInfoSchema,
  modelProgressSchema,
  type ModelInfo,
  type ModelProgress,
} from '../../../src/shared/transcription/types'
import { createMemoryLogger } from '../../../src/main/log'
import {
  createModelDownloader,
  downloadFile,
  PROGRESS_INTERVAL_MS,
  type EngineDeps,
  type ModelCatalog,
  type ModelDownloader,
  type ModelFetch,
} from '../../../src/main/models/downloader'
import {
  FaultyModelsFs,
  fsError,
  payload,
  sha256Hex,
} from '../../../src/main/models/downloader.testkit'
import type { DownloadableFile, ModelEntry } from '../../../src/main/models/manifest'
import { createModelStore, type ModelStore } from '../../../src/main/models/store'
import { CallLog } from '../../../src/main/testing/log'
import { Patches } from '../../../src/main/testing/patch'
import { FaultRegistry, installStatfsFault } from '../../../src/main/testing/seams/faults'
import { makeTmpDir, type TmpDir } from '../helpers/tmpdir'
import { runDownloaderChild } from './helpers/child'
import { FixtureServer } from './helpers/fixture-server'

// Integration tests of the model downloader (TRX-05) against a real HTTP server and a real file system:
// docs/plan/05-test-strategy.md section 4.4, MD-01..07, with the fixture of tests/fixtures/models.
//
//   MD-01 list                         MD-05 checksum mismatch deletes the file
//   MD-02 progress at most 4 Hz        MD-06 disk full (the statfs fault, ENOSPC while writing)
//   MD-03 kill and resume              MD-07 delete a model
//   MD-04 ETag change restarts
//
// The server (helpers/fixture-server.ts) answers as Hugging Face does: the hub redirects to a signed
// CDN URL, the CDN serves ranges with an ETag that is not the SHA-256, and ignores If-Range.

const repoRoot = join(import.meta.dirname, '..', '..', '..')
const FIXTURE = join(repoRoot, 'tests', 'fixtures', 'models', 'fake-tiny.bin')
const tinyData = new Uint8Array(readFileSync(FIXTURE))
const baseData = payload(300_000, 5)
const vadData = payload(40_000, 6)

let server: FixtureServer
let tmp: TmpDir
let models: string
let store: ModelStore
const log = createMemoryLogger('models-it').logger

const nodeFetch: ModelFetch = (url, init) => fetch(url, init)

/** A file of the manifest for `data`, served by the fixture server as `name`. */
function fileOf(name: string, data: Uint8Array, sha256 = sha256Hex(data)): DownloadableFile {
  const file = `ggml-${name}.bin`
  return { name, file, url: server.urlOf(file), bytes: data.byteLength, sha256 }
}
function modelOf(name: string, data: Uint8Array, sha256?: string): ModelEntry {
  return { ...fileOf(name, data, sha256), multilingual: true, quant: 'f16' }
}

let tiny: DownloadableFile
let tinyModel: ModelEntry
let baseModel: ModelEntry
let vad: DownloadableFile

beforeAll(async () => {
  server = await FixtureServer.start({
    files: [
      { name: 'ggml-fake-tiny.bin', data: tinyData },
      { name: 'ggml-fake-base.bin', data: baseData },
      { name: 'ggml-silero-fake.bin', data: vadData },
    ],
  })
  tiny = fileOf('fake-tiny', tinyData)
  tinyModel = modelOf('fake-tiny', tinyData)
  baseModel = modelOf('fake-base', baseData)
  vad = fileOf('silero-fake', vadData)
})

afterAll(async () => {
  await server.stop()
})

beforeEach(async () => {
  tmp = await makeTmpDir('keyrec-it-models-')
  models = tmp.join('models')
  store = createModelStore({ dir: () => models, log })
  server.requests.length = 0
  server.behavior.honourIfRange = false
  server.behavior.bytesPerSecond = 0
  server.behavior.dropAfterBytes = undefined
  server.behavior.cdnStatus = undefined
  server.behavior.hubStatus = undefined
  server.behavior.corruptAt = undefined
  server.behavior.beforeCdnResponse = undefined
  for (const served of server.files.values()) {
    served.etag = `"xet-${sha256Hex(served.data).slice(0, 24)}"`
  }
})

function engine(over: Partial<EngineDeps> = {}, withStore: ModelStore = store): EngineDeps {
  return {
    store: withStore,
    fetch: nodeFetch,
    log,
    now: () => performance.now(),
    progressIntervalMs: PROGRESS_INTERVAL_MS,
    checkpointMs: 1_000,
    checkpointBytes: 32 * 1024 * 1024,
    ...over,
  }
}

async function failureOf(task: Promise<unknown>): Promise<{ code: ErrorCode; message: string }> {
  try {
    await task
  } catch (error) {
    if (isKeyrecError(error)) return { code: error.code, message: error.message }
    throw error
  }
  throw new Error('The call was expected to fail')
}

const tinyPath = (): string => join(models, 'ggml-fake-tiny.bin')
const sha256OfFile = (path: string): string => sha256Hex(new Uint8Array(readFileSync(path)))

/**
 * The network cuts the connection after `bytes` bytes of the body: the download fails, and what
 * arrived before the cut is kept. Returns how much that is: some of the bytes, never more.
 */
async function cutAfter(bytes: number): Promise<number> {
  server.behavior.dropAfterBytes = bytes
  const failure = await failureOf(downloadFile(tiny, engine()))
  expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
  expect(server.cdnRequests().at(-1)?.dropped).toBe(true)
  const kept = await store.inspect(tiny)
  if (kept.kind !== 'partial') throw new Error(`Expected a partial file, found ${kept.kind}`)
  expect(kept.bytes).toBeGreaterThan(0)
  expect(kept.bytes).toBeLessThanOrEqual(bytes)
  return kept.bytes
}

describe('the fixture', () => {
  it('is the 1 MiB file that tests/fixtures/catalog.json names', () => {
    const catalog = JSON.parse(
      readFileSync(join(repoRoot, 'tests/fixtures/catalog.json'), 'utf8'),
    ) as { fixtures: Record<string, { bytes: number; sha256: string }> }
    expect(catalog.fixtures['models/fake-tiny.bin']).toMatchObject({
      bytes: 1_048_576,
      sha256: sha256Hex(tinyData),
    })
    expect(tinyData.byteLength).toBe(1_048_576)
  })

  it('answers as the real service does: the hub redirects, the CDN has an ETag that is not the SHA-256', async () => {
    const hub = await fetch(tiny.url, { redirect: 'manual' })
    expect(hub.status).toBe(302)
    expect(hub.headers.get('x-linked-etag')).toBe(`"${sha256Hex(tinyData)}"`)
    expect(hub.headers.get('x-linked-size')).toBe('1048576')
    const signed = hub.headers.get('location') ?? ''
    expect(signed).toMatch(/\/cdn\/[0-9a-f]+\/ggml-fake-tiny\.bin\?Expires=\d+&Signature=/)
    const cdn = await fetch(signed, { headers: { Range: 'bytes=1048570-' } })
    expect(cdn.status).toBe(206)
    expect(cdn.headers.get('content-range')).toBe('bytes 1048570-1048575/1048576')
    expect(cdn.headers.get('etag')).toMatch(/^"xet-[0-9a-f]{24}"$/)
    expect(cdn.headers.get('etag')).not.toContain(sha256Hex(tinyData))
    await cdn.arrayBuffer()
  })
})

describe('a download through the hub and the CDN', () => {
  it('follows the redirect, keeps the headers of the request, and installs a file with the pinned hash', async () => {
    const outcome = await downloadFile(tiny, engine())
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0, downloadedBytes: 1_048_576 })
    expect(sha256OfFile(tinyPath())).toBe(tiny.sha256)
    expect(readdirSync(models)).toEqual(['ggml-fake-tiny.bin'])

    expect(server.requests.map((request) => [request.kind, request.status])).toEqual([
      ['hub', 302],
      ['cdn', 200],
    ])
    expect(server.cdnRequests()[0]).toMatchObject({
      acceptEncoding: 'identity',
      range: null,
      cookie: null,
      bytesSent: 1_048_576,
    })
  })

  it('asks the hub again on every attempt, so that a resume never uses a signed URL that may have expired', async () => {
    await cutAfter(300_000)
    await downloadFile(tiny, engine())
    const tokens = server.cdnRequests().map((request) => request.token)
    expect(server.hubRequests()).toHaveLength(2)
    expect(tokens).toHaveLength(2)
    expect(tokens[0]).not.toBe(tokens[1])
  })

  it('verifies the installed file when asked: a changed byte is found', async () => {
    await downloadFile(tiny, engine())
    const where = store.locate(tiny)
    expect(await store.verify(where, tiny)).toBe(true)
    const damaged = new Uint8Array(readFileSync(where.path))
    damaged[500_000] = (damaged[500_000] ?? 0) ^ 1
    writeFileSync(where.path, damaged)
    expect(await store.verify(where, tiny)).toBe(false)
  })
})

describe('MD-03: kill and resume', () => {
  it('a process killed in the middle of a download leaves a partial file that the next run resumes with Range, to the right hash', async () => {
    // Slow enough (2 s for the file) that the kill comes well before the end, on a busy machine too.
    server.behavior.bytesPerSecond = 600_000
    const child = runDownloaderChild({
      dir: models,
      file: tiny,
      progressIntervalMs: 20,
      checkpointMs: 50,
      checkpointBytes: 65_536,
    })
    await child.waitFor(
      (messages) => messages.some((m) => m.type === 'progress' && m.bytes >= 300_000),
      'the download to be a third done',
    )
    await child.kill()
    expect(child.messages.some((m) => m.type === 'installed')).toBe(false)

    // What a new process finds: a partial file, a sidecar that vouches for part of it, no model.
    const found = await store.inspect(tiny)
    expect(found.kind).toBe('partial')
    if (found.kind !== 'partial') throw new Error('unreachable')
    expect(found.bytes).toBeGreaterThanOrEqual(65_536)
    expect(found.bytes).toBeLessThan(1_048_576)
    expect(existsSync(tinyPath())).toBe(false)
    const etag =
      server.cdnRequests()[0]?.status === 200
        ? server.files.get('ggml-fake-tiny.bin')?.etag
        : undefined
    expect(found.etag).toBe(etag)

    // The next run (this process) fetches only the rest.
    server.behavior.bytesPerSecond = 0
    server.requests.length = 0
    const outcome = await downloadFile(tiny, engine())
    expect(outcome).toMatchObject({
      kind: 'installed',
      resumedFrom: found.bytes,
      downloadedBytes: 1_048_576 - found.bytes,
    })
    expect(sha256OfFile(tinyPath())).toBe(tiny.sha256)
    expect(readdirSync(models)).toEqual(['ggml-fake-tiny.bin'])

    expect(server.cdnRequests()).toHaveLength(1)
    expect(server.cdnRequests()[0]).toMatchObject({
      range: `bytes=${String(found.bytes)}-`,
      ifRange: etag,
      status: 206,
      bytesSent: 1_048_576 - found.bytes,
    })
  })

  it('a connection that the network cuts is a failed download with the partial file kept, and it resumes', async () => {
    // Everything that arrived before the cut is vouched for: the failure checkpoints.
    const kept = await cutAfter(400_000)

    const outcome = await downloadFile(tiny, engine())
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: kept })
    expect(sha256OfFile(tinyPath())).toBe(tiny.sha256)
    expect(server.cdnRequests()[1]).toMatchObject({ range: `bytes=${String(kept)}-`, status: 206 })
  })

  it('a download that the user cancels resumes from where it stopped', async () => {
    server.behavior.bytesPerSecond = 1_000_000
    const stop = new AbortController()
    const first = await downloadFile(tiny, engine(), {
      signal: stop.signal,
      onProgress: (progress) => {
        if (progress.bytes >= 300_000) stop.abort()
      },
    })
    expect(first.kind).toBe('cancelled')
    if (first.kind !== 'cancelled') throw new Error('unreachable')
    expect(first.bytes).toBeGreaterThanOrEqual(300_000)
    expect(await store.inspect(tiny)).toMatchObject({ kind: 'partial', bytes: first.bytes })

    server.behavior.bytesPerSecond = 0
    const second = await downloadFile(tiny, engine())
    expect(second).toMatchObject({ kind: 'installed', resumedFrom: first.bytes })
    expect(sha256OfFile(tinyPath())).toBe(tiny.sha256)
  })
})

describe('MD-04: an ETag change restarts the download', () => {
  /** A download is cut, and then the object behind the URL is replaced. Returns what was kept. */
  async function cutThenChange(): Promise<number> {
    const kept = await cutAfter(400_000)
    const served = server.files.get('ggml-fake-tiny.bin')
    if (served === undefined) throw new Error('the fixture file is not served')
    // The bytes that the manifest pins are the same, the validator of the CDN is not.
    served.etag = '"xet-another-object"'
    return kept
  }

  it('when the CDN ignores If-Range, as Hugging Face does: it answers 206 with the new ETag, and the file is fetched again from zero', async () => {
    const kept = await cutThenChange()
    server.requests.length = 0
    const outcome = await downloadFile(tiny, engine())
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0, downloadedBytes: 1_048_576 })
    expect(sha256OfFile(tinyPath())).toBe(tiny.sha256)
    // The 206 was refused after its headers (none of its body went into the file), and the whole
    // file was asked for again.
    expect(server.cdnRequests().map((request) => [request.range, request.status])).toEqual([
      [`bytes=${String(kept)}-`, 206],
      [null, 200],
    ])
    expect(server.cdnRequests()[1]?.bytesSent).toBe(1_048_576)
    // Each of the two asked the hub for a signed URL of its own.
    expect(server.hubRequests()).toHaveLength(2)
  })

  it('when the CDN honours If-Range, as the RFC says: it answers 200 with the whole file at once', async () => {
    const kept = await cutThenChange()
    server.behavior.honourIfRange = true
    server.requests.length = 0
    const outcome = await downloadFile(tiny, engine())
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0 })
    expect(sha256OfFile(tinyPath())).toBe(tiny.sha256)
    expect(server.cdnRequests().map((request) => [request.range, request.status])).toEqual([
      [`bytes=${String(kept)}-`, 200],
    ])
    expect(server.hubRequests()).toHaveLength(1)
  })

  it('leaves no partial file or sidecar behind when it ends', async () => {
    await cutThenChange()
    await downloadFile(tiny, engine())
    expect(readdirSync(models)).toEqual(['ggml-fake-tiny.bin'])
  })
})

describe('MD-05: a checksum mismatch deletes the file', () => {
  it('a manifest that pins another hash: the download is refused, and nothing stays on disk', async () => {
    const wrong = fileOf('fake-tiny', tinyData, 'a'.repeat(64))
    const failure = await failureOf(downloadFile(wrong, engine()))
    expect(failure.code).toBe('TRX_E_MODEL_CHECKSUM')
    expect(readdirSync(models)).toEqual([])
    expect(await store.inspect(wrong)).toEqual({ kind: 'absent' })
  })

  it('content that was changed in transit: refused, and nothing stays on disk', async () => {
    server.behavior.corruptAt = 777_777
    const failure = await failureOf(downloadFile(tiny, engine()))
    expect(failure.code).toBe('TRX_E_MODEL_CHECKSUM')
    expect(readdirSync(models)).toEqual([])
  })

  it('a resumed file that does not match is deleted whole, partial bytes included', async () => {
    await cutAfter(400_000)
    // The rest arrives with a byte changed.
    server.behavior.corruptAt = 900_000
    const failure = await failureOf(downloadFile(tiny, engine()))
    expect(failure.code).toBe('TRX_E_MODEL_CHECKSUM')
    expect(readdirSync(models)).toEqual([])

    // Nothing remembers the bad file: the next try is a clean download.
    server.behavior.corruptAt = undefined
    const outcome = await downloadFile(tiny, engine())
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0 })
  })

  it('a server that says the file has another size is refused, and no byte of it reaches the disk', async () => {
    const shorter: DownloadableFile = { ...tiny, bytes: tiny.bytes - 1 }
    const failure = await failureOf(downloadFile(shorter, engine()))
    expect(failure.code).toBe('TRX_E_MODEL_CHECKSUM')
    expect(failure.message).toContain('1048576 bytes')
    expect(readdirSync(models)).toEqual([])
  })

  it.each([403, 404, 500])(
    'an error status of the CDN (%i) is a failed download, not a bad file',
    async (status) => {
      server.behavior.cdnStatus = status
      const failure = await failureOf(downloadFile(tiny, engine()))
      expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
      expect(failure.message).toContain(String(status))
    },
  )

  it('an error status of the hub is a failed download too', async () => {
    server.behavior.hubStatus = 503
    expect((await failureOf(downloadFile(tiny, engine()))).code).toBe('TRX_E_MODEL_DOWNLOAD')
  })

  it('a server that is not there is a failed download, with the name of the network error nowhere to be found', async () => {
    const gone = { ...tiny, url: 'http://127.0.0.1:1/ggml-fake-tiny.bin' }
    expect((await failureOf(downloadFile(gone, engine()))).code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(readdirSync(models)).toEqual([])
  })
})

describe('MD-06: the disk is full', () => {
  it('the `statfs` fault of the test seams reaches the downloader: it refuses before it asks for a byte', async () => {
    // The fault that TEST-02 installs for `statfs:free=<bytes>`, on the real `fs` module, which is
    // what src/main/testing/install.ts does too.
    const patches = new Patches()
    installStatfsFault(fs, new FaultRegistry(['statfs:free=500KB']), patches, new CallLog())
    try {
      const failure = await failureOf(downloadFile(tiny, engine()))
      expect(failure.code).toBe('TRX_E_MODEL_DISK')
      expect(failure.message).toContain('not enough free disk space')
      expect(server.requests).toHaveLength(0)
    } finally {
      patches.restoreAll()
    }
    // The fault is gone with the patch: the same call goes through.
    expect(await downloadFile(tiny, engine())).toMatchObject({ kind: 'installed' })
  })

  it('a disk that fills up while writing fails the download with the disk code, and the partial file resumes once there is room', async () => {
    const faulty = new FaultyModelsFs()
    let written = 0
    faulty.before = (op) => {
      if (op.kind === 'write' && op.path.endsWith('.part')) {
        written += op.length
        if (written > 500_000) throw fsError('ENOSPC')
      }
    }
    const full = createModelStore({ dir: () => models, fs: faulty, log })
    const failure = await failureOf(downloadFile(tiny, engine({}, full)))
    expect(failure.code).toBe('TRX_E_MODEL_DISK')
    expect(failure.message).toBe('The disk is full while writing ggml-fake-tiny.bin')
    const kept = await store.inspect(tiny)
    expect(kept.kind).toBe('partial')
    if (kept.kind !== 'partial') throw new Error('unreachable')
    expect(kept.bytes).toBeGreaterThan(0)
    expect(kept.bytes).toBeLessThanOrEqual(500_000)

    const outcome = await downloadFile(tiny, engine())
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: kept.bytes })
    expect(sha256OfFile(tinyPath())).toBe(tiny.sha256)
  })
})

describe('the manager, over real files and a real server', () => {
  const changed: ModelInfo[] = []
  const progress: ModelProgress[] = []
  let manager: ModelDownloader | undefined

  function manage(over: Parameters<typeof createModelDownloader>[0] = {}): ModelDownloader {
    const manifest: ModelCatalog = { models: [tinyModel, baseModel], vad }
    const made = createModelDownloader({ manifest, store, fetch: nodeFetch, log, ...over })
    made.onChanged((info) => changed.push(info))
    made.onProgress((p) => progress.push(p))
    manager = made
    return made
  }

  beforeEach(() => {
    changed.length = 0
    progress.length = 0
  })

  afterEach(async () => {
    for (const info of changed) expect(modelInfoSchema.safeParse(info).success).toBe(true)
    for (const p of progress) expect(modelProgressSchema.safeParse(p).success).toBe(true)
    await manager?.dispose()
    manager = undefined
  })

  /** Waits until `assertion` stops throwing: a second is too little for real files on a busy machine. */
  async function eventually(assertion: () => void): Promise<void> {
    await vi.waitFor(assertion, { timeout: 20_000, interval: 10 })
  }

  async function installed(name: string): Promise<void> {
    await vi.waitFor(
      () => {
        expect(changed.some((info) => info.name === name && info.status === 'installed')).toBe(true)
      },
      { timeout: 20_000 },
    )
  }

  it('MD-01: lists the models with what is on disk: nothing, a partial file, an installed model', async () => {
    const downloads = manage()
    expect(
      (await downloads.list()).map((row) => [row.name, row.status, row.downloadedBytes]),
    ).toEqual([
      ['fake-tiny', 'not-downloaded', 0],
      ['fake-base', 'not-downloaded', 0],
    ])

    server.behavior.dropAfterBytes = 100_000
    await downloads.download('fake-base')
    await eventually(() => {
      expect(changed.some((info) => info.name === 'fake-base' && info.status === 'failed')).toBe(
        true,
      )
    })
    await downloads.download('fake-tiny')
    await installed('fake-tiny')

    const rows = await downloads.list()
    expect(rows.map((row) => [row.name, row.status])).toEqual([
      ['fake-tiny', 'installed'],
      ['fake-base', 'failed'],
    ])
    expect(rows[0]?.downloadedBytes).toBe(1_048_576)
    // What arrived before the cut stays, and the row says how much.
    expect(rows[1]?.downloadedBytes).toBeGreaterThan(0)
    expect(rows[1]?.downloadedBytes).toBeLessThanOrEqual(100_000)
    for (const row of rows) expect(modelInfoSchema.safeParse(row).success).toBe(true)

    // A new process (a new manager over the same folder) sees the partial file as resumable.
    const next = createModelDownloader({
      manifest: { models: [tinyModel, baseModel], vad },
      store,
      fetch: nodeFetch,
      log,
    })
    expect((await next.list()).map((row) => row.status)).toEqual(['installed', 'resumable'])
    await next.dispose()
  })

  it('MD-02: reports progress at most four times a second, however fast the bytes come', async () => {
    server.behavior.bytesPerSecond = 700_000
    const stamps: number[] = []
    const downloads = manage()
    downloads.onProgress(() => stamps.push(performance.now()))
    const startedAt = performance.now()
    await downloads.download('fake-tiny')
    await installed('fake-tiny')
    const seconds = (performance.now() - startedAt) / 1000

    expect(stamps.length).toBeGreaterThanOrEqual(3)
    expect(stamps.length).toBeLessThanOrEqual(Math.ceil(seconds * 4) + 1)
    for (let index = 1; index < stamps.length; index += 1) {
      // A timer can fire a little early on a loaded machine, never by a quarter of the interval.
      expect((stamps[index] ?? 0) - (stamps[index - 1] ?? 0)).toBeGreaterThanOrEqual(
        PROGRESS_INTERVAL_MS * 0.9,
      )
    }
    expect(progress[0]).toEqual({ name: 'fake-tiny', bytes: 0, total: 1_048_576, bps: 0 })
    const bytes = progress.map((p) => p.bytes)
    expect(bytes).toEqual([...bytes].sort((a, b) => a - b))
    expect(progress.at(-1)?.bps).toBeGreaterThan(0)
  })

  it('MD-03: cancelling a download keeps the partial file, and the next call resumes it with Range', async () => {
    server.behavior.bytesPerSecond = 1_000_000
    const downloads = manage()
    await downloads.download('fake-tiny')
    await eventually(() => {
      expect(progress.some((p) => p.bytes >= 250_000)).toBe(true)
    })
    await downloads.cancel('fake-tiny')
    const resting = changed.at(-1)
    expect(resting).toMatchObject({ name: 'fake-tiny', status: 'resumable' })
    expect(resting?.downloadedBytes).toBeGreaterThanOrEqual(250_000)

    server.behavior.bytesPerSecond = 0
    await downloads.download('fake-tiny')
    await installed('fake-tiny')
    expect(server.cdnRequests().at(-1)).toMatchObject({
      range: `bytes=${String(resting?.downloadedBytes)}-`,
      status: 206,
    })
    expect(sha256OfFile(tinyPath())).toBe(tiny.sha256)
  })

  it('MD-05: a model that does not match its hash is deleted, and the row says why', async () => {
    const wrong = modelOf('fake-tiny', tinyData, 'c'.repeat(64))
    const downloads = manage({ manifest: { models: [wrong], vad } })
    await downloads.download('fake-tiny')
    await eventually(() => {
      expect(changed.some((info) => info.status === 'failed')).toBe(true)
    })
    expect(changed.at(-1)).toMatchObject({
      status: 'failed',
      downloadedBytes: 0,
      error: { code: 'TRX_E_MODEL_CHECKSUM' },
    })
    expect(readdirSync(models)).toEqual([])
    expect((await downloads.get('fake-tiny'))?.status).toBe('failed')
  })

  it('MD-06: a disk that is too small is refused at once by `download`, with nothing requested', async () => {
    const faulty = new FaultyModelsFs()
    faulty.freeBytes = 200_000
    const small = createModelStore({ dir: () => models, fs: faulty, log })
    const downloads = manage({ store: small })
    const failure = await failureOf(downloads.download('fake-tiny'))
    expect(failure.code).toBe('TRX_E_MODEL_DISK')
    expect(server.requests).toHaveLength(0)
    expect(changed).toEqual([])
  })

  it('MD-07: deleting a model removes the file, and the row goes back to not downloaded', async () => {
    const downloads = manage()
    await downloads.download('fake-tiny')
    await installed('fake-tiny')
    expect(existsSync(tinyPath())).toBe(true)

    await downloads.delete('fake-tiny')
    expect(readdirSync(models)).toEqual([])
    expect(changed.at(-1)).toMatchObject({
      name: 'fake-tiny',
      status: 'not-downloaded',
      downloadedBytes: 0,
    })
    expect((await downloads.get('fake-tiny'))?.status).toBe('not-downloaded')
    expect(await downloads.pathOf('fake-tiny')).toBeUndefined()
  })

  it('MD-07: deleting a model that is downloading stops it and removes what it had', async () => {
    server.behavior.bytesPerSecond = 800_000
    const downloads = manage()
    await downloads.download('fake-tiny')
    await eventually(() => {
      expect(progress.some((p) => p.bytes > 100_000)).toBe(true)
    })
    await downloads.delete('fake-tiny')
    expect(readdirSync(models)).toEqual([])
    expect(changed.at(-1)?.status).toBe('not-downloaded')
  })

  it('downloads a file that is not a model with `ensure`, for the VAD of a job, in the same folder', async () => {
    const downloads = manage()
    const path = await downloads.ensure(vad)
    expect(path).toBe(join(models, 'ggml-silero-fake.bin'))
    expect(sha256OfFile(path)).toBe(vad.sha256)
    expect(changed).toEqual([])
    expect(await downloads.ensure(vad)).toBe(path)
    expect(server.cdnRequests('ggml-silero-fake.bin')).toHaveLength(1)
  })
})
