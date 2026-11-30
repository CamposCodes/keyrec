import type { ElectronApplication, Page } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { buildRegistry, expectedApiKeys } from '../../src/shared/ipc/core'
import { expect, test } from './fixtures/app'
import { repoRoot } from './fixtures/build'

// ARCH-11: the launch smoke test. TEST-03 moved the Electron fixtures it started with (`userDataDir`,
// `app`, `popup`) to tests/e2e/fixtures, where every spec gets them (docs/plan/05-test-strategy.md 5.3).
//
// The spec launches the BUILT app: package.json "main" points at out/main/index.js, which
// `npm run build:test` writes. `npm run e2e` builds first, then runs this. Nothing here talks to the
// dev server. The build has to be a test build, and the fixtures say so if it is not.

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
  const dir = join(repoRoot, 'src', 'shared', 'ipc')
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

// `window.keyrec` as a key tree: every property path under it, mapped to its `typeof`, for example
// { 'settings.get': 'function' }. A missing bridge gives { '': 'undefined' }. The bridge that
// ARCH-12 generates has exactly the tree of the IPC contract, and the second test compares the two.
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
  expect(await readKeyTree(popup)).toEqual(contractKeyTree())

  const leaked = await popup.evaluate(
    (names) => names.filter((name) => name in window),
    FORBIDDEN_GLOBALS,
  )
  expect(leaked).toEqual([])
})
