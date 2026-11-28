import { access, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import whisperPin from '../../../resources/whisper/VERSION.json'
import { isKeyrecError } from '../../../src/shared/errors'
import { createMemoryLogger } from '../../../src/main/log'
import {
  buildWhisperSpawn,
  createWhisperBinaryResolver,
  runLoadProbe,
  scrubbedEnvironment,
  WHISPER_TARGETS,
  type BackendProbe,
  type WhisperLaunch,
  type WhisperTarget,
} from '../../../src/main/transcription/binary'
import { makeTmpDir, type TmpDir } from '../helpers/tmpdir'

// Integration tests of the whisper-cli resolver (TRX-07), with real files and real processes:
//
//  - the backend probe, run against a script that behaves like whisper-cli in each way it can;
//  - the packaging code of TRX-04 (scripts/whisper/*.mjs, scripts/fetch-whisper.mjs) making a
//    release archive for every target, installing it, and the resolver accepting what it made;
//  - the same against the real whisper-cli of this machine, which is tagged `real-binary`: it needs
//    the build of TRX-04 (`npm run fetch:whisper`) and only runs with KEYREC_REAL_BINARY=1.

const repoRoot = join(import.meta.dirname, '..', '..', '..')
const ALL_TARGETS = Object.keys(WHISPER_TARGETS) as WhisperTarget[]

// ---------------------------------------------------------------------------------------------
// A process that behaves like whisper-cli when it is given a file that is no model
// ---------------------------------------------------------------------------------------------

// Written to a temporary folder by each test. STUB_MODE picks what it does, STUB_REPORT is a file
// it writes what it saw to (its arguments, folder, environment and process id, and whether the two
// files it was given existed while it ran).
const STUB = `
import { existsSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const value = (flag) => args[args.indexOf(flag) + 1]
const mode = process.env.STUB_MODE ?? 'with-vulkan'
if (process.env.STUB_REPORT) {
  writeFileSync(process.env.STUB_REPORT, JSON.stringify({
    argv: args,
    cwd: process.cwd(),
    pid: process.pid,
    model: value('-m'),
    audio: value('-f'),
    modelExists: existsSync(value('-m')),
    audioExists: existsSync(value('-f')),
    ggmlBackendPath: process.env.GGML_BACKEND_PATH ?? null,
    ldLibraryPath: process.env.LD_LIBRARY_PATH ?? null,
  }))
}

const stop = [
  'whisper_model_load: invalid model data (bad magic)',
  'whisper_init_with_params_no_state: failed to load model',
  'error: failed to initialize whisper context',
]
const cpu = (devices) => [
  'load_backend: loaded CPU backend from /app/ggml-cpu-haswell.so',
  'whisper_init_with_params_no_state: devices    = ' + devices,
  'whisper_init_with_params_no_state: backends   = ' + devices,
]

if (mode === 'with-vulkan') {
  console.error(['load_backend: loaded Vulkan backend from /app/ggml-vulkan.so', ...cpu(2), ...stop].join('\\n'))
  process.exit(3)
} else if (mode === 'cpu-only') {
  console.error([...cpu(1), ...stop].join('\\n'))
  process.exit(3)
} else if (mode === 'noisy') {
  console.error([...cpu(1), ...stop].join('\\n'))
  for (let line = 0; line < 4000; line += 1) console.error('x'.repeat(100) + ' ' + line)
  process.exit(3)
} else if (mode === 'crash') {
  console.error('Segmentation fault')
  process.exit(139)
} else if (mode === 'no-context') {
  console.error("error: model file not found '" + value('-m') + "'")
  process.exit(3)
} else if (mode === 'hang') {
  setInterval(() => {}, 1000)
}
`

async function writeStub(dir: TmpDir): Promise<string> {
  return dir.write('stub-whisper-cli.mjs', STUB)
}

interface StubReport {
  argv: string[]
  cwd: string
  pid: number
  model: string
  audio: string
  modelExists: boolean
  audioExists: boolean
  ggmlBackendPath: string | null
  ldLibraryPath: string | null
}

async function readReport(path: string): Promise<StubReport> {
  return JSON.parse(await readFile(path, 'utf8')) as StubReport
}

/** The launch of the stub in `mode`, in the way the resolver builds one (scrubbed environment). */
function stubLaunch(dir: TmpDir, stub: string, mode: string): WhisperLaunch {
  return {
    command: process.execPath,
    args: [stub],
    cwd: dir.path,
    env: scrubbedEnvironment(process.env, {
      STUB_MODE: mode,
      STUB_REPORT: dir.join('report.json'),
    }),
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitUntilGone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (!isAlive(pid)) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

describe('the load probe, against a process that behaves like whisper-cli', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reads what a healthy binary with a GPU backend prints', async () => {
    const dir = await makeTmpDir()
    const launch = stubLaunch(dir, await writeStub(dir), 'with-vulkan')

    const result = await runLoadProbe(launch)

    expect(result).toEqual({
      ok: true,
      reason: '',
      loadedBackends: ['Vulkan', 'CPU'],
      devices: 2,
      detail: '',
    })
  })

  it('reads a CPU-only binary', async () => {
    const dir = await makeTmpDir()

    const result = await runLoadProbe(stubLaunch(dir, await writeStub(dir), 'cpu-only'))

    expect(result).toMatchObject({ ok: true, loadedBackends: ['CPU'], devices: 1 })
  })

  it('gives whisper-cli a model file and an audio file that exist, and removes them afterwards', async () => {
    const dir = await makeTmpDir()
    const launch = stubLaunch(dir, await writeStub(dir), 'cpu-only')

    await runLoadProbe(launch)
    const report = await readReport(dir.join('report.json'))

    // whisper-cli checks that both exist before it loads a backend (examples/cli/cli.cpp).
    expect(report.argv).toEqual(['-m', report.model, '-f', report.audio])
    expect(report.modelExists).toBe(true)
    expect(report.audioExists).toBe(true)
    // They are in a folder of their own that is gone now.
    await expect(readFile(report.model)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(readFile(report.audio)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('runs it in the folder that the launch names, with the scrubbed environment', async () => {
    vi.stubEnv('GGML_BACKEND_PATH', '/tmp/evil-backend.so')
    vi.stubEnv('LD_LIBRARY_PATH', '/opt/llama.cpp/build')
    const dir = await makeTmpDir()

    await runLoadProbe(stubLaunch(dir, await writeStub(dir), 'cpu-only'))
    const report = await readReport(dir.join('report.json'))

    expect(await realpath(report.cwd)).toBe(await realpath(dir.path))
    expect(report.ggmlBackendPath).toBeNull()
    expect(report.ldLibraryPath).toBeNull()
  })

  it('writes a valid WAV file for whisper-cli to find', async () => {
    const dir = await makeTmpDir()
    const stub = await dir.write(
      'copy-wav.mjs',
      `import { copyFileSync } from 'node:fs'
       copyFileSync(process.argv[process.argv.indexOf('-f') + 1], process.env.STUB_COPY)
       console.error('error: failed to initialize whisper context')
       process.exit(3)`,
    )
    const launch = stubLaunch(dir, stub, 'x')
    const copy = dir.join('probe-copy.wav')
    const withCopy = { ...launch, env: { ...launch.env, STUB_COPY: copy } }

    await runLoadProbe(withCopy)
    const wav = await readFile(copy)

    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(wav.subarray(8, 16).toString('ascii')).toBe('WAVEfmt ')
    expect(wav.readUInt16LE(20)).toBe(1) // PCM
    expect(wav.readUInt16LE(22)).toBe(1) // mono
    expect(wav.readUInt32LE(24)).toBe(16_000)
    expect(wav.readUInt16LE(34)).toBe(16) // bits per sample
    expect(wav.subarray(36, 40).toString('ascii')).toBe('data')
    expect(wav.readUInt32LE(40)).toBe(wav.length - 44)
    expect(wav.readUInt32LE(4)).toBe(wav.length - 8)
  })

  it('is not held up by a binary that prints a lot', async () => {
    const dir = await makeTmpDir()

    const result = await runLoadProbe(stubLaunch(dir, await writeStub(dir), 'noisy'))

    expect(result).toMatchObject({ ok: true, loadedBackends: ['CPU'], devices: 1 })
  })

  it.each([
    ['crashes', 'crash', 'exited with code 139 before it reached the model', 'Segmentation fault'],
    [
      'stops for another reason',
      'no-context',
      'stopped before it tried to load the model',
      'model file not found',
    ],
  ])('fails for a binary that %s', async (_name, mode, reason, detail) => {
    const dir = await makeTmpDir()

    const result = await runLoadProbe(stubLaunch(dir, await writeStub(dir), mode))

    expect(result.ok).toBe(false)
    expect(result.reason).toContain(reason)
    expect(result.detail).toContain(detail)
  })

  it('kills a binary that hangs, and says so', async () => {
    const dir = await makeTmpDir()
    const launch = stubLaunch(dir, await writeStub(dir), 'hang')

    // A generous timeout: under a loaded parallel run, Node can take more than a second just to
    // start the stub, and then it is killed before it writes its report (the old flake).
    const result = await runLoadProbe(launch, { timeoutMs: 5000 })
    const { pid } = await readReport(dir.join('report.json'))

    expect(result.ok).toBe(false)
    expect(result.reason).toBe('whisper-cli did not finish within 5 s')
    expect(await waitUntilGone(pid)).toBe(true)
  }, 30_000)

  it('fails for a command that does not exist, and for a folder that does not exist', async () => {
    const dir = await makeTmpDir()
    const launch = stubLaunch(dir, await writeStub(dir), 'cpu-only')

    const noCommand = await runLoadProbe({ ...launch, command: dir.join('no-such-program') })
    const noFolder = await runLoadProbe({ ...launch, cwd: dir.join('no-such-folder') })

    for (const result of [noCommand, noFolder]) {
      expect(result.ok).toBe(false)
      expect(result.reason).toMatch(/^whisper-cli could not be started \(.*ENOENT.*\)$/)
    }
  })

  it('fails for a command that Node refuses to start, instead of throwing', async () => {
    const dir = await makeTmpDir()
    const launch = stubLaunch(dir, await writeStub(dir), 'cpu-only')

    const result = await runLoadProbe({ ...launch, command: 'not\0a-command' })

    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/^whisper-cli could not be started \(/)
  })

  it.each(['cpu-only', 'crash', 'no-context'])(
    'leaves no folder of its own behind, for "%s"',
    async (mode) => {
      const dir = await makeTmpDir()

      await runLoadProbe(stubLaunch(dir, await writeStub(dir), mode))
      const { model } = await readReport(dir.join('report.json'))

      await expect(access(dirname(model))).rejects.toMatchObject({ code: 'ENOENT' })
    },
  )
})

// ---------------------------------------------------------------------------------------------
// What TRX-04 makes
// ---------------------------------------------------------------------------------------------

// scripts/whisper/*.mjs and scripts/fetch-whisper.mjs are plain JavaScript without declarations,
// so only what this test calls is described here.
interface StagedFile {
  rel: string
  abs: string
  size: number
}
interface Trx04Target {
  key: string
  entry: string
  modules: string[]
  gpuModules: string[]
}
interface Trx04 {
  getTarget(key: string): Trx04Target
  libraryFileName(target: Trx04Target, stem: string): string
  describeBackends(names: string[]): { cpu: string[]; gpu: string[]; blas: string[] }
  hashStagedFiles(files: StagedFile[]): Promise<unknown[]>
  archiveManifest(input: Record<string, unknown>): unknown
  archiveFragment(input: Record<string, unknown>): unknown
  archiveName(tag: string, key: string): string
  createTarGz(
    root: string,
    files: { rel: string; data: Buffer; executable: boolean }[],
    mtime: number,
  ): Buffer
  listFiles(dir: string): Promise<StagedFile[]>
  sha256Buffer(data: Buffer): string
  parseManifest(json: unknown): unknown
  installTarget(input: Record<string, unknown>): Promise<string>
}

async function loadTrx04(): Promise<Trx04> {
  const load = async (file: string): Promise<Record<string, unknown>> => {
    const url = pathToFileURL(join(repoRoot, 'scripts', file)).href
    return (await import(/* @vite-ignore */ url)) as Record<string, unknown>
  }
  const [targets, manifest, lib, inspect, fetcher] = await Promise.all([
    load('whisper/build.targets.mjs'),
    load('whisper/build.manifest.mjs'),
    load('whisper/build.lib.mjs'),
    load('whisper/build.inspect.mjs'),
    load('fetch-whisper.mjs'),
  ])
  return { ...targets, ...manifest, ...lib, ...inspect, ...fetcher } as unknown as Trx04
}

/**
 * Does what `build.mjs package` and `fetch-whisper.mjs` do, with small made-up files in place of
 * the compiled ones: a staged folder, MANIFEST.json, the release archive, its checksum fragment,
 * and an installation of it with the real `installTarget`. Returns the install root.
 */
async function installLikeTrx04(trx04: Trx04, key: WhisperTarget, work: TmpDir): Promise<string> {
  const target = trx04.getTarget(key)
  const stageDir = work.join('stage', key)
  const names = [
    target.entry,
    ...[...target.modules, ...target.gpuModules].map((stem) => trx04.libraryFileName(target, stem)),
    'LICENSE-whisper.cpp.txt',
  ]
  for (const name of names) await work.write(join('stage', key, name), `${name} of ${key}`)

  const staged = await trx04.listFiles(stageDir)
  const files = await trx04.hashStagedFiles(staged)
  const build = {
    builtAt: '2026-11-28T00:00:00.000Z',
    backendsRequested: 'all',
    github: null,
    toolchain: {},
    cmakeArgs: [],
    backends: trx04.describeBackends(staged.map((file) => file.rel)),
    vcRuntime: 'static',
    smoke: null,
  }
  const signing = { signed: false, method: null }
  const manifest = trx04.archiveManifest({ target, pin: whisperPin, files, build, signing })
  const entries = await Promise.all(
    staged.map(async (file) => ({
      rel: file.rel,
      data: await readFile(file.abs),
      executable: file.rel === target.entry || /\.(so|dylib)$/.test(file.rel),
    })),
  )
  entries.push({
    rel: 'MANIFEST.json',
    data: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`),
    executable: false,
  })
  entries.sort((a, b) => (a.rel < b.rel ? -1 : 1))
  const archive = trx04.createTarGz(key, entries, 1_700_000_000)
  const archiveName = trx04.archiveName(whisperPin.whisperCpp.tag, key)
  await work.write(join('dist', archiveName), archive)

  const fragment = trx04.archiveFragment({
    target,
    pin: whisperPin,
    archive: archiveName,
    bytes: archive.length,
    sha256: trx04.sha256Buffer(archive),
    files,
    build,
    signing,
  })
  const installable = trx04.parseManifest({
    schemaVersion: 1,
    component: 'whisper-cli',
    whisperCpp: whisperPin.whisperCpp,
    release: { repository: 'local/local', tag: 'local', baseUrl: 'https://example.invalid/' },
    targets: { [key]: fragment },
  })
  const installRoot = work.join('installed')
  const status = await trx04.installTarget({
    manifest: installable,
    key,
    outDir: installRoot,
    source: work.join('dist'),
  })
  expect(status).toBe('installed')
  return installRoot
}

function resolverOn(root: string, key: WhisperTarget, probe: BackendProbe) {
  const [platform, arch] = key.split('-') as [string, string]
  const memory = createMemoryLogger('test')
  const resolver = createWhisperBinaryResolver({
    platform,
    arch,
    root,
    env: {},
    probe,
    log: memory.logger,
  })
  return { resolver, records: memory.records }
}

describe('what TRX-04 packages and fetch-whisper installs', () => {
  it.each(ALL_TARGETS)('is accepted by the resolver for %s', async (key) => {
    const trx04 = await loadTrx04()
    const work = await makeTmpDir()
    const root = await installLikeTrx04(trx04, key, work)
    const probe = vi.fn<BackendProbe>(() =>
      Promise.resolve({
        ok: true,
        reason: '',
        loadedBackends: ['CPU', 'Vulkan'],
        devices: 2,
        detail: '',
      }),
    )
    const { resolver } = resolverOn(root, key, probe)

    const resolved = await resolver.resolve()

    expect(resolved.source).toBe('bundled')
    expect(resolved.target).toBe(key)
    expect(resolved.launch.command).toBe(join(root, key, WHISPER_TARGETS[key].entry))
    expect(resolved.version).toEqual({
      tag: whisperPin.whisperCpp.tag,
      commit: whisperPin.whisperCpp.commit,
    })
    // The GPU backend of the target (Vulkan on Windows and Linux x64, Metal on Apple silicon, none
    // elsewhere) is what the manifest says, and the resolver reads it from there.
    const gpu = trx04.getTarget(key).gpuModules
    expect(resolved.backend.kind).toBe(gpu.length > 0 ? 'gpu' : 'cpu')
    expect(resolved.backend.gpu).toBe(
      gpu.length === 0 ? null : gpu[0] === 'ggml-metal' ? 'metal' : 'vulkan',
    )
  })

  it('is refused when a file of the installation is changed, even by one byte', async () => {
    const trx04 = await loadTrx04()
    const work = await makeTmpDir()
    const root = await installLikeTrx04(trx04, 'linux-x64', work)
    const entry = join(root, 'linux-x64', 'whisper-cli')
    const bytes = await readFile(entry)
    bytes[0] = (bytes[0] ?? 0) ^ 1
    await writeFile(entry, bytes)
    const { resolver } = resolverOn(root, 'linux-x64', vi.fn<BackendProbe>())

    const error = await resolver.resolve().then(
      () => undefined,
      (reason: unknown) => reason,
    )

    expect(isKeyrecError(error) && error.code).toBe('TRX_E_BINARY_CHECKSUM')
  })

  it('runs through the real probe with a stub in place of the binary, and falls back when it crashes', async () => {
    const trx04 = await loadTrx04()
    const work = await makeTmpDir()
    const root = await installLikeTrx04(trx04, 'linux-x64', work)
    const stub = await writeStub(work)
    const through =
      (mode: string): BackendProbe =>
      (launch) =>
        runLoadProbe({
          ...launch,
          command: process.execPath,
          args: [stub],
          env: { ...launch.env, STUB_MODE: mode },
        })

    const healthy = await resolverOn(root, 'linux-x64', through('with-vulkan')).resolver.resolve()
    const crashing = resolverOn(root, 'linux-x64', through('crash'))
    const fallback = await crashing.resolver.resolve()

    expect(healthy.backend).toMatchObject({ kind: 'gpu', gpu: 'vulkan', args: [] })
    expect(fallback.backend).toMatchObject({ kind: 'cpu', gpu: null, args: ['-ng'] })
    expect(buildWhisperSpawn(fallback, ['-l', 'auto']).args).toEqual(['-l', 'auto', '-ng'])
    expect(crashing.records.map((record) => record.level)).toContain('warn')
  })
})

// ---------------------------------------------------------------------------------------------
// The real whisper-cli
// ---------------------------------------------------------------------------------------------

describe('the real whisper-cli of this machine', () => {
  // Runs the real binary through the real probe. It is the check that what the probe expects of
  // whisper-cli v1.9.6 (exit code 3 and "failed to initialize whisper context" when the model is
  // no model) is what the binary does. Needs `npm run fetch:whisper`; KEYREC_WHISPER_REAL_ROOT
  // names another folder that holds <platform>-<arch>/.
  it(
    'passes the probe, and the resolver accepts its folder',
    { tags: ['real-binary'] },
    async () => {
      const root = process.env.KEYREC_WHISPER_REAL_ROOT ?? join(repoRoot, 'resources', 'whisper')
      const memory = createMemoryLogger('test')
      const resolver = createWhisperBinaryResolver({ root, log: memory.logger })

      const resolved = await resolver.resolve()

      expect(resolved.probe).toMatchObject({ ok: true })
      expect(resolved.version?.commit).toBe(whisperPin.whisperCpp.commit)
      // Where backends are modules ggml says which it loaded; macOS links them in and says nothing.
      if (resolved.target !== null && WHISPER_TARGETS[resolved.target].dynamicBackends) {
        expect(resolved.probe?.loadedBackends).toContain('CPU')
      }
      expect(resolved.probe?.devices ?? 1).toBeGreaterThanOrEqual(1)
      expect(['cpu', 'gpu']).toContain(resolved.backend.kind)
      expect(memory.records.filter((record) => record.level === 'warn')).toEqual([])
    },
  )
})
