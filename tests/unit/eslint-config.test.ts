import { resolve } from 'node:path'
import { ESLint, Linter } from 'eslint'
import { describe, expect, it } from 'vitest'

// The two doors that eslint.config.js closes (docs/plan/CHANGE-REQUESTS.md, "From ARCH-07" and
// "From ARCH-13"): a window is only ever built by createWindow() in src/main/windows/factory.ts, and a
// utility process and its MessageChannelMain only by the spawner in src/main/utility/. Test code and
// the test seams (src/main/testing) are outside both rules.
//
// Two things are checked. Which restrictions apply to a file is asked of ESLint itself
// (calculateConfigForFile reads the config and parses nothing), and what a restriction catches is
// checked by linting small snippets with those same selectors. The real run over the whole tree is
// `npm run lint`, which passes only while nothing breaks a rule.

const root = resolve(import.meta.dirname, '../..')
const eslint = new ESLint({ cwd: root })

interface Restriction {
  readonly selector: string
  readonly message: string
}

function isRestriction(value: unknown): value is Restriction {
  return (
    typeof value === 'object' &&
    value !== null &&
    'selector' in value &&
    typeof value.selector === 'string' &&
    'message' in value &&
    typeof value.message === 'string'
  )
}

/** The no-restricted-syntax entries that apply to `file`, which need not exist. */
async function restrictionsFor(file: string): Promise<Restriction[]> {
  const config = (await eslint.calculateConfigForFile(resolve(root, file))) as
    { rules?: Record<string, unknown> } | undefined
  const entry = config?.rules?.['no-restricted-syntax']
  // [severity, ...options]. A file with no entry at all is one that the rule leaves alone.
  return Array.isArray(entry) ? (entry as unknown[]).slice(1).filter(isRestriction) : []
}

const WINDOWS = /BrowserWindow/
const UTILITY = /utilityProcess/
const CHANNEL = /MessageChannelMain/

/** What the restrictions of `file` are about: `windows`, `fork` and `channel`. */
async function topicsFor(file: string): Promise<string[]> {
  const restrictions = await restrictionsFor(file)
  const topics: string[] = []
  for (const [topic, pattern] of [
    ['windows', WINDOWS],
    ['fork', UTILITY],
    ['channel', CHANNEL],
  ] as const) {
    if (restrictions.some((restriction) => pattern.test(restriction.selector))) topics.push(topic)
  }
  return topics
}

// The first test of each block pays for cold work that the default 5 s does not cover once the
// whole suite runs (dozens of forks on Windows, with the virus scanner reading every file a fork
// opens): ESLint loads eslint.config.js and its plugins, and works out each file's configuration.
// It is quick once warm, so the blocks get the integration project's 30 s instead of the default.
const COLD_START = { timeout: 30_000 }

describe('which files may build windows, fork utility processes and make ports', COLD_START, () => {
  it.each([
    'src/main/index.ts',
    'src/main/modules/popup.ts',
    'src/main/capture/capture-window.ts',
    'src/main/ipc/router.ts',
    'src/preload/index.ts',
    'src/shared/ipc/core.ts',
    'src/renderer/App.vue',
    'src/utility/runtime.ts',
    'scripts/verify-package.ts',
  ])('keeps all three away from %s', async (file) => {
    expect(await topicsFor(file)).toEqual(['windows', 'fork', 'channel'])
  })

  it('lets the window factory build windows, and nothing else there', async () => {
    expect(await topicsFor('src/main/windows/factory.ts')).toEqual(['fork', 'channel'])
  })

  it.each(['src/main/utility/spawn.ts', 'src/main/utility/log-forwarding.ts'])(
    'lets the spawner fork utility processes and make ports in %s, and nothing else there',
    async (file) => {
      expect(await topicsFor(file)).toEqual(['windows'])
    },
  )

  it.each([
    'src/main/windows/factory.test.ts',
    'src/main/utility/spawn.test.ts',
    'src/main/utility/fakeHost.testkit.ts',
    'src/main/testing/install.ts',
    'src/main/testing/seams/shell.ts',
    'tests/e2e/security/navigation.spec.ts',
    'tests/integration/utility/harness/main.ts',
    'tests/unit/testing/log.test.ts',
  ])('leaves test code alone: %s', async (file) => {
    expect(await restrictionsFor(file)).toEqual([])
  })

  it('ignores the private coverage folders of a test run', async () => {
    expect(await eslint.isPathIgnored(resolve(root, 'coverage/lcov-report/index.js'))).toBe(true)
    expect(await eslint.isPathIgnored(resolve(root, 'coverage-INTEG/lcov-report/index.js'))).toBe(
      true,
    )
    expect(await eslint.isPathIgnored(resolve(root, 'src/main/index.ts'))).toBe(false)
  })
})

describe('what the restrictions catch', COLD_START, () => {
  const linter = new Linter()

  async function reports(code: string): Promise<string[]> {
    const restrictions = await restrictionsFor('src/main/index.ts')
    const messages = linter.verify(
      code,
      [
        {
          files: ['**/*.js'],
          languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
          rules: { 'no-restricted-syntax': ['error', ...restrictions] },
        },
      ],
      'probe.js',
    )
    return messages.map((message) => message.message)
  }

  it.each([
    'new BrowserWindow({})',
    'new BaseWindow()',
    'new WebContentsView({})',
    'new BrowserView()',
    'new electron.BrowserWindow({ show: false })',
  ])('stops %s', async (code) => {
    const found = await reports(code)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('createWindow()')
  })

  it.each([
    'utilityProcess.fork(path)',
    'electron.utilityProcess.fork(path, [], { serviceName: "x" })',
  ])('stops %s', async (code) => {
    const found = await reports(code)
    expect(found).toHaveLength(1)
    expect(found[0]).toContain('utilityProcess.fork')
  })

  it.each(['new MessageChannelMain()', 'new electron.MessageChannelMain()'])(
    'stops %s',
    async (code) => {
      const found = await reports(code)
      expect(found).toHaveLength(1)
      expect(found[0]).toContain('MessageChannelMain')
    },
  )

  it.each([
    'new BrowserWindowLike()',
    'new Map()',
    'class BrowserWindowHelper {}',
    'makeBrowserWindow()',
    'window.BrowserWindow',
    'cluster.fork()',
    'child.fork(path)',
    'utilityProcess.kill()',
    'new MessageChannel()',
    'new MessagePortMain()',
  ])('lets %s through', async (code) => {
    expect(await reports(code)).toEqual([])
  })
})
