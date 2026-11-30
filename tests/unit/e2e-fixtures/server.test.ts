import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  etagOf,
  parseRange,
  startFixtureServer,
  type FixtureServer,
} from '../../e2e/fixtures/server'

// TEST-03: the HTTP server that plays Hugging Face in the model download scenarios (MD-01 to MD-07).
// Every behaviour that a resumable download depends on is asserted here with a plain `fetch`.

const BODY = Buffer.from('0123456789')
const PATH = '/org/repo/resolve/abc/ggml-tiny.bin'

let server: FixtureServer
beforeEach(async () => {
  server = await startFixtureServer()
  server.serve(PATH, { body: BODY })
})
afterEach(async () => {
  await server.close()
})

const get = (path: string, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${server.url}${path}`, { headers })

describe('parseRange', () => {
  it.each([
    ['bytes=2-4', { start: 2, end: 4 }],
    ['bytes=5-', { start: 5, end: 9 }],
    ['bytes=-3', { start: 7, end: 9 }],
    ['bytes=-100', { start: 0, end: 9 }],
    ['bytes=0-99', { start: 0, end: 9 }],
    ['bytes=9-9', { start: 9, end: 9 }],
  ])('%s', (header, expected) => {
    expect(parseRange(header, 10)).toEqual(expected)
  })

  it.each(['bytes=10-', 'bytes=20-30', 'bytes=-0'])('%s cannot be satisfied', (header) => {
    expect(parseRange(header, 10)).toBe('unsatisfiable')
  })

  it.each([undefined, '', 'items=1-2', 'bytes=0-1,3-4', 'bytes=9-5', 'bytes=-', 'bytes=a-b'])(
    '%s asks for the whole body',
    (header) => {
      expect(parseRange(header, 10)).toBe('whole')
    },
  )
})

describe('a served file', () => {
  it('answers the whole file with the headers that a resumable download needs', async () => {
    const response = await get(PATH)

    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer()).equals(BODY)).toBe(true)
    expect(response.headers.get('etag')).toBe(`"${etagOf(BODY)}"`)
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(response.headers.get('content-length')).toBe('10')
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
  })

  it('answers HEAD with the headers and no body', async () => {
    const response = await fetch(`${server.url}${PATH}`, { method: 'HEAD' })

    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe('10')
    expect(response.headers.get('etag')).toBe(`"${etagOf(BODY)}"`)
    expect(await response.text()).toBe('')
  })

  it('answers a range with 206 and where it lies in the file', async () => {
    const response = await get(PATH, { range: 'bytes=3-6' })

    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 3-6/10')
    expect(response.headers.get('content-length')).toBe('4')
    expect(await response.text()).toBe('3456')
  })

  it('answers a range from where a download stopped, and the last bytes', async () => {
    expect(await (await get(PATH, { range: 'bytes=7-' })).text()).toBe('789')
    expect(await (await get(PATH, { range: 'bytes=-2' })).text()).toBe('89')
  })

  it('answers 416, with the size of the file, for a range beyond its end', async () => {
    const response = await get(PATH, { range: 'bytes=10-' })

    expect(response.status).toBe(416)
    expect(response.headers.get('content-range')).toBe('bytes */10')
  })

  it('applies a range with If-Range only while the ETag is the one the client saw', async () => {
    const etag = `"${etagOf(BODY)}"`

    const resumed = await get(PATH, { range: 'bytes=4-', 'if-range': etag })
    expect(resumed.status).toBe(206)
    expect(await resumed.text()).toBe('456789')

    // The file changed: the whole of the new one comes back, with its own ETag. MD-04.
    server.serve(PATH, { body: Buffer.from('abcdefghijkl') })
    const changed = await get(PATH, { range: 'bytes=4-', 'if-range': etag })
    expect(changed.status).toBe(200)
    expect(await changed.text()).toBe('abcdefghijkl')
    expect(changed.headers.get('etag')).not.toBe(etag)
  })

  it('uses the ETag and the headers that a route gives (Hugging Face sends the SHA-256 as X-Linked-ETag)', async () => {
    server.serve('/linked.bin', {
      body: BODY,
      etag: 'abc123',
      headers: { 'x-linked-etag': '"deadbeef"' },
      contentType: 'application/x-test',
    })

    const response = await get('/linked.bin')

    expect(response.headers.get('etag')).toBe('"abc123"')
    expect(response.headers.get('x-linked-etag')).toBe('"deadbeef"')
    expect(response.headers.get('content-type')).toBe('application/x-test')
  })

  it('has no ETag in common for two files with other content', () => {
    expect(etagOf(Buffer.from('a'))).not.toBe(etagOf(Buffer.from('b')))
    expect(etagOf(Buffer.from('a'))).toBe(etagOf(Buffer.from('a')))
    expect(etagOf(Buffer.from('a'))).toHaveLength(32)
  })
})

describe('everything else', () => {
  it('answers 404 for a path that is not served, and 405 for a method that is not GET or HEAD', async () => {
    expect((await get('/nothing')).status).toBe(404)
    expect((await fetch(`${server.url}${PATH}`, { method: 'POST', body: 'x' })).status).toBe(405)
  })

  it('redirects as the CDN hop does, with the headers it is given', async () => {
    server.redirect('/org/repo/redirect.bin', `${server.url}${PATH}`, {
      headers: { 'x-linked-etag': '"deadbeef"', 'x-linked-size': '10' },
    })

    const hop = await fetch(`${server.url}/org/repo/redirect.bin`, { redirect: 'manual' })
    expect(hop.status).toBe(302)
    expect(hop.headers.get('location')).toBe(`${server.url}${PATH}`)
    expect(hop.headers.get('x-linked-etag')).toBe('"deadbeef"')

    // A client that follows it ends up with the file.
    expect(await (await get('/org/repo/redirect.bin')).text()).toBe('0123456789')
  })

  it('records every request with what it asked and what was answered', async () => {
    await get(PATH, { range: 'bytes=2-3', 'if-range': `"${etagOf(BODY)}"` })
    await get('/nothing')

    expect(server.requests).toEqual([
      {
        method: 'GET',
        path: PATH,
        target: PATH,
        range: 'bytes=2-3',
        ifRange: `"${etagOf(BODY)}"`,
        status: 206,
        sent: 2,
      },
      {
        method: 'GET',
        path: '/nothing',
        target: '/nothing',
        range: undefined,
        ifRange: undefined,
        status: 404,
        sent: 0,
      },
    ])

    server.clearRequests()
    expect(server.requests).toEqual([])
  })

  it('keeps the query out of the path it matches, and in the target it records', async () => {
    await get(`${PATH}?download=true`)

    expect(server.requests[0]).toMatchObject({
      path: PATH,
      target: `${PATH}?download=true`,
      status: 200,
    })
  })
})

describe('a server that misbehaves on purpose', () => {
  it('answers a status of its own instead of the file (a server that is down)', async () => {
    server.fault(PATH, { respondWith: 503 })

    expect((await get(PATH)).status).toBe(503)

    server.fault(PATH, { respondWith: undefined })
    expect((await get(PATH)).status).toBe(200)
  })

  it('cuts the connection half way, once, and lets the retry finish', async () => {
    server.serve(PATH, { body: Buffer.from('x'.repeat(100_000)), dropAfterBytes: 30_000 })

    const first = await get(PATH)
    await expect(first.arrayBuffer()).rejects.toThrow()
    const retry = await get(PATH, { range: 'bytes=30000-' })
    expect((await retry.arrayBuffer()).byteLength).toBe(70_000)

    expect(server.requests.map((request) => [request.status, request.sent])).toEqual([
      [200, 30_000],
      [206, 70_000],
    ])
  })

  it('cuts as many requests as it is told to', async () => {
    server.serve(PATH, { body: BODY, dropAfterBytes: 4, dropTimes: 2 })

    for (const attempt of [1, 2]) {
      const response = await get(PATH)
      await expect(response.arrayBuffer(), `attempt ${String(attempt)}`).rejects.toThrow()
    }
    expect(await (await get(PATH)).text()).toBe('0123456789')
  })

  it('sends the body in pieces, with a pause between them, so that a test can see it move', async () => {
    server.serve(PATH, { body: Buffer.from('x'.repeat(40)), chunkBytes: 10, delayMs: 40 })

    const started = performance.now()
    const text = await (await get(PATH)).text()
    const took = performance.now() - started

    expect(text).toHaveLength(40)
    // Four pieces, three pauses of 40 ms (a timer can be a few ms early).
    expect(took).toBeGreaterThanOrEqual(100)
  })

  it('refuses to change the faults of a route that does not exist', () => {
    expect(() => {
      server.fault('/nothing', { delayMs: 1 })
    }).toThrow(/no fixture at \/nothing/u)
  })

  it('closes at once even when a client holds its connection open', async () => {
    const response = await get(PATH)
    await response.arrayBuffer()

    await expect(server.close()).resolves.toBeUndefined()
    // afterEach closes it again: a second close must not hang or throw.
  })
})
