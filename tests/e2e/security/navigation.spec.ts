import {
  _electron as electron,
  expect,
  test as base,
  type ElectronApplication,
  type JSHandle,
  type Page,
} from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// ARCH-09 end to end: rows SEC-11 to SEC-14 of docs/plan/05-test-strategy.md section 4.4, run
// against the BUILT app (package.json "main" is out/main/index.js, written by `npm run build:test`;
// `npm run e2e` builds first). The guards under test are src/main/security/navigation.ts, wired by
// src/main/modules/security-nav.ts. The unit tests next to that file cover every branch with a mock
// webContents; this spec shows that the real Electron behaves the way the mock assumes.
//
// How the assertions work. The `probe` below adds main-process listeners after the guards' own, so
// by the time one of them runs, `event.defaultPrevented` says what the guard decided. A test waits
// for that record with `expect.poll` and never sleeps. Nothing leaves the machine: the URLs are
// reserved example hosts that the guards must refuse, and `shell.openExternal` is replaced by a
// recorder, so even an allowed link opens no browser.

const appDir = resolve(__dirname, '..', '..', '..')

/** What the probe records in the main process. Plain data, so a test can read it as a whole. */
interface MainProbe {
  /** `will-frame-navigate`, `will-navigate` and `will-redirect`, in the order they were emitted. */
  navigations: {
    contents: number
    event: string
    url: string
    isMainFrame: boolean
    prevented: boolean
  }[]
  /** `will-attach-webview` events. */
  webviews: { contents: number; src: string; prevented: boolean }[]
  /** URLs that reached `shell.openExternal`. */
  opened: string[]
}

interface WorkerFixtures {
  /** One launch for the whole file: no test changes anything that outlives it. */
  app: ElectronApplication
  probe: JSHandle<MainProbe>
}

interface TestFixtures {
  /** The first window the app opened, with the probe's record emptied. */
  popup: Page
  /**
   * A hidden window on `about:blank`, which has no Content-Security-Policy, with the probe's record
   * emptied. See `openPlainWindow` for why two of the tests need it.
   */
  plainPage: Page
}

const test = base.extend<TestFixtures, WorkerFixtures>({
  app: [
    // Playwright wants a destructuring pattern as the first parameter, even an empty one.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      assertBuilt()
      // A profile of its own: no clash with another Electron run on the machine, and none with
      // the developer's own settings.
      const userDataDir = await mkdtemp(join(tmpdir(), 'keyrec-e2e-navigation-'))
      const app = await electron.launch({
        args: [appDir, `--user-data-dir=${userDataDir}`],
        cwd: appDir,
        env: launchEnv(),
        // See playwright.config.ts: false keeps Playwright's `--no-sandbox` on Linux.
        chromiumSandbox: process.env.KEYREC_E2E_SANDBOX === '1',
      })
      try {
        await use(app)
      } finally {
        await app.close()
        await rm(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],

  probe: [
    async ({ app }, use) => {
      await use(await installProbe(app))
    },
    { scope: 'worker' },
  ],

  popup: async ({ app, probe }, use) => {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await resetProbe(probe)
    await use(page)
  },

  plainPage: async ({ app, probe }, use) => {
    const { page, close } = await openPlainWindow(app)
    try {
      await resetProbe(probe)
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
 * Starts recording in the main process. It watches every webContents, the ones that exist and the
 * ones created later (the windows these tests open), and replaces `shell.openExternal` with a
 * recorder for as long as the app runs.
 */
async function installProbe(app: ElectronApplication): Promise<JSHandle<MainProbe>> {
  return app.evaluateHandle(({ app: electronApp, shell, webContents }): MainProbe => {
    const probe: MainProbe = { navigations: [], webviews: [], opened: [] }

    const watch = (contents: import('electron').WebContents): void => {
      contents.on('will-frame-navigate', (details) => {
        probe.navigations.push({
          contents: contents.id,
          event: 'will-frame-navigate',
          url: details.url,
          isMainFrame: details.isMainFrame,
          prevented: details.defaultPrevented,
        })
      })
      contents.on('will-navigate', (details) => {
        probe.navigations.push({
          contents: contents.id,
          event: 'will-navigate',
          url: details.url,
          isMainFrame: details.isMainFrame,
          prevented: details.defaultPrevented,
        })
      })
      contents.on('will-redirect', (details) => {
        probe.navigations.push({
          contents: contents.id,
          event: 'will-redirect',
          url: details.url,
          isMainFrame: details.isMainFrame,
          prevented: details.defaultPrevented,
        })
      })
      contents.on('will-attach-webview', (event, _webPreferences, params) => {
        probe.webviews.push({
          contents: contents.id,
          src: params.src ?? '',
          prevented: event.defaultPrevented,
        })
      })
    }

    electronApp.on('web-contents-created', (_event, contents) => {
      watch(contents)
    })
    for (const contents of webContents.getAllWebContents()) watch(contents)

    shell.openExternal = (url: string): Promise<void> => {
      probe.opened.push(url)
      return Promise.resolve()
    }
    return probe
  })
}

async function resetProbe(probe: JSHandle<MainProbe>): Promise<void> {
  await probe.evaluate((record) => {
    record.navigations.length = 0
    record.webviews.length = 0
    record.opened.length = 0
  })
}

async function countWindows(
  app: ElectronApplication,
): Promise<{ windows: number; contents: number }> {
  return app.evaluate(({ BrowserWindow, webContents }) => ({
    windows: BrowserWindow.getAllWindows().length,
    contents: webContents.getAllWebContents().length,
  }))
}

/**
 * Opens a hidden window from the main process, the way a feature that forgot the window factory
 * would: the guards have to cover it all the same. It loads a page of the app over `app://`
 * (src/main/security/protocol.ts), so the page's own origin is the one the guards allow.
 */
async function openAppWindow(
  app: ElectronApplication,
  webviewTag: boolean,
): Promise<{ page: Page; close: () => Promise<void> }> {
  // The app's own window has to exist first. The placeholder window (ARCH-02) only opens when no
  // window exists yet by the end of startup, and Electron quits when the last window closes, so
  // closing this one before that would end the app.
  await app.firstWindow()
  const created = app.waitForEvent('window')
  const id = await app.evaluate(async ({ BrowserWindow }, allowWebview) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: allowWebview,
      },
    })
    await win.loadURL('app://keyrec/index.html')
    return win.id
  }, webviewTag)
  const page = await created
  await page.waitForURL(/^app:\/\/keyrec\//)
  return {
    page,
    close: () =>
      app.evaluate(({ BrowserWindow }, windowId) => {
        BrowserWindow.fromId(windowId)?.destroy()
      }, id),
  }
}

/**
 * Opens a hidden window on `about:blank`: a page with no Content-Security-Policy. The app's own page
 * has one (src/main/security/csp.ts), and it refuses a form post (`form-action 'none'`) and a frame
 * (`default-src 'none'`) by itself, before Electron raises a navigation event for them. The guards
 * of those two cases are tested from this page, so that it is the guard that stops the navigation
 * and a regression in it cannot hide behind the policy. (That the policy stops them as well is the
 * header test of app-protocol.spec.ts and Chromium's own job.)
 */
async function openPlainWindow(
  app: ElectronApplication,
): Promise<{ page: Page; close: () => Promise<void> }> {
  // See openAppWindow: the app's own window has to exist first.
  await app.firstWindow()
  const created = app.waitForEvent('window')
  const id = await app.evaluate(async ({ BrowserWindow }) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    await win.loadURL('about:blank')
    return win.id
  })
  const page = await created
  await page.waitForLoadState('domcontentloaded')
  return {
    page,
    close: () =>
      app.evaluate(({ BrowserWindow }, windowId) => {
        BrowserWindow.fromId(windowId)?.destroy()
      }, id),
  }
}

const WAYS_TO_LEAVE = [
  'location.href',
  'location.assign',
  'location.replace',
  'window.open to _self',
  'a link without a target',
  'a form post',
] as const

type WayToLeave = (typeof WAYS_TO_LEAVE)[number]

/** Starts a navigation from the page, once `evaluate` has returned, so that the call is not cut off. */
async function leaveFrom(page: Page, how: WayToLeave, target: string): Promise<void> {
  await page.evaluate(
    ({ way, url }) => {
      setTimeout(() => {
        switch (way) {
          case 'location.href':
            window.location.href = url
            break
          case 'location.assign':
            window.location.assign(url)
            break
          case 'location.replace':
            window.location.replace(url)
            break
          case 'window.open to _self':
            window.open(url, '_self')
            break
          case 'a link without a target': {
            const link = document.createElement('a')
            link.href = url
            document.body.append(link)
            link.click()
            break
          }
          case 'a form post': {
            const form = document.createElement('form')
            form.method = 'post'
            form.action = url
            document.body.append(form)
            form.submit()
            break
          }
        }
      }, 0)
    },
    { way: how, url: target },
  )
}

function navigationUrls(probe: JSHandle<MainProbe>): Promise<string[]> {
  return probe.evaluate((record) => record.navigations.map((navigation) => navigation.url))
}

/** What the probe's listeners saw for one URL, oldest first. */
function attemptsAt(probe: JSHandle<MainProbe>, target: string): Promise<MainProbe['navigations']> {
  return probe.evaluate(
    (record, url) => record.navigations.filter((navigation) => navigation.url === url),
    target,
  )
}

/** Starts `how` from `page` and shows that a guard cancelled it and the page stayed where it was. */
async function expectLeaveCancelled(
  page: Page,
  probe: JSHandle<MainProbe>,
  how: WayToLeave,
): Promise<void> {
  const before = page.url()
  const target = `https://example.com/${encodeURIComponent(how)}`

  await leaveFrom(page, how, target)

  await expect.poll(() => navigationUrls(probe)).toContain(target)
  const attempts = await attemptsAt(probe, target)
  // Electron raises `will-frame-navigate`, then `will-navigate` unless the first one was
  // cancelled. It does not matter which of them cancels, as long as one does.
  expect(attempts.some((attempt) => attempt.prevented)).toBe(true)
  expect(attempts.every((attempt) => attempt.isMainFrame)).toBe(true)
  expect(page.url()).toBe(before)
}

test.describe('SEC-12 navigation', () => {
  // The app's own page cannot post a form to another origin: its Content-Security-Policy refuses
  // that (`form-action 'none'`) before the guard is asked. That one is tried from a plain page below.
  for (const how of WAYS_TO_LEAVE.filter((way) => way !== 'a form post')) {
    test(`${how} to an external URL is cancelled`, async ({ popup, probe }) => {
      await expectLeaveCancelled(popup, probe, how)
    })
  }

  test('a form post to an external URL is cancelled', async ({ plainPage, probe }) => {
    await expectLeaveCancelled(plainPage, probe, 'a form post')
  })

  test('a navigation inside a frame is cancelled too', async ({ plainPage, probe }) => {
    const target = 'https://example.com/frame'

    await plainPage.evaluate((url) => {
      const frame = document.createElement('iframe')
      frame.id = 'blocked-frame'
      frame.src = url
      document.body.append(frame)
    }, target)

    await expect.poll(() => navigationUrls(probe)).toContain(target)
    // `will-navigate` is raised for the main frame only, so a frame depends on `will-frame-navigate`.
    const attempts = await attemptsAt(probe, target)
    expect(attempts.some((attempt) => attempt.prevented)).toBe(true)
    expect(attempts.every((attempt) => !attempt.isMainFrame)).toBe(true)
    // The frame never left its initial blank document.
    expect(
      await plainPage.evaluate(
        () =>
          document.querySelector<HTMLIFrameElement>('#blocked-frame')?.contentWindow?.location.href,
      ),
    ).toBe('about:blank')
  })

  test('a link to an OS protocol is cancelled before it can reach the OS', async ({
    popup,
    probe,
  }) => {
    // A scheme that no OS has a handler for, so that nothing can launch even if the guard fails.
    const target = 'x-keyrec-test:open'
    const before = popup.url()

    await leaveFrom(popup, 'a link without a target', target)

    await expect.poll(() => navigationUrls(probe)).toContain(target)
    const attempts = await attemptsAt(probe, target)
    expect(attempts.some((attempt) => attempt.prevented)).toBe(true)
    expect(popup.url()).toBe(before)
  })

  test('a redirect from the app origin to another origin is cancelled', async ({ app, probe }) => {
    const { page, close } = await openAppWindow(app, false)
    try {
      await resetProbe(probe)
      const home = page.url()
      const elsewhere = 'https://example.com/after-the-redirect'
      // Answers one URL of the app with a redirect, the way a compromised server would. The
      // listener replaces any other `onBeforeRequest` one, so it is removed again below.
      await app.evaluate(({ session }, target) => {
        session.defaultSession.webRequest.onBeforeRequest(
          { urls: ['app://keyrec/redirect-me*'] },
          (_details, callback) => {
            callback({ redirectURL: target })
          },
        )
      }, elsewhere)

      await page.evaluate(() => {
        setTimeout(() => {
          window.location.href = 'app://keyrec/redirect-me'
        }, 0)
      })

      await expect.poll(() => navigationUrls(probe)).toContain(elsewhere)
      const redirects = await attemptsAt(probe, elsewhere)
      expect(redirects.map((redirect) => redirect.event)).toEqual(['will-redirect'])
      expect(redirects.some((redirect) => redirect.prevented)).toBe(true)
      // The first hop, inside the app origin, was allowed. The page is where it was.
      expect((await attemptsAt(probe, 'app://keyrec/redirect-me')).some((a) => a.prevented)).toBe(
        false,
      )
      expect(page.url()).toBe(home)
    } finally {
      await app.evaluate(({ session }) => {
        session.defaultSession.webRequest.onBeforeRequest(null)
      })
      await close()
    }
  })

  test('the app origin stays reachable, in a window that no one guarded by hand', async ({
    app,
    probe,
  }) => {
    const { page, close } = await openAppWindow(app, false)
    try {
      await resetProbe(probe)

      // Inside the app origin: allowed, and the page really moves.
      const inside = 'app://keyrec/index.html?second'
      await page.evaluate((url) => {
        setTimeout(() => {
          window.location.href = url
        }, 0)
      }, inside)
      // A predicate, not the string: a string is a glob, and `?` in it would be a wildcard.
      await page.waitForURL((url) => url.href === inside)

      // Out of it: cancelled, and the page stays where it was.
      const outside = 'https://example.com/from-the-app-window'
      await leaveFrom(page, 'location.href', outside)
      await expect.poll(() => navigationUrls(probe)).toContain(outside)
      expect(page.url()).toBe(inside)

      const allowed = await attemptsAt(probe, inside)
      expect(allowed.length).toBeGreaterThan(0)
      expect(allowed.some((attempt) => attempt.prevented)).toBe(false)
      expect((await attemptsAt(probe, outside)).some((attempt) => attempt.prevented)).toBe(true)
    } finally {
      await close()
    }
  })
})

test.describe('SEC-13 new windows', () => {
  test('window.open and target=_blank never create a window', async ({ app, popup }) => {
    const before = await countWindows(app)

    const refused = await popup.evaluate(() => {
      const results: boolean[] = []
      for (const url of ['https://example.com/', 'http://github.com/', 'file:///etc/passwd']) {
        results.push(window.open(url) === null)
        results.push(window.open(url, 'named-window', 'popup,width=300,height=200') === null)
      }
      const link = document.createElement('a')
      link.href = 'https://example.com/blank'
      link.target = '_blank'
      document.body.append(link)
      link.click()
      return results
    })

    expect(refused).toEqual([true, true, true, true, true, true])
    expect(await countWindows(app)).toEqual(before)
  })
})

test.describe('SEC-14 openExternal', () => {
  test('only a vetted https link reaches the system browser', async ({ app, popup, probe }) => {
    const before = await countWindows(app)
    const vetted = 'https://github.com/owner/keyrec/releases'

    // Every refused URL comes first and the vetted one last. The handler's deferred calls run in
    // order, so once the vetted URL is recorded, anything refused before it would be there too.
    await popup.evaluate((good) => {
      const refused = [
        'http://github.com/',
        'https://github.com.evil.example/',
        'https://user:secret@github.com/',
        'https://github.com:8443/',
        'https://example.com/',
        'file:///etc/passwd',
        // A scheme that no OS has a handler for, so that nothing can launch even if the guard fails.
        'x-keyrec-test:open',
      ]
      for (const url of refused) window.open(url)
      window.open(good)
    }, vetted)

    await expect.poll(() => probe.evaluate((record) => record.opened)).toEqual([vetted])
    expect(await countWindows(app)).toEqual(before)
  })
})

test.describe('SEC-11 <webview>', () => {
  test('the tag does nothing in a window of the app', async ({ app, popup }) => {
    const attach = await popup.evaluate(() => {
      const webview = document.createElement('webview')
      webview.setAttribute('src', 'https://example.com/')
      document.body.append(webview)
      return typeof Reflect.get(webview, 'getWebContentsId')
    })

    expect(attach).toBe('undefined')
    expect(
      await app.evaluate(
        ({ webContents }) =>
          webContents.getAllWebContents().filter((contents) => contents.getType() === 'webview')
            .length,
      ),
    ).toBe(0)
  })

  test('a window configured with webviewTag still never gets a guest', async ({ app, probe }) => {
    const { page, close } = await openAppWindow(app, true)
    try {
      await resetProbe(probe)

      const attach = await page.evaluate(() => {
        const webview = document.createElement('webview')
        webview.setAttribute('src', 'https://example.com/')
        document.body.append(webview)
        return typeof Reflect.get(webview, 'getWebContentsId')
      })

      // The tag is live in this window, so the guard is what stops it.
      expect(attach).toBe('function')
      await expect.poll(() => probe.evaluate((record) => record.webviews.length)).toBe(1)
      const webviews = await probe.evaluate((record) => record.webviews)
      expect(webviews[0]).toMatchObject({ src: 'https://example.com/', prevented: true })
      expect(
        await app.evaluate(
          ({ webContents }) =>
            webContents.getAllWebContents().filter((contents) => contents.getType() === 'webview')
              .length,
        ),
      ).toBe(0)
    } finally {
      await close()
    }
  })
})
