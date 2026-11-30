import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { build } from 'electron-vite'
import { makeTmpDir } from '../../helpers/tmpdir'
import { repoRoot, type Availability } from '../../utility/electron'
import type { HarnessConfig, HarnessOutput } from './protocol'

// Builds the harness of the model downloader's Electron test (./main.ts) the way the app is built, runs
// it in a real Electron, and reads back what it recorded. The pattern is the one of
// tests/integration/utility/electron.ts (ARCH-13): electron-vite builds the entry, so the bundling
// behaves as it does in the app, and the Electron binary, the display on Linux and the skipping when
// they are missing are decided there (`electronAvailability`).

const HARNESS_MAIN = join(repoRoot, 'tests', 'integration', 'models', 'electron', 'main.ts')
/** The harness has this long from launch to exit. It needs a few seconds; this only matters if Electron hangs. */
const HARNESS_TIMEOUT_MS = 180_000

export interface ElectronRun {
  readonly output: HarnessOutput
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number | null
  readonly durationMs: number
  /** The models folder the harness used. */
  readonly modelsDir: string
  /** Removes the build and the profile. Call it in `afterAll`. */
  dispose(): Promise<void>
}

// Electron started from a terminal or an IDE that sets ELECTRON_RUN_AS_NODE would run as plain Node.
function launchEnvironment(config: HarnessConfig): Record<string, string> {
  const environment: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    const upper = name.toUpperCase()
    if (value === undefined || upper === 'ELECTRON_RUN_AS_NODE' || upper === 'NODE_OPTIONS')
      continue
    environment[name] = value
  }
  environment.KEYREC_IT_CONFIG = JSON.stringify(config)
  return environment
}

/** `config.resultFile` and `config.dir` are filled in here. */
export async function runElectronHarness(
  availability: Extract<Availability, { available: true }>,
  settings: Omit<HarnessConfig, 'resultFile' | 'dir'>,
): Promise<ElectronRun> {
  const dir = await makeTmpDir('keyrec-it-models-electron-')
  const outDir = dir.join('out')
  const config: HarnessConfig = {
    ...settings,
    resultFile: dir.join('result.json'),
    dir: dir.join('models'),
  }

  const configFile = await dir.write(
    'electron.vite.config.mjs',
    `export default ${JSON.stringify({
      main: {
        build: {
          outDir,
          emptyOutDir: true,
          rolldownOptions: { input: { index: HARNESS_MAIN } },
        },
      },
    })}\n`,
  )
  await build({ configFile, root: repoRoot, logLevel: 'silent' })

  const electronArguments = [
    join(outDir, 'index.js'),
    `--user-data-dir=${dir.join('profile')}`,
    // GitHub's Linux runners cannot run Chromium's sandbox. There is no page to sandbox here.
    ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []),
  ]
  const [wrapper, ...wrapperArguments] = availability.wrapper
  const command = wrapper ?? availability.binary
  const prefix = wrapper === undefined ? [] : [...wrapperArguments, availability.binary]

  const startedAt = Date.now()
  const child = spawn(command, [...prefix, ...electronArguments], {
    cwd: dir.path,
    env: launchEnvironment(config),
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
    output = JSON.parse(await readFile(config.resultFile, 'utf8')) as HarnessOutput
  } catch (cause) {
    await dir.remove()
    throw new Error(
      `The harness left no result (exit code ${String(exitCode)}).\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}`,
      { cause },
    )
  }
  return {
    output,
    stdout,
    stderr,
    exitCode,
    durationMs,
    modelsDir: config.dir,
    dispose: () => dir.remove(),
  }
}
