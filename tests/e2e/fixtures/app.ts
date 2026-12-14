import {
  expect,
  test as base,
  type ElectronApplication,
  type Page,
  type TestInfo,
} from '@playwright/test'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { AppSession, Run, findPopup, type TestConfig } from './launch'
import { runPrefix } from './processes'
import { createFaults, type Faults } from './faults'
import { createOsPermissions, type OsPermissions } from './permissions'
import { createSeams, type Seams } from './seams'
import { startFixtureServer, type FixtureServer } from './server'
import { createStubs, type Stubs } from './stubs'

// The Playwright fixtures of the E2E suites (TEST-03, docs/plan/05-test-strategy.md section 5.3).
// A spec imports `test` and `expect` from here and gets a fresh app per test:
//
//   import { expect, test } from './fixtures/app'
//
//   test.use({ testConfig: { permissions: { screen: 'denied' } } })     // what the seams are to do
//
//   test('...', async ({ app, popup, seams, stubs, osPermissions, faults, machine, relaunch }) => {})
//
//   userDataDir   a profile of this test's own, in the OS temp folder. A test that fails keeps a copy
//                 (without the Chromium caches) in its output folder, with the logs, the settings
//                 file and the library database.
//   settingsFile  an option: the settings file (`<userData>/config.json`, without its schemaVersion)
//                 that the first launch reads. None by default: the settings of a new installation.
//   testConfig    an option: what the test seams do (src/main/testing/config.ts). Every seam is on
//                 with its defaults unless the config says `false`. Replaced as a whole by
//                 `test.use`, not merged with the one of an outer `describe`.
//   app           the Electron app, started on that profile with the seams in place and with the fake
//                 microphone and camera (media.ts). It quits when the test ends.
//   popup         the page of the pop-up window, once its Vue app has mounted.
//   relaunch      quits the app (or finds it dead) and starts another on the same profile:
//                 `const { app, popup } = await relaunch()`. For persistence and crash recovery.
//   machine       the state of the recording machine, as the pop-up shows it on <body data-state>.
//   seams         every test seam of the main process, typed (seams.ts); `stubs`, `osPermissions` and
//                 `faults` are layers over three of them with names that read as a scenario.
//   modelServer   an HTTP server on this machine (server.ts), where the downloads of a model go: the
//                 config of every launch has it as `network.modelBaseUrl` unless the test names one,
//                 so Hugging Face hosts are answered from `modelServer.serve(path, { body })`.
//
// Built-in options of Playwright Test that the app follows: `locale` (default en-US; the
// UI language of a test does not depend on the OS of the machine, where it can), `colorScheme`
// (light), `reducedMotion` (reduce: 05 section 5.4), `timezoneId` and `trace`.
//
// The `packaged` project (an installed build, KEYREC_E2E_EXECUTABLE) uses the same fixtures with no
// seams: `app`, `userDataDir`, `popup` and `relaunch` work, and what needs a seam fails with a
// sentence that says so.
//
// Specs that launch once for the whole file, because nothing in them changes anything that outlives
// a test (the security specs), use `sharedAppTest` below.

export type { Faults, OsPermissions, Seams, Stubs, TestConfig }
export { expect }

export interface Machine {
  /** The state of the recording machine, as the pop-up says it. Fails while the pop-up says none. */
  state(): Promise<string>
  /** Waits until the machine is in `state`. */
  waitFor(state: string, options?: { timeout?: number }): Promise<void>
}

export type Relaunch = (overrides?: {
  /** The seams config for this launch and the ones after it. The default is the one of the last. */
  testConfig?: TestConfig
}) => Promise<{ app: ElectronApplication; popup: Page }>

interface TestFixtures {
  /** A temp folder of this test's own: the profile, and the test config files. */
  workDir: string
  userDataDir: string
  /** The launches of this test. The fixtures below are views of it. */
  session: AppSession
  app: ElectronApplication
  popup: Page
  relaunch: Relaunch
  machine: Machine
  seams: Seams
  stubs: Stubs
  osPermissions: OsPermissions
  faults: Faults
  modelServer: FixtureServer
}

interface TestOptions {
  testConfig: TestConfig
  /** The settings file the first launch reads (version 1, `schemaVersion` added), or none. */
  settingsFile: Record<string, unknown> | undefined
}

/** What a failed test does not need in its copy of the profile: Chromium's caches. */
const BULKY =
  /^(?:Cache|Code Cache|GPUCache|GrShaderCache|ShaderCache|GraphiteDawnCache|DawnGraphiteCache|DawnWebGPUCache|DawnCache|blob_storage|Shared Dictionary|component_crx_cache)$/u

function failed(testInfo: TestInfo): boolean {
  return testInfo.status !== testInfo.expectedStatus
}

/** Cleaning up must not fail a test. Windows can hold a file a moment after the app exits. */
function removeFolder(dir: string): Promise<void> {
  return rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
    () => undefined,
  )
}

/** The state of the recording machine is on <body data-state="..."> (05 section 5.4). */
export function createMachine(popup: () => Promise<Page>): Machine {
  const state = async (): Promise<string> => {
    const value = await (await popup()).locator('body').getAttribute('data-state')
    if (value === null) {
      throw new Error(
        '<body> has no data-state attribute. The view host of the pop-up (UI-02) sets it to the state of the recording machine.',
      )
    }
    return value
  }
  return {
    state,
    waitFor: async (target, options = {}) => {
      await expect
        .poll(state, {
          message: `waiting for the recording machine to be "${target}"`,
          ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
        })
        .toBe(target)
    },
  }
}

/** The config of a launch: the one of the test, with the model downloads pointed at `url`. */
function withModelServer(url: string): (config: TestConfig) => TestConfig {
  return (config) => {
    if (config.network === false || config.network?.modelBaseUrl !== undefined) return config
    return { ...config, network: { ...config.network, modelBaseUrl: url } }
  }
}

export const test = base.extend<TestFixtures & TestOptions>({
  testConfig: [{}, { option: true }],
  settingsFile: [undefined, { option: true }],

  // Playwright wants a destructuring pattern as the first parameter, even an empty one.
  // eslint-disable-next-line no-empty-pattern
  workDir: async ({}, use, testInfo) => {
    // The OS temp folder, not the output folder of the test: Playwright empties that one at the start
    // of every run, which would pull the profile out from under a test of another run in the same
    // checkout. The app has quit before this fixture tears down, because `session` depends on it.
    const dir = await mkdtemp(join(tmpdir(), runPrefix()))
    try {
      await use(dir)
    } finally {
      if (failed(testInfo)) {
        await cp(dir, testInfo.outputPath('run'), {
          recursive: true,
          filter: (source) => !BULKY.test(basename(source)),
        }).catch(() => undefined)
      }
      await removeFolder(dir)
    }
  },

  userDataDir: async ({ workDir, settingsFile }, use) => {
    const dir = join(workDir, 'user-data')
    await mkdir(dir)
    if (settingsFile !== undefined) {
      await writeFile(
        join(dir, 'config.json'),
        JSON.stringify({ schemaVersion: 1, ...settingsFile }, null, 2),
      )
    }
    await use(dir)
  },

  // Playwright wants a destructuring pattern as the first parameter, even an empty one.
  // eslint-disable-next-line no-empty-pattern
  modelServer: async ({}, use) => {
    const server = await startFixtureServer()
    try {
      await use(server)
    } finally {
      await server.close()
    }
  },

  session: [
    async (
      {
        workDir,
        userDataDir,
        testConfig,
        modelServer,
        locale,
        colorScheme,
        reducedMotion,
        timezoneId,
        trace,
      },
      use,
      testInfo,
    ) => {
      const session = new AppSession({
        testInfo,
        userDataDir,
        workDir,
        testConfig,
        withDefaults: withModelServer(modelServer.url),
        locale: locale ?? 'en-US',
        colorScheme: colorScheme ?? 'light',
        reducedMotion: reducedMotion ?? 'reduce',
        timezoneId,
        executablePath:
          testInfo.project.name === 'packaged' ? process.env.KEYREC_E2E_EXECUTABLE : undefined,
        trace,
      })
      try {
        await use(session)
      } finally {
        await session.dispose()
      }
    },
    // Starting and stopping Electron takes seconds, and sometimes tens of seconds on a loaded
    // Windows machine: the app's own quit sequence is over within half a second, then the
    // processes take their time to exit. The fixture gets a budget of its own, so that this never
    // eats into the test's.
    { timeout: 120_000 },
  ],

  app: [
    async ({ session }, use) => {
      await use((await session.running()).app)
    },
    { timeout: 120_000 },
  ],

  popup: async ({ app }, use) => {
    await use(await findPopup(app))
  },

  relaunch: async ({ session }, use) => {
    await use(async (overrides) => {
      const run = await session.relaunch(overrides)
      return { app: run.app, popup: await run.popup() }
    })
  },

  machine: async ({ session }, use) => {
    await use(createMachine(async () => (await session.running()).popup()))
  },

  seams: async ({ session }, use) => {
    await use(createSeams(async () => (await session.running()).app))
  },

  stubs: async ({ seams }, use) => {
    await use(createStubs(seams))
  },

  osPermissions: async ({ seams }, use) => {
    await use(createOsPermissions(seams))
  },

  faults: async ({ seams }, use) => {
    await use(createFaults(seams))
  },
})

// ---------------------------------------------------------------------------------------------
// One launch for the whole file
// ---------------------------------------------------------------------------------------------

interface SharedFixtures {
  sharedRun: Run
  /** The app of the file: one launch, a profile of its own, no test seams, as a user's copy runs. */
  app: ElectronApplication
  /** Everything the main process has written since the launch. */
  mainOutput: () => string
}

/**
 * For a file whose tests change nothing that outlives them (the security specs, ARCH-08 and ARCH-09):
 * one launch per worker instead of one per test. The app has no test seams, so it is the app as built,
 * and it stays alive when a test closes its last window. Worker fixtures cannot read the test-scoped
 * options, so the language, the color scheme and the motion are the defaults of `test`.
 */
export const sharedAppTest = base.extend<object, SharedFixtures>({
  sharedRun: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const workDir = await mkdtemp(join(tmpdir(), runPrefix('shared')))
      const userDataDir = join(workDir, 'user-data')
      await mkdir(userDataDir)
      const run = await Run.launch({
        index: 1,
        userDataDir,
        workDir,
        testConfig: undefined,
        locale: 'en-US',
        colorScheme: 'light',
        reducedMotion: 'reduce',
        timezoneId: undefined,
        executablePath: undefined,
        tracing: false,
      })
      try {
        await use(run)
      } finally {
        await run.close()
        await removeFolder(workDir)
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],

  app: [
    async ({ sharedRun }, use) => {
      await use(sharedRun.app)
    },
    { scope: 'worker' },
  ],

  mainOutput: [
    async ({ sharedRun }, use) => {
      await use(() => sharedRun.output())
    },
    { scope: 'worker' },
  ],
})
