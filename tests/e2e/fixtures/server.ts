import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'

// A small HTTP server on this machine for the tests that download something (TEST-03, docs/plan/05
// section 4.4, MD-01 to MD-07). It plays Hugging Face for the model downloader (TRX-05): it serves a
// file with the `ETag` and `Range` support that a resumable download needs, can redirect as the CDN
// hop does, and can misbehave on purpose. Nothing here imports Playwright or Vitest, so an
// integration test (`tests/integration`) can use it as well as an E2E fixture.
//
//   const server = await startFixtureServer()
//   server.serve('/ggerganov/whisper.cpp/resolve/abc123/ggml-tiny.bin', { body })
//   server.url                                     // http://127.0.0.1:<port>
//
// What a route does.
//   serve    A file. `GET` answers 200 with the whole body, or 206 for a `Range` request (a start, a
//            start and an end, or the last bytes: `bytes=5-`, `bytes=5-9`, `bytes=-4`), 416 for a range
//            beyond the end. `If-Range` is honoured: with the current ETag the range applies, with
//            another one the whole file comes back, which is how a client learns that the file changed
//            (MD-04, "ETag change restarts"). `HEAD` answers the headers. Every answer carries `ETag`
//            (a strong one, from the content, unless the route gives one), `Accept-Ranges` and
//            `Content-Length`. Serving a path again replaces the file and its ETag.
//   redirect `302` (or the status given) to another path, with the headers given. Hugging Face answers
//            a download with a redirect to a CDN, and its `X-Linked-ETag` header holds the SHA-256.
//   anything else is a 404 with a short text body.
//
// Faults, per route, given with the route or changed later with `fault(path, { ... })`:
//   `chunkBytes`, `delayMs`        the body leaves in pieces of this size, this far apart: slow enough
//                                  for a test to see the progress, to cancel, or to kill the app
//   `dropAfterBytes`, `dropTimes`  the connection is cut after that many bytes of a response, for the
//                                  first `dropTimes` requests (default 1): a download that dies half
//                                  way, and the retry that finishes it
//   `respondWith`                  answers that status (503, say) with no body instead of the route
//
// Every request is recorded (`requests`), with what the server answered and how many body bytes left.

export interface ServedFile {
  readonly body: Uint8Array
  /** The ETag value without quotes. Default: the first 32 hex digits of the SHA-256 of the body. */
  readonly etag?: string
  /** Extra headers on every answer for this file, such as `x-linked-etag`. */
  readonly headers?: Readonly<Record<string, string>>
  readonly contentType?: string
}

export interface RouteFaults {
  chunkBytes?: number
  delayMs?: number
  dropAfterBytes?: number
  dropTimes?: number
  respondWith?: number
}

export interface RecordedRequest {
  readonly method: string
  readonly path: string
  /** The path and the query, as the client wrote them. */
  readonly target: string
  readonly range: string | undefined
  readonly ifRange: string | undefined
  readonly status: number
  /** Body bytes that were written to the client. */
  readonly sent: number
}

interface FileRoute extends RouteFaults {
  readonly kind: 'file'
  readonly file: ServedFile
  readonly etag: string
  /** How many requests have been cut so far. */
  drops: number
}

interface RedirectRoute extends RouteFaults {
  readonly kind: 'redirect'
  readonly location: string
  readonly redirectStatus: number
  readonly headers: Readonly<Record<string, string>>
}

type Route = FileRoute | RedirectRoute

export interface FixtureServer {
  /** `http://127.0.0.1:<port>`: what the network seam takes as `modelBaseUrl`. */
  readonly url: string
  /** Every request so far, oldest first. */
  readonly requests: readonly RecordedRequest[]
  serve(path: string, file: ServedFile & RouteFaults): void
  redirect(
    path: string,
    location: string,
    options?: { status?: number; headers?: Readonly<Record<string, string>> } & RouteFaults,
  ): void
  /** Changes the faults of a route that exists. */
  fault(path: string, faults: RouteFaults): void
  /** Forgets the requests so far. */
  clearRequests(): void
  close(): Promise<void>
}

/** A strong ETag for a body: what a CDN would send. */
export function etagOf(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex').slice(0, 32)
}

export interface ByteRange {
  readonly start: number
  readonly end: number
}

/**
 * The single range of a `Range` header for a body of `total` bytes: a range, `'whole'` for a header
 * that does not apply (none, another unit, several ranges, a malformed one: the whole body is a valid
 * answer to all of them), or `'unsatisfiable'`.
 */
export function parseRange(
  header: string | undefined,
  total: number,
): ByteRange | 'whole' | 'unsatisfiable' {
  if (header === undefined) return 'whole'
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header.trim())
  if (match === null) return 'whole'
  const [, first = '', last = ''] = match
  if (first === '' && last === '') return 'whole'
  if (first === '') {
    // The last `last` bytes.
    const length = Number(last)
    if (length === 0) return 'unsatisfiable'
    return { start: Math.max(0, total - length), end: total - 1 }
  }
  const start = Number(first)
  if (last !== '' && Number(last) < start) return 'whole'
  if (start >= total) return 'unsatisfiable'
  return { start, end: last === '' ? total - 1 : Math.min(Number(last), total - 1) }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function headerOf(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name]
  return Array.isArray(value) ? value[0] : value
}

export async function startFixtureServer(): Promise<FixtureServer> {
  const routes = new Map<string, Route>()
  const requests: RecordedRequest[] = []
  const sockets = new Set<Socket>()

  /** Writes `body` in the pieces that the route's faults ask for. Answers how many bytes left. */
  async function send(
    response: ServerResponse,
    body: Uint8Array,
    route: Route,
    cut: boolean,
  ): Promise<number> {
    const piece = Math.max(1, route.chunkBytes ?? body.length)
    const limit = cut ? (route.dropAfterBytes ?? 0) : body.length
    let sent = 0
    while (sent < Math.min(body.length, limit)) {
      const next = Math.min(sent + piece, body.length, limit)
      // Wait until the piece has been handed to the OS: a connection that is cut right after a write
      // would otherwise take the headers and the piece with it, and the client would see no response.
      await new Promise<void>((done, fail) => {
        response.write(body.subarray(sent, next), (error) => {
          if (error === null || error === undefined) done()
          else fail(error)
        })
      })
      sent = next
      if (route.delayMs !== undefined && sent < body.length) await sleep(route.delayMs)
    }
    if (cut && sent < body.length) {
      // Cut the connection the way a network does: no end of the response, no clean close.
      response.socket?.destroy()
    } else {
      response.end()
    }
    return sent
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method ?? 'GET'
    const target = request.url ?? '/'
    const path = new URL(target, 'http://fixture.invalid').pathname
    const range = headerOf(request, 'range')
    const ifRange = headerOf(request, 'if-range')
    const record = (status: number, sent: number): void => {
      requests.push({ method, path, target, range, ifRange, status, sent })
    }

    const route = routes.get(path)
    if (route === undefined || (method !== 'GET' && method !== 'HEAD')) {
      const status = route === undefined ? 404 : 405
      response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' })
      response.end(status === 404 ? `no fixture at ${path}\n` : 'method not allowed\n')
      record(status, 0)
      return
    }

    if (route.respondWith !== undefined) {
      response.writeHead(route.respondWith, { 'content-length': '0' })
      response.end()
      record(route.respondWith, 0)
      return
    }

    if (route.kind === 'redirect') {
      response.writeHead(route.redirectStatus, { location: route.location, ...route.headers })
      response.end()
      record(route.redirectStatus, 0)
      return
    }

    const { file } = route
    const total = file.body.length
    const quoted = `"${route.etag}"`
    const headers: Record<string, string> = {
      'content-type': file.contentType ?? 'application/octet-stream',
      'accept-ranges': 'bytes',
      etag: quoted,
      'cache-control': 'no-store',
      ...file.headers,
    }

    // A client that resumes sends If-Range with the ETag it saw. A file that has changed since is
    // sent whole, with its new ETag.
    const wanted = ifRange === undefined || ifRange === quoted ? parseRange(range, total) : 'whole'

    if (wanted === 'unsatisfiable') {
      response.writeHead(416, {
        ...headers,
        'content-range': `bytes */${String(total)}`,
        'content-length': '0',
      })
      response.end()
      record(416, 0)
      return
    }

    const slice = wanted === 'whole' ? file.body : file.body.subarray(wanted.start, wanted.end + 1)
    const status = wanted === 'whole' ? 200 : 206
    response.writeHead(status, {
      ...headers,
      ...(wanted === 'whole'
        ? {}
        : {
            'content-range': `bytes ${String(wanted.start)}-${String(wanted.end)}/${String(total)}`,
          }),
      'content-length': String(slice.length),
    })
    if (method === 'HEAD') {
      response.end()
      record(status, 0)
      return
    }

    const cut = route.dropAfterBytes !== undefined && route.drops < (route.dropTimes ?? 1)
    if (cut) route.drops += 1
    record(status, await send(response, slice, route, cut))
  }

  const server: Server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      // A client that went away mid-answer is not a failure of the server.
      if (!response.destroyed) response.destroy(error instanceof Error ? error : undefined)
    })
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', done)
  })
  const { port } = server.address() as AddressInfo

  return {
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    serve(path, { body, etag, headers, contentType, ...faults }) {
      routes.set(path, {
        kind: 'file',
        file: {
          body,
          ...(headers === undefined ? {} : { headers }),
          ...(contentType === undefined ? {} : { contentType }),
        },
        etag: etag ?? etagOf(body),
        drops: 0,
        ...faults,
      })
    },
    redirect(path, location, { status = 302, headers = {}, ...faults } = {}) {
      routes.set(path, { kind: 'redirect', location, redirectStatus: status, headers, ...faults })
    },
    fault(path, faults) {
      const route = routes.get(path)
      if (route === undefined) throw new Error(`there is no fixture at ${path}`)
      Object.assign(route, faults)
    },
    clearRequests() {
      requests.length = 0
    },
    close() {
      // A client that keeps its connection alive would hold close() until the keep-alive times out.
      for (const socket of sockets) socket.destroy()
      return new Promise<void>((done) => {
        server.close(() => {
          done()
        })
      })
    },
  }
}
