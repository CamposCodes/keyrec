import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { TEST_SEAM_MARKER } from './marker'

// What a test run has to do before Electron is ready (docs/plan/05-test-strategy.md, sections 5.1 to
// 5.3). Chromium reads its switches and the app its paths early, so none of this can wait for the
// `ready` phase where the seams themselves are installed (./install.ts). Called from the `init` hook
// of src/main/modules/testing.ts, which only does so in a test build.
//
// This file is the one piece of src/main/testing that is imported statically by that module, so it
// must stay free of top-level work: declarations only, no calls, no `new`, no zod. A bundler then
// drops the whole file from a production build, where the module never calls it. (The build test
// tests/unit/testing/build.test.ts is what notices when that stops being true.)
//
// Nothing happens unless `KEYREC_TEST_CONFIG` names a JSON file. Then, in this order:
//   1. the profile is isolated: `--user-data-dir` (or `userDataDir` in the config, which sets
//      `app.setPath('userData')`) is required, so that a run never writes into a person's own data
//   2. the videos folder is `<userData>/Videos`, so that the recordings of a run (the default output
//      folder is `<videos>/KEYREC`) never go to the person's own Videos folder, and two runs side by
//      side never share one: the crash recovery of one app would take the unfinished session of the
//      other. A test may still point it elsewhere with `app.setPath('videos', …)`. The logs go to
//      `<userData>/logs`: on macOS Electron puts them in ~/Library/Logs otherwise
//      (docs/plan/CHANGE-REQUESTS.md, "From ARCH-20")
//   3. Chromium gets its fake camera and microphone: `use-fake-device-for-media-stream`, with
//      `use-file-for-fake-audio-capture` (a 1 kHz tone at -20 dBFS, so that the meter can be
//      asserted) and `use-file-for-fake-video-capture` (colour bars). Never
//      `use-fake-ui-for-media-stream`: it answers the permission prompt for the page and would hide
//      the app's own permission policy from the test (docs/plan/CHANGE-REQUESTS.md, "From ARCH-10").

/** The variable that turns the seams on. */
export const TEST_CONFIG_VARIABLE = 'KEYREC_TEST_CONFIG'

export const DEFAULT_AUDIO_FIXTURE = 'tests/fixtures/media/tone-1k-minus20dbfs-48k.wav'
export const DEFAULT_VIDEO_FIXTURE = 'tests/fixtures/media/bars-640x360-30.y4m'

/** The part of Electron's `app` that this file uses. */
export interface EarlyApp {
  getPath(name: 'userData'): string
  getAppPath(): string
  setPath(name: 'userData' | 'videos', path: string): void
  setAppLogsPath(path?: string): void
  readonly commandLine: {
    appendSwitch(name: string, value?: string): void
    getSwitchValue(name: string): string
  }
}

export interface EarlyDeps {
  readonly app: EarlyApp
  readonly env: Readonly<Record<string, string | undefined>>
  /** Defaults to `fs.readFileSync(file, 'utf8')`. */
  readonly readFile?: (file: string) => string
  /** Defaults to `fs.existsSync`. */
  readonly exists?: (file: string) => boolean
  /** Where a problem that does not stop the run is said. Defaults to `console.warn`. */
  readonly warn?: (message: string) => void
}

/** What `prepareTestRun` found out, for the installation of the seams. */
export interface TestRun {
  /** The JSON file that `KEYREC_TEST_CONFIG` named. */
  readonly configFile: string
  /** Its content, not yet checked: ./config.ts does that, once zod is loaded. */
  readonly raw: unknown
  readonly userDataDir: string
  readonly appPath: string
}

function fail(message: string): never {
  throw new Error(`${TEST_SEAM_MARKER}: ${message}`)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface EarlyFields {
  readonly userDataDir: string | undefined
  /** `false` when the config turned the fake devices off. */
  readonly media: { readonly audioFile?: string; readonly videoFile?: string } | false
}

function optionalString(
  source: Record<string, unknown>,
  key: string,
  where: string,
): string | undefined {
  const value = source[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value === '') fail(`${where}.${key} must be a non-empty string`)
  return value
}

/** The two fields this phase needs. The rest of the file is checked later, in full. */
function earlyFieldsOf(raw: unknown, file: string): EarlyFields {
  if (!isRecord(raw)) fail(`${file} must hold a JSON object`)
  const userDataDir = optionalString(raw, 'userDataDir', 'the config')
  const media = raw['media']
  if (media === undefined) return { userDataDir, media: {} }
  if (media === false) return { userDataDir, media: false }
  if (!isRecord(media)) fail('media must be false or an object')
  const audioFile = optionalString(media, 'audioFile', 'media')
  const videoFile = optionalString(media, 'videoFile', 'media')
  return {
    userDataDir,
    media: {
      ...(audioFile === undefined ? {} : { audioFile }),
      ...(videoFile === undefined ? {} : { videoFile }),
    },
  }
}

export function prepareTestRun(deps: EarlyDeps): TestRun | undefined {
  const configFile = deps.env[TEST_CONFIG_VARIABLE]
  if (configFile === undefined || configFile === '') return undefined

  const read = deps.readFile ?? ((file: string): string => readFileSync(file, 'utf8'))
  const exists = deps.exists ?? existsSync
  const warn =
    deps.warn ??
    ((message: string): void => {
      console.warn(message)
    })
  const { app } = deps

  let raw: unknown
  try {
    raw = JSON.parse(read(configFile))
  } catch (error) {
    fail(
      `${TEST_CONFIG_VARIABLE} points at ${configFile}, which could not be read as JSON: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const fields = earlyFieldsOf(raw, configFile)
  const appPath = app.getAppPath()

  // 1. An isolated profile. `--user-data-dir` is what Playwright's launch gives, and Electron has
  //    applied it to `app.getPath('userData')` by now.
  if (app.commandLine.getSwitchValue('user-data-dir') === '') {
    if (fields.userDataDir === undefined) {
      fail(
        'a test run needs a profile of its own: start the app with --user-data-dir=<folder>, or set userDataDir in the test config. Refusing to run the seams on the default profile.',
      )
    }
    if (!isAbsolute(fields.userDataDir)) fail('userDataDir must be an absolute path')
    app.setPath('userData', fields.userDataDir)
  }
  const userDataDir = app.getPath('userData')

  // 2. Videos and logs inside the profile.
  app.setPath('videos', join(userDataDir, 'Videos'))
  app.setAppLogsPath(join(userDataDir, 'logs'))

  // 3. Fake devices.
  if (fields.media !== false) {
    app.commandLine.appendSwitch('use-fake-device-for-media-stream')
    const files = [
      ['use-file-for-fake-audio-capture', fields.media.audioFile, DEFAULT_AUDIO_FIXTURE],
      ['use-file-for-fake-video-capture', fields.media.videoFile, DEFAULT_VIDEO_FIXTURE],
    ] as const
    for (const [name, chosen, fallback] of files) {
      const file = resolve(appPath, chosen ?? fallback)
      if (exists(file)) {
        app.commandLine.appendSwitch(name, file)
      } else if (chosen !== undefined) {
        fail(`media file ${file} does not exist`)
      } else {
        // The bars video is generated on demand (`npm run test:fixtures`), so it can be missing.
        warn(`${TEST_SEAM_MARKER}: ${file} does not exist, so Chromium's built-in pattern is used`)
      }
    }
  }

  return { configFile, raw, userDataDir, appPath }
}
