import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'electron-vite'
import { makeTmpDir } from '../../helpers/tmpdir'
import type { HarnessOutput } from './results'

// Support for the CAP-05 integration test: builds the harness (./harness.ts) the way the app is
// built, launches it in a real Electron, and reads back what it recorded. The same shape as
// tests/integration/utility/electron.ts (ARCH-13), which this does not import so that the two tests
// do not depend on each other's helpers.
//
// What it needs. The display-media handler exists only inside Electron, so the test has to run
// Electron. The binary is downloaded the first time something requires the `electron` package, and
// `npm ci` does not run that (.npmrc: ignore-scripts), so a fresh checkout may not have it. On Linux
// Electron also needs a display; the test uses `xvfb-run` when there is none. When either is missing
// the test is skipped, and says why. KEYREC_REQUIRE_ELECTRON=1 turns that skip into a failure, for a
// pipeline that is meant to have both (docs/plan/05 section 8: e2e.yml).

export const repoRoot = resolve(import.meta.dirname, '..', '..', '..', '..')
const harnessMain = join(repoRoot, 'tests', 'integration', 'capture', 'display-media', 'harness.ts')

/**
 * The harness has this long to finish, from launch to exit. It needs about 20 s, and gives up on
 * itself after 420 s: a machine that other Electron processes starve of CPU opened a window in 60 s
 * once (the full test run, with other tasks' tests going), so this is generous on purpose.
 */
const HARNESS_TIMEOUT_MS = 480_000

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
  /** Removes the build and the profile. Call it in `afterAll`. */
  dispose(): Promise<void>
}

// Electron started from a terminal or an IDE that sets ELECTRON_RUN_AS_NODE would run as plain Node,
// where there is no `session`. NODE_OPTIONS is Node's business, not this harness's.
function launchEnvironment(resultFile: string, realCapture: boolean): Record<string, string> {
  const environment: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    const upper = name.toUpperCase()
    if (value === undefined || upper === 'ELECTRON_RUN_AS_NODE' || upper === 'NODE_OPTIONS')
      continue
    environment[name] = value
  }
  environment.KEYREC_IT_RESULT = resultFile
  environment.KEYREC_REAL_CAPTURE = realCapture ? '1' : '0'
  return environment
}

/**
 * Builds the harness with electron-vite (the tool that builds the app, so the bundling behaves as it
 * does there), runs it in Electron and returns what it recorded. Throws, with what Electron printed,
 * when it did not produce a result.
 */
export async function runHarness(
  availability: Extract<Availability, { available: true }>,
  options: { readonly realCapture: boolean },
): Promise<HarnessRun> {
  const dir = await makeTmpDir('keyrec-it-display-media-')
  const outDir = dir.join('out')
  const resultFile = dir.join('result.json')

  // electron-vite reads its configuration from a file. This one builds the harness entry only.
  const configFile = await dir.write(
    'electron.vite.config.mjs',
    `export default ${JSON.stringify({
      main: {
        build: {
          outDir,
          emptyOutDir: true,
          rolldownOptions: { input: { index: harnessMain } },
        },
      },
    })}\n`,
  )
  await build({ configFile, root: repoRoot, logLevel: 'silent' })

  const electronArguments = [
    join(outDir, 'index.js'),
    `--user-data-dir=${dir.join('profile')}`,
    // GitHub's Linux runners cannot run Chromium's sandbox. The pages here are our own.
    ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []),
  ]
  // `xvfb-run -a <electron> ...` on a Linux machine without a display, `<electron> ...` anywhere else.
  const [wrapper, ...wrapperArguments] = availability.wrapper
  const command = wrapper ?? availability.binary
  const prefix = wrapper === undefined ? [] : [...wrapperArguments, availability.binary]

  const startedAt = Date.now()
  const child = spawn(command, [...prefix, ...electronArguments], {
    cwd: dir.path,
    env: launchEnvironment(resultFile, options.realCapture),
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
  const timer = setTimeout(() => {
    child.kill()
  }, HARNESS_TIMEOUT_MS)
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
  return { output, stdout, stderr, exitCode, durationMs, dispose: () => dir.remove() }
}
