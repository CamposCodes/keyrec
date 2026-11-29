import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CallLog } from '../../../src/main/testing/log'
import {
  createNetworkPolicy,
  createProtocolHandler,
  installNetworkSeam,
  isLoopbackHost,
  modelRedirects,
  type FetchLike,
  type ProtocolLike,
} from '../../../src/main/testing/seams/network'

describe('isLoopbackHost', () => {
  it.each(['localhost', 'LOCALHOST', 'app.localhost', '127.0.0.1', '127.1.2.3', '::1', '[::1]'])(
    '%s is this machine',
    (host) => {
      expect(isLoopbackHost(host)).toBe(true)
    },
  )

  it.each([
    'huggingface.co',
    '10.0.0.1',
    '192.168.1.1',
    '0.0.0.0',
    'localhost.example.com',
    '128.0.0.1',
    'example.com',
  ])('%s is not', (host) => {
    expect(isLoopbackHost(host)).toBe(false)
  })
})

describe('modelRedirects', () => {
  it('points the Hugging Face host and its CDNs at one server', () => {
    expect(modelRedirects('http://127.0.0.1:8123')).toEqual({
      'huggingface.co': 'http://127.0.0.1:8123',
      '*.huggingface.co': 'http://127.0.0.1:8123',
      '*.hf.co': 'http://127.0.0.1:8123',
    })
  })
})

describe('createNetworkPolicy', () => {
  const policy = createNetworkPolicy({
    redirects: {
      ...modelRedirects('http://127.0.0.1:8123/models/'),
      'Updates.Example.com': 'http://localhost:9000',
    },
    allow: ['Allowed.example.com'],
  })

  it('lets this machine through, whatever the port and scheme', () => {
    expect(policy.decide('http://127.0.0.1:5555/a')).toEqual({
      action: 'allow',
      url: 'http://127.0.0.1:5555/a',
    })
    expect(policy.decide('https://localhost/b')).toMatchObject({ action: 'allow' })
    expect(policy.decide('http://[::1]:80/c')).toMatchObject({ action: 'allow' })
  })

  it('lets an allowed host through, in any case', () => {
    expect(policy.decide('https://allowed.example.com/x')).toMatchObject({ action: 'allow' })
  })

  it('sends a mapped host to the local server, keeping the path and the query, and the base path', () => {
    expect(
      policy.decide(
        'https://huggingface.co/ggerganov/whisper.cpp/resolve/abc/ggml-tiny.bin?download=true',
      ),
    ).toEqual({
      action: 'rewrite',
      url: 'http://127.0.0.1:8123/models/ggerganov/whisper.cpp/resolve/abc/ggml-tiny.bin?download=true',
      from: 'huggingface.co',
    })
  })

  it('matches a wildcard to every sub-domain, and an exact host regardless of case', () => {
    expect(policy.decide('https://cdn-lfs.hf.co/repos/1/2/blob')).toMatchObject({
      action: 'rewrite',
      url: 'http://127.0.0.1:8123/models/repos/1/2/blob',
    })
    expect(policy.decide('https://cdn-lfs-us-1.huggingface.co/x')).toMatchObject({
      action: 'rewrite',
    })
    expect(policy.decide('https://updates.example.com/latest.yml')).toMatchObject({
      action: 'rewrite',
      url: 'http://localhost:9000/latest.yml',
    })
  })

  it('does not match a wildcard to the bare domain or to a look-alike', () => {
    expect(policy.decide('https://hf.co/x')).toMatchObject({ action: 'deny' })
    expect(policy.decide('https://evilhf.co/x')).toMatchObject({ action: 'deny' })
    expect(policy.decide('https://huggingface.co.evil.test/x')).toMatchObject({ action: 'deny' })
  })

  it('denies everything else, with the host in the reason', () => {
    expect(policy.decide('https://example.com/telemetry')).toEqual({
      action: 'deny',
      url: 'https://example.com/telemetry',
      reason: 'egress to example.com is not allowed in a test run',
    })
    expect(policy.decide('http://10.0.0.5/x')).toMatchObject({ action: 'deny' })
  })

  it('denies what is not a URL', () => {
    expect(policy.decide('not a url')).toMatchObject({ action: 'deny', reason: 'not a URL' })
  })

  it('is not about other schemes: they are not network traffic', () => {
    for (const url of [
      'app://keyrec/index.html',
      'file:///etc/hosts',
      'data:text/plain,hi',
      'blob:abc',
    ]) {
      expect(policy.decide(url)).toEqual({ action: 'allow', url })
    }
  })

  it('describes itself for a test to assert', () => {
    expect(policy.describe().allow).toEqual(['allowed.example.com'])
    expect(Object.keys(policy.describe().redirects)).toContain('huggingface.co')
  })
})

describe('against a local server', () => {
  let server: Server
  let base: string
  const seen: { method: string; url: string; headers: IncomingMessage['headers']; body: string }[] =
    []
  const FILE = Buffer.alloc(1000, 7)

  beforeAll(async () => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        seen.push({
          method: request.method ?? '',
          url: request.url ?? '',
          headers: request.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        })
        if (request.url === '/hub/resolve/abc/ggml-tiny.bin') {
          response.writeHead(302, {
            location: 'https://cdn-lfs.hf.co/blob/ggml-tiny.bin',
            'x-linked-etag': '"deadbeef"',
          })
          response.end()
        } else if (request.url === '/blob/ggml-tiny.bin') {
          const range = /bytes=(\d+)-/.exec(request.headers.range ?? '')
          if (range?.[1] !== undefined) {
            const start = Number(range[1])
            response.writeHead(206, {
              'content-range': `bytes ${start}-${FILE.length - 1}/${FILE.length}`,
              etag: '"e1"',
            })
            response.end(FILE.subarray(start))
          } else {
            response.writeHead(200, { etag: '"e1"' })
            response.end(FILE)
          }
        } else if (request.url === '/echo') {
          response.writeHead(200)
          response.end(`${request.method ?? ''}:${Buffer.concat(chunks).toString('utf8')}`)
        } else {
          response.writeHead(404)
          response.end()
        }
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
  })

  function handlerFor(log = new CallLog()) {
    const policy = createNetworkPolicy({
      redirects: { 'huggingface.co': `${base}/hub`, '*.hf.co': base },
      allow: [],
    })
    return { handler: createProtocolHandler(policy, fetch, log), log }
  }

  it('serves a model download from the fixture server: the hub redirects, the CDN hop answers', async () => {
    const { handler } = handlerFor()
    const hop1 = await handler(new Request('https://huggingface.co/resolve/abc/ggml-tiny.bin'))
    // The redirect is handed back as it is, so the client follows it and meets the policy again.
    expect(hop1.status).toBe(302)
    expect(hop1.headers.get('x-linked-etag')).toBe('"deadbeef"')
    const location = hop1.headers.get('location') ?? ''
    expect(location).toBe('https://cdn-lfs.hf.co/blob/ggml-tiny.bin')

    const hop2 = await handler(new Request(location))
    expect(hop2.status).toBe(200)
    expect((await hop2.arrayBuffer()).byteLength).toBe(1000)
    expect(hop2.headers.get('etag')).toBe('"e1"')
  })

  it('forwards a Range request, so that a resumed download gets a 206', async () => {
    const { handler } = handlerFor()
    const response = await handler(
      new Request('https://cdn-lfs.hf.co/blob/ggml-tiny.bin', { headers: { Range: 'bytes=400-' } }),
    )
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 400-999/1000')
    expect((await response.arrayBuffer()).byteLength).toBe(600)
  })

  it('does not forward the host of the original request', async () => {
    const { handler } = handlerFor()
    seen.length = 0
    await (await handler(new Request('https://cdn-lfs.hf.co/blob/ggml-tiny.bin'))).arrayBuffer()
    expect(seen.at(-1)?.headers.host).toBe(new URL(base).host)
  })

  it('lets a request to this machine through unchanged', async () => {
    const { handler } = handlerFor()
    const response = await handler(new Request(`${base}/blob/ggml-tiny.bin`))
    expect(response.status).toBe(200)
    await response.arrayBuffer()
  })

  it('forwards the method and the body of a request that has one', async () => {
    const { handler } = handlerFor()
    const response = await handler(new Request(`${base}/echo`, { method: 'POST', body: 'hello' }))
    expect(await response.text()).toBe('POST:hello')
  })

  it('fails a request to a host that is not allowed, and says so in the log', async () => {
    const { handler, log } = handlerFor()
    const response = await handler(new Request('https://example.com/telemetry'))
    expect(response.type).toBe('error')
    expect(response.status).toBe(0)
    expect(log.list({ seam: 'network' })[0]?.data).toMatchObject({
      via: 'protocol',
      method: 'GET',
      url: 'https://example.com/telemetry',
      action: 'deny',
    })
  })

  it('fails a request that the server cannot answer, instead of throwing', async () => {
    const policy = createNetworkPolicy({ redirects: {}, allow: [] })
    const log = new CallLog()
    const handler = createProtocolHandler(
      policy,
      () => Promise.reject(new Error('ECONNREFUSED')),
      log,
    )
    const response = await handler(new Request('http://127.0.0.1:1/x'))
    expect(response.type).toBe('error')
    expect(log.list({ seam: 'network', name: 'failed' })).toHaveLength(1)
  })

  describe('installed', () => {
    function holder(): { fetch: FetchLike } {
      return { fetch: (input, init) => fetch(input, init) }
    }

    function fakeProtocol() {
      const handlers = new Map<string, unknown>()
      const protocol = {
        handle: vi.fn((scheme: string, handler: unknown) => {
          handlers.set(scheme, handler)
        }),
        unhandle: vi.fn((scheme: string) => {
          handlers.delete(scheme)
        }),
      } satisfies ProtocolLike
      return { protocol, handlers }
    }

    it('takes over https and http on the default session, with the same handler', () => {
      const { protocol, handlers } = fakeProtocol()
      installNetworkSeam(
        { redirects: {}, allow: [] },
        { protocol, fetchHost: holder(), log: new CallLog() },
      )
      expect([...handlers.keys()].sort()).toEqual(['http', 'https'])
      expect(handlers.get('http')).toBe(handlers.get('https'))
    })

    it('takes over a session that is made later, and lets go of every one on dispose', () => {
      const first = fakeProtocol()
      const second = fakeProtocol()
      let announce: ((protocol: ProtocolLike) => void) | undefined
      const unsubscribe = vi.fn()
      const installed = installNetworkSeam(
        { redirects: {}, allow: [] },
        {
          protocol: first.protocol,
          onSessionCreated: (listener) => {
            announce = listener
            return unsubscribe
          },
          fetchHost: holder(),
          log: new CallLog(),
        },
      )
      announce?.(second.protocol)
      expect(second.handlers.size).toBe(2)
      installed.dispose()
      expect(unsubscribe).toHaveBeenCalledOnce()
      expect(first.protocol.unhandle).toHaveBeenCalledTimes(2)
      expect(second.protocol.unhandle).toHaveBeenCalledTimes(2)
    })

    it('says which protocol it could not take, naming the marker, when another part of the app has it', () => {
      const protocol: ProtocolLike = {
        handle: () => {
          throw new Error('The scheme has been registered')
        },
        unhandle: () => undefined,
      }
      expect(() =>
        installNetworkSeam(
          { redirects: {}, allow: [] },
          { protocol, fetchHost: holder(), log: new CallLog() },
        ),
      ).toThrow(/__KEYREC_TEST_SEAM__.*https protocol/)
    })

    it('gives Node`s fetch the same rule: through to the server, rewritten, or refused', async () => {
      const { protocol } = fakeProtocol()
      const host = holder()
      const original = host.fetch
      const log = new CallLog()
      const installed = installNetworkSeam(
        { redirects: { 'huggingface.co': base }, allow: [] },
        { protocol, fetchHost: host, log },
      )
      expect(host.fetch).not.toBe(original)

      expect((await host.fetch(`${base}/blob/ggml-tiny.bin`)).status).toBe(200)
      expect((await host.fetch('https://huggingface.co/blob/ggml-tiny.bin')).status).toBe(200)
      expect(
        (await host.fetch(new Request('https://huggingface.co/blob/ggml-tiny.bin'))).status,
      ).toBe(200)
      const refused = (await host
        .fetch('https://example.com/steal')
        .catch((error: unknown) => error)) as Error
      expect(refused).toBeInstanceOf(TypeError)
      expect(refused.message).toBe('fetch failed')
      expect((refused.cause as Error).message).toContain('example.com')

      expect(installed.handle.requests().map((request) => [request.via, request.action])).toEqual([
        ['fetch', 'allow'],
        ['fetch', 'rewrite'],
        ['fetch', 'rewrite'],
        ['fetch', 'deny'],
      ])
      expect(installed.handle.denied()).toEqual(['https://example.com/steal'])
      expect(installed.handle.requests()[1]?.target).toBe(`${base}/blob/ggml-tiny.bin`)

      installed.handle.clear()
      expect(installed.handle.requests()).toEqual([])
      installed.dispose()
      expect(host.fetch).toBe(original)
    })

    it('describes its rules on the handle', () => {
      const { protocol } = fakeProtocol()
      const installed = installNetworkSeam(
        { redirects: { 'huggingface.co': base }, allow: ['ok.test'] },
        { protocol, fetchHost: holder(), log: new CallLog() },
      )
      expect(installed.handle.describe().allow).toEqual(['ok.test'])
      expect(installed.handle.tag).toContain('__KEYREC_TEST_SEAM__')
    })
  })
})
