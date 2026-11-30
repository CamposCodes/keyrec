import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

// Where the app under test is, and what it needs to be started: the plumbing that every spec used to
// carry its own copy of (`assertBuilt` and `launchEnv` in launch.spec.ts, app-protocol.spec.ts and
// navigation.spec.ts, TEST-03). Nothing here imports Playwright, so a Vitest unit test can load it
// (tests/unit/e2e-fixtures/build.test.ts).

/** The checkout: the sources, the tests and their fixtures. */
export const repoRoot = resolve(__dirname, '..', '..', '..')

/**
 * The folder that holds the app's package.json and its `out/` build. It is the checkout, unless
 * KEYREC_E2E_APP_DIR names another one (a private build, so that two runs of the suite in one checkout
 * do not rebuild `out/` under each other). Such a folder needs the files that the app reads at run
 * time: package.json, `out/`, `node_modules` and `tests/fixtures`.
 */
export const appDir: string =
  process.env.KEYREC_E2E_APP_DIR === undefined || process.env.KEYREC_E2E_APP_DIR === ''
    ? repoRoot
    : resolve(process.env.KEYREC_E2E_APP_DIR)

/** The variable that turns the test seams on (src/main/testing/early.ts). */
export const TEST_CONFIG_VARIABLE = 'KEYREC_TEST_CONFIG'

/**
 * The string that every test seam carries (src/main/testing/marker.ts). A test build has it in
 * out/main, a production build must not (tests/unit/testing/build.test.ts holds the build to that).
 * Written out here because src/main/testing/marker.ts is not to be imported from outside its folder.
 */
export const TEST_SEAM_MARKER = '__KEYREC_TEST_SEAM__'

function mainScriptOf(folder: string): string {
  const { main } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as {
    main: string
  }
  return join(folder, main)
}

/** Whether a build in `mainDir` (out/main) was made in test mode: its bundle holds the seam marker. */
export function hasTestSeams(mainDir: string): boolean {
  return readdirSync(mainDir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.js'))
    .some((file) => readFileSync(join(mainDir, file), 'utf8').includes(TEST_SEAM_MARKER))
}

/**
 * Stops early, with the fix, when there is no app to launch. Electron does not exit when the main
 * script is missing: the launch then fails only at its timeout, with a log that does not say why.
 * A run that needs the test seams (`seams`, the default) also needs a build made in test mode, and
 * a plain `npm run build` leaves none of them in it: the bridge `globalThis.__keyrecTest` would never
 * appear, and every test would fail with a message about something else.
 */
export function assertBuilt(options: { seams?: boolean; folder?: string } = {}): void {
  const { seams = true, folder = appDir } = options
  const entry = mainScriptOf(folder)
  if (!existsSync(entry)) {
    throw new Error(
      `${entry} does not exist, so there is no app to launch. Run "npm run build:test" first, or use "npm run e2e", which builds before it tests.`,
    )
  }
  if (seams && !hasTestSeams(dirname(entry))) {
    throw new Error(
      `${entry} was built without the test seams (a production build), so the E2E fixtures cannot control the app. Run "npm run build:test" first, or use "npm run e2e", which builds in test mode before it tests.`,
    )
  }
}

/**
 * The environment for the Electron process: ours, minus what must not leak in, plus `extra`.
 *  - ELECTRON_RUN_AS_NODE. Some terminals and IDEs set it, and it turns the Electron binary into
 *    plain Node, so the app would never start.
 *  - KEYREC_TEST_CONFIG. Only a launch that asks for the test seams gets it, from `extra`.
 * ELECTRON_ENABLE_LOGGING sends Chromium's and Electron's own log to stderr, where the fixtures pick
 * it up together with the app's.
 */
export function launchEnv(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value === undefined) continue
    const upper = name.toUpperCase()
    if (upper === 'ELECTRON_RUN_AS_NODE' || upper === TEST_CONFIG_VARIABLE) continue
    env[name] = value
  }
  env.ELECTRON_ENABLE_LOGGING = '1'
  return { ...env, ...extra }
}

/**
 * The POSIX locale variables for a locale such as `en-US` or `pt-BR`. They decide the language of
 * the app on Linux, and mean nothing on Windows and macOS, which ask the OS: the `--lang` switch and
 * Playwright's `locale` option (see launch.ts) cover the page there.
 */
export function localeEnv(locale: string): Record<string, string> {
  const posix = locale.replace('-', '_')
  return { LANG: `${posix}.UTF-8`, LC_ALL: `${posix}.UTF-8`, LANGUAGE: posix }
}
