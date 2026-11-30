import { createHash, randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// The fixture HTTP server of the model downloader tests (TRX-05, MD-01..07; docs/plan/05-test-strategy.md
// section 4.4, and the TEST-01 note "HTTP Range/ETag fixture server needed (TRX-05/TEST-03)").
//
// It answers like Hugging Face does, from the observations that the downloader is built on:
//
//   GET /<owner>/<repo>/resolve/<commit>/<file>      "the hub": 302 to a signed CDN URL, with
//                                                    `X-Linked-ETag: "<sha256>"`, `X-Linked-Size` and
//                                                    `X-Repo-Commit`, and no body
//   GET /cdn/<token>/<file>?Expires=...&Signature=... "the CDN": 200, or 206 for a `Range` request, with
//                                                    a strong `ETag` that is not the SHA-256 (a Xet hash
//                                                    on the real service), `Accept-Ranges: bytes`, 416
//                                                    past the end, and an `If-Range` that it IGNORES by
//                                                    default, as the real CDN does. A fresh token comes
//                                                    with each visit to the hub, so a resume asks the hub again.
//
// A test sets `behavior` to make it misbehave: throttle the body (to have time to kill a download, or to
// watch the progress rate), cut the connection after some bytes, answer with an error status, change a
// file's ETag, send a corrupt byte, honour `If-Range`. Every request is recorded in `requests`.
//
// The E2E tests of the model manager (TRX-11, TEST-09) can use it too: start it in the test process, put
// its origin in `testConfig.network.modelBaseUrl` (the network seam, src/main/testing/seams/network.ts,
// maps the Hugging Face hosts to it), and pass `cdnOrigin: 'https://us.aws.cdn.hf.co'` so that the hub's
// redirect names a host that the seam knows how to map.

export interface ServedFile {
  /** `ggml-fake-tiny.bin`. */
  readonly name: string
  data: Uint8Array
  /** The validator the CDN gives for the content. Change it to say that the object changed. */
  etag: string
}

export interface FixtureBehavior {
  /** Whether the CDN checks `If-Range` against its ETag (the RFC; Hugging Face's CDN does not). */
  honourIfRange: boolean
  /** Body speed in bytes a second; 0 is as fast as the socket takes it. */
  bytesPerSecond: number
  /** The CDN destroys the connection after this many bytes of a body (once, then it is cleared). */
  dropAfterBytes: number | undefined
  /** The CDN answers every request with this status and no body. */
  cdnStatus: number | undefined
  /** The hub answers every request with this status and no redirect. */
  hubStatus: number | undefined
  /** The CDN sends this byte of the file flipped. */
  corruptAt: number | undefined
  /** Awaited by the CDN before it answers, with the request. */
  beforeCdnResponse: ((request: RecordedRequest) => Promise<void> | void) | undefined
}

export interface RecordedRequest {
  readonly kind: 'hub' | 'cdn' | 'other'
  readonly method: string
  readonly path: string
  readonly file: string | null
  readonly range: string | null
  readonly ifRange: string | null
  readonly acceptEncoding: string | null
  readonly cookie: string | null
  readonly token: string | null
  status: number
  /** Bytes of body that were written to the socket. */
  bytesSent: number
  /** Whether the connection was cut by the fixture on purpose. */
  dropped: boolean
}

export interface FixtureServerOptions {
  /** The files it serves, by name. */
  readonly files: readonly { readonly name: string; readonly data: Uint8Array }[]
  /**
   * Where the hub's redirect points: the origin that is written in `Location`. By default the server's
   * own, so that a plain client follows it. A test of the network seam sets a Hugging Face CDN host.
   */
  readonly cdnOrigin?: string
}

const HUB = /^\/(?<repo>[^/]+\/[^/]+)\/resolve\/(?<commit>[0-9a-f]{6,64})\/(?<file>[^/?]+)$/
const CDN = /^\/cdn\/(?<token>[0-9a-f]{16,})\/(?<file>[^/?]+)$/

const SLICE_MS = 40

function sha256Of(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

export class FixtureServer {
  readonly files = new Map<string, ServedFile>()
  readonly requests: RecordedRequest[] = []
  readonly behavior: FixtureBehavior = {
    honourIfRange: false,
    bytesPerSecond: 0,
    dropAfterBytes: undefined,
    cdnStatus: undefined,
    hubStatus: undefined,
    corruptAt: undefined,
    beforeCdnResponse: undefined,
  }
  /** The base of the signed URLs, set by `start`. */
  cdnOrigin = ''

  private readonly server: Server
  private readonly tokens = new Set<string>()
  private readonly sockets = new Set<import('node:net').Socket>()
  private port = 0

  private constructor() {
    this.server = createServer((request, response) => {
      void this.handle(request, response)
    })
    this.server.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.on('close', () => this.sockets.delete(socket))
    })
  }

  static async start(options: FixtureServerOptions): Promise<FixtureServer> {
    const fixture = new FixtureServer()
    for (const file of options.files) {
      fixture.files.set(file.name, {
        name: file.name,
        data: file.data,
        // A strong validator that is not the SHA-256, as the CDN of the real service has.
        etag: `"xet-${sha256Of(file.data).slice(0, 24)}"`,
      })
    }
    await new Promise<void>((resolve) => fixture.server.listen(0, '127.0.0.1', resolve))
    fixture.port = (fixture.server.address() as AddressInfo).port
    fixture.cdnOrigin = options.cdnOrigin ?? fixture.origin
    return fixture
  }

  get origin(): string {
    return `http://127.0.0.1:${String(this.port)}`
  }

  /** The URL of a file as the manifest writes it: the hub, with a repository and a commit. */
  urlOf(
    name: string,
    repo = 'ggerganov/whisper.cpp',
    commit = '5359861c739e955e79d9a303bcbc70fb988958b1',
  ): string {
    return `${this.origin}/${repo}/resolve/${commit}/${name}`
  }

  /** The requests that reached the CDN, for one file or all. */
  cdnRequests(name?: string): RecordedRequest[] {
    return this.requests.filter(
      (request) => request.kind === 'cdn' && (name === undefined || request.file === name),
    )
  }

  hubRequests(name?: string): RecordedRequest[] {
    return this.requests.filter(
      (request) => request.kind === 'hub' && (name === undefined || request.file === name),
    )
  }

  /** Makes every signed URL handed out so far invalid, as an hour does. */
  expireTokens(): void {
    this.tokens.clear()
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    await new Promise<void>((resolve) => {
      this.server.close(() => {
        resolve()
      })
    })
  }

  // -------------------------------------------------------------------------------------------

  private header(request: IncomingMessage, name: string): string | null {
    const value = request.headers[name]
    return typeof value === 'string' ? value : null
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', this.origin)
    const hub = HUB.exec(url.pathname)?.groups
    const cdn = CDN.exec(url.pathname)?.groups
    const recorded: RecordedRequest = {
      kind: hub !== undefined ? 'hub' : cdn !== undefined ? 'cdn' : 'other',
      method: request.method ?? 'GET',
      path: url.pathname,
      file: hub?.file ?? cdn?.file ?? null,
      range: this.header(request, 'range'),
      ifRange: this.header(request, 'if-range'),
      acceptEncoding: this.header(request, 'accept-encoding'),
      cookie: this.header(request, 'cookie'),
      token: cdn?.token ?? null,
      status: 0,
      bytesSent: 0,
      dropped: false,
    }
    this.requests.push(recorded)
    try {
      if (hub?.file !== undefined) this.serveHub(response, recorded, hub.file, hub.commit ?? '')
      else if (cdn?.file !== undefined)
        await this.serveCdn(request, response, recorded, cdn.file, cdn.token ?? '')
      else {
        recorded.status = 404
        response.writeHead(404).end()
      }
    } catch {
      // The client went away in the middle of an answer: nothing to say about it.
      response.destroy()
    }
  }

  private serveHub(
    response: ServerResponse,
    recorded: RecordedRequest,
    name: string,
    commit: string,
  ): void {
    const file = this.files.get(name)
    if (this.behavior.hubStatus !== undefined || file === undefined) {
      recorded.status = this.behavior.hubStatus ?? 404
      response.writeHead(recorded.status, { 'content-length': '0' }).end()
      return
    }
    const token = randomBytes(12).toString('hex')
    this.tokens.add(token)
    recorded.status = 302
    const expires = Math.floor(Date.now() / 1000) + 3600
    response.writeHead(302, {
      location: `${this.cdnOrigin}/cdn/${token}/${name}?Expires=${String(expires)}&Signature=${randomBytes(8).toString('hex')}`,
      'x-linked-etag': `"${sha256Of(file.data)}"`,
      'x-linked-size': String(file.data.byteLength),
      'x-repo-commit': commit,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'content-length': '0',
    })
    response.end()
  }

  private async serveCdn(
    request: IncomingMessage,
    response: ServerResponse,
    recorded: RecordedRequest,
    name: string,
    token: string,
  ): Promise<void> {
    const file = this.files.get(name)
    await this.behavior.beforeCdnResponse?.(recorded)
    if (file === undefined || !this.tokens.has(token)) {
      recorded.status = 403
      response.writeHead(403, { 'content-length': '0' }).end()
      return
    }
    if (this.behavior.cdnStatus !== undefined) {
      recorded.status = this.behavior.cdnStatus
      response.writeHead(recorded.status, { 'content-length': '0' }).end()
      return
    }

    const size = file.data.byteLength
    const asked = /^bytes=(\d+)-(\d*)$/.exec(recorded.range ?? '')
    const validatorHolds =
      recorded.ifRange === null || !this.behavior.honourIfRange || recorded.ifRange === file.etag
    const headers: Record<string, string> = { etag: file.etag, 'accept-ranges': 'bytes' }
    let start = 0
    let end = size - 1
    if (asked?.[1] !== undefined && validatorHolds) {
      start = Number(asked[1])
      if (start >= size) {
        recorded.status = 416
        response
          .writeHead(416, { 'content-range': `bytes */${String(size)}`, 'content-length': '0' })
          .end()
        return
      }
      if (asked[2] !== undefined && asked[2] !== '') end = Math.min(Number(asked[2]), size - 1)
      recorded.status = 206
      headers['content-range'] = `bytes ${String(start)}-${String(end)}/${String(size)}`
    } else {
      recorded.status = 200
    }
    headers['content-length'] = String(end - start + 1)
    response.writeHead(recorded.status, headers)
    await this.sendBody(request, response, recorded, file, start, end)
  }

  private async sendBody(
    request: IncomingMessage,
    response: ServerResponse,
    recorded: RecordedRequest,
    file: ServedFile,
    start: number,
    end: number,
  ): Promise<void> {
    const { bytesPerSecond, corruptAt } = this.behavior
    // At speed: a slice every SLICE_MS. Without a limit: as big as one write can take.
    const slice =
      bytesPerSecond > 0 ? Math.max(1, Math.floor((bytesPerSecond * SLICE_MS) / 1000)) : 262_144
    // `gone` is set by the events below, which the compiler cannot see: it lives in an object.
    const client = { gone: false }
    request.on('close', () => {
      client.gone = true
    })
    response.on('close', () => {
      client.gone = true
    })
    for (let position = start; position <= end && !client.gone;) {
      const drop = this.behavior.dropAfterBytes
      let length = Math.min(slice, end - position + 1)
      if (drop !== undefined) length = Math.min(length, drop - recorded.bytesSent)
      if (length <= 0) {
        // The fixture cuts the connection here, as a network does. It lets the client read what was
        // written first: a connection that is torn down at once may lose bytes that were already sent,
        // which a test could not tell from a bug.
        this.behavior.dropAfterBytes = undefined
        recorded.dropped = true
        await sleep(40)
        response.destroy()
        return
      }
      const chunk = Buffer.from(file.data.subarray(position, position + length))
      if (corruptAt !== undefined && corruptAt >= position && corruptAt < position + length) {
        const at = corruptAt - position
        chunk[at] = (chunk[at] ?? 0) ^ 0xff
      }
      const flushed = response.write(chunk)
      recorded.bytesSent += length
      position += length
      if (!flushed) {
        await new Promise<void>((resolve) => {
          const done = (): void => {
            response.off('drain', done)
            response.off('close', done)
            resolve()
          }
          response.once('drain', done)
          response.once('close', done)
        })
      }
      if (bytesPerSecond > 0) await sleep(SLICE_MS)
    }
    if (!client.gone) response.end()
  }
}
