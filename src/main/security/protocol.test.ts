import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONTENT_SECURITY_POLICY } from './csp'
import {
  APP_HOST,
  APP_ORIGIN,
  APP_SCHEME,
  APP_SCHEME_REGISTRATION,
  appUrl,
  createAppProtocolHandler,
  currentDevServerUrl,
  installAppProtocol,
  registerAppScheme,
  rendererUrl,
  resolveAppFile,
  type AppFileSystem,
  type DeniedRequest,
} from './protocol'

// SEC-01 / SEC-17: the renderer is served from app://keyrec, from a folder, and nothing outside it.
// The handler is exercised with real files in a temp folder, real symbolic links where the OS
// allows them, and real Request / Response objects. The same flow runs inside Electron in
// tests/e2e/security/app-protocol.spec.ts.

const SECRET = 'TOP SECRET: outside the renderer folder'

let base: string
let root: string
const denied: DeniedRequest[] = []
let handler: (request: Request) => Promise<Response>

const nodeFs: AppFileSystem = {
  realpath: (path) => realpath(path),
  stat: (path) => stat(path),
  readFile: (path) => readFile(path),
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

/** `false` when the OS refuses (Windows without developer mode cannot create file symlinks). */
async function tryLink(
  target: string,
  link: string,
  type: 'file' | 'dir' | 'junction',
): Promise<boolean> {
  try {
    await symlink(target, link, type)
    return true
  } catch (error) {
    if (errorCode(error) === 'EPERM') return false
    throw error
  }
}

const directoryLinkType = process.platform === 'win32' ? 'junction' : 'dir'

function appRequest(url: string, init: RequestInit = {}, initiatorOrigin?: string): Request {
  const request = new Request(url, init)
  // Electron adds `initiatorOrigin` to the Request it hands to the handler.
  if (initiatorOrigin !== undefined) {
    Object.defineProperty(request, 'initiatorOrigin', { value: initiatorOrigin, enumerable: true })
  }
  return request
}

async function get(path: string): Promise<Response> {
  return handler(appRequest(`${APP_ORIGIN}${path}`))
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'keyrec-protocol-'))
  root = join(base, 'renderer')
  await mkdir(join(root, 'assets'), { recursive: true })
  await mkdir(join(base, 'outside'))
  await Promise.all([
    writeFile(join(root, 'index.html'), '<!doctype html><title>KEYREC</title>'),
    writeFile(join(root, 'capture.html'), '<!doctype html><title>capture</title>'),
    writeFile(join(root, 'assets', 'index-abc123.js'), 'export const answer = 42\n'),
    writeFile(join(root, 'assets', 'index-abc123.css'), 'body { color: red }\n'),
    writeFile(join(root, 'assets', 'Sora-Variable.woff2'), Buffer.from([0x77, 0x4f, 0x46, 0x32])),
    writeFile(join(root, 'assets', 'logo.SVG'), '<svg xmlns="http://www.w3.org/2000/svg"/>'),
    writeFile(join(root, 'assets', 'blob.bin'), 'binary'),
    writeFile(join(root, 'assets', 'no-extension'), 'plain'),
    writeFile(join(root, 'assets', 'with space.txt'), 'spaced'),
    writeFile(join(root, 'assets', 'ünï.txt'), 'unicode'),
    writeFile(join(base, 'secret.txt'), SECRET),
    writeFile(join(base, 'outside', 'data.txt'), SECRET),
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
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('serving the renderer build', () => {
  it('serves the index page for the bare origin and for "/"', async () => {
    for (const path of ['', '/']) {
      const response = await get(path)
      expect(response.status, path).toBe(200)
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(await response.text()).toBe('<!doctype html><title>KEYREC</title>')
    }
  })

  it('serves a page and its assets with the right content type and the exact bytes', async () => {
    const cases: [path: string, contentType: string][] = [
      ['/index.html', 'text/html; charset=utf-8'],
      ['/capture.html', 'text/html; charset=utf-8'],
      ['/assets/index-abc123.js', 'text/javascript; charset=utf-8'],
      ['/assets/index-abc123.css', 'text/css; charset=utf-8'],
      ['/assets/Sora-Variable.woff2', 'font/woff2'],
      ['/assets/logo.SVG', 'image/svg+xml'],
      ['/assets/blob.bin', 'application/octet-stream'],
      ['/assets/no-extension', 'application/octet-stream'],
    ]
    for (const [path, contentType] of cases) {
      const response = await get(path)
      expect(response.status, path).toBe(200)
      expect(response.headers.get('content-type'), path).toBe(contentType)
      const expected = await readFile(join(root, ...path.split('/').filter(Boolean)))
      expect(Buffer.from(await response.arrayBuffer()), path).toEqual(expected)
    }
    expect(denied).toEqual([])
  })

  it('decodes percent-encoded file names once', async () => {
    expect(await (await get('/assets/with%20space.txt')).text()).toBe('spaced')
    expect(await (await get('/assets/%C3%BCn%C3%AF.txt')).text()).toBe('unicode')
  })

  it('ignores the query string and the fragment', async () => {
    const response = await get('/assets/index-abc123.js?v=1#top')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('export const answer = 42\n')
  })

  it('answers HEAD with the headers and no body', async () => {
    const response = await handler(appRequest(`${APP_ORIGIN}/index.html`, { method: 'HEAD' }))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY)
    expect(await response.text()).toBe('')
  })

  it('compares the host without regard to case, as the browser does', async () => {
    expect((await handler(appRequest('app://KEYREC/index.html'))).status).toBe(200)
  })

  it('serves every file, however deep, from the folder it was given', async () => {
    await mkdir(join(root, 'deep', 'er'), { recursive: true })
    await writeFile(join(root, 'deep', 'er', 'file.txt'), 'deep')
    expect(await (await get('/deep/er/file.txt')).text()).toBe('deep')
  })
})

describe('response headers (SEC-07)', () => {
  it('carries the exact Content-Security-Policy and nosniff on every kind of response', async () => {
    const paths = [
      '/index.html', // 200
      '/missing.js', // 404
      '/..%2fsecret.txt', // 400
      '/assets/', // 404 directory
    ]
    for (const path of paths) {
      const response = await get(path)
      expect(response.headers.get('content-security-policy'), path).toBe(CONTENT_SECURITY_POLICY)
      expect(response.headers.get('x-content-type-options'), path).toBe('nosniff')
    }
    const post = await handler(
      appRequest(`${APP_ORIGIN}/index.html`, { method: 'POST', body: 'x' }),
    )
    expect(post.headers.get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY)
  })

  it('sends the policy it was configured with', async () => {
    const custom = createAppProtocolHandler({ root, csp: "default-src 'none'" })
    const response = await custom(appRequest(`${APP_ORIGIN}/index.html`))
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'")
  })
})

describe('what is not served', () => {
  it('answers 404 for a missing file, a directory and a request for another host', async () => {
    for (const path of ['/missing.js', '/assets/missing.js', '/assets/', '/assets', '/deep/']) {
      expect((await get(path)).status, path).toBe(404)
    }
    for (const url of [
      'app://evil/index.html',
      'app://keyrec.evil.example/index.html',
      'app://keyrec:8080/index.html',
      'app:///index.html',
      'https://keyrec/index.html',
    ]) {
      expect((await handler(appRequest(url))).status, url).toBe(404)
    }
    // A Request cannot be built from a URL with credentials, so hand the handler a bare object.
    for (const url of [
      'app://user:password@keyrec/index.html',
      'app://user@keyrec/index.html',
      'app://keyrec@evil.example/index.html',
    ]) {
      expect((await handler({ url, method: 'GET' } as Request)).status, url).toBe(404)
    }
    // A 404 is routine (favicon, stale link) and is not reported as a refusal.
    expect(denied).toEqual([])
  })

  it('answers 405 to anything but GET and HEAD and says what is allowed', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const response = await handler(
        appRequest(`${APP_ORIGIN}/index.html`, { method, body: 'payload' }),
      )
      expect(response.status, method).toBe(405)
      expect(response.headers.get('allow')).toBe('GET, HEAD')
    }
    expect(denied.map((entry) => entry.reason)).toEqual([
      'method POST',
      'method PUT',
      'method DELETE',
      'method PATCH',
    ])
  })

  it('answers 400 to a request whose URL cannot be parsed', async () => {
    const response = await handler({ url: 'not a url', method: 'GET' } as Request)
    expect(response.status).toBe(400)
    expect(denied).toEqual([{ status: 400, reason: 'malformed URL', path: 'not a url' }])
  })

  it('does not serve an overlong path (the OS error is a 404, not a crash)', async () => {
    expect((await get(`/${'a'.repeat(400)}.js`)).status).toBe(404)
  })
})

describe('path traversal is refused (SEC-01)', () => {
  // [description, request path, expected status]
  const attacks: [string, string, number][] = [
    ['encoded slash after dot-dot', '/..%2fsecret.txt', 400],
    ['encoded dot-dot and slash', '/%2e%2e%2fsecret.txt', 400],
    ['encoded dot-dot and slash, upper case', '/%2E%2E%2Fsecret.txt', 400],
    ['encoded backslash after dot-dot', '/..%5csecret.txt', 400],
    ['literal backslash after dot-dot', '/..\\secret.txt', 400],
    ['backslash inside a segment', '/assets\\index-abc123.js', 400],
    ['encoded absolute POSIX path', '/%2Fetc%2Fpasswd', 400],
    ['UNC path, encoded backslashes', '/%5C%5Cserver%5Cshare%5Cfile.txt', 400],
    ['UNC path, literal backslashes', '/\\\\server\\share\\file.txt', 400],
    ['UNC-looking path, double slash', '//server/share/file.txt', 400],
    ['POSIX absolute path, double slash', '//etc/passwd', 400],
    ['Windows drive letter', '/C:/Windows/win.ini', 400],
    ['Windows drive letter, encoded colon', '/C%3A/Windows/win.ini', 400],
    ['NTFS data stream', '/index.html::$DATA', 400],
    ['NTFS alternate stream', '/index.html:stream', 400],
    ['NUL byte', '/%00', 400],
    ['NUL byte before an extension', '/index.html%00.png', 400],
    ['control character', '/index.html%0d%0a', 400],
    ['broken percent-encoding', '/%zz', 400],
    ['percent-encoding that is not UTF-8', '/%C3', 400],
    ['truncated percent-encoding', '/%E0%A4%A', 400],
    ['hidden file', '/.hidden', 400],
    ['hidden file in a folder', '/assets/.env', 400],
    ['hidden folder', '/.git/config', 400],
    ['trailing dot (Windows ignores it)', '/index.html.', 400],
    ['trailing space (Windows ignores it)', '/index.html%20', 400],
    ['Windows device: con', '/con', 400],
    ['Windows device: NUL with extension', '/NUL.txt', 400],
    ['Windows device: com1', '/com1', 400],
    ['Windows device: LPT9 in a folder', '/assets/LPT9.js', 400],
    ['Windows device: conout$', '/conout$', 400],
    ['wildcard', '/assets/*.js', 400],
    ['encoded question mark', '/index.html%3F', 400],
    ['encoded quote', '/a%22b', 400],
    ['encoded pipe', '/a%7Cb', 400],
    ['encoded angle brackets', '/a%3Cb%3E', 400],
  ]

  it.each(attacks)('%s: %s -> %i', async (_description, path, status) => {
    const response = await get(path)
    const body = await response.text()
    expect(response.status).toBe(status)
    expect(body).not.toContain('TOP SECRET')
    expect(denied).toHaveLength(1)
    expect(denied[0]).toMatchObject({ status })
  })

  // The URL parser removes dot segments before the handler sees the URL, so these resolve to a
  // path inside the folder: they are plain 404s, and never reach a file outside it.
  it.each([
    ['dot-dot segments', '/../secret.txt'],
    ['many dot-dot segments', '/../../../../../../secret.txt'],
    ['dot-dot after a folder', '/assets/../../secret.txt'],
    ['encoded dot-dot segments', '/%2e%2e/%2e%2e/secret.txt'],
    ['mixed-encoded dot-dot', '/.%2e/secret.txt'],
    ['dot-dot into the sibling folder', '/../outside/data.txt'],
  ])('collapses %s into the renderer folder: %s', async (_description, path) => {
    const response = await get(path)
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('TOP SECRET')
  })

  it('decodes only once, so a double-encoded dot-dot is a literal file name', async () => {
    const response = await get('/%252e%252e/secret.txt')
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('TOP SECRET')
  })

  it('does not serve an absolute path as a relative one', async () => {
    expect((await get('/etc/passwd')).status).toBe(404)
    expect((await get(`/${encodeURIComponent(join(base, 'secret.txt'))}`)).status).toBe(400)
  })

  it('reports every refusal with its reason, and the path as sent', async () => {
    await get('/%5C%5Cserver%5Cshare')
    await get('/%zz')
    await get('/NUL.txt')
    expect(denied).toEqual([
      {
        status: 400,
        reason: 'path separator or reserved character',
        path: '/%5C%5Cserver%5Cshare',
      },
      { status: 400, reason: 'malformed percent-encoding', path: '/%zz' },
      { status: 400, reason: 'Windows device name', path: '/NUL.txt' },
    ])
  })

  it('logs refusals with console.warn by default', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const quiet = createAppProtocolHandler({ root })
    await quiet(appRequest(`${APP_ORIGIN}/%zz`))
    await quiet(appRequest(`${APP_ORIGIN}/missing.js`))
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[keyrec] app:// request refused (400, malformed percent-encoding): "/%zz"',
    )
  })
})

describe('symbolic links and junctions stay inside the folder (SEC-01)', () => {
  it('refuses a file link that points outside the folder', async (context) => {
    if (!(await tryLink(join(base, 'secret.txt'), join(root, 'link-to-secret.txt'), 'file'))) {
      return context.skip()
    }
    const response = await get('/link-to-secret.txt')
    expect(response.status).toBe(403)
    expect(await response.text()).not.toContain('TOP SECRET')
    expect(denied).toEqual([
      { status: 403, reason: 'resolves outside the renderer folder', path: '/link-to-secret.txt' },
    ])
  })

  it('refuses a folder link (junction on Windows) that points outside the folder', async () => {
    await tryLink(join(base, 'outside'), join(root, 'link-to-outside'), directoryLinkType)
    const response = await get('/link-to-outside/data.txt')
    expect(response.status).toBe(403)
    expect(await response.text()).not.toContain('TOP SECRET')
    expect(denied).toHaveLength(1)
  })

  it('refuses a link to the parent folder, so no dot-dot can be reached through it', async () => {
    await tryLink(base, join(root, 'link-to-parent'), directoryLinkType)
    const response = await get('/link-to-parent/secret.txt')
    expect(response.status).toBe(403)
    expect(await response.text()).not.toContain('TOP SECRET')
  })

  it('follows a link whose target is inside the folder', async (context) => {
    if (!(await tryLink(join(root, 'index.html'), join(root, 'alias.html'), 'file'))) {
      return context.skip()
    }
    const response = await get('/alias.html')
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('<!doctype html><title>KEYREC</title>')
  })

  it('answers 404 for a link that points nowhere', async (context) => {
    if (!(await tryLink(join(base, 'does-not-exist'), join(root, 'dangling'), 'file'))) {
      return context.skip()
    }
    expect((await get('/dangling')).status).toBe(404)
  })

  it('serves a folder that is itself reached through a link', async () => {
    const viaLink = join(base, 'root-link')
    await tryLink(root, viaLink, directoryLinkType)
    const linked = createAppProtocolHandler({ root: viaLink, onDenied: () => undefined })
    const response = await linked(appRequest(`${APP_ORIGIN}/index.html`))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('<!doctype html><title>KEYREC</title>')
  })
})

describe('requests from another origin (SEC-01)', () => {
  it.each([
    ['a web page', 'http://127.0.0.1:5173'],
    ['an https page', 'https://example.com'],
    ['an opaque origin', 'null'],
    ['another app:// host', 'app://evil'],
    ['an empty origin', ''],
  ])('refuses a request made by %s', async (_description, origin) => {
    const response = await handler(appRequest(`${APP_ORIGIN}/index.html`, {}, origin))
    expect(response.status).toBe(403)
    expect(await response.text()).toBe('Forbidden')
    expect(denied).toEqual([{ status: 403, reason: `requested by ${origin}`, path: '/index.html' }])
  })

  it('serves a request made by the app itself, and one the browser made', async () => {
    const fromPage = await handler(
      appRequest(`${APP_ORIGIN}/assets/index-abc123.js`, {}, APP_ORIGIN),
    )
    expect(fromPage.status).toBe(200)
    const navigation = await handler(appRequest(`${APP_ORIGIN}/index.html`))
    expect(navigation.status).toBe(200)
    expect(denied).toEqual([])
  })
})

describe('failures that are not a missing file', () => {
  it('answers 404 when the renderer folder does not exist', async () => {
    const empty = createAppProtocolHandler({ root: join(base, 'no-such-folder') })
    expect((await empty(appRequest(`${APP_ORIGIN}/index.html`))).status).toBe(404)
  })

  it('answers 404 when the file disappears between the check and the read', async () => {
    const racing = createAppProtocolHandler({
      root,
      fs: {
        ...nodeFs,
        readFile: () => Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' })),
      },
    })
    expect((await racing(appRequest(`${APP_ORIGIN}/index.html`))).status).toBe(404)
  })

  it.each([
    [
      'reading',
      { readFile: () => Promise.reject(Object.assign(new Error('no access'), { code: 'EACCES' })) },
    ],
    [
      'resolving',
      { realpath: () => Promise.reject(Object.assign(new Error('io'), { code: 'EIO' })) },
    ],
    [
      'with something that is not an Error',
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- that is the case
      { stat: () => Promise.reject('broken') },
    ],
  ] as [string, Partial<AppFileSystem>][])(
    'answers 500, with the policy and without details, when %s fails',
    async (_description, broken) => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const failing = createAppProtocolHandler({ root, fs: { ...nodeFs, ...broken } })
      const response = await failing(appRequest(`${APP_ORIGIN}/index.html`))
      expect(response.status).toBe(500)
      expect(await response.text()).toBe('Internal Server Error')
      expect(response.headers.get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY)
      expect(error).toHaveBeenCalledOnce()
    },
  )
})

describe('resolveAppFile', () => {
  it('maps the root to the index page and returns the real path of the file', async () => {
    expect(await resolveAppFile(root, '/')).toEqual({
      ok: true,
      path: await realpath(join(root, 'index.html')),
    })
    expect(await resolveAppFile(root, '')).toEqual({
      ok: true,
      path: await realpath(join(root, 'index.html')),
    })
  })

  it('refuses a path that does not start with a slash', async () => {
    expect(await resolveAppFile(root, 'index.html')).toEqual({
      ok: false,
      status: 400,
      reason: 'the path does not start with /',
    })
  })

  it('does not serve a directory, with or without the trailing slash', async () => {
    expect(await resolveAppFile(root, '/assets')).toEqual({
      ok: false,
      status: 404,
      reason: 'not a file',
    })
    expect(await resolveAppFile(root, '/assets/')).toEqual({
      ok: false,
      status: 404,
      reason: 'directory',
    })
  })
})

describe('the app origin', () => {
  it('is app://keyrec', () => {
    expect(APP_SCHEME).toBe('app')
    expect(APP_HOST).toBe('keyrec')
    expect(APP_ORIGIN).toBe('app://keyrec')
  })

  it('appUrl builds the URL of a page and refuses to leave the origin', () => {
    expect(appUrl()).toBe('app://keyrec/index.html')
    expect(appUrl('capture.html')).toBe('app://keyrec/capture.html')
    expect(appUrl('../overlay.html')).toBe('app://keyrec/overlay.html')
    for (const page of [
      '//evil.example/x',
      'https://evil.example/',
      'app://evil/index.html',
      'app://keyrec.evil.example/',
      'app://keyrec:8080/index.html',
      'app://user@keyrec/index.html',
      'file:///index.html',
    ]) {
      expect(() => appUrl(page), page).toThrow(RangeError)
    }
  })

  it('rendererUrl is app:// in a build and the dev server in development', () => {
    expect(rendererUrl('index.html', undefined)).toBe('app://keyrec/index.html')
    expect(rendererUrl('capture.html', 'http://localhost:5173')).toBe(
      'http://localhost:5173/capture.html',
    )
    expect(rendererUrl('index.html', 'http://localhost:5173/')).toBe(
      'http://localhost:5173/index.html',
    )
  })

  it('rendererUrl, like appUrl, never leads to another origin', () => {
    for (const page of ['//evil.example/x', 'https://evil.example/', 'app://keyrec/index.html']) {
      expect(() => rendererUrl(page, 'http://localhost:5173'), page).toThrow(RangeError)
    }
    expect(() => rendererUrl('//evil.example/x', undefined)).toThrow(RangeError)
  })

  it('currentDevServerUrl reads ELECTRON_RENDERER_URL in development only', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    vi.stubEnv('DEV', true)
    expect(currentDevServerUrl()).toBe('http://localhost:5173')
    expect(rendererUrl('index.html')).toBe('http://localhost:5173/index.html')

    vi.stubEnv('ELECTRON_RENDERER_URL', '')
    expect(currentDevServerUrl()).toBeUndefined()
    expect(rendererUrl('index.html')).toBe('app://keyrec/index.html')

    // A production bundle has DEV false at build time: the variable is not even read.
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://evil.example')
    vi.stubEnv('DEV', false)
    expect(currentDevServerUrl()).toBeUndefined()
    expect(rendererUrl('index.html')).toBe('app://keyrec/index.html')
  })
})

describe('wiring into Electron', () => {
  it('registers the app scheme as standard, secure and fetchable, and nothing more', () => {
    const registerSchemesAsPrivileged = vi.fn()
    registerAppScheme({ registerSchemesAsPrivileged })
    expect(registerSchemesAsPrivileged).toHaveBeenCalledExactlyOnceWith([
      { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
    ])
    expect(APP_SCHEME_REGISTRATION.privileges).toStrictEqual({
      standard: true,
      secure: true,
      supportFetchAPI: true,
    })
  })

  it('never lets the scheme bypass the CSP or reach other origins', () => {
    const privileges = APP_SCHEME_REGISTRATION.privileges ?? {}
    for (const unwanted of ['bypassCSP', 'corsEnabled', 'allowServiceWorkers', 'allowExtensions']) {
      expect(privileges, unwanted).not.toHaveProperty(unwanted)
    }
  })

  it('installAppProtocol handles the app scheme on the given session', async () => {
    const handle =
      vi.fn<(scheme: string, handler: (request: Request) => Promise<Response>) => void>()
    installAppProtocol({ protocol: { handle } }, { root })
    expect(handle).toHaveBeenCalledOnce()
    const [scheme, installed] = handle.mock.calls[0] ?? []
    expect(scheme).toBe('app')
    const response = await installed?.(appRequest(`${APP_ORIGIN}/index.html`))
    expect(response?.status).toBe(200)
  })

  it('installAppProtocol lets the failure of a second registration stop the app', () => {
    const handle = vi.fn(() => {
      throw new Error('already handled')
    })
    expect(() => {
      installAppProtocol({ protocol: { handle } }, { root })
    }).toThrow('already handled')
  })
})
