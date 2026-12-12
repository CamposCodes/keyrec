import { app } from 'electron'
import { constants, type Stats } from 'node:fs'
import { access, lstat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { KeyrecError } from '../../shared/errors'
import { createLogger, type Logger } from '../log'

// Locator for the bundled ffmpeg and ffprobe (CAP-02).
//
// Finds the two programs that ship with the app and says how to start them. Nothing here runs ffmpeg:
// CAP-07's FfmpegService starts the process from the `launch` this module returns, and owns the
// locator instance. Typical use:
//
//   const ffmpeg = createFfmpegLocator()
//   const { ffmpeg: tool } = await ffmpeg.locate()
//   const run = buildFfmpegSpawn(tool.launch, ['-hide_banner', '-y', '-i', input, ...output])
//   // spawn(run.command, run.args, { cwd: run.cwd, env: run.env, windowsHide: true }), no shell
//
// Layout (scripts/fetch-ffmpeg.mjs installs it, electron-builder.yml ships it as extraResources):
//
//   <root>/<platform>-<arch>/ffmpeg[.exe]   and   ffprobe[.exe]
//
// `<root>` is `process.resourcesPath/bin` in a packaged app and `<app>/resources/bin` in a development
// checkout (run `npm run fetch:ffmpeg` there). The two programs are the LGPL builds that
// resources/ffmpeg/VERSION.json pins (the licence texts are in licenses/ffmpeg/).
//
// Where it never looks. Not the PATH, and not an environment variable or a setting: a system ffmpeg is
// usually a GPL build and always another version, and whoever controls the place that it is searched in
// controls the program that the app runs. The only way to run something else is the test override at
// the end of this comment.
//
// Only ffmpeg is required. The app never runs ffprobe (src/main/ffmpeg/service.ts), so a package
// leaves it out (electron-builder.yml, about 140 MB of a Windows x64 install); `ffprobe` is still
// returned, unchecked, for the tests and tools of a development checkout, where `npm run
// fetch:ffmpeg` installs it next to ffmpeg.
//
// What "found" means. ffmpeg must be a regular file (a link is refused), at least `minBytes`
// long, and executable where the platform has an execute bit. It is NOT hashed here, unlike
// whisper-cli (src/main/transcription/binary.ts): electron-builder signs these programs again when the
// app is signed (the Windows .exe files and every Mach-O file on macOS), so their bytes in a release are
// not the bytes that the pin describes. The bytes are checked where they are still the pinned ones: by
// `npm run fetch:ffmpeg` (archive, then every file, then the "no --enable-gpl" guard), and a built
// package is checked with `npm run fetch:ffmpeg -- --smoke --out <package>/resources/bin`, which runs
// both programs with -version and compares the banner with the pin.
//
// Starting a process. `launch.env` is the environment of this process minus what makes a program load
// code from somewhere else (LD_PRELOAD, LD_LIBRARY_PATH, LD_AUDIT, DYLD_*) and FFREPORT, which makes
// ffmpeg write a log file wherever the variable says. `launch.cwd` is the folder of the programs, not a
// recordings folder: on Windows an optional DLL that is not found elsewhere (the GPU runtimes that
// ffmpeg probes) is searched in the working directory, and a folder that holds user files is not a place
// to load code from. So pass ABSOLUTE paths for every input and output. Never start it through a shell,
// and open only the files that KEYREC wrote: force the input format (`-f matroska,webm`) and allow no
// protocol but `file` (`-protocol_whitelist file`) as the jobs in docs/plan/02 section 5 allow.
//
// The test override. TEST-02's `binaries` seam (src/main/testing/seams/binaries.ts) finds the one setter
// below by its name and calls it with the commands of the stubs of tests/fixtures/bin, both tools at
// once, and with `undefined` to take them away:
//
//   setFfmpegBinaryOverride({
//     ffmpeg: { command: process.execPath, args: [stub], env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE } },
//     ffprobe: { ... },
//   })
//
// A tool that has an override skips the folder and every check; one that is left out is looked up as
// usual. The `env` of an override is laid over the environment of the app, minus what is scrubbed
// (below), so a stub also inherits PATH. Production code must never call it, and nothing may feed it
// from the environment, a setting or IPC. Do not rename it: the seam looks for exactly this name.

// ---------------------------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------------------------

/**
 * The builds of scripts/fetch-ffmpeg.mjs (`TARGET_KEYS`): the folder name and the file names of each.
 * macOS has no prebuilt LGPL build, so its folders come from a build of our own (see the pin file).
 */
export const FFMPEG_TARGETS = {
  'win32-x64': { ffmpeg: 'ffmpeg.exe', ffprobe: 'ffprobe.exe' },
  'win32-arm64': { ffmpeg: 'ffmpeg.exe', ffprobe: 'ffprobe.exe' },
  'darwin-arm64': { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' },
  'darwin-x64': { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' },
  'linux-x64': { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' },
  'linux-arm64': { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' },
} as const satisfies Record<string, { readonly ffmpeg: string; readonly ffprobe: string }>

export type FfmpegTarget = keyof typeof FFMPEG_TARGETS

export function isFfmpegTarget(value: string): value is FfmpegTarget {
  return Object.hasOwn(FFMPEG_TARGETS, value)
}

/** `win32-x64` for Node's `process.platform` and `process.arch`. Throws CAP_E_FFMPEG_MISSING for any other. */
export function ffmpegTargetKey(platform: string, arch: string): FfmpegTarget {
  const key = `${platform}-${arch}`
  if (!isFfmpegTarget(key)) {
    throw new KeyrecError('CAP_E_FFMPEG_MISSING', `There is no ffmpeg build for ${key}`, {
      details: { platform, arch },
    })
  }
  return key
}

/** Where the `<platform>-<arch>` folders are: next to the app's resources when packaged, in the checkout otherwise. */
export function defaultFfmpegRoot(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'bin')
    : join(app.getAppPath(), 'resources', 'bin')
}

// ---------------------------------------------------------------------------------------------
// How to start it
// ---------------------------------------------------------------------------------------------

export interface FfmpegLaunch {
  /** Absolute path of the program (or the command of a test override). Start it without a shell. */
  readonly command: string
  /** Arguments that go before the program's own. Empty for the real binaries. */
  readonly args: readonly string[]
  /** Working directory: the folder of the program. Pass absolute paths in the arguments. */
  readonly cwd: string
  /** The whole environment of the child, scrubbed of what loads code or writes files from elsewhere. */
  readonly env: Readonly<Record<string, string>>
}

/** Variables that make a program load code, or write a file, where the caller says. Upper case. */
const UNSAFE_VARIABLES: ReadonlySet<string> = new Set([
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'FFREPORT',
])

/**
 * A copy of `source` for an ffmpeg child: without LD_PRELOAD, LD_LIBRARY_PATH, LD_AUDIT, FFREPORT and
 * DYLD_* (matched without regard to case, because Windows ignores it), and with `extra` on top.
 */
export function scrubbedFfmpegEnvironment(
  source: Readonly<Record<string, string | undefined>>,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue
    const upper = name.toUpperCase()
    if (UNSAFE_VARIABLES.has(upper) || upper.startsWith('DYLD_')) continue
    env[name] = value
  }
  return { ...env, ...extra }
}

/** What to hand to `spawn` for one run. */
export interface FfmpegSpawn {
  readonly command: string
  readonly args: string[]
  readonly cwd: string
  readonly env: Record<string, string>
}

/** `toolArgs` (`-y`, `-i`, the output...) behind whatever the launch needs in front of them (a stub's script). */
export function buildFfmpegSpawn(launch: FfmpegLaunch, toolArgs: readonly string[]): FfmpegSpawn {
  return {
    command: launch.command,
    args: [...launch.args, ...toolArgs],
    cwd: launch.cwd,
    env: { ...launch.env },
  }
}

// ---------------------------------------------------------------------------------------------
// The test override
// ---------------------------------------------------------------------------------------------

const toolOverrideSchema = z.strictObject({
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().min(1).optional(),
})

/** What stands in for one program: the shape of `WhisperBinaryOverride` of TRX-07. */
export type FfmpegToolOverride = z.infer<typeof toolOverrideSchema>

const overrideSchema = z.strictObject({
  ffmpeg: toolOverrideSchema.optional(),
  ffprobe: toolOverrideSchema.optional(),
})

/** What TEST-02's `binaries` seam substitutes for ffmpeg and ffprobe. Either may be left out. */
export type FfmpegBinaryOverride = z.infer<typeof overrideSchema>

let activeOverride: FfmpegBinaryOverride | undefined

/**
 * TEST-02 only. Replaces ffmpeg and/or ffprobe with stubs for every locator that was not given an
 * override of its own; `undefined` takes them away. It throws on a malformed override. The seam looks
 * for this name.
 */
export function setFfmpegBinaryOverride(override: FfmpegBinaryOverride | undefined): void {
  activeOverride = override === undefined ? undefined : overrideSchema.parse(override)
}

// ---------------------------------------------------------------------------------------------
// The locator
// ---------------------------------------------------------------------------------------------

/** The smallest a real ffmpeg can be; the static builds are over 80 MB. Catches an empty or cut file. */
const MIN_BINARY_BYTES = 1024 * 1024

const FIX_HINT = 'Reinstall the app, or in a development checkout run "npm run fetch:ffmpeg".'

export interface LocatedTool {
  /** `override` for a tool that a test replaced. */
  readonly source: 'bundled' | 'override'
  readonly launch: FfmpegLaunch
}

export interface FfmpegLocation {
  /** `null` when both tools are overridden: no folder was looked at. */
  readonly target: FfmpegTarget | null
  /** The folder that holds the bundled programs, or `null` as above. */
  readonly dir: string | null
  readonly ffmpeg: LocatedTool
  readonly ffprobe: LocatedTool
}

export interface FfmpegLocatorDeps {
  /** Default: `process.platform` and `process.arch`. */
  readonly platform?: string
  readonly arch?: string
  /** The folder that holds the `<platform>-<arch>` folders. Default: `defaultFfmpegRoot()`. */
  readonly root?: string | (() => string)
  /** The environment the child starts from. Default: `process.env` at the time of the call. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** Used instead of the one set with `setFfmpegBinaryOverride`. */
  readonly override?: FfmpegBinaryOverride
  /** The size under which a file is not taken for ffmpeg. Default 1 MiB. */
  readonly minBytes?: number
  readonly log?: Logger
}

export interface FfmpegLocator {
  /**
   * The programs and how to run them. It throws a `KeyrecError`: CAP_E_FFMPEG_MISSING, with every
   * problem found in the message. The result of a successful search is kept, so a second call costs
   * nothing; an error is never kept, so a repaired install works without a restart. Call it once at
   * start-up and catch what it throws: a module's `ready` hook that throws stops the app.
   */
  locate(): Promise<FfmpegLocation>
  /** Forgets the result of the search. */
  reset(): void
}

interface Verified {
  readonly target: FfmpegTarget
  readonly dir: string
}

/** What is wrong with one program, or `undefined` when it is fine. */
async function problemWith(
  file: string,
  name: string,
  platform: string,
  minBytes: number,
): Promise<string | undefined> {
  let info: Stats
  try {
    info = await lstat(file)
  } catch {
    return `${name} is missing`
  }
  if (!info.isFile()) return `${name} is not a regular file`
  if (info.size < minBytes) return `${name} is only ${info.size} bytes, too small to be ffmpeg`
  if (platform !== 'win32') {
    try {
      await access(file, constants.X_OK)
    } catch {
      return `${name} is not executable`
    }
  }
  return undefined
}

export function createFfmpegLocator(deps: FfmpegLocatorDeps = {}): FfmpegLocator {
  const log = deps.log ?? createLogger('ffmpeg.locate')
  const minBytes = deps.minBytes ?? MIN_BINARY_BYTES
  const environment = (): Readonly<Record<string, string | undefined>> => deps.env ?? process.env
  const rootFolder = (): string => {
    const root = deps.root ?? defaultFfmpegRoot
    return typeof root === 'function' ? root() : root
  }

  let verified: Verified | undefined
  // A search in progress, by the tools it covers, so that two calls at once make one search.
  const inFlight = new Map<string, Promise<Verified>>()

  /** Looks at the folder of this machine's target for the tools that no override covers. */
  function verify(wanted: readonly ('ffmpeg' | 'ffprobe')[]): Promise<Verified> {
    const key = wanted.join('+')
    const running = inFlight.get(key)
    if (running !== undefined) return running
    const search = (async (): Promise<Verified> => {
      const platform = deps.platform ?? process.platform
      const target = ffmpegTargetKey(platform, deps.arch ?? process.arch)
      const dir = join(rootFolder(), target)
      const problems: string[] = []
      for (const tool of wanted) {
        const name = FFMPEG_TARGETS[target][tool]
        const problem = await problemWith(join(dir, name), name, platform, minBytes)
        if (problem !== undefined) problems.push(problem)
      }
      if (problems.length > 0) {
        throw new KeyrecError(
          'CAP_E_FFMPEG_MISSING',
          `ffmpeg for ${target} cannot be used: ${problems.join('; ')}. ${FIX_HINT}`,
          { details: { target, problems: problems.length } },
        )
      }
      log.info('ffmpeg located', { target, dir })
      return { target, dir }
    })().finally(() => {
      inFlight.delete(key)
    })
    inFlight.set(key, search)
    return search
  }

  function overridden(tool: FfmpegToolOverride): LocatedTool {
    return {
      source: 'override',
      launch: {
        command: tool.command,
        args: [...(tool.args ?? [])],
        cwd: tool.cwd ?? dirname(tool.command),
        env: scrubbedFfmpegEnvironment(environment(), tool.env),
      },
    }
  }

  // The folder of this machine's target, with nothing in it checked: where ffprobe would be.
  function place(): Verified {
    const target = ffmpegTargetKey(deps.platform ?? process.platform, deps.arch ?? process.arch)
    return { target, dir: join(rootFolder(), target) }
  }

  function bundled(found: Verified, tool: 'ffmpeg' | 'ffprobe'): LocatedTool {
    return {
      source: 'bundled',
      launch: {
        command: join(found.dir, FFMPEG_TARGETS[found.target][tool]),
        args: [],
        cwd: found.dir,
        env: scrubbedFfmpegEnvironment(environment()),
      },
    }
  }

  return {
    async locate() {
      const override: FfmpegBinaryOverride = deps.override ?? activeOverride ?? {}
      let found: Verified | undefined
      // Only ffmpeg is checked, and a good search is kept. ffprobe needs no more than the folder.
      if (override.ffmpeg === undefined) found = verified ??= await verify(['ffmpeg'])
      else if (override.ffprobe === undefined) found = place()
      const tool = (name: 'ffmpeg' | 'ffprobe'): LocatedTool => {
        const replacement = override[name]
        if (replacement !== undefined) return overridden(replacement)
        if (found === undefined) throw new Error(`ffmpeg locator: ${name} was not searched for`)
        return bundled(found, name)
      }
      return {
        target: found?.target ?? null,
        dir: found?.dir ?? null,
        ffmpeg: tool('ffmpeg'),
        ffprobe: tool('ffprobe'),
      }
    },

    reset() {
      verified = undefined
    },
  }
}
