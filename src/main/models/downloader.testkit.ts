import { createHash } from 'node:crypto'
import type { ModelFetch, ModelFetchInit } from './downloader'
import type { DownloadableFile, ModelEntry } from './manifest'
import { nodeFs, type ModelsFs, type RawHandle } from './store'

// Test support for the model store and the downloader (TRX-05). Not part of the app: `*.testkit.ts`
// files are left out of the coverage measure and of every bundle, because only tests import them.
//
//   const data = payload(100_000)                          // the same bytes for the same seed
//   const file = fileOf(data)                              // a DownloadableFile with the right size and SHA-256
//   const server = new FakeServer(data)                    // answers like a file server (Range, ETag, If-Range)
//   const outcome = await downloadFile(file, { ...deps, fetch: server.fetch })
//   expect(server.requests[1]?.range).toBe('bytes=40000-')
//
// `FaultyModelsFs` wraps the real file system and fails or observes what a test asks for.

/** Deterministic bytes: the same size and seed give the same file, so that a test can name what it expects. */
export function payload(size: number, seed = 1): Uint8Array {
  const bytes = new Uint8Array(size)
  let state = (seed * 2_654_435_761) >>> 0 || 1
  for (let index = 0; index < size; index += 1) {
    // xorshift32
    state ^= state << 13
    state >>>= 0
    state ^= state >>> 17
    state ^= state << 5
    state >>>= 0
    bytes[index] = state & 0xff
  }
  return bytes
}

export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** The URL that tests ask for. A fake `fetch` does not look at it, and a real server maps it. */
export const TEST_URL_BASE = 'https://huggingface.co/test/whisper/resolve/0123456789abcdef'

/** A file of the manifest for `data`: the real size and the real SHA-256. */
export function fileOf(data: Uint8Array, name = 'fake', url?: string): DownloadableFile {
  const file = `ggml-${name}.bin`
  return {
    name,
    file,
    url: url ?? `${TEST_URL_BASE}/${file}`,
    bytes: data.byteLength,
    sha256: sha256Hex(data),
  }
}

/** A model of the manifest (what the manager lists) for `data`. */
export function modelOf(
  data: Uint8Array,
  name: string,
  extra: Partial<Pick<ModelEntry, 'multilingual' | 'quant'>> = {},
  url?: string,
): ModelEntry {
  return { ...fileOf(data, name, url), multilingual: true, quant: 'f16', ...extra }
}

// ---------------------------------------------------------------------------------------------
// A file server that lives in the test
// ---------------------------------------------------------------------------------------------

export interface RecordedRequest {
  readonly url: string
  readonly range: string | null
  readonly ifRange: string | null
  readonly acceptEncoding: string | null
  readonly cache: string
  readonly credentials: string
  /** What the server answered: the status, or `reset` for a connection that was refused. */
  status: number | 'reset' | 'aborted'
  /** Bytes of the body that were handed to the reader. */
  sent: number
}

/** What the fake server does. A test may change the fields between requests. */
export interface FakeServerOptions {
  /** The validator it sends: a string such as `"v1"` (quotes included), or `null` for none. */
  etag: string | null
  /** Whether it answers a `Range` request with 206. Without, it always sends the whole file. */
  ranges: boolean
  /** Whether it checks `If-Range` against its ETag, as the RFC says. Hugging Face's CDN does not. */
  honourIfRange: boolean
  /** Bytes in each chunk of the body. */
  chunkBytes: number
  /** Forces this status for every request (404, 503...), with an empty body. */
  status: number | undefined
  /** What it writes as Content-Length of a 200: the real size, another number, or none. */
  contentLength: 'exact' | 'omit' | number
  /** What it writes as the total of Content-Range: the real size, another number, or `*`. */
  rangeTotal: 'exact' | '*' | number
  /** The body breaks off with a network error after this many bytes of it. */
  failAfterBytes: number | undefined
  /** The body ends cleanly after this many bytes, short of the end. */
  endAfterBytes: number | undefined
  /** This many bytes more than the file are sent after it. */
  extraBytes: number
  /** The answer to a range request starts here instead of where it was asked to (a buggy server). */
  rangeStartShift: number
  /** Awaited before each chunk with the number of body bytes sent so far. A test holds the body here. */
  beforeChunk: ((sentSoFar: number, request: RecordedRequest) => Promise<void> | void) | undefined
  /** Awaited before the answer is given. */
  beforeResponse: ((request: RecordedRequest) => Promise<void> | void) | undefined
}

export function abortReason(): DOMException {
  return new DOMException('The operation was aborted', 'AbortError')
}

/**
 * `fetch` for a file: honours `Range` (206 with Content-Range, 416 past the end), sends an ETag,
 * checks `If-Range`, and delivers the body in chunks, each one only when the reader asks for it.
 * It follows `signal` the way `net.fetch` does: a pending read rejects with an AbortError.
 */
export class FakeServer {
  /** What it serves. A test may swap it for other bytes between requests. */
  data: Uint8Array
  readonly options: FakeServerOptions
  readonly requests: RecordedRequest[] = []
  readonly fetch: ModelFetch

  constructor(data: Uint8Array, options: Partial<FakeServerOptions> = {}) {
    this.data = data
    this.options = {
      etag: '"v1"',
      ranges: true,
      honourIfRange: true,
      chunkBytes: 4096,
      status: undefined,
      contentLength: 'exact',
      rangeTotal: 'exact',
      failAfterBytes: undefined,
      endAfterBytes: undefined,
      extraBytes: 0,
      rangeStartShift: 0,
      beforeChunk: undefined,
      beforeResponse: undefined,
      ...options,
    }
    this.fetch = (url, init) => this.handle(url, init)
  }

  private async handle(url: string, init: ModelFetchInit): Promise<Response> {
    const headers = new Headers(init.headers)
    const request: RecordedRequest = {
      url,
      range: headers.get('range'),
      ifRange: headers.get('if-range'),
      acceptEncoding: headers.get('accept-encoding'),
      cache: init.cache,
      credentials: init.credentials,
      status: 'reset',
      sent: 0,
    }
    this.requests.push(request)
    const { signal } = init
    // A function: the signal can change while the code awaits, which the compiler does not see.
    const aborted = (): boolean => signal.aborted
    if (aborted()) {
      request.status = 'aborted'
      throw abortReason()
    }
    await this.options.beforeResponse?.(request)
    if (aborted()) {
      request.status = 'aborted'
      throw abortReason()
    }

    const o = this.options
    const size = this.data.byteLength
    if (o.status !== undefined) {
      request.status = o.status
      return new Response(null, { status: o.status })
    }

    const asked = /^bytes=(\d+)-$/.exec(request.range ?? '')
    const validatorHolds =
      request.ifRange === null ||
      !o.honourIfRange ||
      (o.etag !== null && request.ifRange === o.etag)
    const answer: Record<string, string> = {}
    if (o.etag !== null) answer.etag = o.etag
    if (o.ranges) answer['accept-ranges'] = 'bytes'

    let start = 0
    let status = 200
    if (o.ranges && asked?.[1] !== undefined && validatorHolds) {
      start = Number(asked[1])
      if (start >= size) {
        request.status = 416
        return new Response(null, {
          status: 416,
          headers: { 'content-range': `bytes */${String(size)}` },
        })
      }
      status = 206
      const first = start + o.rangeStartShift
      const total = o.rangeTotal === 'exact' ? String(size) : String(o.rangeTotal)
      answer['content-range'] = `bytes ${String(first)}-${String(size - 1)}/${total}`
      answer['content-length'] = String(size - start)
    } else if (o.contentLength === 'exact') {
      answer['content-length'] = String(size)
    } else if (o.contentLength !== 'omit') {
      answer['content-length'] = String(o.contentLength)
    }

    request.status = status
    return new Response(this.body(start, request, signal), { status, headers: answer })
  }

  private body(
    start: number,
    request: RecordedRequest,
    signal: AbortSignal,
  ): ReadableStream<Uint8Array> {
    const o = this.options
    const end = this.data.byteLength + o.extraBytes
    let position = start
    return new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          signal.addEventListener(
            'abort',
            () => {
              request.status = 'aborted'
              try {
                controller.error(abortReason())
              } catch {
                // The stream was closed already.
              }
            },
            { once: true },
          )
        },
        pull: async (controller) => {
          await o.beforeChunk?.(request.sent, request)
          if (signal.aborted) return
          if (o.failAfterBytes !== undefined && request.sent >= o.failAfterBytes) {
            controller.error(new Error('net::ERR_CONTENT_LENGTH_MISMATCH'))
            return
          }
          if (
            position >= end ||
            (o.endAfterBytes !== undefined && request.sent >= o.endAfterBytes)
          ) {
            controller.close()
            return
          }
          let length = Math.min(o.chunkBytes, end - position)
          if (o.failAfterBytes !== undefined)
            length = Math.min(length, o.failAfterBytes - request.sent)
          if (o.endAfterBytes !== undefined)
            length = Math.min(length, o.endAfterBytes - request.sent)
          // Past the end of the file, the extra bytes are a fixed pattern.
          const chunk = new Uint8Array(length).fill(0xaa)
          chunk.set(this.data.subarray(position, position + length))
          position += length
          request.sent += length
          controller.enqueue(chunk)
        },
      },
      { highWaterMark: 0 },
    )
  }
}

// ---------------------------------------------------------------------------------------------
// A file system that fails on demand
// ---------------------------------------------------------------------------------------------

/** One call, as `before` and `after` see it. `path` is the file it is about. */
export type FsOp =
  | { readonly kind: 'mkdir' | 'stat' | 'rm' | 'readFile' | 'statfs'; readonly path: string }
  | { readonly kind: 'writeFile'; readonly path: string; readonly length: number }
  | { readonly kind: 'rename'; readonly path: string; readonly from: string }
  | { readonly kind: 'open'; readonly path: string; readonly flags: string }
  | {
      readonly kind: 'write'
      readonly path: string
      readonly length: number
      readonly position: number
    }
  | {
      readonly kind: 'read'
      readonly path: string
      readonly length: number
      readonly position: number
    }
  | { readonly kind: 'truncate'; readonly path: string; readonly length: number }
  | { readonly kind: 'datasync' | 'close'; readonly path: string }

/** An error shaped like the ones Node raises: `code`, `errno`, `syscall`. */
export function fsError(code: string, syscall = 'write'): Error & { code: string } {
  return Object.assign(new Error(`${code}: injected failure, ${syscall}`), {
    code,
    errno: -1,
    syscall,
  })
}

/**
 * The real file system, with a hook before every call (`before` may throw to fail the call, or wait)
 * and one after (`after`), a journal of what succeeded, and a way to say how much space is free.
 */
export class FaultyModelsFs implements ModelsFs {
  /** Every call that succeeded, in order: `write ggml-x.bin.part 4096`, `rename ggml-x.bin.part.json.tmp ggml-x.bin.part.json`. */
  readonly journal: string[] = []
  before: ((op: FsOp) => Promise<void> | void) | undefined
  after: ((op: FsOp) => Promise<void> | void) | undefined
  /** When set, `statfs` reports this many free bytes. A function is asked at each call. */
  freeBytes: number | (() => number) | undefined

  private readonly base: ModelsFs

  constructor(base: ModelsFs = nodeFs) {
    this.base = base
  }

  private async run<T>(op: FsOp, note: string, action: () => Promise<T>): Promise<T> {
    await this.before?.(op)
    const result = await action()
    this.journal.push(note)
    await this.after?.(op)
    return result
  }

  mkdir(path: string): Promise<void> {
    return this.run({ kind: 'mkdir', path }, 'mkdir', () => this.base.mkdir(path))
  }

  stat(path: string): ReturnType<ModelsFs['stat']> {
    return this.run({ kind: 'stat', path }, 'stat', () => this.base.stat(path))
  }

  async open(path: string, flags: 'r' | 'r+' | 'w+'): Promise<RawHandle> {
    const handle = await this.run(
      { kind: 'open', path, flags },
      `open ${name(path)} ${flags}`,
      () => this.base.open(path, flags),
    )
    return {
      write: (buffer, offset, length, position) =>
        this.run(
          { kind: 'write', path, length, position },
          `write ${name(path)} ${String(length)}`,
          () => handle.write(buffer, offset, length, position),
        ),
      read: (buffer, offset, length, position) =>
        this.run({ kind: 'read', path, length, position }, `read ${name(path)}`, () =>
          handle.read(buffer, offset, length, position),
        ),
      truncate: (length) =>
        this.run(
          { kind: 'truncate', path, length },
          `truncate ${name(path)} ${String(length)}`,
          () => handle.truncate(length),
        ),
      datasync: () =>
        this.run({ kind: 'datasync', path }, `datasync ${name(path)}`, () => handle.datasync()),
      close: async () => {
        try {
          await this.run({ kind: 'close', path }, `close ${name(path)}`, () => handle.close())
        } catch (error) {
          // A close that fails still frees the descriptor, and a handle that is dropped open is an
          // error in Node. When the failure was injected, the real close has not run yet.
          await handle.close().catch(() => undefined)
          throw error
        }
      },
    }
  }

  rename(from: string, to: string): Promise<void> {
    return this.run({ kind: 'rename', path: to, from }, `rename ${name(from)} ${name(to)}`, () =>
      this.base.rename(from, to),
    )
  }

  rm(path: string): Promise<void> {
    return this.run({ kind: 'rm', path }, `rm ${name(path)}`, () => this.base.rm(path))
  }

  readFile(path: string): Promise<string> {
    return this.run({ kind: 'readFile', path }, `readFile ${name(path)}`, () =>
      this.base.readFile(path),
    )
  }

  writeFile(path: string, data: string): Promise<void> {
    return this.run(
      { kind: 'writeFile', path, length: data.length },
      `writeFile ${name(path)}`,
      () => this.base.writeFile(path, data),
    )
  }

  async statfs(path: string): ReturnType<ModelsFs['statfs']> {
    return this.run({ kind: 'statfs', path }, 'statfs', async () => {
      const free = typeof this.freeBytes === 'function' ? this.freeBytes() : this.freeBytes
      if (free === undefined) return this.base.statfs(path)
      return { bavail: Math.floor(free / 4096), bsize: 4096 }
    })
  }
}

function name(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return path.slice(cut + 1)
}
