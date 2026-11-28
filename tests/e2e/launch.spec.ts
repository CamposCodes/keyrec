import {
  _electron as electron,
  expect,
  test as base,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { buildRegistry, expectedApiKeys } from '../../src/shared/ipc/core'

// ARCH-11: the launch smoke test, and the first version of the Electron fixtures. TEST-03 grows
// them into tests/e2e/fixtures/*.ts under the same names (docs/plan/05-test-strategy.md 5.3).
//
// The spec launches the BUILT app: package.json "main" points at out/main/index.js, which
// `npm run build:test` (or `npm run build`) writes. `npm run e2e` builds first, then runs this.
// Nothing here talks to the dev server.

const appDir = resolve(__dirname, '..', '..')

// `window.keyrec` as a key tree: every property path under it, mapped to its `typeof`. The bridge
// that ARCH-12 generates must have exactly the tree of the IPC contract, and the second test
// compares the two, with the expected tree derived from src/shared/ipc/*.ts. Until ARCH-12 lands,
// the preload is the ARCH-02 stub (src/preload/index.ts), which exposes the platform string and
// nothing else. The test recognises exactly that tree, checks it and says so in the report. Any
// other tree is held to the contract, so nobody has to edit this file when the stub goes away.
const STUB_KEY_TREE: Readonly<Record<string, string>> = { platform: 'string' }

// Names that a sandboxed renderer must not see on `window`. The preload exposes `keyrec` and
// nothing else, so any of these means Node or Electron leaked into the page.
const FORBIDDEN_GLOBALS = [
  'require',
  'module',
  'exports',
  'process',
  'Buffer',
  'global',
  'electron',
  'ipcRenderer',
]

interface Fixtures {
  /** A fresh profile per test. A test that fails keeps a copy in its output folder. */
  userDataDir: string
  /** The launched app. It quits when the test ends. */
  app: ElectronApplication
  /** The first window the app opens, once its Vue app has mounted. */
  popup: Page
}

const test = base.extend<Fixtures>({
  // Playwright wants a destructuring pattern as the first parameter, even an empty one.
  // eslint-disable-next-line no-empty-pattern
  userDataDir: async ({}, use, testInfo) => {
    // The profile lives in the OS temp folder, not in the test's output folder: Playwright empties
    // the output folder at the start of every run, which would pull the profile out from under a
    // test of another run in the same checkout. The app has quit before this fixture tears down,
    // because `app` depends on it.
    const dir = await mkdtemp(join(tmpdir(), 'keyrec-e2e-'))
    try {
      await use(dir)
    } finally {
      if (testInfo.status !== testInfo.expectedStatus) {
        await cp(dir, testInfo.outputPath('user-data'), { recursive: true }).catch(() => undefined)
      }
      // Cleaning up must not fail a test. Windows can hold a file a moment after the app exits.
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
        () => undefined,
      )
    }
  },

  app: [
    async ({ userDataDir }, use, testInfo) => {
      assertBuilt()
      const app = await electron.launch({
        // The app directory, so that Electron reads package.json the way `electron .` does. The
        // user-data switch isolates electron-store, SQLite, logs and the single-instance lock from
        // every other run and from the developer's own profile.
        args: [appDir, `--user-data-dir=${userDataDir}`],
        cwd: appDir,
        env: launchEnv(),
        // See playwright.config.ts: false keeps Playwright's `--no-sandbox` on Linux.
        chromiumSandbox: process.env.KEYREC_E2E_SANDBOX === '1',
      })
      const mainOutput = collectOutput(app)
      try {
        await use(app)
      } finally {
        if (testInfo.status !== testInfo.expectedStatus) {
          await testInfo.attach('main-process.log', {
            body: mainOutput(),
            contentType: 'text/plain',
          })
        }
        // Does nothing when the test has already quit the app.
        await app.close()
      }
    },
    // Starting and stopping Electron takes seconds, and sometimes tens of seconds on a loaded
    // Windows machine: the app's own quit sequence is over within half a second, then the
    // processes take their time to exit. The fixture gets a budget of its own, so that this never
    // eats into the test's.
    { timeout: 120_000 },
  ],

  popup: async ({ app }, use) => {
    // `firstWindow()` resolves once the window has opened and loaded its page. Waiting for the
    // app's own markup too starts every test from a mounted Vue app, with the preload run.
    const page = await app.firstWindow()
    await page.locator('#app > *').first().waitFor({ state: 'attached' })
    await use(page)
  },
})

// Electron does not exit when the main script is missing. The launch then fails only at its 30 s
// timeout, with a log that does not say why. Fail early with the fix instead.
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

// Our environment minus ELECTRON_RUN_AS_NODE. Some terminals and IDEs set it, and it turns the
// Electron binary into plain Node, so the app would never start.
function launchEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name.toUpperCase() !== 'ELECTRON_RUN_AS_NODE') env[name] = value
  }
  // Chromium and Electron log to stderr, where collectOutput picks it up.
  env.ELECTRON_ENABLE_LOGGING = '1'
  return env
}

// Everything the main process writes to stdout and stderr, kept for the failure attachment.
function collectOutput(app: ElectronApplication): () => string {
  const chunks: string[] = []
  const child = app.process()
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (chunk: Buffer | string) => chunks.push(chunk.toString()))
  }
  return () => chunks.join('')
}

// Whether the main process has a window for `url` and shows it.
async function isWindowVisible(app: ElectronApplication, url: string): Promise<boolean> {
  return app.evaluate(({ BrowserWindow }, pageUrl) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === pageUrl)
    if (win === undefined) throw new Error(`No window shows ${pageUrl}`)
    return win.isVisible()
  }, url)
}

// The `sandboxed` flag of every renderer process, as the operating system sees it. Electron
// reports it on Windows and macOS only, so on Linux each entry is undefined.
async function rendererSandboxFlags(app: ElectronApplication): Promise<(boolean | undefined)[]> {
  return app.evaluate(({ app: electronApp }) =>
    electronApp
      .getAppMetrics()
      .filter((metric) => metric.type === 'Tab')
      .map((metric) => metric.sandboxed),
  )
}

const loadFromHere = createRequire(__filename)

// The key tree that the IPC contracts give `window.keyrec`: a function for every invoke method and
// every `on<Name>` listener, found by `expectedApiKeys`, the helper the generated preload and the
// contract suite use as well. src/shared/ipc/index.ts collects the contracts with
// `import.meta.glob`, which only Vite has, so this loads the same files by hand, with the same
// exclusions: index, core, tests and declaration files.
function contractKeyTree(): Record<string, string> {
  const dir = join(appDir, 'src', 'shared', 'ipc')
  const contracts: Record<string, unknown> = {}
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.ts') || /^(?:index|core)\.ts$|\.(?:test|spec|d)\.ts$/u.test(file)) continue
    contracts[`./${file}`] = (loadFromHere(join(dir, file)) as { contract?: unknown }).contract
  }
  const tree: Record<string, string> = {}
  for (const [namespace, keys] of Object.entries(expectedApiKeys(buildRegistry(contracts)))) {
    for (const key of keys) tree[`${namespace}.${key}`] = 'function'
  }
  return tree
}

// Maps every property path under `window.keyrec` to its `typeof`, for example
// { 'settings.get': 'function' }. A missing bridge gives { '': 'undefined' }.
async function readKeyTree(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const tree: Record<string, string> = {}
    const visit = (value: unknown, path: string, depth: number): void => {
      if (typeof value !== 'object' || value === null || depth > 8) {
        tree[path] = typeof value
        return
      }
      for (const key of Object.getOwnPropertyNames(value)) {
        visit(Reflect.get(value, key), path === '' ? key : `${path}.${key}`, depth + 1)
      }
    }
    visit(Reflect.get(window, 'keyrec'), '', 0)
    return tree
  })
}

test('launches the built app and opens the window', async ({ app, popup }) => {
  // The last step waits for the app's processes to exit, which can take a while (see the app
  // fixture). The default time limit would then be tight.
  test.slow()
  // Taken now: Playwright's `app.process()` throws once the app has closed.
  const child = app.process()

  await test.step('the Vue app mounts', async () => {
    await expect(popup.locator('#app > *').first()).toBeAttached()
    // Served by the app:// protocol (ARCH-08), which gives the page its CSP and an origin that the
    // IPC router accepts. A page on file:// would have every IPC call rejected.
    await expect(popup).toHaveURL(/^app:\/\/keyrec\//)
    // The theme plugin (src/renderer/plugins/theme.ts) runs before the mount, so the body carries
    // the theme that the later tests read (docs/plan/05 section 5.4).
    await expect(popup.locator('body')).toHaveAttribute('data-theme', /^(?:light|dark)$/)
  })

  await test.step('the window is visible and its renderer is sandboxed', async () => {
    // The window shows itself on `ready-to-show`, a moment after the page has loaded. The pop-up
    // window (UI-05) will replace this one. If it starts hidden, update this step.
    await expect.poll(() => isWindowVisible(app, popup.url())).toBe(true)

    const sandboxed = await rendererSandboxFlags(app)
    expect(sandboxed.length).toBeGreaterThan(0)
    // The flag is Electron's own report of the OS-level sandbox, which `webPreferences.sandbox`
    // and `app.enableSandbox()` turn on. It is not reported on Linux.
    if (process.platform !== 'linux') expect(sandboxed).toEqual(sandboxed.map(() => true))
  })

  await test.step('the renderer starts without errors', async () => {
    expect(await popup.pageErrors()).toEqual([])
    const consoleErrors = (await popup.consoleMessages())
      .filter((message) => message.type() === 'error')
      .map((message) => message.text())
    expect(consoleErrors).toEqual([])
  })

  await test.step('the app quits cleanly', async () => {
    await app.close()
    expect(child.exitCode).toBe(0)
  })
})

test('exposes window.keyrec as the IPC contract defines it, and nothing else from Node or Electron', async ({
  popup,
}) => {
  expect(await popup.evaluate(() => typeof Reflect.get(window, 'keyrec'))).toBe('object')
  const keyTree = await readKeyTree(popup)

  if (isDeepStrictEqual(keyTree, STUB_KEY_TREE)) {
    test.info().annotations.push({
      type: 'pending',
      description:
        'window.keyrec is still the ARCH-02 stub, so it is not compared with the IPC contract yet. ' +
        'Replacing the stub (ARCH-12) turns that comparison on.',
    })
    // The one value the stub carries. It comes from the preload's own `process`.
    expect(
      await popup.evaluate((): unknown => Reflect.get(Reflect.get(window, 'keyrec'), 'platform')),
    ).toBe(process.platform)
  } else {
    expect(keyTree).toEqual(contractKeyTree())
  }

  const leaked = await popup.evaluate(
    (names) => names.filter((name) => name in window),
    FORBIDDEN_GLOBALS,
  )
  expect(leaked).toEqual([])
})
