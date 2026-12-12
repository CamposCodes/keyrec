import {
  _electron as electron,
  expect,
  type ElectronApplication,
  type Page,
  type TestInfo,
} from '@playwright/test'
import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TestConfig } from '../../../src/main/testing/config'
import type { TestEvent } from '../../../src/main/testing/log'
import { TEST_CONFIG_VARIABLE, appDir, assertBuilt, launchEnv, localeEnv } from './build'
import { killTree, track, within } from './processes'
import { callBridge } from './seams'
import { keepsTrace, traceMode, tracesAttempt, type TraceOption } from './trace'

// Starting and stopping the app under test (TEST-03, docs/plan/05-test-strategy.md section 5.3).
// `Run` is one launch of Electron; `AppSession` is what one test owns: the launches it made (a
// `relaunch` makes another one on the same profile) and what to keep of them when the test fails.
// app.ts turns them into fixtures: `test` starts an app for each test, and `sharedAppTest`, for the
// files whose tests change nothing that outlives them (the security specs), one for the whole file.
//
// What a launch does, in this order:
//  1. checks that there is a build to start (build.ts), and writes the test config to a JSON file;
//  2. `electron.launch` with the app folder, `--user-data-dir`, `--lang` and the environment of
//     `launchEnv`. The profile is the isolation of the run: electron-store, SQLite, the logs and the
//     single-instance lock of one test cannot touch those of another test or of the developer;
//  3. waits until the seams are installed (`globalThis.__keyrecTest`), which happens in the `ready`
//     phase of src/main/modules/testing.ts, after the launch returns and before any other module;
//  4. makes the app outlive its last window, and every window prefer reduced motion.

export type { TestConfig }

export type ColorScheme = 'light' | 'dark' | 'no-preference'
export type ReducedMotion = 'reduce' | 'no-preference'

/** How long `electron.launch` may take. Starting Electron on a loaded Windows machine is slow. */
const LAUNCH_TIMEOUT_MS = 60_000
/** How long the app may take to put its test seams in place after it has started. */
const SEAMS_TIMEOUT_MS = 30_000
/** How long a quit may take before the process is killed. Its own sequence is over in half a second. */
const QUIT_TIMEOUT_MS = 60_000
/** How long saving or dropping the DOM trace may take when the app is being closed. */
const TRACE_STOP_TIMEOUT_MS = 20_000
/** How long reading the record of the seams may take when the app is being closed. */
const EVENTS_TIMEOUT_MS = 10_000
/** How long to wait for the pop-up window to open and mount. */
const POPUP_TIMEOUT_MS = 30_000

/** The pop-up page: the app's own origin (src/main/security/protocol.ts) and its index. */
const POPUP_URL = /^app:\/\/keyrec\/(?:index\.html)?(?:[?#].*)?$/u

export interface RunOptions {
  /** 1 for the first launch of a test, 2 for the first relaunch. Names the files of the launch. */
  readonly index: number
  /** The profile of the run. Created by the caller. */
  readonly userDataDir: string
  /** A folder of the caller's for the files of this launch (the test config). */
  readonly workDir: string
  /** What the seams are to do. `undefined` starts the app without seams, as a user's copy runs. */
  readonly testConfig: TestConfig | undefined
  /** `en-US`, `pt-BR`: the language of Chromium and, on Linux, of the app (see localeEnv). */
  readonly locale: string
  readonly colorScheme: ColorScheme
  readonly reducedMotion: ReducedMotion
  readonly timezoneId: string | undefined
  /** An installed build to start instead of the app of this checkout: the `packaged` project. */
  readonly executablePath: string | undefined
  /** Record a trace with DOM snapshots and screenshots (the one that Playwright Test does not make). */
  readonly tracing: boolean
}

function tail(text: string, bytes = 4_000): string {
  return text.length > bytes ? `...${text.slice(-bytes)}` : text
}

/** One launch of the app. */
export class Run {
  private tracingOn = false

  private constructor(
    readonly index: number,
    readonly app: ElectronApplication,
    /** Taken at the start: `app.process()` throws once the app has closed. */
    readonly child: ChildProcess,
    private readonly chunks: string[],
    /** Whether this launch has the test seams. */
    readonly seams: boolean,
  ) {}

  static async launch(options: RunOptions): Promise<Run> {
    const { executablePath } = options
    const packaged = executablePath !== undefined
    // An installed build is the production build: no seams, whatever the test asked for.
    const seams = options.testConfig !== undefined && !packaged
    if (packaged) {
      if (!existsSync(executablePath)) {
        throw new Error(
          `KEYREC_E2E_EXECUTABLE points at ${executablePath}, which does not exist. Build the app first (npm run dist).`,
        )
      }
    } else {
      assertBuilt({ seams })
    }

    const env: Record<string, string> = localeEnv(options.locale)
    if (seams) {
      // Beside the profile, not in it: the app owns that folder, and a copy of it is what a failed
      // test keeps.
      const file = join(options.workDir, `test-config-${String(options.index)}.json`)
      // Main reads the OS language list for the `system` app language, which `--lang` does not set
      // on Windows and macOS: the seam gives it the locale of the test, unless the test names one.
      const config = { systemLanguages: [options.locale], ...options.testConfig }
      await writeFile(file, JSON.stringify(config, null, 2))
      env[TEST_CONFIG_VARIABLE] = file
    }

    const app = await electron.launch({
      // The app directory, so that Electron reads package.json the way `electron .` does. An
      // installed build knows its own app.
      args: [
        ...(packaged ? [] : [appDir]),
        `--user-data-dir=${options.userDataDir}`,
        `--lang=${options.locale}`,
      ],
      cwd: packaged ? options.workDir : appDir,
      env: launchEnv(env),
      ...(packaged ? { executablePath } : {}),
      // See playwright.config.ts: false keeps Playwright's `--no-sandbox` on Linux.
      chromiumSandbox: process.env.KEYREC_E2E_SANDBOX === '1',
      locale: options.locale,
      colorScheme: options.colorScheme,
      ...(options.timezoneId === undefined ? {} : { timezoneId: options.timezoneId }),
      timeout: LAUNCH_TIMEOUT_MS,
    })

    // Everything the main process writes to stdout and stderr, kept for the failure attachment.
    const chunks: string[] = []
    const child = app.process()
    track(child)
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on('data', (chunk: Buffer | string) => chunks.push(chunk.toString()))
    }
    const run = new Run(options.index, app, child, chunks, seams)

    // First of all, before the window exists: see `startTracing`.
    if (options.tracing) await run.startTracing()

    try {
      if (seams) await waitForSeams(app)
      // The app quits when its last window closes (Electron's default), and tests open and close
      // windows of their own. A listener is all it takes to keep it running (the documentation of
      // `window-all-closed`: with a listener the app decides). A hidden window of the harness's own
      // would do the same, but it would be one more window for a test that counts them (the bounds
      // of the pop-up, the overlays of the region picker), and a window that exists before the
      // window module starts can make that module think that its work is done. An installed build
      // runs as shipped.
      if (!packaged) await keepAppRunning(app)
      await preferReducedMotion(app, options.reducedMotion)
    } catch (error) {
      const output = run.output()
      await run.close().catch(() => undefined)
      throw new Error(
        `The app started but did not get ready: ${error instanceof Error ? error.message : String(error)}\nWhat the main process wrote:\n${tail(output)}`,
        { cause: error },
      )
    }
    return run
  }

  /** What the main process has written to stdout and stderr so far. */
  output(): string {
    return this.chunks.join('')
  }

  get alive(): boolean {
    return this.child.exitCode === null && this.child.signalCode === null
  }

  /** The pop-up window, once its page has mounted. */
  popup(): Promise<Page> {
    return findPopup(this.app)
  }

  /** What the seams did, or `undefined` when there are none or the app is gone. */
  async events(): Promise<TestEvent[] | undefined> {
    if (!this.seams || !this.alive) return undefined
    try {
      // A hung app must not hold up the teardown.
      return (await within(
        this.app.evaluate(callBridge, { seam: '', method: 'events', args: [] }),
        EVENTS_TIMEOUT_MS,
      )) as TestEvent[] | undefined
    } catch {
      return undefined
    }
  }

  /**
   * Playwright Test traces the steps of a test. For a window that the test did not open through its
   * own `context` that trace holds no page at all: no DOM snapshot, no screenshot. The trace of the
   * app's own context has both (verified on Playwright 1.65.1).
   *
   * It has to start before the window opens, so it is the first thing a launch does. The snapshots
   * come from a script that the trace registers to run in every new document; a document that is
   * already being loaded when the trace starts does not get it, and then the trace has screenshots
   * and steps but no DOM. That is not a rare race: with the trace started after the seams had been
   * awaited (the window opens a moment after them) the snapshots were missing in most runs.
   */
  private async startTracing(): Promise<void> {
    try {
      await this.app.context().tracing.start({ screenshots: true, snapshots: true })
      this.tracingOn = true
    } catch (error) {
      console.warn(`The DOM trace of the app could not start: ${String(error)}`)
    }
  }

  /**
   * Quits the app, waits for its process to end and kills it if it will not. Keeps the DOM trace at
   * `tracePath`, or drops it when there is no path. Does nothing for an app that has quit already.
   * Answers whether a trace was written.
   */
  async close(tracePath?: string): Promise<boolean> {
    let saved = false
    try {
      if (this.tracingOn && this.alive) {
        // A trace that cannot be written in time is dropped: the app may be hung.
        const stop =
          tracePath === undefined
            ? this.app.context().tracing.stop()
            : this.app.context().tracing.stop({ path: tracePath })
        const stopped = await within(
          stop.then(
            () => true,
            () => false,
          ),
          TRACE_STOP_TIMEOUT_MS,
        )
        saved = tracePath !== undefined && stopped === true
      }
    } catch {
      // The context is gone: the app has crashed or quit.
    }
    this.tracingOn = false
    await within(
      this.app.close().catch(() => undefined),
      QUIT_TIMEOUT_MS,
    )
    // The whole tree, in case the quit did not end it: Electron's helpers are processes of their own.
    killTree(this.child)
    return saved
  }
}

/** Waits for `globalThis.__keyrecTest`: the app installs it in its `ready` phase. */
async function waitForSeams(app: ElectronApplication): Promise<void> {
  await app.evaluate(async (_electron, timeoutMs) => {
    const started = Date.now()
    while (globalThis.__keyrecTest === undefined) {
      if (Date.now() - started > timeoutMs) {
        throw new Error(
          'the test seams did not start. Is this a test build ("npm run build:test"), and is KEYREC_TEST_CONFIG valid?',
        )
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 25))
    }
  }, SEAMS_TIMEOUT_MS)
}

async function keepAppRunning(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electronApp }) => {
    electronApp.on('window-all-closed', () => undefined)
  })
}

/** 05 section 5.4: reduced motion by default, so that a state is there when the page says so. */
async function preferReducedMotion(
  app: ElectronApplication,
  reducedMotion: ReducedMotion,
): Promise<void> {
  const apply = async (page: Page): Promise<void> => {
    try {
      await page.emulateMedia({ reducedMotion })
    } catch {
      // The window closed before it could be told.
    }
  }
  await Promise.all(app.windows().map(apply))
  app.on('window', (page) => {
    void apply(page)
  })
}

/**
 * The pop-up window: the one whose page is the app's index, not the first window there is (the
 * capture window and the overlays are windows too). Waits for the Vue app to mount, which is when the
 * preload has run and `window.keyrec` is there.
 */
export async function findPopup(
  app: ElectronApplication,
  timeout = POPUP_TIMEOUT_MS,
): Promise<Page> {
  const isPopup = (page: Page): boolean => POPUP_URL.test(page.url())
  await expect
    .poll(() => app.windows().some(isPopup), {
      timeout,
      message: 'the pop-up window (app://keyrec/index.html) did not open',
    })
    .toBe(true)
  const page = app.windows().find(isPopup)
  if (page === undefined) throw new Error('the pop-up window closed again before it could be used')
  await page.locator('#app > *').first().waitFor({ state: 'attached', timeout })
  return page
}

// ---------------------------------------------------------------------------------------------
// What one test owns
// ---------------------------------------------------------------------------------------------

export interface SessionOptions {
  readonly testInfo: TestInfo
  readonly userDataDir: string
  readonly workDir: string
  readonly testConfig: TestConfig | undefined
  /** Fills in what a launch needs and the test did not say (the model server). Applied to every launch. */
  readonly withDefaults?: (config: TestConfig) => TestConfig
  readonly locale: string
  readonly colorScheme: ColorScheme
  readonly reducedMotion: ReducedMotion
  readonly timezoneId: string | undefined
  readonly executablePath: string | undefined
  readonly trace: TraceOption
}

interface Finished {
  readonly run: Run
  readonly events: TestEvent[] | undefined
  /** Where the DOM trace of the run is, when it was written. */
  readonly tracePath: string | undefined
}

/**
 * The launches of one test. The first one starts when something asks for the app (`running`), and
 * `relaunch` quits it and starts another on the same profile, which is how persistence and crash
 * recovery are tested. Everything is closed when the test is over, and a failed test keeps the main
 * process log, the DOM trace and the record of the seams for each launch.
 */
export class AppSession {
  private pending: Promise<Run> | undefined
  private readonly finished: Finished[] = []
  private launches = 0
  private config: TestConfig | undefined

  constructor(private readonly options: SessionOptions) {
    this.config = options.testConfig
  }

  /** The app that runs now. The first call launches it. */
  running(): Promise<Run> {
    this.pending ??= this.launch()
    return this.pending
  }

  /**
   * Quits the running app (or finds it dead: a test may have killed it) and starts another one on the
   * same profile. `testConfig` replaces the config for this launch and the ones after it.
   */
  async relaunch(overrides: { testConfig?: TestConfig } = {}): Promise<Run> {
    const previous = await this.pending?.catch(() => undefined)
    // The test is still running, so nobody knows yet whether it will fail: the trace is kept.
    if (previous !== undefined) await this.finish(previous, true)
    this.config = overrides.testConfig ?? this.config
    this.pending = this.launch()
    return this.pending
  }

  private launch(): Promise<Run> {
    const { options } = this
    this.launches += 1
    return Run.launch({
      index: this.launches,
      userDataDir: options.userDataDir,
      workDir: options.workDir,
      testConfig:
        this.config === undefined
          ? undefined
          : (options.withDefaults?.(this.config) ?? this.config),
      locale: options.locale,
      colorScheme: options.colorScheme,
      reducedMotion: options.reducedMotion,
      timezoneId: options.timezoneId,
      executablePath: options.executablePath,
      tracing: tracesAttempt(traceMode(options.trace), options.testInfo.retry),
    })
  }

  private async finish(run: Run, keepTrace: boolean): Promise<void> {
    const path = this.options.testInfo.outputPath(`app-trace-${String(run.index)}.zip`)
    const events = await run.events()
    const saved = await run.close(keepTrace ? path : undefined)
    this.finished.push({ run, events, tracePath: saved ? path : undefined })
  }

  /** Closes everything and attaches what a failed test needs. */
  async dispose(): Promise<void> {
    const { testInfo, trace } = this.options
    const failed = testInfo.status !== testInfo.expectedStatus
    const keep = keepsTrace(traceMode(trace), failed, testInfo.retry)
    const last = await this.pending?.catch(() => undefined)
    if (last !== undefined) await this.finish(last, keep)

    for (const { run, events, tracePath } of this.finished) {
      // A launch that was replaced in the middle of the test saved its trace without knowing how the
      // test would end: it is attached only if the test failed or the trace option asks for it.
      if (failed || keep) {
        const n = String(run.index)
        await testInfo.attach(`main-process-${n}.log`, {
          body: run.output(),
          contentType: 'text/plain',
        })
        if (events !== undefined) {
          await testInfo.attach(`seam-events-${n}.json`, {
            body: JSON.stringify(events, null, 2),
            contentType: 'application/json',
          })
        }
        if (tracePath !== undefined) {
          await testInfo.attach(`app-trace-${n}.zip`, {
            path: tracePath,
            contentType: 'application/zip',
          })
        }
      }
      // The attachment is a copy, and a trace that is not attached is of no use to anyone.
      if (tracePath !== undefined) await rm(tracePath, { force: true })
    }
  }
}
