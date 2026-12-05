import { defineConfig, type ReporterDescription } from '@playwright/test'
import { randomBytes } from 'node:crypto'

// Playwright configuration for the Electron end-to-end suites. ARCH-11 wrote it and TEST-03 amended it
// (docs/plan/05-test-strategy.md section 5.5). The fixtures that every spec builds on are in
// tests/e2e/fixtures: `import { expect, test } from './fixtures/app'` gives each test its own app, on a
// profile of its own, with the test seams in place (tests/e2e/fixtures/app.ts has the list).
//
// Run it with `npm run e2e`. That script builds the app in test mode first (`npm run build:test`)
// and then runs every project below against the build in out/. On a Linux machine without a
// display, wrap it: `xvfb-run -a npm run e2e`. The fixtures refuse a build that was made without the
// test seams (a plain `npm run build`) and say which command to run instead. KEYREC_E2E_APP_DIR names
// another folder with the package.json and the `out/` of a build, for a run that must not share the
// `out/` of this checkout with another run.
//
// File naming keeps the two runners apart. Playwright runs only `*.spec.ts`, and only under
// tests/e2e and tests/visual. Vitest never looks there: the include globs of vitest.config.mts
// name src, scripts and the tests/unit, component, integration and contract folders, and
// tests/unit/vitest-config.test.ts fails if a pattern outside those folders appears.
//
// Electron specifics worth knowing before you amend this file:
//  - The Chromium sandbox on Linux. Playwright 1.65 puts `--no-sandbox` on the Electron command
//    line on Linux unless the `chromiumSandbox` launch option is true. CI runners need that:
//    GitHub's Ubuntu images have no setuid sandbox helper, and 24.04 blocks unprivileged user
//    namespaces. The specs leave the default alone and set `chromiumSandbox` from
//    KEYREC_E2E_SANDBOX=1, for a runner that can run the sandbox. It only affects Linux, so
//    Windows and macOS always run sandboxed. `webPreferences.sandbox` is independent of it and
//    stays on everywhere.
//  - Language, theme, motion. The OS of a developer is not the OS of CI, so the app follows the
//    options below, which the fixtures hand to `electron.launch`: `locale` (the language of
//    Chromium and, on Linux, of the app), `colorScheme` and `reducedMotion` (05 section 5.4: a state
//    is there when the page says so). A spec that needs another value says `test.use({ ... })`.
//  - Tracing. Playwright Test traces a test that launched Electron itself, but the trace holds only
//    the steps of the test: no DOM snapshot and no screenshot of any window (checked on 1.65.1).
//    The app fixture therefore records the trace of the app's own context as well,
//    `app.context().tracing.start({ screenshots: true, snapshots: true })`, and attaches it as
//    `app-trace-<n>.zip` under the same rule as `trace` below (kept for a failed test). It sits next
//    to the trace.zip of the runner, and `npx playwright show-trace <file>` opens either. The
//    attachments of a failed test also hold the main process log (`main-process-<n>.log`), the record
//    of what the seams did (`seam-events-<n>.json`) and a copy of the profile, with its own logs.
//  - Video stays off, by decision. It needs a Playwright build of ffmpeg that `npm ci` does not
//    install (`npx playwright install ffmpeg`, one more download on each runner), and the runner
//    applies `video` to the contexts that it creates, not to the one `electron.launch` makes, so the
//    fixture would have to pass `recordVideo` itself. What a failed test keeps already shows the
//    window: the screenshot, the aria snapshot of error-context.md and the trace with DOM snapshots.
//    A hunt for a flaky test that needs a film adds `recordVideo: { dir }` to the launch in
//    tests/e2e/fixtures/launch.ts and runs `npx playwright install ffmpeg` once.
//  - Playwright starts the app with `--inspect`, which Electron ignores when the
//    EnableNodeCliInspectArguments fuse is off, and the launch then times out. ARCH-16 turns that
//    fuse off in release builds, so the packaged specs (ARCH-19) run against a build made with
//    KEYREC_FUSE_PROFILE=e2e. That profile of build/afterPack-fuses.ts keeps this one fuse on and
//    every other fuse locked, and is refused on a tag and with forceCodeSigning. The header of that
//    file has the command, and the `packaged` project below is the one that runs against it. The
//    fixtures start it from KEYREC_E2E_EXECUTABLE, with no test seams.

const isCI = Boolean(process.env.CI)

// The tag of this run. The runner loads this file first and the workers inherit the variable, so all
// of them agree on it. The temp folders and the profiles of the run carry it, which lets the global
// teardown find what the run left behind without touching another run (tests/e2e/fixtures/processes.ts).
process.env.KEYREC_E2E_RUN ??= randomBytes(4).toString('hex')

// The GitHub reporter turns failures into annotations on the workflow run. The HTML report goes
// to playwright-report/ and never opens a browser, so a local or CI run cannot hang on it.
const reporter: ReporterDescription[] = [['list'], ['html', { open: 'never' }]]
if (isCI) reporter.unshift(['github'])

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',

  // Once, before the first test: the fake camera of the E2E runs is a video that is generated on
  // demand (tests/e2e/fixtures/global-setup.ts).
  globalSetup: './tests/e2e/fixtures/global-setup.ts',
  // Once, after the last worker, also on a failure, a timeout or Ctrl+C: kills any Electron process
  // that the run left behind and removes its temp folders (tests/e2e/fixtures/global-teardown.ts).
  globalTeardown: './tests/e2e/fixtures/global-teardown.ts',

  projects: [
    {
      // Everything that drives the app built from this checkout.
      name: 'e2e',
      testDir: 'tests/e2e',
      testIgnore: '**/packaged/**',
    },
    // Visual baselines are compared on Linux only: that is where CI produces them, and fonts and
    // anti-aliasing differ per OS. Other platforms get no `visual` project, so
    // `npm run e2e:visual` there stops with "Project(s) "visual" not found".
    ...(process.platform === 'linux'
      ? [
          {
            name: 'visual',
            testDir: 'tests/visual',
            snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}',
          },
        ]
      : []),
    // Specs that launch an installed or unpacked build (ARCH-19, PKG-08). They exist only when
    // KEYREC_E2E_EXECUTABLE points at that build's executable, which the app fixture hands to
    // `electron.launch({ executablePath })` (the project is called `packaged` for that reason).
    // Without it a plain `npm run e2e` would try to run them and fail. The packaged pipeline runs
    // `playwright test --project=packaged`.
    ...(process.env.KEYREC_E2E_EXECUTABLE
      ? [{ name: 'packaged', testDir: 'tests/e2e/packaged' }]
      : []),
  ],

  // macOS runs one test at a time because window focus matters there. Tests inside a file always
  // run in order, in one worker.
  workers: process.platform === 'darwin' ? 1 : 2,
  fullyParallel: false,
  retries: isCI ? 2 : 0,
  // A stray `test.only` must not pass CI with most of the suite skipped.
  forbidOnly: isCI,

  timeout: 60_000,
  // A local run that hangs ends after an hour. CI jobs have a timeout of their own, and the nightly
  // run repeats the suite, so CI sets none here. `--global-timeout=<ms>` overrides it.
  globalTimeout: isCI ? 0 : 60 * 60_000,
  expect: { timeout: 10_000 },

  // A passing test leaves nothing behind. A failing one keeps its output folder, which holds the
  // screenshot, the traces, the app's console output and a copy of its user-data directory, so CI
  // can upload them. Playwright empties test-results/ at the start of every run, so two runs in one
  // checkout (several agents, say) break each other's failure artifacts. Give each its own folder:
  // `--output=<dir>` and PLAYWRIGHT_HTML_REPORT=<dir>.
  preserveOutput: 'failures-only',
  reporter,
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    // The app of a test does not follow the machine it runs on (see the note on language above).
    locale: 'en-US',
    colorScheme: 'light',
    reducedMotion: 'reduce',
  },
})
