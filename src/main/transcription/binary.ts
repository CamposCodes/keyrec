import { app } from 'electron'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { access, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import whisperPin from '../../../resources/whisper/VERSION.json'
import { KeyrecError } from '../../shared/errors'
import { createLogger, type Logger } from '../log'

// whisper-cli resolver and backend probe (TRX-07).
//
// Finds the whisper-cli that ships with the app, proves that it is the build TRX-04 made, and says
// how to start it. Nothing here transcribes: TRX-09 spawns the process from the `launch` this module
// returns, and TRX-10 owns the resolver instance. Typical use:
//
//   const whisper = createWhisperBinaryResolver()
//   const resolved = await whisper.resolve({ preferCpu: !settings.useGpu })
//   const run = buildWhisperSpawn(resolved, ['-m', model, '-f', wav, '-l', 'auto', '-oj', ...])
//   // spawn(run.command, run.args, { cwd: run.cwd, env: run.env, windowsHide: true }), no shell
//   // a GPU run that dies abnormally: whisper.disableGpu('exit code 139'), then resolve() and retry
//
// Layout (TRX-04, scripts/whisper/build.manifest.mjs; installed by `npm run fetch:whisper`, shipped
// by the extraResources of electron-builder.yml):
//
//   <root>/<platform>-<arch>/whisper-cli[.exe]   the entry, plus the ggml and whisper libraries
//   <root>/<platform>-<arch>/MANIFEST.json       what TRX-04 packed: whisper.cpp commit, backends,
//                                                and the size and SHA-256 of every other file
//
// `<root>` is `process.resourcesPath/whisper` in a packaged app and `<app>/resources/whisper` in a
// development checkout. Nothing in the environment or in a setting can point it elsewhere, because
// whoever controls the folder controls the code that runs: the only way to run something else is
// the test override at the end of this comment.
//
// What "verified" means. Every file in the folder must be in MANIFEST.json with the listed size and
// SHA-256, and the folder may hold nothing else (a stray .dll or .so would be loaded: Windows and
// ELF resolve a program's libraries from its own folder first, and ggml loads every
// `ggml-<backend>-*` module it finds there). The manifest must describe this target and the whisper.cpp
// commit that resources/whisper/VERSION.json pins, which is bundled into the app, so an old or
// foreign build is refused too. That makes the check proof against corruption, a partial update and
// a stale folder. It cannot stop someone who can write to the folder and rewrite MANIFEST.json as
// well: that needs the code signature, which the operating system checks.
//
// The signing contract. MANIFEST.json holds the hashes of the bytes TRX-04 packed, after its own
// signing step. The check therefore only holds when nothing changes those bytes later, and
// electron-builder does: it re-signs `whisper-cli.exe` on Windows (extra resources get the same
// treatment as the app's own exe) and every Mach-O file on macOS. A re-signed binary has other
// bytes, so this check would refuse a release build. The pipeline has to leave them alone
// (`win.signExts: ["!whisper-cli.exe"]`, `mac.signIgnore: ["/Contents/Resources/whisper/"]`, and the
// binaries signed once by whisper-build.yml with `sign: true`). The sections "From TRX-04" and
// "From TRX-07" of docs/plan/CHANGE-REQUESTS.md carry this for ARCH-15 and ARCH-17. A mismatch is
// reported as TRX_E_BINARY_CHECKSUM.
//
// Starting the process. `launch.env` is the environment of this process minus what makes the child
// load code from somewhere else: GGML_BACKEND_PATH (ggml loads one more backend from that path),
// LD_PRELOAD, LD_LIBRARY_PATH, LD_AUDIT and DYLD_*. `launch.cwd` is the folder of the verified
// binary, because ggml also searches the working directory for backend modules, and a recordings
// or downloads folder is not a place to load code from. Pass `-l auto` (whisper-cli defaults to
// English), and never start it through a shell.
//
// The backend probe. whisper-cli has no flag that lists devices, and `--help` exits before any
// backend is loaded. But it checks that its input files exist, then calls ggml_backend_load_all(),
// then loads the model. So the probe runs it on a throw-away file that is not a model: a healthy
// binary loads its backends, prints what it found and stops with "failed to initialize whisper
// context" and exit code 3 (read in examples/cli/cli.cpp at the pinned commit, and seen in real
// runs of the win32-x64 and linux-x64 builds). Anything else, a crash, a hang or another exit code,
// means the binary cannot start on this machine. It also needs at least one device (the CPU): a
// build whose modules are gone gets as far as the model with none. The
// probe needs no model, so it can run before the first download. It does not exercise the GPU
// itself, which needs a model: a run that dies on the GPU is reported by the caller through
// `disableGpu`. `-ng` does not keep ggml from loading the Vulkan module, so it helps with a GPU
// that fails when used, not with a driver that crashes while it is enumerated.
//
// The test override. TEST-02's `binaries` seam calls `setWhisperBinaryOverride` with the command of
// a stub, which skips the folder, the manifest and the probe. Production code must never call it
// and nothing may feed it from the environment, a setting or IPC.

// ---------------------------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------------------------

/**
 * The builds of scripts/whisper/build.targets.mjs. `dynamicBackends` is true where ggml loads its
 * backends as modules from the binary's folder (Windows and Linux) and false where they are linked
 * in (macOS). binary.test.ts compares this table with the build script.
 */
export const WHISPER_TARGETS = {
  'win32-x64': { entry: 'whisper-cli.exe', dynamicBackends: true },
  'win32-arm64': { entry: 'whisper-cli.exe', dynamicBackends: true },
  'darwin-arm64': { entry: 'whisper-cli', dynamicBackends: false },
  'darwin-x64': { entry: 'whisper-cli', dynamicBackends: false },
  'linux-x64': { entry: 'whisper-cli', dynamicBackends: true },
  'linux-arm64': { entry: 'whisper-cli', dynamicBackends: true },
} as const satisfies Record<string, { readonly entry: string; readonly dynamicBackends: boolean }>

export type WhisperTarget = keyof typeof WHISPER_TARGETS

export function isWhisperTarget(value: string): value is WhisperTarget {
  return Object.hasOwn(WHISPER_TARGETS, value)
}

/** `win32-x64` for Node's `process.platform` and `process.arch`. Throws TRX_E_BINARY_MISSING for any other. */
export function whisperTargetKey(platform: string, arch: string): WhisperTarget {
  const key = `${platform}-${arch}`
  if (!isWhisperTarget(key)) {
    throw new KeyrecError('TRX_E_BINARY_MISSING', `There is no whisper-cli build for ${key}`, {
      details: { platform, arch },
    })
  }
  return key
}

/** Where the whisper folders are: next to the app's resources when packaged, in the checkout otherwise. */
export function defaultWhisperRoot(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'whisper')
    : join(app.getAppPath(), 'resources', 'whisper')
}

// ---------------------------------------------------------------------------------------------
// How to start it
// ---------------------------------------------------------------------------------------------

export interface WhisperLaunch {
  /** Absolute path of whisper-cli (or the command of a test override). Start it without a shell. */
  readonly command: string
  /** Arguments that go before whisper-cli's own. Empty for the real binary. */
  readonly args: readonly string[]
  /** Working directory: the folder of the verified binary. */
  readonly cwd: string
  /** The whole environment of the child, scrubbed of what loads code from elsewhere. */
  readonly env: Readonly<Record<string, string>>
}

/** Variables that make a program load code from a place of the caller's choosing. Upper case. */
const CODE_LOADING_VARIABLES: ReadonlySet<string> = new Set([
  'GGML_BACKEND_PATH',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
])

/**
 * A copy of `source` for a whisper-cli child: without GGML_BACKEND_PATH, LD_PRELOAD,
 * LD_LIBRARY_PATH, LD_AUDIT and DYLD_* (matched without regard to case, because Windows ignores it),
 * and with `extra` on top. A user's llama.cpp or an AppImage launcher often leaves LD_LIBRARY_PATH
 * pointing at another libggml, which would shadow the one that ships with the app.
 */
export function scrubbedEnvironment(
  source: Readonly<Record<string, string | undefined>>,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue
    const upper = name.toUpperCase()
    if (CODE_LOADING_VARIABLES.has(upper) || upper.startsWith('DYLD_')) continue
    env[name] = value
  }
  return { ...env, ...extra }
}

// ---------------------------------------------------------------------------------------------
// MANIFEST.json
// ---------------------------------------------------------------------------------------------

const MANIFEST_NAME = 'MANIFEST.json'
const MAX_MANIFEST_BYTES = 1024 * 1024
/** The real folders hold about 25 files. A folder with ten times as many is not one of ours. */
const MAX_ENTRIES = 256
/** What a file manager leaves behind and what no loader reads. */
const HARMLESS_FILES: ReadonlySet<string> = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

/** A relative path as TRX-04 writes it: `/` separators, no `..`, no drive letter. */
function isSafeRelativePath(value: string): boolean {
  if (value === '' || value.length > 260 || value.includes('\0') || value.includes('\\'))
    return false
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

// Only what the check relies on is held to a shape. The rest of what TRX-04 writes (toolchain,
// smoke results, the CI run) is for people, and zod drops it.
const manifestSchema = z.object({
  schemaVersion: z.literal(1),
  component: z.literal('whisper-cli'),
  target: z.string(),
  entry: z.string(),
  whisperCpp: z.object({ tag: z.string(), commit: z.string().regex(/^[0-9a-f]{40}$/) }),
  build: z
    .object({
      backends: z
        .object({ gpu: z.array(z.string()).default([]), blas: z.array(z.string()).default([]) })
        .optional(),
    })
    .optional(),
  files: z
    .array(
      z.object({
        path: z.string().refine(isSafeRelativePath, 'must be a relative path inside the folder'),
        bytes: z.int().nonnegative(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1),
})

export type WhisperManifest = z.infer<typeof manifestSchema>

export interface WhisperPin {
  readonly tag: string
  readonly commit: string
}

const FIX_HINT = 'Reinstall the app, or in a development checkout run "npm run fetch:whisper".'

type ProblemCode = 'TRX_E_BINARY_MISSING' | 'TRX_E_BINARY_CHECKSUM'

interface Problem {
  readonly code: ProblemCode
  readonly text: string
}

/** Throws the one error that stands for a list of problems: a changed file outranks a missing one. */
function failWith(problems: readonly Problem[], target: string): never {
  const code: ProblemCode = problems.some((problem) => problem.code === 'TRX_E_BINARY_CHECKSUM')
    ? 'TRX_E_BINARY_CHECKSUM'
    : 'TRX_E_BINARY_MISSING'
  const shown = problems.slice(0, 5).map((problem) => problem.text)
  const more = problems.length > shown.length ? `; and ${problems.length - shown.length} more` : ''
  throw new KeyrecError(
    code,
    `whisper-cli for ${target} cannot be used: ${shown.join('; ')}${more}. ${FIX_HINT}`,
    { details: { target, problems: problems.length } },
  )
}

function missing(text: string): Problem {
  return { code: 'TRX_E_BINARY_MISSING', text }
}

function changed(text: string): Problem {
  return { code: 'TRX_E_BINARY_CHECKSUM', text }
}

interface FolderEntry {
  /** Path inside the folder, with `/` separators. */
  readonly rel: string
  readonly abs: string
  /** `other` is a link, a device or anything else that is neither a file nor a folder. */
  readonly kind: 'file' | 'directory' | 'other'
}

/** Everything under `root`, links not followed. Throws TRX_E_BINARY_MISSING if `root` cannot be read. */
async function listFolder(root: string, target: string): Promise<FolderEntry[]> {
  const found: FolderEntry[] = []
  const visit = async (current: string, prefix: string): Promise<void> => {
    for (const item of await readdir(current, { withFileTypes: true })) {
      const rel = prefix === '' ? item.name : `${prefix}/${item.name}`
      const abs = join(current, item.name)
      const kind = item.isDirectory() ? 'directory' : item.isFile() ? 'file' : 'other'
      found.push({ rel, abs, kind })
      if (found.length > MAX_ENTRIES) {
        failWith([changed(`the folder holds more than ${MAX_ENTRIES} entries`)], target)
      }
      if (kind === 'directory') await visit(abs, rel)
    }
  }
  try {
    await visit(root, '')
  } catch (error) {
    if (error instanceof KeyrecError) throw error
    failWith([missing('the folder is missing or cannot be read')], target)
  }
  return found.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
}

async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file) as AsyncIterable<Buffer>) hash.update(chunk)
  return hash.digest('hex')
}

interface FileStamp {
  readonly size: number
  readonly mtimeMs: number
  readonly ctimeMs: number
}

function sameStamps(a: ReadonlyMap<string, FileStamp>, b: ReadonlyMap<string, FileStamp>): boolean {
  if (a.size !== b.size) return false
  for (const [rel, left] of a) {
    const right = b.get(rel)
    if (
      right?.size !== left.size ||
      right.mtimeMs !== left.mtimeMs ||
      right.ctimeMs !== left.ctimeMs
    ) {
      return false
    }
  }
  return true
}

/** A folder that passed the check, with what it takes to know that it still would. */
export interface VerifiedWhisper {
  readonly dir: string
  readonly entryPath: string
  readonly manifest: WhisperManifest
  readonly manifestSha256: string
  readonly stamps: ReadonlyMap<string, FileStamp>
  /** True when this verification hashed the files, false when an earlier one was still good. */
  readonly hashed: boolean
}

interface VerifyInput {
  readonly dir: string
  readonly target: WhisperTarget
  readonly pin: WhisperPin
  readonly platform: string
  /** The result of an earlier call: its hashes are reused while no file has changed. */
  readonly previous: VerifiedWhisper | undefined
}

async function readManifest(
  file: string,
  target: string,
): Promise<{ manifest: WhisperManifest; sha256: string }> {
  const bytes = await readFile(file)
  if (bytes.length > MAX_MANIFEST_BYTES) {
    failWith([changed(`${MANIFEST_NAME} is larger than ${MAX_MANIFEST_BYTES} bytes`)], target)
  }
  let json: unknown
  try {
    json = JSON.parse(bytes.toString('utf8'))
  } catch {
    return failWith([changed(`${MANIFEST_NAME} is not valid JSON`)], target)
  }
  const parsed = manifestSchema.safeParse(json)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where =
      issue === undefined || issue.path.length === 0 ? '' : ` at ${issue.path.join('.')}`
    return failWith([changed(`${MANIFEST_NAME} is not a whisper-cli manifest${where}`)], target)
  }
  return { manifest: parsed.data, sha256: createHash('sha256').update(bytes).digest('hex') }
}

/** What the manifest says about itself, against what this build of the app expects. */
function checkManifestMeaning(
  manifest: WhisperManifest,
  target: WhisperTarget,
  pin: WhisperPin,
): Problem[] {
  const problems: Problem[] = []
  if (manifest.target !== target) {
    problems.push(changed(`${MANIFEST_NAME} is for ${manifest.target}, not ${target}`))
  }
  if (manifest.whisperCpp.commit !== pin.commit) {
    problems.push(
      changed(
        `the folder holds whisper.cpp ${manifest.whisperCpp.tag} (${manifest.whisperCpp.commit.slice(0, 12)}), ` +
          `but this app pins ${pin.tag} (${pin.commit.slice(0, 12)})`,
      ),
    )
  }
  const entry = WHISPER_TARGETS[target].entry
  if (manifest.entry !== entry) {
    problems.push(changed(`the entry is "${manifest.entry}", it must be "${entry}"`))
  }
  const seen = new Set<string>()
  for (const file of manifest.files) {
    if (seen.has(file.path)) problems.push(changed(`${file.path} is listed twice`))
    seen.add(file.path)
  }
  if (!seen.has(entry)) problems.push(changed(`${entry} is not listed in ${MANIFEST_NAME}`))
  if (seen.has(MANIFEST_NAME)) problems.push(changed(`${MANIFEST_NAME} must not list itself`))
  return problems
}

/**
 * Checks one whisper folder against its MANIFEST.json. It throws a `KeyrecError`:
 * TRX_E_BINARY_MISSING when something that should be there is not, TRX_E_BINARY_CHECKSUM when
 * something is there that should not be, or is not what the manifest says.
 */
async function verifyFolder(input: VerifyInput): Promise<VerifiedWhisper> {
  const { dir, target, pin, platform, previous } = input
  const entries = await listFolder(dir, target)

  const manifestEntry = entries.find((item) => item.rel === MANIFEST_NAME)
  if (manifestEntry === undefined) {
    return failWith([missing(`${MANIFEST_NAME} is missing`)], target)
  }
  if (manifestEntry.kind !== 'file') {
    return failWith([changed(`${MANIFEST_NAME} is not a regular file`)], target)
  }
  const { manifest, sha256: manifestSha256 } = await readManifest(manifestEntry.abs, target)

  const problems = checkManifestMeaning(manifest, target, pin)
  const listed = new Map(manifest.files.map((file) => [file.path, file]))
  const present = new Map(entries.map((item) => [item.rel, item]))

  // What is there that should not be. Folders are fine; their files are checked on their own.
  for (const item of entries) {
    if (item.kind === 'directory' || item.rel === MANIFEST_NAME || listed.has(item.rel)) continue
    if (HARMLESS_FILES.has(item.rel.slice(item.rel.lastIndexOf('/') + 1))) continue
    problems.push(changed(`${item.rel} is not in ${MANIFEST_NAME}`))
  }

  // What should be there, and as big as promised. Hashing only starts when all of this holds.
  const stamps = new Map<string, FileStamp>()
  for (const file of manifest.files) {
    const item = present.get(file.path)
    if (item === undefined) {
      problems.push(missing(`${file.path} is missing`))
    } else if (item.kind !== 'file') {
      problems.push(changed(`${file.path} is not a regular file`))
    } else {
      const info = await stat(item.abs)
      stamps.set(file.path, { size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs })
      if (info.size !== file.bytes) {
        problems.push(
          changed(`${file.path} is ${info.size} bytes, the manifest says ${file.bytes}`),
        )
      }
    }
  }

  const entryPath = join(dir, WHISPER_TARGETS[target].entry)
  if (problems.length === 0 && platform !== 'win32') {
    try {
      await access(entryPath, constants.X_OK)
    } catch {
      problems.push(missing(`${WHISPER_TARGETS[target].entry} is not executable`))
    }
  }
  if (problems.length > 0) failWith(problems, target)

  const unchanged =
    previous?.dir === dir &&
    previous.manifestSha256 === manifestSha256 &&
    sameStamps(previous.stamps, stamps)
  if (!unchanged) {
    for (const file of manifest.files) {
      const actual = await sha256OfFile(join(dir, ...file.path.split('/')))
      if (actual !== file.sha256) problems.push(changed(`${file.path} does not match its SHA-256`))
    }
    if (problems.length > 0) failWith(problems, target)
  }
  return { dir, entryPath, manifest, manifestSha256, stamps, hashed: !unchanged }
}

// ---------------------------------------------------------------------------------------------
// The backend probe
// ---------------------------------------------------------------------------------------------

export interface BackendProbeResult {
  /** whisper-cli started, loaded its backends and got as far as the model. */
  readonly ok: boolean
  /** Why it did not. Empty when it did. */
  readonly reason: string
  /** The backends ggml reported loading as modules (`CPU`, `Vulkan`). Empty for a linked-in build. */
  readonly loadedBackends: readonly string[]
  /** The number of devices whisper-cli counted (the CPU is one), or null if it did not say. */
  readonly devices: number | null
  /** The last lines it printed (of the first 64 KiB) when the probe failed. For the log only. */
  readonly detail: string
}

export interface BackendProbeContext {
  readonly target: WhisperTarget
  readonly dynamicBackends: boolean
}

/** Runs whisper-cli to see whether its backends load. Tests pass a fake instead. */
export type BackendProbe = (
  launch: WhisperLaunch,
  context: BackendProbeContext,
) => Promise<BackendProbeResult>

/** The probe gives a driver this long to start. A broken one hangs, a slow one takes a few seconds. */
export const PROBE_TIMEOUT_MS = 30_000
const PROBE_STDERR_LIMIT = 64 * 1024

// Not a model, and not a hostile one either: its first four bytes are not the ggml magic number,
// which whisper_model_load checks before it parses anything else, so none of the header parsing
// that whisper.cpp's open memory-safety issues are about (docs/plan/03, section 1) is reached.
const PROBE_MODEL_BYTES = Buffer.from('KEYREC backend probe: this is not a ggml model.\n')

/** The exit code of whisper-cli when the model cannot be loaded (examples/cli/cli.cpp, v1.9.6). */
const EXIT_NO_CONTEXT = 3
const CONTEXT_FAILED = /failed to initialize whisper context/
const LOADED_BACKEND = /load_backend: loaded (\S+) backend from /g
const DEVICE_COUNT = /\bdevices\s*=\s*(\d+)/

/** A valid 16 kHz mono WAV of 0.1 s of silence. whisper-cli must find the file; it never gets to read it. */
function probeWav(): Buffer {
  const dataBytes = 1600 * 2
  const wav = Buffer.alloc(44 + dataBytes)
  wav.write('RIFF', 0, 'ascii')
  wav.writeUInt32LE(36 + dataBytes, 4)
  wav.write('WAVEfmt ', 8, 'ascii')
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20) // PCM
  wav.writeUInt16LE(1, 22) // mono
  wav.writeUInt32LE(16_000, 24)
  wav.writeUInt32LE(32_000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36, 'ascii')
  wav.writeUInt32LE(dataBytes, 40)
  return wav
}

/** What happened to a probe process. */
export interface ProbeRun {
  readonly code: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  /** Set when the process could not be started at all. */
  readonly spawnError: string | undefined
  readonly stderr: string
}

/** `139`, or `3221225477 (0xC0000005)` for a Windows crash code. */
function formatExitCode(code: number): string {
  return code > 0xffff || code < 0
    ? `${code} (0x${(code >>> 0).toString(16).toUpperCase()})`
    : `${code}`
}

function lastLines(text: string, count: number): string {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '')
  return lines.slice(-count).join('\n').slice(-500)
}

function failedProbe(reason: string, detail = ''): BackendProbeResult {
  return { ok: false, reason, loadedBackends: [], devices: null, detail }
}

/** Reads what a probe process did. Pure, so that a test can feed it the output of any whisper-cli. */
export function interpretLoadProbe(run: ProbeRun, timeoutMs: number): BackendProbeResult {
  const detail = lastLines(run.stderr, 4)
  if (run.spawnError !== undefined) {
    return failedProbe(`whisper-cli could not be started (${run.spawnError})`, detail)
  }
  if (run.timedOut) {
    return failedProbe(
      `whisper-cli did not finish within ${Math.round(timeoutMs / 1000)} s`,
      detail,
    )
  }
  if (run.signal !== null) {
    return failedProbe(`whisper-cli was killed by ${run.signal}`, detail)
  }
  if (run.code !== EXIT_NO_CONTEXT) {
    const code = run.code === null ? 'none' : formatExitCode(run.code)
    return failedProbe(`whisper-cli exited with code ${code} before it reached the model`, detail)
  }
  if (!CONTEXT_FAILED.test(run.stderr)) {
    return failedProbe('whisper-cli stopped before it tried to load the model', detail)
  }
  const loadedBackends = [...run.stderr.matchAll(LOADED_BACKEND)].flatMap((match) => match[1] ?? [])
  const count = DEVICE_COUNT.exec(run.stderr)?.[1]
  const devices = count === undefined ? null : Number(count)
  // Without a CPU module whisper-cli still gets as far as the model, and then it has nothing to
  // run on. A run of the real binary with its modules removed ends like this, with exit code 3.
  if (devices === 0) {
    return failedProbe('whisper-cli found no backend to compute on, not even the CPU one', detail)
  }
  return { ok: true, reason: '', loadedBackends, devices, detail: '' }
}

function runProbeProcess(
  launch: WhisperLaunch,
  extraArgs: readonly string[],
  timeoutMs: number,
): Promise<ProbeRun> {
  return new Promise((resolve) => {
    let stderr = ''
    let timedOut = false
    let settled = false
    let kill: (() => void) | undefined
    const timer = setTimeout(() => {
      timedOut = true
      kill?.()
    }, timeoutMs)
    const settle = (code: number | null, signal: string | null, spawnError?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code, signal, timedOut, spawnError, stderr })
    }

    try {
      const child = spawn(launch.command, [...launch.args, ...extraArgs], {
        cwd: launch.cwd,
        env: launch.env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      kill = () => {
        child.kill('SIGKILL')
      }
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        // The lines that matter come first. Keep reading afterwards so that the child never blocks.
        if (stderr.length < PROBE_STDERR_LIMIT) stderr += chunk
      })
      child.on('error', (error) => {
        settle(null, null, error.message)
      })
      child.on('close', (code, signal) => {
        settle(code, signal)
      })
    } catch (error) {
      settle(null, null, messageOf(error))
    }
  })
}

export interface LoadProbeOptions {
  readonly timeoutMs?: number
}

/**
 * The default probe (see the comment at the top): runs `launch` on a file that is not a model and
 * reads what it printed. It leaves nothing behind.
 */
export async function runLoadProbe(
  launch: WhisperLaunch,
  options: LoadProbeOptions = {},
): Promise<BackendProbeResult> {
  const timeoutMs = options.timeoutMs ?? PROBE_TIMEOUT_MS
  const scratch = await mkdtemp(join(tmpdir(), 'keyrec-whisper-probe-'))
  try {
    const model = join(scratch, 'probe-model.bin')
    const audio = join(scratch, 'probe.wav')
    await writeFile(model, PROBE_MODEL_BYTES)
    await writeFile(audio, probeWav())
    return interpretLoadProbe(
      await runProbeProcess(launch, ['-m', model, '-f', audio], timeoutMs),
      timeoutMs,
    )
  } finally {
    // The process may hold a handle for a moment after it was killed, on Windows.
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(
      () => undefined,
    )
  }
}

// ---------------------------------------------------------------------------------------------
// The test override
// ---------------------------------------------------------------------------------------------

const overrideSchema = z.strictObject({
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().min(1).optional(),
})

/**
 * What TEST-02's `binaries` seam substitutes for whisper-cli:
 * `{ command: process.execPath, args: [stubPath], env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE } }`.
 */
export type WhisperBinaryOverride = z.infer<typeof overrideSchema>

let activeOverride: WhisperBinaryOverride | undefined

/**
 * TEST-02 only. Replaces whisper-cli with a stub for every resolver that was not given an
 * override of its own; `undefined` removes it. It throws on a malformed override.
 */
export function setWhisperBinaryOverride(override: WhisperBinaryOverride | undefined): void {
  activeOverride = override === undefined ? undefined : overrideSchema.parse(override)
}

// ---------------------------------------------------------------------------------------------
// The resolver
// ---------------------------------------------------------------------------------------------

export type GpuApi = 'vulkan' | 'metal'

export interface BackendDecision {
  /** What whisper-cli will compute on, as far as the probe can tell. */
  readonly kind: 'gpu' | 'cpu'
  /** The GPU API in use when `kind` is `gpu`. */
  readonly gpu: GpuApi | null
  /** Arguments for whisper-cli that carry the decision: `-ng` when the CPU is forced. */
  readonly args: readonly string[]
  /** One sentence for the log and for diagnostics. */
  readonly reason: string
}

export interface ResolvedWhisper {
  readonly source: 'bundled' | 'override'
  /** `null` for an override. */
  readonly target: WhisperTarget | null
  readonly launch: WhisperLaunch
  readonly backend: BackendDecision
  /** The whisper.cpp release the folder holds. `null` for an override. */
  readonly version: WhisperPin | null
  /** What the start-up probe found. `null` for an override. */
  readonly probe: BackendProbeResult | null
}

export interface WhisperResolveOptions {
  /** Compute on the CPU even where a GPU works, for a user who switched the GPU off. */
  readonly preferCpu?: boolean
}

export interface WhisperBinaryResolver {
  /**
   * The verified binary and how to run it. It throws a `KeyrecError`: TRX_E_BINARY_MISSING or
   * TRX_E_BINARY_CHECKSUM (see verifyFolder). Hashes and the probe are kept, so a second call is
   * cheap; an error is never kept, so a repaired install works without a restart. Call it once at
   * start-up, and catch what it throws: a module's `ready` hook that throws stops the app. The
   * first call hashes the folder and runs the probe, which takes well under a second, or up to
   * PROBE_TIMEOUT_MS when a graphics driver hangs, so do not make a window wait for it.
   */
  resolve(options?: WhisperResolveOptions): Promise<ResolvedWhisper>
  /** A run on the GPU failed: use the CPU from now on. Cleared by `reset`. */
  disableGpu(reason: string): void
  /** Forgets the verification, the probe and `disableGpu`. */
  reset(): void
}

export interface WhisperResolverDeps {
  /** Default: `process.platform` and `process.arch`. */
  readonly platform?: string
  readonly arch?: string
  /** The folder that holds the `<platform>-<arch>` folders. Default: `defaultWhisperRoot()`. */
  readonly root?: string | (() => string)
  /** The environment the child starts from. Default: `process.env` at the time of the call. */
  readonly env?: Readonly<Record<string, string | undefined>>
  /** The whisper.cpp release to insist on. Default: resources/whisper/VERSION.json. */
  readonly pin?: WhisperPin
  readonly probe?: BackendProbe
  /** Used instead of the one set with `setWhisperBinaryOverride`. */
  readonly override?: WhisperBinaryOverride
  readonly log?: Logger
}

/** The GPU API a manifest says its build has, if it is one this module knows. */
function gpuApiOf(manifest: WhisperManifest): GpuApi | null {
  const names = manifest.build?.backends?.gpu ?? []
  if (names.includes('vulkan')) return 'vulkan'
  if (names.includes('metal')) return 'metal'
  return null
}

/**
 * Whether the probe saw a usable GPU. Where backends are modules, the GPU module must have loaded
 * and ggml must have counted a device besides the CPU (the module can load and find no device, as
 * in a container). Where they are linked in, nothing in the probe's output tells a device apart,
 * so the build's own GPU backend is taken as present and whisper-cli picks at run time.
 */
function sawGpu(api: GpuApi, dynamicBackends: boolean, probe: BackendProbeResult): boolean {
  if (!dynamicBackends) return true
  const loaded = probe.loadedBackends.some((name) => name.toLowerCase() === api)
  return loaded && (probe.devices === null || probe.devices > 1)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createWhisperBinaryResolver(deps: WhisperResolverDeps = {}): WhisperBinaryResolver {
  const log = deps.log ?? createLogger('transcription.binary')
  const probeBackend: BackendProbe = deps.probe ?? ((launch) => runLoadProbe(launch))
  const pin: WhisperPin = deps.pin ?? {
    tag: whisperPin.whisperCpp.tag,
    commit: whisperPin.whisperCpp.commit,
  }
  const environment = (): Readonly<Record<string, string | undefined>> => deps.env ?? process.env
  const rootFolder = (): string => {
    const root = deps.root ?? defaultWhisperRoot
    return typeof root === 'function' ? root() : root
  }

  let verified: VerifiedWhisper | undefined
  let verifying: Promise<VerifiedWhisper> | undefined
  let probed: { readonly key: string; readonly result: Promise<BackendProbeResult> } | undefined
  let gpuOffReason: string | undefined

  function verify(target: WhisperTarget): Promise<VerifiedWhisper> {
    verifying ??= (async () => {
      try {
        const result = await verifyFolder({
          dir: join(rootFolder(), target),
          target,
          pin,
          platform: deps.platform ?? process.platform,
          previous: verified,
        })
        if (result.hashed) {
          log.info('whisper-cli verified', {
            target,
            version: result.manifest.whisperCpp.tag,
            files: result.manifest.files.length,
          })
        }
        verified = result
        return result
      } catch (error) {
        verified = undefined
        throw error
      } finally {
        verifying = undefined
      }
    })()
    return verifying
  }

  function probeOnce(target: WhisperTarget, folder: VerifiedWhisper): Promise<BackendProbeResult> {
    const key = `${folder.dir}\n${folder.manifestSha256}`
    if (probed?.key !== key) {
      const launch: WhisperLaunch = {
        command: folder.entryPath,
        args: [],
        cwd: folder.dir,
        env: scrubbedEnvironment(environment()),
      }
      const context: BackendProbeContext = {
        target,
        dynamicBackends: WHISPER_TARGETS[target].dynamicBackends,
      }
      const result = Promise.resolve()
        .then(() => probeBackend(launch, context))
        .catch((error: unknown) => failedProbe(`the probe could not run (${messageOf(error)})`))
        .then((outcome) => {
          if (outcome.ok) {
            log.info('whisper-cli passed the start-up probe', {
              target,
              backends: outcome.loadedBackends,
              devices: outcome.devices,
            })
          } else {
            log.warn('whisper-cli failed the start-up probe, so the CPU backend is used', {
              target,
              reason: outcome.reason,
              detail: outcome.detail,
            })
          }
          return outcome
        })
      probed = { key, result }
    }
    return probed.result
  }

  function decide(
    target: WhisperTarget,
    folder: VerifiedWhisper,
    probe: BackendProbeResult,
    options: WhisperResolveOptions,
  ): BackendDecision {
    const forced = (reason: string): BackendDecision => ({
      kind: 'cpu',
      gpu: null,
      args: ['-ng'],
      reason,
    })
    const api = gpuApiOf(folder.manifest)
    // A build without a GPU backend has nothing to switch off, so its command line stays the same.
    if (api === null) {
      return { kind: 'cpu', gpu: null, args: [], reason: 'this build has no GPU backend' }
    }
    if (gpuOffReason !== undefined) return forced(`the GPU was switched off (${gpuOffReason})`)
    if (options.preferCpu === true) return forced('the GPU is switched off in the settings')
    if (!probe.ok) return forced(`the start-up probe failed (${probe.reason})`)
    if (!sawGpu(api, WHISPER_TARGETS[target].dynamicBackends, probe)) {
      return { kind: 'cpu', gpu: null, args: [], reason: `no ${api} device was found` }
    }
    return { kind: 'gpu', gpu: api, args: [], reason: `${api} is available` }
  }

  function overridden(override: WhisperBinaryOverride): ResolvedWhisper {
    return {
      source: 'override',
      target: null,
      launch: {
        command: override.command,
        args: [...(override.args ?? [])],
        cwd: override.cwd ?? dirname(override.command),
        env: scrubbedEnvironment(environment(), override.env),
      },
      backend: { kind: 'cpu', gpu: null, args: [], reason: 'a test override is in use' },
      version: null,
      probe: null,
    }
  }

  return {
    async resolve(options = {}) {
      const override = deps.override ?? activeOverride
      if (override !== undefined) return overridden(override)

      const target = whisperTargetKey(deps.platform ?? process.platform, deps.arch ?? process.arch)
      const folder = await verify(target)
      const probe = await probeOnce(target, folder)
      return {
        source: 'bundled',
        target,
        launch: {
          command: folder.entryPath,
          args: [],
          cwd: folder.dir,
          env: scrubbedEnvironment(environment()),
        },
        backend: decide(target, folder, probe, options),
        version: { tag: folder.manifest.whisperCpp.tag, commit: folder.manifest.whisperCpp.commit },
        probe,
      }
    },

    disableGpu(reason) {
      gpuOffReason = reason
      log.warn('whisper GPU backend switched off', { reason })
    },

    reset() {
      verified = undefined
      probed = undefined
      gpuOffReason = undefined
    },
  }
}

// ---------------------------------------------------------------------------------------------
// For the process that runs it
// ---------------------------------------------------------------------------------------------

/** What to hand to `spawn` for one whisper-cli run. */
export interface WhisperSpawn {
  readonly command: string
  readonly args: string[]
  readonly cwd: string
  readonly env: Record<string, string>
}

/**
 * `whisperArgs` (`-m`, `-f`, `-l auto` and the rest) with what the resolver needs in front of and
 * behind them: the stub's script for an override, `-ng` when the CPU is forced.
 */
export function buildWhisperSpawn(
  resolved: ResolvedWhisper,
  whisperArgs: readonly string[],
): WhisperSpawn {
  return {
    command: resolved.launch.command,
    args: [...resolved.launch.args, ...whisperArgs, ...resolved.backend.args],
    cwd: resolved.launch.cwd,
    env: { ...resolved.launch.env },
  }
}
