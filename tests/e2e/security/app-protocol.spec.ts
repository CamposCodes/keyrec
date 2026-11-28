import {
  _electron as electron,
  expect,
  test as base,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { CONTENT_SECURITY_POLICY } from '../../../src/main/security/csp'

// ARCH-08 end to end: rows SEC-01 (local content only), SEC-07 (CSP) and SEC-17 (custom protocol
// instead of file://) of docs/plan/05-test-strategy.md section 4.4, run against the BUILT app
// (package.json "main" is out/main/index.js, written by `npm run build:test`; `npm run e2e` builds
// first). Under test: src/main/security/protocol.ts and csp.ts, wired by
// src/main/modules/security-protocol.ts. The unit tests next to those files cover every branch of
// the handler with real files in a temp folder; this spec shows that the real Electron accepts the
// scheme registration, that a built Vite page (`<script type="module" crossorigin>`) runs from it,
// and that the CSP header reaches the page and is enforced.
//
// A test that needs a page opens its own hidden window on `app://keyrec/index.html` from the main
// process, the way ARCH-09's spec does, so the spec does not depend on which page the app opens by
// itself. Requests from main go through `net.fetch`, which reaches the protocol handler like a
// renderer's request but lets the test read every response header (a page cannot read them
// cross-origin).

const appDir = resolve(__dirname, '..', '..', '..')
// The origin the built app has to serve from, written out on purpose: this spec is the independent
// check of it. A Playwright spec cannot import `APP_ORIGIN` from src/main/security/protocol.ts,
// because Playwright compiles specs to CommonJS, where that file's `import.meta.env` is a syntax
// error. The unit test of protocol.ts pins the same value, so the two cannot drift apart.
const EXPECTED_ORIGIN = 'app://keyrec'

// A valid 1x1 PNG, for the data: and blob: image checks.
const PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

interface WorkerFixtures {
  /** One launch for the whole file: no test changes anything that outlives it. */
  app: ElectronApplication
  /** Everything the main process has printed since the first test that asked for it. */
  mainOutput: () => string
}

interface TestFixtures {
  /** A hidden window of this test, showing the app's index page over app://. */
  appPage: Page
}

const test = base.extend<TestFixtures, WorkerFixtures>({
  app: [
    // Playwright wants a destructuring pattern as the first parameter, even an empty one.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      assertBuilt()
      // A profile of its own: no clash with another Electron run on the machine, and none with
      // the developer's own settings.
      const userDataDir = await mkdtemp(join(tmpdir(), 'keyrec-e2e-app-protocol-'))
      const app = await electron.launch({
        args: [appDir, `--user-data-dir=${userDataDir}`],
        cwd: appDir,
        env: launchEnv(),
        // See playwright.config.ts: false keeps Playwright's `--no-sandbox` on Linux.
        chromiumSandbox: process.env.KEYREC_E2E_SANDBOX === '1',
      })
      try {
        // An Electron app quits when its last window closes. These tests open and close windows
        // of their own, and the app's own window may not be open yet when the first test starts
        // (it opens one once it is ready). One hidden, empty window stays for the whole run.
        await app.evaluate(async ({ app: electronApp, BrowserWindow }) => {
          await electronApp.whenReady()
          new BrowserWindow({
            show: false,
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
          })
        })
        await use(app)
      } finally {
        await app.close()
        await rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],

  mainOutput: [
    async ({ app }, use) => {
      const chunks: string[] = []
      const child = app.process()
      for (const stream of [child.stdout, child.stderr]) {
        stream?.on('data', (chunk: Buffer | string) => chunks.push(chunk.toString()))
      }
      await use(() => chunks.join(''))
    },
    { scope: 'worker' },
  ],

  appPage: async ({ app }, use) => {
    const { page, close } = await openWindow(app, `${EXPECTED_ORIGIN}/index.html`)
    try {
      await use(page)
    } finally {
      await close()
    }
  },
})

// Electron reports a missing main script with a modal error dialog, which would hang a CI run
// until the launch timeout. Fail early with the fix instead.
function assertBuilt(): void {
  const { main } = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as {
    main: string
  }
  if (!existsSync(join(appDir, main))) {
    throw new Error(
      `${main} does not exist, so there is no app to launch. Run "npm run build:test" first, or use "npm run e2e", which builds before it tests.`,
    )
  }
}

// Our environment minus ELECTRON_RUN_AS_NODE, which turns the Electron binary into plain Node.
// Same as tests/e2e/launch.spec.ts, until TEST-03 moves the fixtures into tests/e2e/fixtures.
function launchEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name.toUpperCase() !== 'ELECTRON_RUN_AS_NODE') env[name] = value
  }
  env.ELECTRON_ENABLE_LOGGING = '1'
  return env
}

/**
 * Opens a hidden, sandboxed window without a preload on `url`, as a feature window would, and
 * returns its page. A random query string marks the window: the app opens a window of its own,
 * and Playwright announces windows when it gets to them, so "the next window event" can be that
 * other one.
 */
async function openWindow(
  app: ElectronApplication,
  url: string,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const address = `${url}?e2e=${randomUUID()}`
  const id = await app.evaluate(async ({ BrowserWindow }, target) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    await win.loadURL(target)
    return win.id
  }, address)
  const find = (): Page | undefined =>
    app.windows().find((candidate) => candidate.url() === address)
  await expect.poll(() => find() !== undefined, { timeout: 20_000 }).toBe(true)
  const page = find()
  if (page === undefined) throw new Error(`No window shows ${address}`)
  await page.waitForLoadState('domcontentloaded')
  return {
    page,
    close: () =>
      app.evaluate(({ BrowserWindow }, windowId) => {
        BrowserWindow.fromId(windowId)?.destroy()
      }, id),
  }
}

interface MainResponse {
  status: number
  csp: string | null
  nosniff: string | null
  type: string | null
  allow: string | null
  body: string
}

/** Requests `urls` from the main process, through the protocol handler, and keeps what came back. */
async function fetchFromMain(
  app: ElectronApplication,
  urls: string[],
  init?: { method: string; body?: string },
): Promise<MainResponse[]> {
  return app.evaluate(
    ({ net }, args) =>
      Promise.all(
        args.urls.map(async (url): Promise<MainResponse> => {
          const response = await net.fetch(url, args.init)
          return {
            status: response.status,
            csp: response.headers.get('content-security-policy'),
            nosniff: response.headers.get('x-content-type-options'),
            type: response.headers.get('content-type'),
            allow: response.headers.get('allow'),
            body: await response.text(),
          }
        }),
      ),
    { urls, init },
  )
}

/** The `src` / `href` of the entry script and the first stylesheet a built page loads. */
async function builtAssets(page: Page): Promise<{ script: string; stylesheet?: string }> {
  return page.evaluate(() => {
    const script = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src
    if (script === undefined) throw new Error('the page has no module script')
    const stylesheet = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.href
    return stylesheet === undefined ? { script } : { script, stylesheet }
  })
}

test.describe('SEC-17 the renderer is served over app://, not file://', () => {
  test('a built Vite page runs from app://keyrec as a secure same-origin context', async ({
    appPage,
  }) => {
    // The Vue app is mounted by `<script type="module" crossorigin src="./assets/index-*.js">`,
    // a CORS-mode request that only works because app://keyrec is a real, same-origin origin.
    await expect(appPage.locator('#app > *').first()).toBeAttached()
    expect(appPage.url()).toMatch(/^app:\/\/keyrec\/index\.html/u)

    const facts = await appPage.evaluate(() => ({
      origin: location.origin,
      secure: window.isSecureContext,
      // Both need a secure context: they are what capture is built on.
      getDisplayMedia: typeof navigator.mediaDevices.getDisplayMedia,
      audioWorklet: typeof AudioWorkletNode,
      storage: (() => {
        try {
          localStorage.setItem('probe', '1')
          return localStorage.getItem('probe')
        } catch {
          return null
        }
      })(),
    }))
    expect(facts).toEqual({
      origin: 'app://keyrec',
      secure: true,
      getDisplayMedia: 'function',
      audioWorklet: 'function',
      storage: '1',
    })

    // A page that breaks the policy says so in the console ("... violates the following Content
    // Security Policy directive ..."). Other console errors are not this task's business: a 404 for
    // a font that the CSS names but the build did not bundle, for one, is a missing asset.
    expect(await appPage.pageErrors()).toEqual([])
    const violations = (await appPage.consoleMessages())
      .map((message) => message.text())
      .filter((text) => /Content Security Policy/iu.test(text))
    expect(violations).toEqual([])
  })

  test('fetch() and a same-origin module import work, the page can read its own files', async ({
    appPage,
  }) => {
    const { script } = await builtAssets(appPage)
    const result = await appPage.evaluate(async (entry) => {
      const page = await fetch(location.href)
      const bundle = await fetch(entry)
      const missing = await fetch('app://keyrec/no-such-file.js')
      return {
        page: page.status,
        bundle: bundle.status,
        bundleType: bundle.headers.get('content-type'),
        missing: missing.status,
      }
    }, script)
    expect(result).toEqual({
      page: 200,
      bundle: 200,
      bundleType: 'text/javascript; charset=utf-8',
      missing: 404,
    })
  })

  test('the scheme serves the page and its assets to the main process too', async ({ app }) => {
    const [page] = await fetchFromMain(app, [`${EXPECTED_ORIGIN}/index.html`])
    expect(page).toMatchObject({ status: 200, type: 'text/html; charset=utf-8' })
    expect(page?.body).toContain('<div id="app"></div>')
    // The bare origin and "/" are the index page.
    const [bare, slash] = await fetchFromMain(app, [EXPECTED_ORIGIN, `${EXPECTED_ORIGIN}/`])
    expect(bare?.body).toBe(page?.body)
    expect(slash?.body).toBe(page?.body)
  })
})

test.describe('SEC-07 the Content-Security-Policy', () => {
  test('is on every response of the protocol, errors included, with nosniff', async ({ app }) => {
    const responses = await fetchFromMain(app, [
      `${EXPECTED_ORIGIN}/index.html`, // 200
      `${EXPECTED_ORIGIN}/no-such-file.js`, // 404
      `${EXPECTED_ORIGIN}/assets/`, // 404, a directory
      `${EXPECTED_ORIGIN}/..%2fpackage.json`, // 400
      'app://evil/index.html', // 404, another host
    ])
    expect(responses.map((response) => response.status)).toEqual([200, 404, 404, 400, 404])
    for (const response of responses) {
      expect(response.csp).toBe(CONTENT_SECURITY_POLICY)
      expect(response.nosniff).toBe('nosniff')
    }
    const [post] = await fetchFromMain(app, [`${EXPECTED_ORIGIN}/index.html`], {
      method: 'POST',
      body: 'x',
    })
    expect(post).toMatchObject({ status: 405, allow: 'GET, HEAD', csp: CONTENT_SECURITY_POLICY })
  })

  test('is the policy of docs/plan/01 section 4 item 7, exactly', async ({ appPage }) => {
    const header = await appPage.evaluate(async () => {
      const response = await fetch(location.href)
      return response.headers.get('content-security-policy')
    })
    expect(header).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
        "media-src 'self' blob: mediastream:; connect-src 'self'; font-src 'self'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    )
  })

  test('is enforced: no inline script or style, no eval, no remote origin', async ({ appPage }) => {
    // A string, not a function: it runs in the page, and the code is easier to read as plain JS.
    // It starts from a timer on purpose. Playwright evaluates through the DevTools protocol, which
    // lets eval() run while that call is on the stack even when the policy forbids it.
    const outcome: Record<string, unknown> =
      await appPage.evaluate(`new Promise((finish) => setTimeout(async () => {
      const violations = []
      document.addEventListener('securitypolicyviolation', (event) => {
        violations.push(event.violatedDirective)
      })
      const out = {}
      const attempt = async (name, run) => {
        const before = violations.length
        try { out[name] = { result: String(await run()) } } catch (error) { out[name] = { error: error.name } }
        // Violation events are queued as tasks.
        await new Promise((resolve) => setTimeout(resolve, 50))
        out[name].violated = violations.slice(before)
      }
      await attempt('eval', () => (0, window.eval)('1 + 1'))
      await attempt('new Function', () => new window.Function('return 1')())
      await attempt('inline script', () => {
        const script = document.createElement('script')
        script.textContent = 'window.__inlineRan = true'
        document.head.append(script)
        return window.__inlineRan
      })
      await attempt('inline event handler', () => {
        const button = document.createElement('button')
        button.setAttribute('onclick', 'window.__handlerRan = true')
        document.body.append(button)
        button.click()
        return window.__handlerRan
      })
      await attempt('inline style attribute', () => {
        const div = document.createElement('div')
        div.setAttribute('style', 'color: rgb(255, 0, 0)')
        document.body.append(div)
        return getComputedStyle(div).color
      })
      await attempt('style element', () => {
        const style = document.createElement('style')
        style.textContent = 'body { outline: 5px solid red }'
        document.head.append(style)
        return getComputedStyle(document.body).outlineStyle
      })
      await attempt('style set through the CSSOM', () => {
        const div = document.createElement('div')
        div.style.color = 'rgb(1, 2, 3)'
        document.body.append(div)
        return getComputedStyle(div).color
      })
      await attempt('request to another origin', () => fetch('http://127.0.0.1:9/'))
      await attempt('remote image', () => new Promise((resolve) => {
        const image = new Image()
        image.onload = () => resolve('loaded')
        image.onerror = () => resolve('blocked')
        image.src = 'http://127.0.0.1:9/pixel.png'
      }))
      await attempt('worker from a blob', () => new Promise((resolve, reject) => {
        const url = URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' }))
        const worker = new Worker(url)
        worker.onmessage = () => resolve('ran')
        worker.onerror = () => reject(new Error('blocked'))
      }))
      finish(out)
    }, 0))`)

    expect(outcome['eval']).toMatchObject({ error: 'EvalError', violated: ['script-src'] })
    expect(outcome['new Function']).toMatchObject({ error: 'EvalError', violated: ['script-src'] })
    expect(outcome['inline script']).toMatchObject({
      result: 'undefined',
      violated: ['script-src-elem'],
    })
    expect(outcome['inline event handler']).toMatchObject({
      result: 'undefined',
      violated: ['script-src-attr'],
    })
    expect(outcome['inline style attribute']).toMatchObject({ violated: ['style-src-attr'] })
    expect(outcome['style element']).toMatchObject({ result: 'none', violated: ['style-src-elem'] })
    // Setting a style from script is CSSOM, not markup: the policy does not touch it, so Vue's
    // `:style` and `v-show` keep working.
    expect(outcome['style set through the CSSOM']).toEqual({
      result: 'rgb(1, 2, 3)',
      violated: [],
    })
    expect(outcome['request to another origin']).toMatchObject({
      error: 'TypeError',
      violated: ['connect-src'],
    })
    expect(outcome['remote image']).toMatchObject({ result: 'blocked', violated: ['img-src'] })
    expect(outcome['worker from a blob']).toMatchObject({ violated: ['worker-src'] })
  })

  test('allows what the app needs: own scripts, styles and images, data: and blob: images', async ({
    appPage,
  }) => {
    const { script, stylesheet } = await builtAssets(appPage)
    const outcome: Record<string, string> = await appPage.evaluate(
      async ({ entry, sheet, png }) => {
        const violations: string[] = []
        document.addEventListener('securitypolicyviolation', (event) => {
          violations.push(`${event.violatedDirective} <- ${event.blockedURI}`)
        })
        const loadElement = (element: HTMLScriptElement | HTMLLinkElement): Promise<string> =>
          new Promise((resolve) => {
            element.onload = () => {
              resolve('loaded')
            }
            element.onerror = () => {
              resolve('error')
            }
            document.head.append(element)
          })
        const loadImage = (src: string): Promise<string> =>
          new Promise((resolve) => {
            const image = new Image()
            image.onload = () => {
              resolve('loaded')
            }
            image.onerror = () => {
              resolve('error')
            }
            image.src = src
          })

        const out: Record<string, string> = {}
        const scriptElement = document.createElement('script')
        scriptElement.src = entry
        out['own script'] = await loadElement(scriptElement)
        if (sheet !== undefined) {
          const link = document.createElement('link')
          link.rel = 'stylesheet'
          link.href = sheet
          out['own stylesheet'] = await loadElement(link)
        }
        out['data: image'] = await loadImage(`data:image/png;base64,${png}`)
        // The bytes are decoded here: connect-src has no data:, so fetch() could not read the URI.
        const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0))
        out['blob: image'] = await loadImage(
          URL.createObjectURL(new Blob([bytes], { type: 'image/png' })),
        )
        out['violations'] = violations.join(' | ')
        return out
      },
      { entry: script, sheet: stylesheet, png: PIXEL_PNG },
    )

    expect(outcome['own script']).toBe('loaded')
    if (stylesheet !== undefined) expect(outcome['own stylesheet']).toBe('loaded')
    expect(outcome['data: image']).toBe('loaded')
    expect(outcome['blob: image']).toBe('loaded')
    expect(outcome['violations']).toBe('')
  })
})

test.describe('SEC-01 only files below the renderer folder are served', () => {
  // The app directory holds package.json, one level above out/renderer: the file every one of
  // these URLs tries to reach, and the one whose content must never come back.
  const PACKAGE_JSON_MARKER = '"name": "keyrec"'

  test('path traversal, UNC paths, drive letters and device names are refused', async ({ app }) => {
    expect(readFileSync(join(appDir, 'package.json'), 'utf8')).toContain(PACKAGE_JSON_MARKER)

    const refused: [path: string, status: number][] = [
      ['/..%2fpackage.json', 400],
      ['/..%2f..%2fpackage.json', 400],
      ['/%2e%2e%2f%2e%2e%2fpackage.json', 400],
      ['/%2E%2E%2F%2E%2E%2Fpackage.json', 400],
      ['/..%5cpackage.json', 400],
      ['/assets%2f..%2f..%2fpackage.json', 400],
      ['/%5C%5Cserver%5Cshare%5Cpackage.json', 400],
      ['//server/share/package.json', 400],
      ['/C:/Windows/win.ini', 400],
      ['/C%3A/Windows/win.ini', 400],
      ['/index.html::$DATA', 400],
      ['/%00', 400],
      ['/%zz', 400],
      ['/.git/config', 400],
      ['/con', 400],
      ['/NUL.txt', 400],
      // Dot-dot segments are collapsed by the URL parser, so they stay inside the folder.
      ['/../package.json', 404],
      ['/%2e%2e/%2e%2e/package.json', 404],
      ['/assets/../../package.json', 404],
    ]
    const responses = await fetchFromMain(
      app,
      refused.map(([path]) => `${EXPECTED_ORIGIN}${path}`),
    )
    expect(responses.map((response) => response.status)).toEqual(
      refused.map(([, status]) => status),
    )
    for (const response of responses) {
      expect(response.body).not.toContain(PACKAGE_JSON_MARKER)
      expect(response.body).not.toContain('"scripts"')
    }
  })

  test('another host gets nothing, and a refusal is logged', async ({ app, mainOutput }) => {
    // Chromium canonicalizes the URL before the handler sees it: it lowercases the host and drops a
    // port (app://KEYREC:8080/x reaches the handler as app://keyrec/x), and a URL with credentials
    // is refused by Electron itself. What is left are other hosts, which get nothing.
    const responses = await fetchFromMain(app, [
      'app://evil/index.html',
      'app://keyrec.evil.example/index.html',
      'app://keyrec./index.html',
      'app:///index.html', // canonicalized to app://index.html/
    ])
    expect(responses.map((response) => response.status)).toEqual([404, 404, 404, 404])
    for (const response of responses) expect(response.body).not.toContain('<div id="app">')

    // A refusal (not a plain 404) leaves a line in the main log.
    await fetchFromMain(app, [`${EXPECTED_ORIGIN}/..%2fpackage.json`])
    await expect
      .poll(mainOutput, { timeout: 20_000 })
      .toContain(
        '[keyrec] app:// request refused (400, dot segment or hidden file): "/..%2fpackage.json"',
      )
  })
})

test.describe('SEC-01 a web page cannot pull app:// resources', () => {
  let server: Server

  test.beforeEach(async () => {
    // A page of another origin, on the loopback interface. Nothing leaves the machine.
    server = createServer((_request, response) => {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      response.end('<!doctype html><title>foreign page</title><p>foreign</p>')
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  })

  test.afterEach(async () => {
    // The page keeps its connection alive: without this, close() waits for the idle timeout.
    server.closeAllConnections()
    await new Promise<void>((done) =>
      server.close(() => {
        done()
      }),
    )
  })

  test("a script or stylesheet requested by http://127.0.0.1 is refused, the app's own is not", async ({
    app,
    appPage,
    mainOutput,
  }) => {
    const { script, stylesheet } = await builtAssets(appPage)
    const foreignOrigin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
    const foreign = await openWindow(app, `${foreignOrigin}/`)

    const request = (page: Page): Promise<Record<string, string>> =>
      page.evaluate(
        async ({ entry, sheet }) => {
          const load = (element: HTMLScriptElement | HTMLLinkElement): Promise<string> =>
            new Promise((resolve) => {
              element.onload = () => {
                resolve('loaded')
              }
              element.onerror = () => {
                resolve('refused')
              }
              document.head.append(element)
            })
          const out: Record<string, string> = {}
          const script = document.createElement('script')
          script.src = entry
          out['script'] = await load(script)
          if (sheet !== undefined) {
            const link = document.createElement('link')
            link.rel = 'stylesheet'
            link.href = sheet
            out['stylesheet'] = await load(link)
          }
          return out
        },
        { entry: script, sheet: stylesheet },
      )

    try {
      // The control: the app's own page may load its own files...
      const fromApp = await request(appPage)
      expect(fromApp['script']).toBe('loaded')
      if (stylesheet !== undefined) expect(fromApp['stylesheet']).toBe('loaded')

      // ...a page of another origin may not (the handler answers 403: request.initiatorOrigin).
      const fromForeign = await request(foreign.page)
      expect(fromForeign['script']).toBe('refused')
      if (stylesheet !== undefined) expect(fromForeign['stylesheet']).toBe('refused')

      await expect
        .poll(mainOutput, { timeout: 20_000 })
        .toContain(`(403, requested by ${foreignOrigin}): "${new URL(script).pathname}"`)
    } finally {
      await foreign.close()
    }
  })
})
