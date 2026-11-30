import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildCsp, CONTENT_SECURITY_POLICY, installDevCsp } from '../../../src/main/security/csp'
import {
  APP_HOST,
  APP_ORIGIN,
  APP_SCHEME,
  APP_SCHEME_REGISTRATION,
  appUrl,
  createAppProtocolHandler,
  installAppProtocol,
  registerAppScheme,
  rendererUrl,
  type DeniedRequest,
} from '../../../src/main/security/protocol'
import { EXPECTED_CSP } from './policy'

// ARCH-18, items 1, 7 and 17 of the Electron security checklist (docs/plan/01-architecture-security.md,
// section 4): where the pages come from, the policy that every response carries, and the protocol that
// serves them. protocol.ts and csp.ts import nothing from Electron at run time, so there is nothing to
// mock. The same flow runs in a real Electron in tests/e2e/security/app-protocol.spec.ts.

const SECRET = 'TOP SECRET: this file is outside the renderer folder'

let base: string
let handler: (request: Request) => Promise<Response>
const denied: DeniedRequest[] = []

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'keyrec-security-'))
  const root = join(base, 'renderer')
  await mkdir(join(root, 'assets'), { recursive: true })
  await Promise.all([
    writeFile(join(root, 'index.html'), '<!doctype html><title>KEYREC</title>'),
    writeFile(join(root, 'assets', 'app.js'), 'export const answer = 42\n'),
    writeFile(join(base, 'secret.txt'), SECRET),
  ])
  handler = createAppProtocolHandler({
    root,
    onDenied: (entry) => {
      denied.push(entry)
    },
  })
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(() => {
  denied.length = 0
  // A development shell may have the dev server variable set. A production page never reads it.
  vi.stubEnv('ELECTRON_RENDERER_URL', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

function request(url: string, init: RequestInit = {}, initiatorOrigin?: string): Request {
  const made = new Request(url, init)
  // Electron adds the origin of the page that made the request, which a page cannot choose.
  if (initiatorOrigin !== undefined) {
    Object.defineProperty(made, 'initiatorOrigin', { value: initiatorOrigin, enumerable: true })
  }
  return made
}

describe('SEC-01 the pages are local: app:// and nothing else', () => {
  it.each(['index.html', 'capture.html', 'overlay.html'])(
    'loads %s from app://keyrec in a production run, never from file: or the network',
    (page) => {
      const url = rendererUrl(page)
      expect(url).toBe(`app://keyrec/${page}`)
      expect(new URL(url).protocol).toBe('app:')
      expect(appUrl(page)).toBe(url)
    },
  )

  it('cannot be made to name a page outside the app origin, whatever the page is called', () => {
    for (const page of [
      '//evil.example/x',
      'https://evil.example/',
      'file:///etc/passwd',
      'http://localhost/',
    ]) {
      expect(() => appUrl(page), page).toThrow(RangeError)
      expect(() => rendererUrl(page), page).toThrow(RangeError)
    }
    // The dev server is the one exception to app://, only when it is named, and still one origin.
    expect(rendererUrl('overlay.html', 'http://localhost:5173/')).toBe(
      'http://localhost:5173/overlay.html',
    )
    expect(() => rendererUrl('//evil.example/x', 'http://localhost:5173/')).toThrow(RangeError)
  })

  describe('the protocol handler serves the renderer folder, and nothing outside it', () => {
    // Every path below is a way to ask for secret.txt, which sits next to the folder. None may get it.
    // (Links that lead out of the folder are tested in src/main/security/protocol.test.ts, which has
    // real links: they cannot be made on a Windows account without the right to create them.)
    const traversals = [
      '/../secret.txt',
      '/assets/../../secret.txt',
      '/%2e%2e/secret.txt',
      '/%2E%2E/secret.txt',
      '/..%2fsecret.txt',
      '/..%2Fsecret.txt',
      '/%2e%2e%2fsecret.txt',
      '/assets/..%2f..%2fsecret.txt',
      '/..%5csecret.txt',
      '/..%5Csecret.txt',
      '/..\\secret.txt',
      '/assets\\..\\..\\secret.txt',
      '//secret.txt',
      '///etc/passwd',
      '//server/share/secret.txt',
      '/%5C%5Cserver%5Cshare%5Csecret.txt',
      '/C:/Windows/win.ini',
      '/c%3A/Windows/win.ini',
      '/C:secret.txt',
      '/index.html:stream',
      '/%00',
      '/index.html%00.png',
      '/..%00/secret.txt',
      '/con',
      '/NUL.txt',
      '/aux/index.html',
      '/index.html.',
      '/index.html%20',
      '/.git/config',
      '/.env',
      '/assets/',
      '/assets',
      '/%',
      '/%zz',
    ]

    it.each(traversals)('refuses %s', async (path) => {
      const response = await handler(request(`${APP_ORIGIN}${path}`))
      expect([400, 403, 404], `status for ${path}`).toContain(response.status)
      expect(await response.text()).not.toContain(SECRET)
    })

    it('serves what is in the folder, so that the refusals above are not simply a broken handler', async () => {
      for (const [path, type] of [
        ['/', 'text/html'],
        ['/index.html', 'text/html'],
        ['/assets/app.js', 'text/javascript'],
      ] as const) {
        const response = await handler(request(`${APP_ORIGIN}${path}`))
        expect(response.status, path).toBe(200)
        expect(response.headers.get('Content-Type'), path).toContain(type)
      }
    })

    it.each([
      'app://evil/index.html',
      'app://keyrec.evil.example/index.html',
      'app://keyrec:8080/index.html',
      'app://other/index.html',
    ])('does not answer for another host: %s', async (url) => {
      const response = await handler(request(url))
      expect(response.status).toBe(404)
      expect(await response.text()).not.toContain('KEYREC')
    })

    it.each(['POST', 'PUT', 'DELETE', 'PATCH'])(
      'answers only GET and HEAD, not %s',
      async (method) => {
        const response = await handler(request(`${APP_ORIGIN}/index.html`, { method, body: 'x' }))
        expect(response.status).toBe(405)
        expect(response.headers.get('Allow')).toBe('GET, HEAD')
      },
    )

    it.each(['https://evil.example', 'http://localhost:5173', 'null', 'file://'])(
      'refuses a request that a page of %s made, so that a web page cannot pull the app',
      async (initiator) => {
        const response = await handler(request(`${APP_ORIGIN}/index.html`, {}, initiator))
        expect(response.status).toBe(403)
        expect(await response.text()).not.toContain('KEYREC')
      },
    )

    it('answers a request that the app made itself, and one that the browser made (no initiator)', async () => {
      expect((await handler(request(`${APP_ORIGIN}/index.html`, {}, APP_ORIGIN))).status).toBe(200)
      expect((await handler(request(`${APP_ORIGIN}/index.html`))).status).toBe(200)
    })

    it('says in its log that it refused a traversal, and what the path was', async () => {
      await handler(request(`${APP_ORIGIN}/..%2fsecret.txt`))
      expect(denied).toHaveLength(1)
      expect(denied[0]).toMatchObject({ status: 400 })
    })
  })
})

describe('SEC-07 the Content-Security-Policy', () => {
  function directives(policy: string): Map<string, string[]> {
    return new Map(
      policy
        .split(';')
        .map((part) => part.trim())
        .filter((part) => part !== '')
        .map((part) => {
          const [name = '', ...sources] = part.split(/\s+/u)
          return [name, sources] as const
        }),
    )
  }

  it('is the policy of the plan, word for word', () => {
    expect(CONTENT_SECURITY_POLICY).toBe(EXPECTED_CSP)
    expect(buildCsp()).toBe(EXPECTED_CSP)
  })

  it('lets no script run but the app’s own files: no inline, no eval, no remote origin', () => {
    const policy = directives(CONTENT_SECURITY_POLICY)
    expect(policy.get('default-src')).toEqual(["'none'"])
    expect(policy.get('script-src')).toEqual(["'self'"])
    expect(policy.get('style-src')).toEqual(["'self'"])
    expect(policy.get('connect-src')).toEqual(["'self'"])
    for (const [name, sources] of policy) {
      for (const source of sources) {
        expect(source, `${name} source`).not.toMatch(
          /unsafe-|wasm-unsafe-eval|strict-dynamic|nonce-|hash-/u,
        )
        expect(source, `${name} source`).not.toMatch(
          /^(?:\*|https?:|wss?:|ftp:|filesystem:|file:)/u,
        )
        expect(source, `${name} source`).not.toContain('*')
      }
    }
  })

  it('takes no frame, no base, no form and no plugin, by default-src and the three that it names', () => {
    const policy = directives(CONTENT_SECURITY_POLICY)
    expect(policy.get('frame-ancestors')).toEqual(["'none'"])
    expect(policy.get('base-uri')).toEqual(["'none'"])
    expect(policy.get('form-action')).toEqual(["'none'"])
    // object-src, frame-src and worker-src are not named: they fall back, and the fallback is 'none'
    // (object-src, frame-src) or 'self' (worker-src falls back to script-src).
    for (const unnamed of [
      'object-src',
      'frame-src',
      'child-src',
      'manifest-src',
      'prefetch-src',
    ]) {
      expect(policy.has(unnamed), unnamed).toBe(false)
    }
  })

  it('gives data: and blob: only to the resources that need them, and mediastream: only to media', () => {
    const policy = directives(CONTENT_SECURITY_POLICY)
    const holders = (source: string): string[] =>
      [...policy].filter(([, sources]) => sources.includes(source)).map(([name]) => name)
    expect(holders('data:')).toEqual(['img-src'])
    expect(holders('blob:')).toEqual(['img-src', 'media-src'])
    expect(holders('mediastream:')).toEqual(['media-src'])
  })

  describe('is on every response of the app protocol, errors and HEAD included', () => {
    it.each([
      ['a page', 'GET', '/index.html', 200],
      ['a page, asked with HEAD', 'HEAD', '/index.html', 200],
      ['a file that is not there', 'GET', '/missing.js', 404],
      ['a traversal', 'GET', '/..%2fsecret.txt', 400],
      ['a method that is not allowed', 'POST', '/index.html', 405],
    ])('%s', async (_label, method, path, status) => {
      const response = await handler(request(`${APP_ORIGIN}${path}`, { method }))
      expect(response.status).toBe(status)
      expect(response.headers.get('Content-Security-Policy')).toBe(EXPECTED_CSP)
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    })

    it('a request from another origin', async () => {
      const response = await handler(
        request(`${APP_ORIGIN}/index.html`, {}, 'https://evil.example'),
      )
      expect(response.status).toBe(403)
      expect(response.headers.get('Content-Security-Policy')).toBe(EXPECTED_CSP)
    })

    it('a request for another host', async () => {
      const response = await handler(request('app://evil/index.html'))
      expect(response.headers.get('Content-Security-Policy')).toBe(EXPECTED_CSP)
    })
  })

  describe('in development, the dev server gets the same policy, widened only for itself', () => {
    const DEV = 'http://localhost:5173'

    it('adds the websocket of the dev server and <style> elements, and changes nothing else', () => {
      const production = directives(CONTENT_SECURITY_POLICY)
      const development = directives(buildCsp({ devServerUrl: DEV }))
      for (const [name, sources] of production) {
        if (name === 'connect-src') {
          expect(development.get(name)).toEqual([...sources, 'ws://localhost:5173'])
        } else {
          expect(development.get(name), name).toEqual(sources)
        }
      }
      expect([...development.keys()].filter((name) => !production.has(name))).toEqual([
        'style-src-elem',
      ])
      expect(development.get('style-src-elem')).toEqual(["'self'", "'unsafe-inline'"])
    })

    it('never allows eval or an inline script, in development either', () => {
      const development = directives(buildCsp({ devServerUrl: DEV }))
      expect(development.get('script-src')).toEqual(["'self'"])
      expect(development.get('style-src')).toEqual(["'self'"])
      expect(buildCsp({ devServerUrl: DEV })).not.toContain('unsafe-eval')
    })

    it('does not take a dev server that is not http or https', () => {
      expect(() => buildCsp({ devServerUrl: 'file:///C:/dev' })).toThrow(TypeError)
      expect(() => buildCsp({ devServerUrl: 'app://keyrec' })).toThrow(TypeError)
    })

    it('puts the policy on the responses of the dev server only, replacing any other policy', () => {
      type Listener = (
        details: { responseHeaders?: Record<string, string[]> },
        callback: (response: { responseHeaders: Record<string, string[]> }) => void,
      ) => void
      const registered: { filter: unknown; listener: Listener }[] = []
      installDevCsp(
        {
          webRequest: {
            onHeadersReceived: (filter: unknown, listener: Listener) => {
              registered.push({ filter, listener })
            },
          },
        } as unknown as Parameters<typeof installDevCsp>[0],
        `${DEV}/`,
      )
      expect(registered).toHaveLength(1)
      expect(registered[0]?.filter).toEqual({ urls: [`${DEV}/*`] })

      const answered: Record<string, string[]>[] = []
      registered[0]?.listener(
        {
          responseHeaders: {
            'content-security-policy': ["script-src 'unsafe-inline' *"],
            'X-Other': ['kept'],
          },
        },
        (response) => answered.push(response.responseHeaders),
      )
      expect(answered).toHaveLength(1)
      expect(answered[0]?.['X-Other']).toEqual(['kept'])
      expect(answered[0]?.['Content-Security-Policy']).toEqual([buildCsp({ devServerUrl: DEV })])
      expect(
        Object.keys(answered[0] ?? {}).filter((name) => /^content-security-policy$/iu.test(name)),
      ).toEqual(['Content-Security-Policy'])
    })
  })
})

describe('SEC-17 a custom protocol, not file://', () => {
  it('registers one scheme, app, with the three privileges that a standard secure scheme needs', () => {
    expect(APP_SCHEME).toBe('app')
    expect(APP_HOST).toBe('keyrec')
    expect(APP_ORIGIN).toBe('app://keyrec')
    expect(APP_SCHEME_REGISTRATION).toEqual({
      scheme: 'app',
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    })
  })

  it('grants no privilege that would let a page round the policy: no bypassCSP, no CORS, no workers of its own', () => {
    const privileges = APP_SCHEME_REGISTRATION.privileges ?? {}
    for (const name of [
      'bypassCSP',
      'corsEnabled',
      'allowServiceWorkers',
      'allowExtensions',
      'stream',
      'codeCache',
    ]) {
      expect(privileges, name).not.toHaveProperty(name, true)
    }
  })

  it('registers it once and for no other scheme, before the app is ready (the call is made by init)', () => {
    const registerSchemesAsPrivileged = vi.fn<(schemes: { scheme: string }[]) => void>()
    registerAppScheme({ registerSchemesAsPrivileged })
    expect(registerSchemesAsPrivileged).toHaveBeenCalledOnce()
    expect(registerSchemesAsPrivileged.mock.calls[0]?.[0].map((entry) => entry.scheme)).toEqual([
      'app',
    ])
  })

  it('serves the scheme from a handler, which is how every response gets its policy', () => {
    const handle = vi.fn<(scheme: string, handler: unknown) => void>()
    installAppProtocol({ protocol: { handle } }, { root: base })
    expect(handle).toHaveBeenCalledOnce()
    expect(handle.mock.calls[0]?.[0]).toBe('app')
    expect(handle.mock.calls[0]?.[1]).toBeTypeOf('function')
  })
})
