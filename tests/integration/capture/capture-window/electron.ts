import { execFile, spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { makeTmpDir } from '../../helpers/tmpdir'
import type { HarnessOutput } from './results'

// Support for the CAP-06 integration test: builds the harness (./harness.ts) the way the app is built,
// together with the real preload and the real capture page, launches it in a real Electron, and reads
// back what it recorded.
//
// What it builds. electron-vite is run on a config of its own that takes the sections of the project's
// config (electron.vite.config.ts), so that the preload (with the channels plugin) and the renderer are
// built as the app builds them, and changes only the entries: the main entry is the harness, and the
// only page is the capture page (src/renderer/capture.html). The output has the layout of the app
// (out/main, out/preload, out/renderer), which the window factory and the `app://` handler rely on.
// The work folder is under node_modules/.cache, where electron-vite finds its own packages: it bundles
// the config file next to it and imports the result, and that import has to resolve 'electron-vite' and
// '@vitejs/plugin-vue' from there. The OS temp folder cannot (the same note as in
// src/preload/preload-build.test.ts, which this follows).
//
// What it needs. The harness runs in Electron, whose binary is downloaded the first time something
// requires the `electron` package, and `npm ci` does not run that (.npmrc: ignore-scripts), so a fresh
// checkout may not have it. On Linux Electron also needs a display; the test uses `xvfb-run` when there
// is none. When either is missing the test is skipped, and says why. KEYREC_REQUIRE_ELECTRON=1 turns
// that skip into a failure, for a pipeline that is meant to have both (docs/plan/05 section 8).

const run = promisify(execFile)

export const repoRoot = resolve(import.meta.dirname, '..', '..', '..', '..')
const harnessMain = join(
  repoRoot,
  'tests',
  'integration',
  'capture',
  'capture-window',
  'harness.ts',
)
const capturePage = join(repoRoot, 'src', 'renderer', 'capture.html')

/** The fake microphone: 10 s of a 1 kHz sine at -20 dBFS, played in a loop. */
export const TONE_FIXTURE = join(
  repoRoot,
  'tests',
  'fixtures',
  'media',
  'tone-1k-minus20dbfs-48k.wav',
)

/** The harness gives up on itself after this long, plus the length of a long recording. */
const HARNESS_TIMEOUT_MS = 300_000

export type Availability =
  | { readonly available: true; readonly binary: string; readonly wrapper: readonly string[] }
  | { readonly available: false; readonly reason: string }

/** The Electron binary of this checkout, or `undefined` when it was never downloaded. */
export function findElectronBinary(): string | undefined {
  const packageDir = join(repoRoot, 'node_modules', 'electron')
  try {
    const relative = readFileSync(join(packageDir, 'path.txt'), 'utf8').trim()
    const dist = process.env.ELECTRON_OVERRIDE_DIST_PATH ?? join(packageDir, 'dist')
    const binary = join(dist, relative)
    return existsSync(binary) ? binary : undefined
  } catch {
    return undefined
  }
}

function hasXvfb(): boolean {
  // Only a failure to start the program (not found) sets `error`; whatever it prints or exits with does not matter.
  return spawnSync('xvfb-run', ['--help'], { stdio: 'ignore' }).error === undefined
}

export function electronAvailability(): Availability {
  const binary = findElectronBinary()
  if (binary === undefined) {
    return {
      available: false,
      reason:
        'the Electron binary is not downloaded (run `node node_modules/electron/install.js`, or start the app once)',
    }
  }
  if (!existsSync(TONE_FIXTURE)) {
    return {
      available: false,
      reason: `the fake microphone file is missing (run \`npm run test:fixtures\`): ${TONE_FIXTURE}`,
    }
  }
  const hasDisplay =
    (process.env.DISPLAY ?? '') !== '' || (process.env.WAYLAND_DISPLAY ?? '') !== ''
  if (process.platform === 'linux' && !hasDisplay) {
    if (hasXvfb()) return { available: true, binary, wrapper: ['xvfb-run', '-a'] }
    return { available: false, reason: 'Linux has no display and xvfb-run is not installed' }
  }
  return { available: true, binary, wrapper: [] }
}

export interface HarnessRun {
  readonly output: HarnessOutput
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
  readonly durationMs: number
  /** The recordings that the scenarios made, as WebM files. */
  readonly dataDir: string
  /** Removes the build, the profile and the recordings. Call it in `afterAll`. */
  dispose(): Promise<void>
}

export interface HarnessOptions {
  /** Run only these scenarios (and the warm-up that they need). Default: all. */
  readonly only?: readonly string[]
  /** Add the `long` scenario: a recording of this many seconds, for the drift of a nightly run. */
  readonly longSeconds?: number
}

/** An import specifier takes forward slashes on every OS. */
function specifier(...segments: string[]): string {
  return JSON.stringify(
    join(repoRoot, ...segments)
      .split(sep)
      .join('/'),
  )
}

// Electron started from a terminal or an IDE that sets ELECTRON_RUN_AS_NODE would run as plain Node,
// where there is no `session`. NODE_OPTIONS is Node's business, not this harness's.
function launchEnvironment(values: Readonly<Record<string, string>>): Record<string, string> {
  const environment: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    const upper = name.toUpperCase()
    if (value === undefined || upper === 'ELECTRON_RUN_AS_NODE' || upper === 'NODE_OPTIONS')
      continue
    environment[name] = value
  }
  return { ...environment, ...values }
}

/** Builds the harness, the preload and the capture page into `outDir`. */
async function buildHarness(outDir: string): Promise<void> {
  const cache = join(repoRoot, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  const workDir = await mkdtemp(join(cache, 'keyrec-capture-window-it-'))
  try {
    const configFile = join(workDir, 'electron.vite.config.mts')
    await writeFile(
      configFile,
      [
        `import projectConfig from ${specifier('electron.vite.config.ts')}`,
        'export default (env) => {',
        '  const config = projectConfig(env)',
        '  return {',
        '    main: {',
        '      ...config.main,',
        `      build: { ...config.main?.build, rolldownOptions: { input: { index: ${JSON.stringify(harnessMain.split(sep).join('/'))} } } },`,
        '    },',
        '    preload: config.preload,',
        '    renderer: {',
        '      ...config.renderer,',
        `      build: { ...config.renderer?.build, rolldownOptions: { input: { capture: ${JSON.stringify(capturePage.split(sep).join('/'))} } } },`,
        '    },',
        '  }',
        '}',
        '',
      ].join('\n'),
    )
    try {
      // NODE_ENV is production, because the Vitest worker sets `test`, which would make a
      // development build (src/main/security/renderer-build.test.ts has the same note).
      await run(
        process.execPath,
        [
          join(repoRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'),
          'build',
          '-c',
          configFile,
          '--outDir',
          outDir,
          '--logLevel',
          'error',
        ],
        { cwd: repoRoot, env: { ...process.env, NODE_ENV: 'production' }, maxBuffer: 1 << 24 },
      )
    } catch (error) {
      const output =
        error instanceof Error ? (error as Error & { stdout?: string; stderr?: string }) : undefined
      throw new Error(
        `electron-vite build of the capture harness failed:\n${output?.stdout ?? ''}${output?.stderr ?? ''}${output?.message ?? String(error)}`,
        { cause: error },
      )
    }
  } finally {
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
      () => undefined,
    )
  }
}

/**
 * Builds the harness, runs it in Electron and returns what it recorded. Throws, with what Electron
 * printed, when it did not produce a result.
 */
export async function runHarness(
  availability: Extract<Availability, { available: true }>,
  options: HarnessOptions = {},
): Promise<HarnessRun> {
  const dir = await makeTmpDir('keyrec-it-capture-window-')
  const outDir = dir.join('out')
  const resultFile = dir.join('result.json')
  const dataDir = dir.join('data')
  await buildHarness(outDir)

  const electronArguments = [
    join(outDir, 'main', 'index.js'),
    `--user-data-dir=${dir.join('profile')}`,
    // GitHub's Linux runners cannot run Chromium's sandbox, and have no GPU.
    ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []),
  ]
  // `xvfb-run -a <electron> ...` on a Linux machine without a display, `<electron> ...` anywhere else.
  const [wrapper, ...wrapperArguments] = availability.wrapper
  const command = wrapper ?? availability.binary
  const prefix = wrapper === undefined ? [] : [...wrapperArguments, availability.binary]

  const startedAt = Date.now()
  const child = spawn(command, [...prefix, ...electronArguments], {
    cwd: dir.path,
    env: launchEnvironment({
      KEYREC_IT_RESULT: resultFile,
      KEYREC_IT_DATA: dataDir,
      KEYREC_IT_TONE: TONE_FIXTURE,
      ...(options.only === undefined ? {} : { KEYREC_IT_ONLY: options.only.join(',') }),
      ...(options.longSeconds === undefined
        ? {}
        : { KEYREC_IT_LONG_SECONDS: String(options.longSeconds) }),
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString()
  })
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString()
  })
  const timer = setTimeout(
    () => {
      child.kill()
    },
    HARNESS_TIMEOUT_MS + (options.longSeconds ?? 0) * 1000,
  )
  const exitCode = await new Promise<number | null>((resolveExit, rejectExit) => {
    child.once('error', rejectExit)
    child.once('close', resolveExit)
  }).finally(() => {
    clearTimeout(timer)
  })
  const durationMs = Date.now() - startedAt

  let output: HarnessOutput
  try {
    output = JSON.parse(await readFile(resultFile, 'utf8')) as HarnessOutput
  } catch (cause) {
    await dir.remove()
    throw new Error(
      `The harness left no result (exit code ${String(exitCode)}).\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`,
      { cause },
    )
  }
  const dispose = async (): Promise<void> => {
    if (process.env.KEYREC_KEEP_TMP === '1') {
      console.info(`[keyrec] kept the capture harness in ${dir.path}`)
      return
    }
    await dir.remove()
  }
  return { output, stdout, stderr, exitCode, durationMs, dataDir, dispose }
}
