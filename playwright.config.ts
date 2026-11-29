import { defineConfig, type ReporterDescription } from '@playwright/test'

// Playwright configuration for the Electron end-to-end suites. ARCH-11 owns this file and TEST-03
// amends it (docs/plan/05-test-strategy.md section 5.5).
//
// Run it with `npm run e2e`. That script builds the app in test mode first (`npm run build:test`)
// and then runs every project below against the build in out/. On a Linux machine without a
// display, wrap it: `xvfb-run -a npm run e2e`.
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
//  - `use.trace` and `use.screenshot` do work for the windows of a launched Electron app: a failed
//    test gets a screenshot, an error-context.md with an aria snapshot, and a trace of the test
//    steps. That trace has no DOM snapshots. Add them by calling
//    `app.context().tracing.start({ snapshots: true })` in the app fixture (TEST-03). Video stays
//    off on purpose: Playwright records it with its own ffmpeg build, which `npm ci` does not
//    install (it needs `npx playwright install ffmpeg`).
//  - Playwright starts the app with `--inspect`, which Electron ignores when the
//    EnableNodeCliInspectArguments fuse is off, and the launch then times out. ARCH-16 turns that
//    fuse off in release builds, so the packaged specs (ARCH-19) run against a build made with
//    KEYREC_FUSE_PROFILE=e2e. That profile of build/afterPack-fuses.ts keeps this one fuse on and
//    every other fuse locked, and is refused on a tag and with forceCodeSigning. The header of that
//    file has the command, and the `packaged` project below is the one that runs against it.

const isCI = Boolean(process.env.CI)

// The GitHub reporter turns failures into annotations on the workflow run. The HTML report goes
// to playwright-report/ and never opens a browser, so a local or CI run cannot hang on it.
const reporter: ReporterDescription[] = [['list'], ['html', { open: 'never' }]]
if (isCI) reporter.unshift(['github'])

export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',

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
    // KEYREC_E2E_EXECUTABLE points at that build's executable, which the specs pass to
    // `electron.launch({ executablePath })`. Without it a plain `npm run e2e` would try to run
    // them and fail. The packaged pipeline runs `playwright test --project=packaged`.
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
  expect: { timeout: 10_000 },

  // A passing test leaves nothing behind. A failing one keeps its output folder, which holds the
  // screenshot, the trace, the app's console output and a copy of its user-data directory, so CI
  // can upload them. Playwright empties test-results/ at the start of every run, so two runs in one
  // checkout (several agents, say) break each other's failure artifacts. Give each its own folder:
  // `--output=<dir>` and PLAYWRIGHT_HTML_REPORT=<dir>.
  preserveOutput: 'failures-only',
  reporter,
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
})
