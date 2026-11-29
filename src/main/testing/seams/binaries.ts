import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import type { FaultRegistry } from './faults'

// The `binaries` seam (docs/plan/05-test-strategy.md, sections 5.2 and 5.3): whisper-cli, ffmpeg and
// ffprobe resolve to the stubs of tests/fixtures/bin (TEST-04) instead of the real programs. A stub
// runs as `process.execPath <script>` with ELECTRON_RUN_AS_NODE=1, which works on all three OSes
// without a `.cmd` shim or a shell:
//
//   { command: process.execPath, args: [<stub script>], env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE, ... } }
//
// That is the shape of the override of the resolvers: `setWhisperBinaryOverride` of
// src/main/transcription/binary.ts (TRX-07) takes one stub, and `setFfmpegBinaryOverride` of
// src/main/ffmpeg/locate.ts (CAP-02) takes both of its tools at once, `{ ffmpeg: {...}, ffprobe: {...} }`.
// The ffmpeg one is found by name (see `FFMPEG_SETTER_NAME`, and install.ts), so that this seam needs
// no import of a module that did not exist when it was written. Both setters check what they are
// given with a strict schema, so only `command`, `args` and `env` are ever passed.
//
// The environment of a stub is the contract of tests/fixtures/bin/stub-common.mjs:
//   STUB_MODE             the mode (`ok`, `slow`, `crash`, `fail:remux`, ...), per tool below
//   STUB_CALLS_FILE       one JSON line per run (tool, pid, mode, argv, cwd), which `calls()` reads
//   STUB_SLOW_MS, STUB_MAX_LIFETIME_MS, STUB_FIXTURE, STUB_PROBE_DURATION, STUB_ENCODERS
//                         per test, through `{ mode, env }`
// The override's `env` is laid over the environment of the app (minus what TRX-07 scrubs), so the stub
// also inherits PATH and the rest.

export type StubTool = 'whisper-cli' | 'ffmpeg' | 'ffprobe'

export const STUB_TOOLS: readonly StubTool[] = ['whisper-cli', 'ffmpeg', 'ffprobe']

export const STUB_SCRIPTS: Readonly<Record<StubTool, string>> = {
  'whisper-cli': 'whisper-cli-stub.mjs',
  ffmpeg: 'ffmpeg-stub.mjs',
  ffprobe: 'ffprobe-stub.mjs',
}

/** The modes of each stub, from the headers of the scripts. `fail` takes `:<job>`. */
const MODES: Readonly<Record<StubTool, readonly string[]>> = {
  'whisper-cli': ['ok', 'slow', 'crash', 'badjson', 'hang', 'noModel'],
  ffmpeg: ['ok', 'progress', 'slow', 'fail'],
  ffprobe: ['ok', 'progress', 'slow', 'fail'],
}

/** The export of src/main/ffmpeg/locate.ts (CAP-02) that takes the stubs of ffmpeg and ffprobe. */
export const FFMPEG_SETTER_NAME = 'setFfmpegBinaryOverride'

/** A problem with a mode, or `undefined` when the stub has it. */
export function validStubMode(tool: StubTool, mode: string): string | undefined {
  const [name = ''] = mode.split(':')
  if (MODES[tool].includes(name)) return undefined
  return `"${mode}" is not a mode of the ${tool} stub (${MODES[tool].join(', ')})`
}

/** What a resolver's override takes: the shape of `WhisperBinaryOverride`. */
export interface BinaryOverride {
  readonly command: string
  readonly args?: string[]
  readonly env?: Record<string, string>
  readonly cwd?: string
}

export interface StubLaunch {
  readonly command: string
  readonly args: string[]
  readonly env: Record<string, string>
}

export interface StubChoice {
  readonly mode: string
  readonly env: Readonly<Record<string, string>>
}

/** `'slow'`, `{ mode: 'slow', env: { STUB_SLOW_MS: '800' } }` or nothing, as a mode and extra variables. */
export function normalizeChoice(
  selection: string | { mode?: string; env?: Record<string, string> } | undefined,
  fallbackMode = 'ok',
): StubChoice {
  if (selection === undefined) return { mode: fallbackMode, env: {} }
  if (typeof selection === 'string') return { mode: selection, env: {} }
  return { mode: selection.mode ?? fallbackMode, env: selection.env ?? {} }
}

export interface LaunchInput {
  readonly tool: StubTool
  readonly choice: StubChoice
  readonly stubsDir: string
  readonly callsFile: string
  /** `process.execPath`: the Electron binary, which runs a script when ELECTRON_RUN_AS_NODE is set. */
  readonly execPath: string
}

export function buildStubLaunch(input: LaunchInput): StubLaunch {
  const { tool, choice, stubsDir, callsFile, execPath } = input
  return {
    command: execPath,
    args: [join(stubsDir, STUB_SCRIPTS[tool])],
    env: {
      ...choice.env,
      ELECTRON_RUN_AS_NODE: '1',
      STUB_MODE: choice.mode,
      STUB_CALLS_FILE: callsFile,
    },
  }
}

/** A line of the calls file, as TEST-04's `recordCall` writes it. */
export interface StubCall {
  readonly tool: string
  readonly pid: number
  readonly mode: string
  readonly argv: string[]
  readonly cwd: string
  readonly env?: Record<string, string>
  readonly job?: string | null
}

export function readStubCalls(file: string): StubCall[] {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as StubCall)
}

export type Applier = (override: BinaryOverride | undefined) => void

/** What `setFfmpegBinaryOverride` takes: a stub for either tool or both. */
export interface FfmpegOverride {
  readonly ffmpeg?: BinaryOverride
  readonly ffprobe?: BinaryOverride
}

export type FfmpegApplier = (override: FfmpegOverride | undefined) => void

export interface BinariesOptions {
  readonly whisper: StubChoice
  readonly ffmpeg: StubChoice
  readonly ffprobe: StubChoice
  readonly stubsDir: string
  readonly callsFile: string
}

export interface BinariesDeps {
  readonly execPath: string
  /** `setWhisperBinaryOverride` of src/main/transcription/binary.ts. */
  readonly whisperApplier: Applier
  /**
   * `setFfmpegBinaryOverride` of src/main/ffmpeg/locate.ts. Without it ffmpeg and ffprobe stay
   * `pending`: the stubs exist, but nothing makes the app start them.
   */
  readonly ffmpegApplier?: FfmpegApplier | undefined
  readonly faults: FaultRegistry
  readonly log: CallLog
  /** Defaults to `existsSync`. */
  readonly exists?: (path: string) => boolean
}

export interface BinariesHandle {
  readonly tag: string
  readonly callsFile: string
  /** The command each stub is started with right now. */
  launches(): Record<StubTool, StubLaunch & { mode: string }>
  /** Changes the mode of a stub for the runs that start from now on (`ok`, `slow`, `fail:remux`). */
  setMode(tool: StubTool, mode: string, env?: Record<string, string>): void
  /** What the stubs recorded, oldest first. `tool` keeps one of them. */
  calls(tool?: StubTool): StubCall[]
  /** Empties the calls file. */
  clearCalls(): void
  /** Which tools the app's resolvers use a stub for: `applied`, or `pending` where there is no setter. */
  status(): Record<StubTool, 'applied' | 'pending'>
}

export interface InstalledBinaries {
  readonly handle: BinariesHandle
  dispose(): void
}

export function installBinariesSeam(
  options: BinariesOptions,
  deps: BinariesDeps,
): InstalledBinaries {
  const exists = deps.exists ?? existsSync
  const choices: Record<StubTool, StubChoice> = {
    'whisper-cli': options.whisper,
    ffmpeg: options.ffmpeg,
    ffprobe: options.ffprobe,
  }

  for (const tool of STUB_TOOLS) {
    const script = join(options.stubsDir, STUB_SCRIPTS[tool])
    if (!exists(script)) {
      throw new Error(
        `${TEST_SEAM_MARKER}: the ${tool} stub is not at ${script}. Set binaries.stubsDir in the test config, or binaries: false for the real programs.`,
      )
    }
    const problem = validStubMode(tool, choices[tool].mode)
    if (problem !== undefined) throw new Error(`${TEST_SEAM_MARKER}: ${problem}`)
  }

  /** The mode that is really used: an active `ffmpegFail:` fault turns the ffmpeg stub into `fail:<job>`. */
  const effective = (tool: StubTool): StubChoice => {
    const choice = choices[tool]
    if (tool !== 'ffmpeg') return choice
    const job = deps.faults.ffmpegFailJob()
    if (job === undefined) return choice
    return { ...choice, mode: job === 'all' ? 'fail' : `fail:${job}` }
  }

  const launchOf = (tool: StubTool): StubLaunch & { mode: string } => {
    const choice = effective(tool)
    return {
      mode: choice.mode,
      ...buildStubLaunch({
        tool,
        choice,
        stubsDir: options.stubsDir,
        callsFile: options.callsFile,
        execPath: deps.execPath,
      }),
    }
  }

  const applied: Record<StubTool, 'applied' | 'pending'> = {
    'whisper-cli': 'pending',
    ffmpeg: 'pending',
    ffprobe: 'pending',
  }

  /** Only what the override schemas know: the `mode` of a launch is for the handle, not for the app. */
  const overrideOf = (tool: StubTool): BinaryOverride => {
    const { command, args, env } = launchOf(tool)
    return { command, args, env }
  }

  const apply = (tool: StubTool): void => {
    if (tool === 'whisper-cli') {
      deps.whisperApplier(overrideOf(tool))
      applied[tool] = 'applied'
      return
    }
    // One setter for both tools: a change to either one hands over the pair again.
    if (deps.ffmpegApplier === undefined) return
    deps.ffmpegApplier({ ffmpeg: overrideOf('ffmpeg'), ffprobe: overrideOf('ffprobe') })
    applied.ffmpeg = 'applied'
    applied.ffprobe = 'applied'
  }

  const applyAll = (): void => {
    // The pair of ffmpeg tools goes over in one call, so it is applied once, through `ffmpeg`.
    apply('whisper-cli')
    apply('ffmpeg')
    deps.log.record('binaries', 'apply', {
      modes: Object.fromEntries(STUB_TOOLS.map((tool) => [tool, effective(tool).mode])),
      status: { ...applied },
    })
  }

  applyAll()
  // A fault added while the app runs must reach the next ffmpeg run too.
  const unsubscribe = deps.faults.onChange(() => {
    apply('ffmpeg')
  })

  const handle: BinariesHandle = {
    tag: `${TEST_SEAM_MARKER}:binaries`,
    callsFile: options.callsFile,
    launches: () => ({
      'whisper-cli': launchOf('whisper-cli'),
      ffmpeg: launchOf('ffmpeg'),
      ffprobe: launchOf('ffprobe'),
    }),
    setMode(tool, mode, env = {}) {
      const problem = validStubMode(tool, mode)
      if (problem !== undefined) throw new Error(problem)
      choices[tool] = { mode, env }
      apply(tool)
      deps.log.record('binaries', 'setMode', { tool, mode })
    },
    calls(tool) {
      const all = readStubCalls(options.callsFile)
      return tool === undefined ? all : all.filter((call) => call.tool === tool)
    },
    clearCalls() {
      writeFileSync(options.callsFile, '')
    },
    status: () => ({ ...applied }),
  }

  return {
    handle,
    dispose() {
      unsubscribe()
      deps.whisperApplier(undefined)
      deps.ffmpegApplier?.(undefined)
    },
  }
}
