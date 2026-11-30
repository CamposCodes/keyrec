import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  net: { fetch: vi.fn() },
  app: { getPath: vi.fn((): string => '') },
}))
vi.mock('electron', () => electron)

import { isKeyrecError, type ErrorCode } from '../../shared/errors'
import { createMemoryLogger, type MemoryLogger } from '../log'
import {
  CHECKPOINT_BYTES,
  CHECKPOINT_INTERVAL_MS,
  createProgressMeter,
  DISK_MARGIN,
  downloadFile,
  electronFetch,
  judgeResponse,
  parseContentRange,
  PROGRESS_INTERVAL_MS,
  requiredFreeBytes,
  strongEtag,
  type DownloadOutcome,
  type DownloadProgress,
  type EngineDeps,
  type ModelFetch,
} from './downloader'
import {
  abortReason,
  FakeServer,
  FaultyModelsFs,
  fileOf,
  fsError,
  payload,
  type FakeServerOptions,
} from './downloader.testkit'
import { createModelStore, type ModelLocation, type ModelStore } from './store'

// The engine of the downloader (TRX-05): one file, resumed, checked and installed. The manager that
// queues files is tested in downloader.manager.test.ts, and the real network, a real HTTP server and
// a killed process in tests/integration/models.

// These tests do real file I/O, and a machine that runs a whole suite next to other work is slow at it.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

let root: string
let dir: string
let memory: MemoryLogger
let clock: { t: number }
let faulty: FaultyModelsFs
let store: ModelStore

const data = payload(40_000, 11)
const file = fileOf(data, 'fake')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'keyrec-models-dl-'))
  dir = join(root, 'models')
  memory = createMemoryLogger()
  clock = { t: 0 }
  faulty = new FaultyModelsFs()
  store = createModelStore({ dir: () => dir, fs: faulty, log: memory.logger, platform: 'linux' })
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

function depsFor(fetch: ModelFetch, over: Partial<EngineDeps> = {}): EngineDeps {
  return {
    store,
    fetch,
    log: memory.logger,
    now: () => clock.t,
    progressIntervalMs: PROGRESS_INTERVAL_MS,
    checkpointMs: CHECKPOINT_INTERVAL_MS,
    checkpointBytes: CHECKPOINT_BYTES,
    ...over,
  }
}

function serve(options: Partial<FakeServerOptions> = {}): FakeServer {
  return new FakeServer(data, { chunkBytes: 4_000, ...options })
}

const where = (): ModelLocation => store.locate(file)

/** Puts the first `bytes` of the file where a killed download leaves them. */
function seedPartial(
  bytes: number,
  over: { etag?: string | null; metaBytes?: number; content?: Uint8Array; sha256?: string } = {},
): void {
  const location = where()
  mkdirSync(dir, { recursive: true })
  writeFileSync(location.partPath, (over.content ?? data).subarray(0, bytes))
  writeFileSync(
    location.metaPath,
    JSON.stringify({
      version: 1,
      sha256: over.sha256 ?? file.sha256,
      total: file.bytes,
      bytes: over.metaBytes ?? bytes,
      etag: over.etag === undefined ? '"v1"' : over.etag,
    }),
  )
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

function installedBytes(): Buffer {
  return readFileSync(where().path)
}

function expectInstalled(outcome: DownloadOutcome): void {
  expect(outcome.kind).toBe('installed')
  expect(installedBytes().equals(Buffer.from(data))).toBe(true)
  expect(readdirSync(dir)).toEqual(['ggml-fake.bin'])
}

/** Every file that was opened was closed again. */
function expectNoOpenFiles(): void {
  const opened = faulty.journal.filter((note) => note.startsWith('open ')).length
  const closed = faulty.journal.filter((note) => note.startsWith('close ')).length
  expect(closed).toBe(opened)
}

describe('a fresh download', () => {
  it('asks for the whole file, uncompressed, with no cache and no cookies, and installs it', async () => {
    const server = serve()
    const progress: DownloadProgress[] = []
    const outcome = await downloadFile(file, depsFor(server.fetch), {
      onProgress: (p) => progress.push(p),
    })

    expect(outcome).toEqual({
      kind: 'installed',
      path: where().path,
      resumedFrom: 0,
      downloadedBytes: 40_000,
    })
    expectInstalled(outcome)
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toMatchObject({
      url: file.url,
      range: null,
      ifRange: null,
      acceptEncoding: 'identity',
      cache: 'no-store',
      credentials: 'omit',
      status: 200,
      sent: 40_000,
    })
    expect(progress[0]).toEqual({ bytes: 0, total: 40_000, bps: 0 })
    expectNoOpenFiles()
  })

  it('makes the models folder, which is not there on a first run', async () => {
    await downloadFile(file, depsFor(serve().fetch))
    expect(readdirSync(dir)).toEqual(['ggml-fake.bin'])
  })

  it('writes the sidecar with the name of the file and the validator from the first byte on', async () => {
    const seen: unknown[] = []
    const server = serve({
      beforeChunk: (sent) => {
        if (sent === 8_000) seen.push(JSON.parse(readFileSync(where().metaPath, 'utf8')))
      },
    })
    await downloadFile(file, depsFor(server.fetch))
    expect(seen).toEqual([
      { version: 1, sha256: file.sha256, total: 40_000, bytes: 0, etag: '"v1"' },
    ])
  })

  it('copes with a server that sends no Content-Length', async () => {
    const outcome = await downloadFile(file, depsFor(serve({ contentLength: 'omit' }).fetch))
    expectInstalled(outcome)
  })

  it('copes with a server that sends no ETag, and with one that sends a weak one: neither is kept', async () => {
    for (const etag of [null, 'W/"weak"']) {
      const stop = new AbortController()
      const server = serve({
        etag,
        beforeChunk: (sent) => {
          if (sent >= 12_000) stop.abort()
        },
      })
      const first = await downloadFile(file, depsFor(server.fetch), { signal: stop.signal })
      expect(first).toEqual({ kind: 'cancelled', bytes: 12_000 })
      expect(await store.inspect(file)).toEqual({ kind: 'partial', bytes: 12_000, etag: null })

      server.options.beforeChunk = undefined
      const second = await downloadFile(file, depsFor(server.fetch))
      expect(second).toMatchObject({ kind: 'installed', resumedFrom: 12_000 })
      // There was nothing to put in If-Range.
      expect(server.requests[1]).toMatchObject({ range: 'bytes=12000-', ifRange: null })
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does nothing for a file that is installed already', async () => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(where().path, data)
    const server = serve()
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toEqual({
      kind: 'installed',
      path: where().path,
      resumedFrom: 40_000,
      downloadedBytes: 0,
    })
    expect(server.requests).toHaveLength(0)
  })

  it('deletes a file with the final name and the wrong size, and downloads', async () => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(where().path, new Uint8Array(77))
    expectInstalled(await downloadFile(file, depsFor(serve().fetch)))
  })

  it('starts over when the partial file belongs to other content', async () => {
    seedPartial(10_000, { sha256: 'b'.repeat(64) })
    const server = serve()
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expectInstalled(outcome)
    expect(server.requests[0]?.range).toBeNull()
  })
})

describe('resuming', () => {
  it('asks for the rest with Range and If-Range, appends it, and installs the whole file', async () => {
    seedPartial(16_000)
    const server = serve()
    const progress: DownloadProgress[] = []
    const outcome = await downloadFile(file, depsFor(server.fetch), {
      onProgress: (p) => progress.push(p),
    })

    expect(outcome).toMatchObject({
      kind: 'installed',
      resumedFrom: 16_000,
      downloadedBytes: 24_000,
    })
    expectInstalled(outcome)
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toMatchObject({
      range: 'bytes=16000-',
      ifRange: '"v1"',
      status: 206,
    })
    // The first report is where the resume starts, not zero.
    expect(progress[0]).toMatchObject({ bytes: 16_000, total: 40_000 })
    expectNoOpenFiles()
  })

  it('cuts the partial file to what the sidecar vouches for, so that bytes it never flushed are not used', async () => {
    // The file holds 30000 bytes, but only 8000 are known to be on the disk; the rest is garbage.
    const garbage = Uint8Array.from(data)
    garbage.fill(0xee, 8_000)
    seedPartial(30_000, { metaBytes: 8_000, content: garbage })
    // By the time the request goes out the file has been cut: what follows the vouched length is gone,
    // so a download that is killed again does not leave the old tail behind the new bytes.
    let lengthAtRequest = -1
    const server = serve({
      beforeResponse: () => {
        lengthAtRequest = statSync(where().partPath).size
      },
    })
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expectInstalled(outcome)
    expect(lengthAtRequest).toBe(8_000)
    expect(server.requests[0]?.range).toBe('bytes=8000-')
  })

  it('uses the part of the file that is there when the sidecar claims more than the file has', async () => {
    seedPartial(6_000, { metaBytes: 20_000 })
    const server = serve()
    expectInstalled(await downloadFile(file, depsFor(server.fetch)))
    expect(server.requests[0]?.range).toBe('bytes=6000-')
  })

  it('resumes a download that was cancelled, with the partial file saved at the byte it stopped', async () => {
    const stop = new AbortController()
    const server = serve({
      beforeChunk: (sent) => {
        if (sent >= 20_000) stop.abort()
      },
    })
    const cancelled = await downloadFile(file, depsFor(server.fetch), { signal: stop.signal })
    expect(cancelled).toEqual({ kind: 'cancelled', bytes: 20_000 })
    expect(await store.inspect(file)).toEqual({ kind: 'partial', bytes: 20_000, etag: '"v1"' })
    expect(readFileSync(where().partPath).byteLength).toBe(20_000)

    server.options.beforeChunk = undefined
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({
      kind: 'installed',
      resumedFrom: 20_000,
      downloadedBytes: 20_000,
    })
    expectInstalled(outcome)
    expect(server.requests.map((request) => request.range)).toEqual([null, 'bytes=20000-'])
    expectNoOpenFiles()
  })

  it('needs no request for a partial file that is the whole file, and installs it', async () => {
    seedPartial(40_000)
    const server = serve()
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 40_000, downloadedBytes: 0 })
    expectInstalled(outcome)
    expect(server.requests).toHaveLength(0)
  })

  it('does not install a complete partial file that is not the file, and deletes it', async () => {
    const wrong = Uint8Array.from(data)
    wrong[10_000] = (wrong[10_000] ?? 0) ^ 0xff
    seedPartial(40_000, { content: wrong })
    const server = serve()
    expect(await failureOf(downloadFile(file, depsFor(server.fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_CHECKSUM',
    })
    expect(readdirSync(dir)).toEqual([])
    expect(server.requests).toHaveLength(0)
  })
})

describe('what the server says about a resume', () => {
  it('starts over when the ETag changed and the server honours If-Range: it sends the whole file with a 200', async () => {
    seedPartial(16_000, { etag: '"old"' })
    const server = serve({ etag: '"new"', honourIfRange: true })
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0, downloadedBytes: 40_000 })
    expectInstalled(outcome)
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]).toMatchObject({
      range: 'bytes=16000-',
      ifRange: '"old"',
      status: 200,
    })
    expect(memory.records.map((record) => record.msg)).toContain(
      'Model download starts again from the beginning',
    )
  })

  it('starts over when the ETag changed and the server ignores If-Range, as the CDN of Hugging Face does', async () => {
    seedPartial(16_000, { etag: '"old"' })
    const server = serve({ etag: '"new"', honourIfRange: false })
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0, downloadedBytes: 40_000 })
    expectInstalled(outcome)
    // The 206 was refused after its headers, and the file was asked for again from zero.
    expect(server.requests.map((request) => [request.range, request.status])).toEqual([
      ['bytes=16000-', 206],
      [null, 200],
    ])
    expect(server.requests[0]?.sent).toBe(0)
  })

  it('goes on when the server sends no ETag with the 206 and ignores If-Range: there is nothing to compare', async () => {
    seedPartial(16_000)
    const server = serve({ etag: null, honourIfRange: false })
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ resumedFrom: 16_000 })
    expectInstalled(outcome)
  })

  it('starts over when the server ignores Range and sends a 200', async () => {
    seedPartial(16_000)
    const server = serve({ ranges: false })
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0 })
    expectInstalled(outcome)
    expect(server.requests).toHaveLength(1)
  })

  it('starts over when the server answers another range than the one asked', async () => {
    seedPartial(16_000)
    const server = serve({ rangeStartShift: 100 })
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0 })
    expectInstalled(outcome)
    expect(server.requests.map((request) => request.range)).toEqual(['bytes=16000-', null])
  })

  it('starts over on a 416, which says that the partial file does not fit the file', async () => {
    seedPartial(16_000)
    const server = serve({ status: 416 })
    server.options.beforeResponse = (request) => {
      if (server.requests.length > 1) {
        server.options.status = undefined
        expect(request.range).toBeNull()
      }
    }
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0 })
    expectInstalled(outcome)
    expect(server.requests.map((request) => request.status)).toEqual([416, 200])
  })

  it('fails on a 416 to a request that asked for no range: that is not about the partial file', async () => {
    const server = serve({ status: 416 })
    expect(await failureOf(downloadFile(file, depsFor(server.fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_DOWNLOAD',
    })
    expect(server.requests).toHaveLength(1)
  })

  it('does not take a 206 for a request that was not a range request', async () => {
    const fetch: ModelFetch = () =>
      Promise.resolve(
        new Response('x', { status: 206, headers: { 'content-range': 'bytes 0-0/1' } }),
      )
    const failure = await failureOf(downloadFile(file, depsFor(fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(failure.message).toContain('partial body to a request for all of it')
  })

  it('does not take a 206 without a Content-Range', async () => {
    seedPartial(16_000)
    const fetch: ModelFetch = () => Promise.resolve(new Response('x', { status: 206 }))
    const failure = await failureOf(downloadFile(file, depsFor(fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(failure.message).toContain('without a Content-Range')
  })

  it('keeps the partial file when the server fails the resume, so that the next try resumes it', async () => {
    seedPartial(16_000)
    const server = serve({ status: 503 })
    expect(await failureOf(downloadFile(file, depsFor(server.fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_DOWNLOAD',
    })
    expect(await store.inspect(file)).toEqual({ kind: 'partial', bytes: 16_000, etag: '"v1"' })
  })
})

describe('the SHA-256 gate', () => {
  it('deletes a file that does not match, installs nothing, and says so', async () => {
    const tampered = Uint8Array.from(data)
    tampered[20_000] = (tampered[20_000] ?? 0) ^ 1
    const server = new FakeServer(tampered, { chunkBytes: 4_000 })
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_CHECKSUM')
    expect(failure.message).toContain('ggml-fake.bin')
    expect(failure.message).toContain('deleted')
    expect(readdirSync(dir)).toEqual([])
    expect(memory.records.map((record) => record.code)).toContain('TRX_E_MODEL_CHECKSUM')
    expectNoOpenFiles()
  })

  it('deletes a resumed file that does not match, partial bytes and all', async () => {
    const tampered = Uint8Array.from(data)
    tampered[1_000] = (tampered[1_000] ?? 0) ^ 1
    // The partial file holds the tampered start, the sidecar is honest about what it holds.
    seedPartial(16_000, { content: tampered })
    const server = new FakeServer(data, { chunkBytes: 4_000 })
    expect(await failureOf(downloadFile(file, depsFor(server.fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_CHECKSUM',
    })
    expect(readdirSync(dir)).toEqual([])
  })

  it('does not trust a server that says the file has another size: 200 with another Content-Length', async () => {
    const server = serve({ contentLength: 123 })
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_CHECKSUM')
    expect(failure.message).toContain('123')
    expect(server.requests[0]?.sent).toBe(0)
    expect(readdirSync(dir)).toEqual([])
  })

  it('does not trust a 206 that says the file has another size, and deletes the partial file', async () => {
    seedPartial(16_000)
    const server = serve({ rangeTotal: 99_999 })
    expect(await failureOf(downloadFile(file, depsFor(server.fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_CHECKSUM',
    })
    expect(readdirSync(dir)).toEqual([])
  })

  it('accepts a 206 whose Content-Range has no total', async () => {
    seedPartial(16_000)
    const server = serve({ rangeTotal: '*' })
    expectInstalled(await downloadFile(file, depsFor(server.fetch)))
  })

  it('stops a body that is longer than the file, and deletes what it wrote', async () => {
    const server = serve({ extraBytes: 500 })
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_CHECKSUM')
    expect(failure.message).toContain('more bytes')
    expect(readdirSync(dir)).toEqual([])
    expectNoOpenFiles()
  })
})

describe('a download that does not finish', () => {
  it('keeps what it got when the server ends the body early, and the next try resumes it', async () => {
    const server = serve({ endAfterBytes: 25_000 })
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(failure.message).toContain('25000 of 40000')
    expect(await store.inspect(file)).toEqual({ kind: 'partial', bytes: 25_000, etag: '"v1"' })

    server.options.endAfterBytes = undefined
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 25_000 })
    expectInstalled(outcome)
  })

  it('keeps what it got when the connection breaks, and names the network error', async () => {
    const server = serve({ failAfterBytes: 12_000 })
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(failure.message).toContain('net::ERR_CONTENT_LENGTH_MISMATCH')
    expect(await store.inspect(file)).toMatchObject({ kind: 'partial', bytes: 12_000 })
    expectNoOpenFiles()
  })

  it.each([404, 403, 429, 500, 503])(
    'fails on status %i, with the status for the log, and leaves nothing on disk',
    async (status) => {
      const server = serve({ status })
      const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
      expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
      expect(failure.message).toContain(String(status))
      expect(readdirSync(dir)).toEqual([])
    },
  )

  it('fails on a redirect that fetch left unfollowed', async () => {
    const fetch: ModelFetch = () =>
      Promise.resolve(new Response(null, { status: 302, headers: { location: 'https://x.test/' } }))
    expect(await failureOf(downloadFile(file, depsFor(fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_DOWNLOAD',
    })
  })

  it('names the net error of a request that never got an answer, and nothing else of it', async () => {
    const fetch: ModelFetch = () => Promise.reject(new Error('net::ERR_CONNECTION_REFUSED'))
    const failure = await failureOf(downloadFile(file, depsFor(fetch)))
    expect(failure).toEqual({
      code: 'TRX_E_MODEL_DOWNLOAD',
      message:
        'The connection to the server failed (net::ERR_CONNECTION_REFUSED) while fetching ggml-fake.bin',
    })
  })

  it('does not put what it cannot vouch for in the message', async () => {
    const fetch: ModelFetch = () =>
      Promise.reject(new TypeError('fetch failed: https://secret.test/path?token=1'))
    const failure = await failureOf(downloadFile(file, depsFor(fetch)))
    expect(failure.message).toBe('The connection to the server failed while fetching ggml-fake.bin')
  })

  it('fails when the answer has no body', async () => {
    const fetch: ModelFetch = () => Promise.resolve(new Response(null, { status: 200 }))
    const failure = await failureOf(downloadFile(file, depsFor(fetch, {})))
    expect(failure.message).toContain('without a body')
  })
})

describe('the disk', () => {
  it('refuses to start without room for the file and 10 % more, before any request', async () => {
    faulty.freeBytes = 10_000
    const server = serve()
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_DISK')
    expect(failure.message).toContain('not enough free disk space')
    expect(server.requests).toHaveLength(0)
    expect(readdirSync(dir)).toEqual([])
  })

  it('needs the model size plus 10 %: 44000 bytes for 40000', async () => {
    expect(DISK_MARGIN).toBe(0.1)
    expect(requiredFreeBytes(40_000)).toBe(44_000)
    // 44032 is 10.75 blocks of 4096: 10 whole blocks are 40960, not enough; 11 are 45056.
    faulty.freeBytes = 10 * 4_096
    expect(await failureOf(downloadFile(file, depsFor(serve().fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_DISK',
    })
    faulty.freeBytes = 11 * 4_096
    expectInstalled(await downloadFile(file, depsFor(serve().fetch)))
  })

  it('counts only the bytes that are still missing when it resumes', async () => {
    seedPartial(36_000)
    // 4000 bytes are missing, so 4400 are needed: one block is not enough, two are.
    faulty.freeBytes = 4_096
    expect(await failureOf(downloadFile(file, depsFor(serve().fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_DISK',
    })
    faulty.freeBytes = 8_192
    expectInstalled(await downloadFile(file, depsFor(serve().fetch)))
  })

  it('goes on when the file system cannot say how much is free, and logs it', async () => {
    faulty.before = (op) => {
      if (op.kind === 'statfs') throw fsError('ENOSYS', 'statfs')
    }
    expectInstalled(await downloadFile(file, depsFor(serve().fetch)))
    expect(memory.records.map((record) => record.msg)).toContain(
      'The free disk space could not be read, so it was not checked',
    )
  })

  it('fails with the disk code when the disk fills up while writing, and keeps what was written', async () => {
    let writes = 0
    faulty.before = (op) => {
      if (op.kind === 'write' && op.path.endsWith('.part') && (writes += 1) === 4) {
        throw fsError('ENOSPC')
      }
    }
    const server = serve()
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_DISK')
    expect(failure.message).toBe('The disk is full while writing ggml-fake.bin')
    expect(await store.inspect(file)).toMatchObject({ kind: 'partial', bytes: 12_000 })
    expectNoOpenFiles()

    // Space was freed: the next try resumes where the writes stopped.
    faulty.before = undefined
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 12_000 })
    expectInstalled(outcome)
  })

  it.each(['EDQUOT', 'EFBIG'])('takes %s for a full disk too', async (code) => {
    faulty.before = (op) => {
      if (op.kind === 'write' && op.path.endsWith('.part')) throw fsError(code)
    }
    expect(await failureOf(downloadFile(file, depsFor(serve().fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_DISK',
    })
  })

  it('reports another failure of the file system as a failed download', async () => {
    faulty.before = (op) => {
      if (op.kind === 'write' && op.path.endsWith('.part')) throw fsError('EIO')
    }
    const failure = await failureOf(downloadFile(file, depsFor(serve().fetch)))
    expect(failure).toEqual({
      code: 'TRX_E_MODEL_DOWNLOAD',
      message: 'The file system failed while writing ggml-fake.bin',
    })
  })

  it('fails with the disk code when the sidecar cannot be written', async () => {
    faulty.before = (op) => {
      if (op.kind === 'writeFile') throw fsError('ENOSPC', 'write')
    }
    expect(await failureOf(downloadFile(file, depsFor(serve().fetch)))).toMatchObject({
      code: 'TRX_E_MODEL_DISK',
    })
    expectNoOpenFiles()
  })

  it('fails when the models folder cannot be made', async () => {
    faulty.before = (op) => {
      if (op.kind === 'mkdir') throw fsError('EACCES', 'mkdir')
    }
    expect(await failureOf(downloadFile(file, depsFor(serve().fetch)))).toEqual({
      code: 'TRX_E_MODEL_DOWNLOAD',
      message: 'The file system failed while creating the folder of ggml-fake.bin',
    })
  })

  it.each([
    ['reading', 'stat'],
    ['opening', 'open'],
    ['replacing', 'rm'],
  ] as const)('fails when the file system fails while %s', async (doing, kind) => {
    mkdirSync(dir, { recursive: true })
    if (kind === 'rm') writeFileSync(where().path, new Uint8Array(3))
    faulty.before = (op) => {
      if (op.kind === kind) throw fsError('EACCES', kind)
    }
    const failure = await failureOf(downloadFile(file, depsFor(serve().fetch)))
    expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(failure.message).toContain(doing)
  })

  it('ignores a file system without fdatasync, and fails on a flush that fails for another reason', async () => {
    faulty.before = (op) => {
      if (op.kind === 'datasync') throw fsError('EINVAL', 'fdatasync')
    }
    expectInstalled(await downloadFile(file, depsFor(serve().fetch, { checkpointBytes: 4_000 })))

    rmSync(dir, { recursive: true, force: true })
    faulty.before = (op) => {
      if (op.kind === 'datasync') throw fsError('EIO', 'fdatasync')
    }
    const failure = await failureOf(
      downloadFile(file, depsFor(serve().fetch, { checkpointBytes: 4_000 })),
    )
    expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(failure.message).toContain('checkpointing')
  })

  it('fails, keeping the partial file, when it cannot be read back for the hash', async () => {
    seedPartial(16_000)
    faulty.before = (op) => {
      if (op.kind === 'read') throw fsError('EIO', 'read')
    }
    const server = serve()
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure).toEqual({
      code: 'TRX_E_MODEL_DOWNLOAD',
      message: 'The file system failed while checking the partial file of ggml-fake.bin',
    })
    expect(server.requests).toHaveLength(0)
    expect(await store.inspect(file)).toMatchObject({ kind: 'partial', bytes: 16_000 })
    expectNoOpenFiles()
  })

  it('keeps a complete file that cannot be closed, and installs it on the next try without a request', async () => {
    let refuse = true
    faulty.before = (op) => {
      if (refuse && op.kind === 'close') throw fsError('EIO', 'close')
    }
    const server = serve()
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure.message).toBe('The file system failed while closing ggml-fake.bin')
    expect(await store.inspect(file)).toMatchObject({ kind: 'partial', bytes: 40_000 })

    refuse = false
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 40_000 })
    expect(server.requests).toHaveLength(1)
  })

  it('keeps a complete file that could not be renamed, and installs it on the next try without a request', async () => {
    let refuse = true
    faulty.before = (op) => {
      if (refuse && op.kind === 'rename' && op.path.endsWith('ggml-fake.bin')) {
        throw fsError('EPERM', 'rename')
      }
    }
    const server = serve()
    const failure = await failureOf(downloadFile(file, depsFor(server.fetch)))
    expect(failure.message).toBe('The file system failed while installing ggml-fake.bin')
    expect(await store.inspect(file)).toEqual({ kind: 'partial', bytes: 40_000, etag: '"v1"' })

    refuse = false
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 40_000, downloadedBytes: 0 })
    expectInstalled(outcome)
    expect(server.requests).toHaveLength(1)
  })

  it('starts over when the partial file turns out to be shorter than its sidecar said', async () => {
    seedPartial(16_000)
    let cut = true
    faulty.before = (op) => {
      // The file loses its tail after the folder was looked at, and before it is read.
      if (cut && op.kind === 'read') {
        cut = false
        truncateSync(where().partPath, 5_000)
      }
    }
    const server = serve()
    const outcome = await downloadFile(file, depsFor(server.fetch))
    expect(outcome).toMatchObject({ kind: 'installed', resumedFrom: 0, downloadedBytes: 40_000 })
    expectInstalled(outcome)
    // It did not ask for a range of a file that it does not have.
    expect(server.requests.map((request) => request.range)).toEqual([null])
    expect(memory.records.map((record) => record.msg)).toContain(
      'The partial model file is shorter than its sidecar says, so it starts over',
    )
  })
})

describe('cancelling', () => {
  it('does nothing when it is cancelled before it starts', async () => {
    const stop = new AbortController()
    stop.abort()
    const server = serve()
    const outcome = await downloadFile(file, depsFor(server.fetch), { signal: stop.signal })
    expect(outcome).toEqual({ kind: 'cancelled', bytes: 0 })
    expect(server.requests).toHaveLength(0)
  })

  it('reports the partial file that it found when it is cancelled before it starts', async () => {
    seedPartial(9_000)
    const stop = new AbortController()
    stop.abort()
    expect(await downloadFile(file, depsFor(serve().fetch), { signal: stop.signal })).toEqual({
      kind: 'cancelled',
      bytes: 9_000,
    })
    expect(await store.inspect(file)).toMatchObject({ kind: 'partial', bytes: 9_000 })
  })

  it('stops while waiting for the answer, and leaves nothing behind', async () => {
    const stop = new AbortController()
    const server = serve({
      beforeResponse: () => {
        stop.abort()
      },
    })
    expect(await downloadFile(file, depsFor(server.fetch), { signal: stop.signal })).toEqual({
      kind: 'cancelled',
      bytes: 0,
    })
    expect(readdirSync(dir)).toEqual([])
    expectNoOpenFiles()
  })

  it('stops while the partial file is being hashed again, and keeps it', async () => {
    seedPartial(20_000)
    const stop = new AbortController()
    faulty.before = (op) => {
      if (op.kind === 'read') stop.abort()
    }
    const server = serve()
    expect(await downloadFile(file, depsFor(server.fetch), { signal: stop.signal })).toEqual({
      kind: 'cancelled',
      bytes: 20_000,
    })
    expect(server.requests).toHaveLength(0)
    expect(await store.inspect(file)).toMatchObject({ kind: 'partial', bytes: 20_000 })
  })

  it('stops between two chunks when the fetch does not notice the signal', async () => {
    const stop = new AbortController()
    const server = serve()
    // A `fetch` whose body ignores the signal, so only the check after each chunk can stop it.
    const stubborn: ModelFetch = (url, init) =>
      server.fetch(url, { ...init, signal: new AbortController().signal })
    const progress: DownloadProgress[] = []
    const outcome = await downloadFile(file, depsFor(stubborn), {
      signal: stop.signal,
      onProgress: (p) => {
        progress.push(p)
        if (progress.length === 1) stop.abort()
      },
    })
    expect(outcome.kind).toBe('cancelled')
    expect(readdirSync(dir).sort()).toEqual(['ggml-fake.bin.part', 'ggml-fake.bin.part.json'])
  })

  it('stops a body that is waiting, and cancels the body', async () => {
    const stop = new AbortController()
    let release: () => void = () => undefined
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const server = serve({
      beforeChunk: async (sent) => {
        if (sent === 8_000) {
          stop.abort()
          await hold
        }
      },
    })
    const outcome = await downloadFile(file, depsFor(server.fetch), { signal: stop.signal })
    release()
    expect(outcome).toEqual({ kind: 'cancelled', bytes: 8_000 })
    expect(server.requests[0]?.status).toBe('aborted')
  })
})

describe('checkpoints', () => {
  it('flushes the partial file before it says in the sidecar that the bytes are there', async () => {
    const server = serve()
    await downloadFile(file, depsFor(server.fetch, { checkpointBytes: 8_000 }))
    const sidecars = faulty.journal
      .map((note, index) => ({ note, index }))
      .filter(({ note }) => note.startsWith('writeFile ggml-fake.bin.part.json.tmp'))
    // The first is the sidecar at the start, then one for each 8000 bytes: 8000, 16000, ..., 40000.
    expect(sidecars).toHaveLength(1 + 5)
    for (const { index } of sidecars.slice(1)) {
      expect(
        faulty.journal.slice(0, index).findLast((note) => !note.startsWith('write ggml')),
      ).toBe('datasync ggml-fake.bin.part')
    }
  })

  it('says in the sidecar how far the partial file is, as the download goes', async () => {
    const seen: number[] = []
    const server = serve({
      beforeChunk: (sent) => {
        if (sent > 0) {
          seen.push((JSON.parse(readFileSync(where().metaPath, 'utf8')) as { bytes: number }).bytes)
        }
      },
    })
    await downloadFile(file, depsFor(server.fetch, { checkpointBytes: 8_000 }))
    // When the body asks for its next chunk (after 4000, 8000, ... 40000 bytes), the sidecar has the
    // last multiple of 8000 that was reached.
    expect(seen).toEqual([0, 8_000, 8_000, 16_000, 16_000, 24_000, 24_000, 32_000, 32_000, 40_000])
  })

  it('also checkpoints by time', async () => {
    const server = serve({
      beforeChunk: () => {
        clock.t += 400
      },
    })
    await downloadFile(file, depsFor(server.fetch, { checkpointMs: 1_000 }))
    const sidecars = faulty.journal.filter((note) =>
      note.startsWith('writeFile ggml-fake.bin.part.json.tmp'),
    )
    // The start, and then once the clock had moved 1000 ms: at 1200, 2400, 3600.
    expect(sidecars.length).toBeGreaterThanOrEqual(4)
  })

  it('has a mid-download kill lose at most what came after the last checkpoint', async () => {
    // Simulates the kill: the run stops after 5 chunks, and what is on disk is read as a new process would.
    const server = serve({
      failAfterBytes: 20_000,
    })
    await failureOf(downloadFile(file, depsFor(server.fetch, { checkpointBytes: 8_000 })))
    expect(await store.inspect(file)).toMatchObject({ kind: 'partial', bytes: 20_000 })
  })
})

describe('progress', () => {
  it('is at most four reports a second, the first at once, whatever the speed of the body', async () => {
    const server = new FakeServer(data, {
      chunkBytes: 1_000,
      beforeChunk: () => {
        clock.t += 25
      },
    })
    const reports: { at: number; progress: DownloadProgress }[] = []
    await downloadFile(file, depsFor(server.fetch), {
      onProgress: (progress) => reports.push({ at: clock.t, progress }),
    })

    // 40 chunks of 25 ms: a second of the clock.
    expect(reports.length).toBeLessThanOrEqual(5)
    expect(reports.length).toBeGreaterThanOrEqual(4)
    expect(reports[0]?.progress.bytes).toBe(0)
    for (let index = 1; index < reports.length; index += 1) {
      const gap = (reports[index]?.at ?? 0) - (reports[index - 1]?.at ?? 0)
      expect(gap).toBeGreaterThanOrEqual(PROGRESS_INTERVAL_MS)
    }
    const bytes = reports.map((report) => report.progress.bytes)
    expect(bytes).toEqual([...bytes].sort((a, b) => a - b))
    for (const { progress } of reports) {
      expect(progress.total).toBe(40_000)
      expect(Number.isInteger(progress.bps)).toBe(true)
      expect(progress.bps).toBeGreaterThanOrEqual(0)
    }
    // 1000 bytes every 25 ms is 40000 bytes a second.
    expect(reports[1]?.progress.bps).toBeGreaterThan(38_000)
    expect(reports[1]?.progress.bps).toBeLessThan(42_000)
  })

  it('reports from the bytes that are on disk when it resumes', async () => {
    seedPartial(20_000)
    const progress: DownloadProgress[] = []
    await downloadFile(file, depsFor(serve().fetch), { onProgress: (p) => progress.push(p) })
    expect(progress[0]).toMatchObject({ bytes: 20_000, total: 40_000, bps: 0 })
  })
})

describe('the address of the file', () => {
  it.each([
    'http://example.com/ggml-fake.bin',
    'http://127.0.0.1.example.com/ggml-fake.bin',
    'ftp://example.com/ggml-fake.bin',
    'file:///etc/passwd',
    'app://keyrec/x',
    'not a url',
    '',
  ])('refuses %j before it does anything', async (url) => {
    const server = serve()
    const failure = await failureOf(downloadFile({ ...file, url }, depsFor(server.fetch), {}))
    expect(failure.code).toBe('TRX_E_MODEL_DOWNLOAD')
    expect(server.requests).toHaveLength(0)
    expect(readdirSync(root)).toEqual([])
  })

  it.each([
    'https://huggingface.co/ggerganov/whisper.cpp/resolve/abc/ggml-fake.bin',
    'http://127.0.0.1:8123/ggml-fake.bin',
    'http://localhost:8123/ggml-fake.bin',
    'http://[::1]:8123/ggml-fake.bin',
    'http://models.localhost/ggml-fake.bin',
  ])('allows %s: https anywhere, http on this machine', async (url) => {
    expectInstalled(await downloadFile({ ...file, url }, depsFor(serve().fetch)))
  })

  it('refuses a file name that is not a plain name', async () => {
    const failure = await failureOf(
      downloadFile({ ...file, file: '../ggml-fake.bin' }, depsFor(serve().fetch)),
    )
    expect(failure.code).toBe('STO_E_PATH_INVALID')
  })
})

describe('judgeResponse', () => {
  const headers = (entries: Record<string, string>): Pick<Headers, 'get'> => new Headers(entries)
  const fresh = { offset: 0, etag: null }
  const resumed = { offset: 16_000, etag: '"v1"' }

  it('takes a 200 as the file from the start, and remembers a strong ETag', () => {
    expect(
      judgeResponse(
        { status: 200, headers: headers({ etag: '"abc"', 'content-length': '40000' }) },
        fresh,
        file,
      ),
    ).toEqual({ kind: 'body', start: 0, etag: '"abc"' })
    expect(
      judgeResponse({ status: 200, headers: headers({ etag: 'W/"abc"' }) }, fresh, file),
    ).toEqual({
      kind: 'body',
      start: 0,
      etag: null,
    })
  })

  it('takes a 206 for the range that was asked, with the same ETag or none', () => {
    const range = 'bytes 16000-39999/40000'
    expect(
      judgeResponse(
        { status: 206, headers: headers({ 'content-range': range, etag: '"v1"' }) },
        resumed,
        file,
      ),
    ).toEqual({ kind: 'body', start: 16_000, etag: '"v1"' })
    expect(
      judgeResponse({ status: 206, headers: headers({ 'content-range': range }) }, resumed, file),
    ).toEqual({ kind: 'body', start: 16_000, etag: '"v1"' })
    // No validator was held back, and the server gave one: it is kept.
    expect(
      judgeResponse(
        { status: 206, headers: headers({ 'content-range': range, etag: '"n"' }) },
        { offset: 16_000, etag: null },
        file,
      ),
    ).toEqual({ kind: 'body', start: 16_000, etag: '"n"' })
  })

  it('restarts on another ETag, another range or a 416, and only after asking for a range', () => {
    expect(
      judgeResponse(
        {
          status: 206,
          headers: headers({ 'content-range': 'bytes 16000-39999/40000', etag: '"other"' }),
        },
        resumed,
        file,
      ),
    ).toMatchObject({ kind: 'restart' })
    expect(
      judgeResponse(
        { status: 206, headers: headers({ 'content-range': 'bytes 0-39999/40000' }) },
        resumed,
        file,
      ),
    ).toMatchObject({ kind: 'restart' })
    expect(
      judgeResponse(
        { status: 206, headers: headers({ 'content-range': 'bytes 16000-30000/40000' }) },
        resumed,
        file,
      ),
    ).toMatchObject({ kind: 'restart' })
    expect(judgeResponse({ status: 416, headers: headers({}) }, resumed, file)).toMatchObject({
      kind: 'restart',
    })
    expect(judgeResponse({ status: 416, headers: headers({}) }, fresh, file)).toMatchObject({
      kind: 'fail',
    })
  })

  it('fails on any other status', () => {
    for (const status of [204, 301, 400, 401, 403, 404, 410, 429, 500, 502, 503]) {
      const verdict = judgeResponse({ status, headers: headers({}) }, fresh, file)
      expect(verdict).toMatchObject({ kind: 'fail' })
      if (verdict.kind === 'fail') expect(verdict.error.code).toBe('TRX_E_MODEL_DOWNLOAD')
    }
  })
})

describe('the helpers', () => {
  it('strongEtag keeps a strong validator as written, and nothing else', () => {
    expect(strongEtag('"abc"')).toBe('"abc"')
    expect(strongEtag(' "abc" ')).toBe('"abc"')
    expect(strongEtag('W/"abc"')).toBeNull()
    expect(strongEtag('')).toBeNull()
    expect(strongEtag(null)).toBeNull()
    expect(strongEtag(`"${'x'.repeat(600)}"`)).toBeNull()
  })

  it('parseContentRange reads the 206 form and nothing else', () => {
    expect(parseContentRange('bytes 100-999/1000')).toEqual({ start: 100, end: 999, total: 1000 })
    expect(parseContentRange('bytes 0-0/*')).toEqual({ start: 0, end: 0, total: null })
    for (const bad of [
      null,
      '',
      'bytes */1000',
      'bytes 5-1/10',
      'items 0-1/2',
      'bytes 0-1',
      'bytes -1/2',
    ]) {
      expect(parseContentRange(bad)).toBeNull()
    }
  })

  it('createProgressMeter reports the first value at once, then at most once an interval, smoothing the speed', () => {
    let now = 0
    const reports: DownloadProgress[] = []
    const meter = createProgressMeter({
      total: 1_000_000,
      intervalMs: 250,
      now: () => now,
      emit: (p) => reports.push(p),
    })
    meter.start(100)
    meter.update(5_000)
    now = 249
    meter.update(6_000)
    expect(reports).toHaveLength(1)
    now = 250
    meter.update(10_100)
    expect(reports).toHaveLength(2)
    // 10000 bytes in 0.25 s.
    expect(reports[1]).toEqual({ bytes: 10_100, total: 1_000_000, bps: 40_000 })
    now = 500
    meter.update(10_100)
    // No progress: the speed falls toward 0 by the smoothing, not at once.
    expect(reports[2]?.bps).toBe(28_000)
    // A new start forgets the speed.
    meter.start(0)
    expect(reports.at(-1)).toEqual({ bytes: 0, total: 1_000_000, bps: 0 })
  })

  it('keeps the numbers of the plan: 4 Hz, a checkpoint a second or 32 MiB', () => {
    expect(PROGRESS_INTERVAL_MS).toBe(250)
    expect(CHECKPOINT_INTERVAL_MS).toBe(1_000)
    expect(CHECKPOINT_BYTES).toBe(32 * 1024 * 1024)
  })
})

describe('electronFetch', () => {
  it('is net.fetch, with the request as it was made and nothing added', async () => {
    const answer = new Response('ok')
    electron.net.fetch.mockResolvedValue(answer)
    const signal = new AbortController().signal
    const init = {
      headers: { Range: 'bytes=5-' },
      signal,
      cache: 'no-store',
      credentials: 'omit',
    } as const
    expect(await electronFetch('https://huggingface.co/x', init)).toBe(answer)
    expect(electron.net.fetch).toHaveBeenCalledOnce()
    const [url, passed] = electron.net.fetch.mock.calls[0] as unknown as [string, object]
    expect(url).toBe('https://huggingface.co/x')
    expect(passed).toBe(init)
    // Electron cancels a redirect that is not followed, and a request that bypasses the protocol
    // handlers would get past the network seam of the tests.
    expect(passed).not.toHaveProperty('redirect')
    expect(passed).not.toHaveProperty('bypassCustomProtocolHandlers')
  })

  it('lets a rejection through', async () => {
    electron.net.fetch.mockRejectedValue(abortReason())
    await expect(
      electronFetch('https://huggingface.co/x', {
        headers: {},
        signal: new AbortController().signal,
        cache: 'no-store',
        credentials: 'omit',
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
})
