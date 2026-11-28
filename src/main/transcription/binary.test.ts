import { createHash } from 'node:crypto'
import {
  appendFile,
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { isPackaged: false, getAppPath: vi.fn(() => '/the/app') },
}))

vi.mock('electron', () => ({ app: electron.app }))

import whisperPin from '../../../resources/whisper/VERSION.json'
import { isKeyrecError, type ErrorCode, type KeyrecError } from '../../shared/errors'
import { createMemoryLogger } from '../log'
import {
  buildWhisperSpawn,
  createWhisperBinaryResolver,
  defaultWhisperRoot,
  interpretLoadProbe,
  isWhisperTarget,
  scrubbedEnvironment,
  setWhisperBinaryOverride,
  whisperTargetKey,
  WHISPER_TARGETS,
  type BackendProbe,
  type BackendProbeResult,
  type GpuApi,
  type ProbeRun,
  type WhisperBinaryOverride,
  type WhisperPin,
  type WhisperResolverDeps,
  type WhisperTarget,
} from './binary'

// Unit tests of the whisper-cli resolver (TRX-07). Every folder is built here from small made-up
// files, with a MANIFEST.json in the shape that scripts/whisper/build.manifest.mjs writes, and the
// platform, the CPU and the backend probe are passed in. The checks that need a real process, and
// TRX-04's own packaging code feeding the resolver, are in
// tests/integration/transcription/binary.test.ts.

// Writing folders of files takes a while on a Windows machine that is busy with something else.
vi.setConfig({ testTimeout: 20_000 })

const PIN: WhisperPin = { tag: 'v9.9.9', commit: 'a'.repeat(40) }
const MISSING = 'TRX_E_BINARY_MISSING'
const CHECKSUM = 'TRX_E_BINARY_CHECKSUM'
const ALL_TARGETS = Object.keys(WHISPER_TARGETS) as WhisperTarget[]

// ---------------------------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------------------------

const roots: string[] = []

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'keyrec-trx07-'))
  roots.push(root)
  return root
}

const removeTree = (path: string): Promise<void> =>
  rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })

afterEach(async () => {
  setWhisperBinaryOverride(undefined)
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) await removeTree(root)
})

// A test that only reads a folder shares one with the others: writing files is what makes this
// suite slow on Windows. A test that changes a folder makes its own with `makeRoot`.
let sharedRoot = ''
const sharedFolders = new Map<string, Promise<Folder>>()

beforeAll(async () => {
  sharedRoot = await mkdtemp(join(tmpdir(), 'keyrec-trx07-shared-'))
})

afterAll(async () => {
  await removeTree(sharedRoot)
})

function sharedFolder(target: WhisperTarget, gpu: GpuApi | null = null): Promise<Folder> {
  const key = `${target}+${gpu ?? 'cpu'}`
  let folder = sharedFolders.get(key)
  if (folder === undefined) {
    folder = writeFolder(join(sharedRoot, key), target, { gpu })
    sharedFolders.set(key, folder)
  }
  return folder
}

function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

function libraryName(target: WhisperTarget, stem: string): string {
  if (target.startsWith('win32')) return `${stem}.dll`
  if (target.startsWith('darwin')) return `lib${stem}.dylib`
  return `lib${stem}.so`
}

function folderFiles(target: WhisperTarget, gpu: GpuApi | null): Record<string, string> {
  const files: Record<string, string> = {
    [WHISPER_TARGETS[target].entry]: `the executable of ${target}`,
    [libraryName(target, 'whisper')]: 'whisper library',
    [libraryName(target, 'ggml')]: 'ggml library',
    [libraryName(target, 'ggml-base')]: 'ggml base library',
    [libraryName(target, 'ggml-cpu-x64')]: 'cpu variant',
    'LICENSE-whisper.cpp.txt': 'MIT',
  }
  if (gpu === 'vulkan') files[libraryName(target, 'ggml-vulkan')] = 'vulkan module'
  if (gpu === 'metal') files[libraryName(target, 'ggml-metal')] = 'metal library'
  return files
}

interface ManifestFile {
  path: string
  bytes: number
  sha256: string
}

interface RawManifest {
  schemaVersion: number
  component: string
  target: string
  entry: string
  whisperCpp: { tag: string; commit: string; tree: string }
  build: { backends: { cpu: string[]; gpu: string[]; blas: string[] } }
  signing: { signed: boolean; method: string | null }
  files: ManifestFile[]
}

interface Folder {
  readonly root: string
  readonly dir: string
  readonly target: WhisperTarget
}

interface FolderOptions {
  readonly gpu?: GpuApi | null
  readonly files?: Record<string, string>
  readonly pin?: WhisperPin
  readonly editManifest?: (manifest: RawManifest) => void
}

/** A folder as `fetch:whisper` leaves it: the files, and the MANIFEST.json that describes them. */
async function writeFolder(
  root: string,
  target: WhisperTarget,
  options: FolderOptions = {},
): Promise<Folder> {
  const dir = join(root, target)
  const entry = WHISPER_TARGETS[target].entry
  const files = options.files ?? folderFiles(target, options.gpu ?? null)
  await mkdir(dir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    const file = join(dir, ...name.split('/'))
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content)
    if (name === entry) await chmod(file, 0o755)
  }
  const pin = options.pin ?? PIN
  const manifest: RawManifest = {
    schemaVersion: 1,
    component: 'whisper-cli',
    target,
    entry,
    whisperCpp: { tag: pin.tag, commit: pin.commit, tree: 'b'.repeat(40) },
    build: { backends: { cpu: ['x64'], gpu: options.gpu ? [options.gpu] : [], blas: [] } },
    signing: { signed: false, method: null },
    files: Object.entries(files).map(([path, content]) => ({
      path,
      bytes: Buffer.byteLength(content),
      sha256: sha256(content),
    })),
  }
  options.editManifest?.(manifest)
  await writeFile(join(dir, 'MANIFEST.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return { root, dir, target }
}

async function rewriteManifest(
  folder: Folder,
  edit: (manifest: RawManifest) => void,
): Promise<void> {
  const path = join(folder.dir, 'MANIFEST.json')
  const manifest = JSON.parse(await readFile(path, 'utf8')) as RawManifest
  edit(manifest)
  await writeFile(path, JSON.stringify(manifest))
}

/** Makes a changed file look changed even on a file system with a coarse clock. */
async function touch(file: string): Promise<void> {
  const later = new Date(Date.now() + 5000)
  await utimes(file, later, later)
}

// ---------------------------------------------------------------------------------------------
// Resolvers and probes
// ---------------------------------------------------------------------------------------------

function probed(loadedBackends: string[], devices: number | null): BackendProbeResult {
  return { ok: true, reason: '', loadedBackends, devices, detail: '' }
}

const WITH_VULKAN = probed(['CPU', 'Vulkan'], 2)
const CPU_ONLY = probed(['CPU'], 1)
const CRASHED: BackendProbeResult = {
  ok: false,
  reason: 'whisper-cli exited with code 139 before it reached the model',
  loadedBackends: [],
  devices: null,
  detail: 'Segmentation fault',
}

function probeReturning(result: BackendProbeResult) {
  return vi.fn<BackendProbe>(() => Promise.resolve(result))
}

/** What a resolver needs to look at `folder`, with a probe that sees a CPU and nothing else. */
function depsFor(folder: Folder): WhisperResolverDeps {
  const [platform, arch] = folder.target.split('-')
  return {
    platform,
    arch,
    root: folder.root,
    env: {},
    pin: PIN,
    probe: probeReturning(CPU_ONLY),
  }
}

function resolverFor(folder: Folder, deps: Partial<WhisperResolverDeps> = {}) {
  const memory = createMemoryLogger('test')
  const resolver = createWhisperBinaryResolver({
    ...depsFor(folder),
    log: memory.logger,
    ...deps,
  })
  return { resolver, records: memory.records }
}

/** Resolves a folder (a shared one unless it is to be built in a special way) and returns the result. */
async function resolveFolder(
  target: WhisperTarget,
  options: FolderOptions & { probe?: BackendProbeResult } = {},
) {
  const { probe, ...built } = options
  const special =
    built.files !== undefined || built.pin !== undefined || built.editManifest !== undefined
  const folder = special
    ? await writeFolder(await makeRoot(), target, built)
    : await sharedFolder(target, built.gpu ?? null)
  const { resolver, records } = resolverFor(folder, { probe: probeReturning(probe ?? CPU_ONLY) })
  return { folder, records, resolved: await resolver.resolve() }
}

/** The error a promise rejects with, which must be a KeyrecError. */
async function failureOf(promise: Promise<unknown>): Promise<KeyrecError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  )
  if (!isKeyrecError(error)) throw new Error(`expected a KeyrecError, got ${String(error)}`)
  return error
}

async function expectFailure(
  promise: Promise<unknown>,
  code: ErrorCode,
  ...fragments: string[]
): Promise<void> {
  const error = await failureOf(promise)
  expect(error.code).toBe(code)
  for (const fragment of fragments) expect(error.message).toContain(fragment)
}

// ---------------------------------------------------------------------------------------------
// Which binary
// ---------------------------------------------------------------------------------------------

describe('the target of a platform and a CPU', () => {
  it.each([
    ['win32', 'x64', 'win32-x64'],
    ['win32', 'arm64', 'win32-arm64'],
    ['darwin', 'arm64', 'darwin-arm64'],
    ['darwin', 'x64', 'darwin-x64'],
    ['linux', 'x64', 'linux-x64'],
    ['linux', 'arm64', 'linux-arm64'],
  ])('is %s + %s -> %s', (platform, arch, key) => {
    expect(whisperTargetKey(platform, arch)).toBe(key)
    expect(isWhisperTarget(key)).toBe(true)
  })

  it.each([
    ['win32', 'ia32'],
    ['linux', 'arm'],
    ['linux', 'riscv64'],
    ['freebsd', 'x64'],
    ['darwin', 'ppc64'],
  ])('has no build for %s + %s', async (platform, arch) => {
    const error = await failureOf(Promise.resolve().then(() => whisperTargetKey(platform, arch)))
    expect(error.code).toBe(MISSING)
    expect(error.message).toContain(`${platform}-${arch}`)
  })

  it('does not take a name of Object.prototype for a target', () => {
    expect(['constructor', '__proto__', 'win32-x64 '].map(isWhisperTarget)).toEqual([
      false,
      false,
      false,
    ])
  })

  it('lists the same targets, entries and backend kinds as the build script of TRX-04', async () => {
    const script = join(__dirname, '..', '..', '..', 'scripts', 'whisper', 'build.targets.mjs')
    const loaded: unknown = await import(/* @vite-ignore */ pathToFileURL(script).href)
    const { TARGETS } = loaded as {
      TARGETS: Record<string, { entry: string; dynamicBackends: boolean }>
    }
    expect(Object.keys(WHISPER_TARGETS).sort()).toEqual(Object.keys(TARGETS).sort())
    for (const [key, { entry, dynamicBackends }] of Object.entries(TARGETS)) {
      expect(WHISPER_TARGETS[key as WhisperTarget]).toEqual({ entry, dynamicBackends })
    }
  })
})

describe('the folder that holds the builds', () => {
  const resourcesPath = process.resourcesPath as string | undefined

  afterEach(() => {
    electron.app.isPackaged = false
    electron.app.getAppPath.mockReturnValue('/the/app')
    if (resourcesPath === undefined) Reflect.deleteProperty(process, 'resourcesPath')
    else
      Object.defineProperty(process, 'resourcesPath', { value: resourcesPath, configurable: true })
  })

  it('is whisper/ in the resources folder of a packaged app', () => {
    electron.app.isPackaged = true
    Object.defineProperty(process, 'resourcesPath', {
      value: join('app', 'res'),
      configurable: true,
    })
    expect(defaultWhisperRoot()).toBe(join('app', 'res', 'whisper'))
  })

  it('is resources/whisper in the checkout of a development run', () => {
    electron.app.getAppPath.mockReturnValue(join('work', 'keyrec'))
    expect(defaultWhisperRoot()).toBe(join('work', 'keyrec', 'resources', 'whisper'))
  })

  it('is what the resolver uses when it is given no folder', async () => {
    const root = await makeRoot()
    electron.app.getAppPath.mockReturnValue(join(root, 'checkout'))
    const folder = await writeFolder(join(root, 'checkout', 'resources', 'whisper'), 'linux-x64')
    const { resolver } = resolverFor(folder, { root: undefined })

    const resolved = await resolver.resolve()

    expect(resolved.launch.cwd).toBe(folder.dir)
  })
})

describe('picking the binary', () => {
  it.each(ALL_TARGETS)('finds the entry, the folder and the version of %s', async (target) => {
    const { folder, resolved } = await resolveFolder(target)

    expect(resolved).toMatchObject({
      source: 'bundled',
      target,
      launch: {
        command: join(folder.dir, WHISPER_TARGETS[target].entry),
        args: [],
        cwd: folder.dir,
      },
      version: { tag: PIN.tag, commit: PIN.commit },
    })
  })

  it('looks at the folder of its own platform and nothing else', async () => {
    const root = await makeRoot()
    const own = await writeFolder(root, 'linux-x64')
    const other = await writeFolder(root, 'win32-x64')
    await rm(join(other.dir, 'MANIFEST.json'))

    await expect(resolverFor(own).resolver.resolve()).resolves.toMatchObject({
      target: 'linux-x64',
    })
  })

  it('refuses a platform that has no build', async () => {
    const resolver = createWhisperBinaryResolver({ platform: 'freebsd', arch: 'x64', root: '/x' })

    await expectFailure(resolver.resolve(), MISSING, 'freebsd-x64')
  })

  it('insists on the release of resources/whisper/VERSION.json unless it is told another', async () => {
    const pinned = { tag: whisperPin.whisperCpp.tag, commit: whisperPin.whisperCpp.commit }
    const folder = await writeFolder(await makeRoot(), 'linux-x64', { pin: pinned })
    const bundled = { ...depsFor(folder), pin: undefined, log: createMemoryLogger().logger }

    await expect(createWhisperBinaryResolver(bundled).resolve()).resolves.toMatchObject({
      version: pinned,
    })

    await rewriteManifest(folder, (manifest) => {
      manifest.whisperCpp.commit = 'c'.repeat(40)
    })
    await expectFailure(
      createWhisperBinaryResolver(bundled).resolve(),
      CHECKSUM,
      'pins',
      'cccccccccccc',
    )
  })
})

// ---------------------------------------------------------------------------------------------
// The checksum check
// ---------------------------------------------------------------------------------------------

describe('a folder that is not what the manifest describes', () => {
  async function broken(target: WhisperTarget, damage: (dir: string) => Promise<void>) {
    const folder = await writeFolder(await makeRoot(), target)
    await damage(folder.dir)
    return resolverFor(folder).resolver.resolve()
  }

  it('is rejected for a file with other content of the same size (a bad checksum)', async () => {
    const library = libraryName('linux-x64', 'ggml-base')
    const result = broken('linux-x64', (dir) =>
      writeFile(join(dir, library), 'ggml base libraryX'.slice(1)),
    )

    await expectFailure(result, CHECKSUM, library, 'SHA-256')
  })

  it('is rejected for a changed executable', async () => {
    const result = broken('win32-x64', (dir) =>
      writeFile(join(dir, 'whisper-cli.exe'), 'the executable of win32-X64'),
    )

    await expectFailure(result, CHECKSUM, 'whisper-cli.exe')
  })

  it('is rejected for a file that is longer than listed, before anything is hashed', async () => {
    const result = broken('linux-x64', (dir) =>
      appendFile(join(dir, 'libwhisper.so'), ' + signature'),
    )

    await expectFailure(result, CHECKSUM, 'libwhisper.so', 'bytes')
  })

  it('is rejected for a library that nobody listed (ggml loads every ggml-<backend>-* it finds)', async () => {
    const result = broken('win32-x64', (dir) =>
      writeFile(join(dir, 'ggml-cpu-haswell.dll'), 'planted'),
    )

    await expectFailure(result, CHECKSUM, 'ggml-cpu-haswell.dll', 'not in')
  })

  it('is rejected for such a file in a sub-folder as well', async () => {
    const result = broken('linux-x64', async (dir) => {
      await mkdir(join(dir, 'extra'))
      await writeFile(join(dir, 'extra', 'libm.so.6'), 'planted')
    })

    await expectFailure(result, CHECKSUM, 'extra/libm.so.6')
  })

  it('ignores what a file manager leaves behind', async () => {
    const result = await broken('darwin-arm64', async (dir) => {
      await writeFile(join(dir, '.DS_Store'), 'finder')
      await writeFile(join(dir, 'Thumbs.db'), 'explorer')
    })

    expect(result.target).toBe('darwin-arm64')
  })

  it('is rejected when a re-signed binary no longer has the bytes that were hashed', async () => {
    // What electron-builder does to whisper-cli.exe and to Mach-O files unless it is told not to:
    // a signature is appended, so the file is not the one that MANIFEST.json describes.
    const folder = await writeFolder(await makeRoot(), 'win32-x64')
    await appendFile(join(folder.dir, 'whisper-cli.exe'), '\0authenticode signature block')
    const { resolver } = resolverFor(folder)
    await expectFailure(resolver.resolve(), CHECKSUM, 'whisper-cli.exe')

    // A pipeline that hashes after its last signing step gets a manifest that holds.
    const signed = await readFile(join(folder.dir, 'whisper-cli.exe'))
    await rewriteManifest(folder, (manifest) => {
      manifest.files = manifest.files.map((file) =>
        file.path === 'whisper-cli.exe'
          ? { ...file, bytes: signed.length, sha256: sha256(signed) }
          : file,
      )
    })
    await expect(resolver.resolve()).resolves.toMatchObject({ target: 'win32-x64' })
  })

  it.each([
    ['a listed file is gone', 'libggml-base.so', 'libggml-base.so is missing'],
    ['the executable is gone', 'whisper-cli', 'whisper-cli is missing'],
    ['MANIFEST.json is gone (nothing can be checked)', 'MANIFEST.json', 'MANIFEST.json is missing'],
  ])('is reported as missing when %s', async (_name, removed, message) => {
    const result = broken('linux-x64', (dir) => rm(join(dir, removed)))

    await expectFailure(result, MISSING, message)
  })

  it('is reported as missing, with the remedy, when there is no folder at all', async () => {
    const root = await makeRoot()
    const { resolver } = resolverFor({ root, dir: join(root, 'linux-x64'), target: 'linux-x64' })

    await expectFailure(resolver.resolve(), MISSING, 'linux-x64', 'npm run fetch:whisper')
  })

  it('reports it as changed when files are missing and changed together', async () => {
    const result = broken('linux-x64', async (dir) => {
      await rm(join(dir, 'libggml.so'))
      await writeFile(join(dir, 'libwhisper.so'), 'whisper library, longer')
    })

    await expectFailure(result, CHECKSUM, 'libggml.so is missing', 'libwhisper.so is')
  })

  it('names the first five problems and counts the rest', async () => {
    const extras = Object.fromEntries(
      [1, 2, 3, 4, 5, 6].map((n) => [`libextra${n}.so`, `extra ${n}`]),
    )
    const files = { ...folderFiles('linux-x64', null), ...extras }
    const folder = await writeFolder(await makeRoot(), 'linux-x64', { files })
    for (const name of Object.keys(files)) {
      if (name !== 'whisper-cli') await rm(join(folder.dir, name))
    }

    const error = await failureOf(resolverFor(folder).resolver.resolve())

    expect(error.code).toBe(MISSING)
    expect(error.message).toContain('; and 6 more.')
    expect(error.details).toMatchObject({ target: 'linux-x64', problems: 11 })
  })

  it('does not walk more than 256 entries', async () => {
    const result = broken('linux-x64', async (dir) => {
      await mkdir(join(dir, 'many'))
      const names = Array.from({ length: 257 }, (_, index) => join(dir, 'many', `f${index}`))
      await Promise.all(names.map((name) => writeFile(name, '')))
    })

    await expectFailure(result, CHECKSUM, 'more than 256 entries')
  }, 30_000)
})

describe('a MANIFEST.json that cannot be trusted', () => {
  const sha = 'e'.repeat(64)
  const aFile = (path: string): ManifestFile => ({ path, bytes: 1, sha256: sha })
  // Two files are all the manifest checks need, which keeps these many tests cheap.
  const MINIMAL = { 'whisper-cli': 'x', 'LICENSE-whisper.cpp.txt': 'MIT' }

  async function resolveWith(edit: (manifest: RawManifest) => void) {
    const folder = await writeFolder(await makeRoot(), 'linux-x64', {
      files: MINIMAL,
      editManifest: edit,
    })
    return resolverFor(folder).resolver.resolve()
  }

  it.each<[string, (manifest: RawManifest) => void, string]>([
    ['for another target', (m) => void (m.target = 'linux-arm64'), 'is for linux-arm64'],
    ['for another commit', (m) => void (m.whisperCpp.commit = 'd'.repeat(40)), 'pins v9.9.9'],
    ['with another entry', (m) => void (m.entry = 'evil'), 'must be "whisper-cli"'],
    ['without the entry', (m) => void m.files.shift(), 'is not listed'],
    ['with a file twice', (m) => void m.files.push(aFile('whisper-cli')), 'is listed twice'],
    ['that lists itself', (m) => void m.files.push(aFile('MANIFEST.json')), 'must not list itself'],
  ])('is rejected when it is %s', async (_name, edit, message) => {
    await expectFailure(resolveWith(edit), CHECKSUM, message)
  })

  it.each<[string, (manifest: RawManifest) => void]>([
    ['an unknown schema version', (m) => void (m.schemaVersion = 2)],
    ['another component', (m) => void (m.component = 'ffmpeg')],
    ['a commit that is not a full SHA', (m) => void (m.whisperCpp.commit = 'v1.9.6')],
    ['a digest that is not SHA-256', (m) => void (m.files[0] = { ...aFile('x'), sha256: 'abc' })],
    ['a negative size', (m) => void (m.files[0] = { ...aFile('x'), bytes: -1 })],
    ['no files', (m) => void (m.files = [])],
    ['a path that climbs out of the folder', (m) => void (m.files[0] = aFile('../whisper-cli'))],
    ['an absolute path', (m) => void (m.files[0] = aFile('/usr/bin/whisper-cli'))],
    ['a drive letter', (m) => void (m.files[0] = aFile('C:/whisper-cli.exe'))],
    ['a backslash', (m) => void (m.files[0] = aFile('sub\\whisper-cli'))],
    ['an empty path', (m) => void (m.files[0] = aFile(''))],
  ])('is rejected for %s', async (_name, edit) => {
    await expectFailure(resolveWith(edit), CHECKSUM, 'is not a whisper-cli manifest')
  })

  it.each([
    ['is not JSON', '{ "schemaVersion": 1,', 'is not valid JSON'],
    ['is huge', ' '.repeat(1024 * 1024 + 1), 'is larger than'],
  ])('is rejected when it %s', async (_name, text, message) => {
    const folder = await writeFolder(await makeRoot(), 'linux-x64', { files: MINIMAL })
    await writeFile(join(folder.dir, 'MANIFEST.json'), text)

    await expectFailure(resolverFor(folder).resolver.resolve(), CHECKSUM, message)
  })

  it('is rejected when MANIFEST.json is a folder', async () => {
    const folder = await writeFolder(await makeRoot(), 'linux-x64', { files: MINIMAL })
    await rm(join(folder.dir, 'MANIFEST.json'))
    await mkdir(join(folder.dir, 'MANIFEST.json'))

    await expectFailure(resolverFor(folder).resolver.resolve(), CHECKSUM, 'is not a regular file')
  })

  it('may carry everything else that TRX-04 writes, and say nothing about backends', async () => {
    const full = await resolveWith((m) => {
      Object.assign(m, { signing: { signed: true }, extra: { anything: 1 } })
      Object.assign(m.build, { toolchain: { cmake: '4.0' }, smoke: null })
    })
    const bare = await resolveWith((m) => void Reflect.deleteProperty(m, 'build'))

    expect(full.target).toBe('linux-x64')
    expect(bare.backend.reason).toBe('this build has no GPU backend')
  })
})

describe('what the file system does to a folder', () => {
  // A link to a folder: a "junction" on Windows, where it needs no privilege (an ordinary link
  // does), and a plain symbolic link everywhere else. The folder walk sees both as "not a file".
  async function linkTo(folder: Folder, name: string): Promise<void> {
    const elsewhere = join(folder.root, 'elsewhere')
    await mkdir(elsewhere, { recursive: true })
    await symlink(elsewhere, join(folder.dir, name), 'junction')
  }

  it('rejects a listed file that was replaced by a link', async () => {
    const folder = await writeFolder(await makeRoot(), 'linux-x64')
    await rm(join(folder.dir, 'libwhisper.so'))
    await linkTo(folder, 'libwhisper.so')

    await expectFailure(
      resolverFor(folder).resolver.resolve(),
      CHECKSUM,
      'libwhisper.so is not a regular file',
    )
  })

  it('rejects a link that nobody listed', async () => {
    const folder = await writeFolder(await makeRoot(), 'linux-x64')
    await linkTo(folder, 'libwhisper.so.1')

    await expectFailure(resolverFor(folder).resolver.resolve(), CHECKSUM, 'libwhisper.so.1')
  })

  it.skipIf(process.platform === 'win32')(
    'reports an executable that cannot be run as missing',
    async () => {
      const folder = await writeFolder(await makeRoot(), 'linux-x64')
      await chmod(join(folder.dir, 'whisper-cli'), 0o644)

      await expectFailure(resolverFor(folder).resolver.resolve(), MISSING, 'is not executable')
    },
  )

  it('does not ask for an execute bit on Windows, which has none', async () => {
    const folder = await writeFolder(await makeRoot(), 'win32-x64')
    await chmod(join(folder.dir, 'whisper-cli.exe'), 0o644)

    await expect(resolverFor(folder).resolver.resolve()).resolves.toMatchObject({
      target: 'win32-x64',
    })
  })
})

// ---------------------------------------------------------------------------------------------
// Keeping what was checked
// ---------------------------------------------------------------------------------------------

describe('verifying once', () => {
  const verifications = (records: readonly { msg: string }[]): number =>
    records.filter((record) => record.msg === 'whisper-cli verified').length

  it('hashes the files and runs the probe once for any number of calls', async () => {
    const folder = await sharedFolder('linux-x64', 'vulkan')
    const probe = probeReturning(WITH_VULKAN)
    const { resolver, records } = resolverFor(folder, { probe })

    await resolver.resolve()
    await resolver.resolve()
    await resolver.resolve({ preferCpu: true })

    expect(verifications(records)).toBe(1)
    expect(probe).toHaveBeenCalledTimes(1)
  })

  it('shares the work between calls that overlap', async () => {
    const folder = await sharedFolder('linux-x64', 'vulkan')
    const probe = probeReturning(WITH_VULKAN)
    const { resolver, records } = resolverFor(folder, { probe })

    const results = await Promise.all([resolver.resolve(), resolver.resolve(), resolver.resolve()])

    expect(results[1]).toEqual(results[0])
    expect(results[2]).toEqual(results[0])
    expect(verifications(records)).toBe(1)
    expect(probe).toHaveBeenCalledTimes(1)
  })

  it('looks again when a file has changed since, and then rejects it', async () => {
    const folder = await writeFolder(await makeRoot(), 'linux-x64')
    const { resolver } = resolverFor(folder)
    await resolver.resolve()

    const file = join(folder.dir, 'libggml.so')
    await writeFile(file, 'GGML LIBRARY')
    await touch(file)

    await expectFailure(resolver.resolve(), CHECKSUM, 'libggml.so')
  })

  it('does not keep an error: a repaired folder works on the next call', async () => {
    const folder = await writeFolder(await makeRoot(), 'linux-x64')
    const file = join(folder.dir, 'libggml.so')
    await writeFile(file, 'broken')
    const { resolver, records } = resolverFor(folder)
    await expectFailure(resolver.resolve(), CHECKSUM, 'libggml.so')

    await writeFile(file, 'ggml library')

    await expect(resolver.resolve()).resolves.toMatchObject({ target: 'linux-x64' })
    expect(verifications(records)).toBe(1)
  })

  it('probes again when the folder was replaced by another build', async () => {
    const root = await makeRoot()
    const first = await writeFolder(root, 'linux-x64')
    const probe = probeReturning(CPU_ONLY)
    const { resolver } = resolverFor(first, { probe })
    await resolver.resolve()

    const files = { ...folderFiles('linux-x64', null), 'libggml-base.so': 'a new base library' }
    await writeFolder(root, 'linux-x64', { files })
    await resolver.resolve()

    expect(probe).toHaveBeenCalledTimes(2)
  })

  it('forgets everything on reset', async () => {
    const folder = await writeFolder(await makeRoot(), 'linux-x64')
    const probe = probeReturning(CPU_ONLY)
    const { resolver, records } = resolverFor(folder, { probe })
    await resolver.resolve()

    resolver.reset()
    await resolver.resolve()

    expect(verifications(records)).toBe(2)
    expect(probe).toHaveBeenCalledTimes(2)
  })
})

// ---------------------------------------------------------------------------------------------
// The backend
// ---------------------------------------------------------------------------------------------

describe('the backend', () => {
  it.each<[string, WhisperTarget, GpuApi | null, BackendProbeResult, object]>([
    [
      'the GPU when the probe sees one',
      'win32-x64',
      'vulkan',
      WITH_VULKAN,
      { kind: 'gpu', gpu: 'vulkan', args: [] },
    ],
    [
      'the CPU when the module loaded but ggml found no device',
      'linux-x64',
      'vulkan',
      probed(['CPU', 'Vulkan'], 1),
      { kind: 'cpu', gpu: null, args: [] },
    ],
    [
      'the CPU when the Vulkan module did not load',
      'linux-x64',
      'vulkan',
      CPU_ONLY,
      { kind: 'cpu', gpu: null, args: [] },
    ],
    [
      'the GPU when ggml did not say how many devices it counted',
      'linux-x64',
      'vulkan',
      probed(['CPU', 'Vulkan'], null),
      { kind: 'gpu', gpu: 'vulkan' },
    ],
    [
      'Metal where backends are linked in and the probe cannot tell a device apart',
      'darwin-arm64',
      'metal',
      probed([], null),
      { kind: 'gpu', gpu: 'metal', args: [] },
    ],
    [
      'the CPU where the build has no GPU backend, whatever the probe says',
      'linux-arm64',
      null,
      WITH_VULKAN,
      { kind: 'cpu', gpu: null, args: [], reason: 'this build has no GPU backend' },
    ],
  ])('is %s', async (_name, target, gpu, probe, expected) => {
    const { resolved } = await resolveFolder(target, { gpu, probe })

    expect(resolved.backend).toMatchObject(expected)
    expect(resolved.probe).toEqual(probe)
  })

  it('does not know a GPU API besides Vulkan and Metal', async () => {
    const { resolved } = await resolveFolder('linux-x64', {
      probe: WITH_VULKAN,
      editManifest: (m) => void (m.build.backends.gpu = ['cuda']),
    })

    expect(resolved.backend.reason).toBe('this build has no GPU backend')
  })

  describe('falls back to the CPU, with -ng, when the probe fails', () => {
    it('for a probe that says it failed, and logs why', async () => {
      const { resolved, records } = await resolveFolder('win32-x64', {
        gpu: 'vulkan',
        probe: CRASHED,
      })

      expect(resolved.backend).toEqual({
        kind: 'cpu',
        gpu: null,
        args: ['-ng'],
        reason: `the start-up probe failed (${CRASHED.reason})`,
      })
      expect(resolved.probe).toEqual(CRASHED)
      const warning = records.find((record) => record.level === 'warn')
      expect(warning?.msg).toBe('whisper-cli failed the start-up probe, so the CPU backend is used')
      expect(warning?.data).toMatchObject({
        target: 'win32-x64',
        reason: CRASHED.reason,
        detail: 'Segmentation fault',
      })
    })

    it.each([
      [
        'throws',
        () => {
          throw new Error('no temp folder')
        },
        'no temp folder',
      ],
      ['rejects', () => Promise.reject(new Error('disk full')), 'disk full'],
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- that is the case
      ['rejects with a string', () => Promise.reject('boom'), 'boom'],
    ])('for a probe that %s', async (_name, probe, message) => {
      const folder = await sharedFolder('linux-x64', 'vulkan')
      const { resolver } = resolverFor(folder, { probe: vi.fn<BackendProbe>(probe) })

      const resolved = await resolver.resolve()

      expect(resolved.backend).toMatchObject({ kind: 'cpu', args: ['-ng'] })
      expect(resolved.backend.reason).toContain(`the probe could not run (${message})`)
      expect(resolved.probe?.ok).toBe(false)
    })

    it('and keeps the failure, instead of probing again for every job', async () => {
      const folder = await sharedFolder('linux-x64', 'vulkan')
      const probe = probeReturning(CRASHED)
      const { resolver } = resolverFor(folder, { probe })

      await resolver.resolve()
      await resolver.resolve()

      expect(probe).toHaveBeenCalledTimes(1)
    })

    it('but does not add -ng to a build that has no GPU to give up', async () => {
      const { resolved } = await resolveFolder('linux-arm64', { probe: CRASHED })

      expect(resolved.backend).toMatchObject({ kind: 'cpu', args: [] })
      expect(resolved.probe).toEqual(CRASHED)
    })
  })

  describe('the caller can force the CPU', () => {
    it('with preferCpu, call by call', async () => {
      const folder = await sharedFolder('linux-x64', 'vulkan')
      const { resolver } = resolverFor(folder, { probe: probeReturning(WITH_VULKAN) })

      const off = await resolver.resolve({ preferCpu: true })
      const on = await resolver.resolve({ preferCpu: false })

      expect(off.backend).toEqual({
        kind: 'cpu',
        gpu: null,
        args: ['-ng'],
        reason: 'the GPU is switched off in the settings',
      })
      expect(on.backend).toMatchObject({ kind: 'gpu', args: [] })
    })

    it('with disableGpu, after a run on the GPU failed, until reset', async () => {
      const folder = await sharedFolder('linux-x64', 'vulkan')
      const { resolver, records } = resolverFor(folder, { probe: probeReturning(WITH_VULKAN) })
      expect((await resolver.resolve()).backend.kind).toBe('gpu')

      resolver.disableGpu('exit code 139')

      expect((await resolver.resolve()).backend).toEqual({
        kind: 'cpu',
        gpu: null,
        args: ['-ng'],
        reason: 'the GPU was switched off (exit code 139)',
      })
      const warning = records.find((record) => record.msg === 'whisper GPU backend switched off')
      expect(warning?.data).toEqual({ reason: 'exit code 139' })
      resolver.reset()
      expect((await resolver.resolve()).backend.kind).toBe('gpu')
    })

    it('but adds nothing to a build that has no GPU backend to switch off', async () => {
      const folder = await sharedFolder('linux-arm64')
      const { resolver } = resolverFor(folder)
      resolver.disableGpu('exit code 139')

      const { backend } = await resolver.resolve({ preferCpu: true })

      expect(backend).toEqual({
        kind: 'cpu',
        gpu: null,
        args: [],
        reason: 'this build has no GPU backend',
      })
    })
  })
})

describe('the command line of a run', () => {
  it('puts the arguments of whisper-cli first and -ng last, and copies the environment', async () => {
    const folder = await sharedFolder('linux-x64', 'vulkan')
    const { resolver } = resolverFor(folder, {
      probe: probeReturning(CRASHED),
      env: { PATH: '/bin' },
    })
    const resolved = await resolver.resolve()

    const run = buildWhisperSpawn(resolved, ['-m', 'model.bin', '-l', 'auto'])

    expect(run).toEqual({
      command: join(folder.dir, 'whisper-cli'),
      args: ['-m', 'model.bin', '-l', 'auto', '-ng'],
      cwd: folder.dir,
      env: { PATH: '/bin' },
    })
    expect(run.env).not.toBe(resolved.launch.env)
  })

  it('adds nothing when the backend needs nothing', async () => {
    const { resolved } = await resolveFolder('linux-x64', { gpu: 'vulkan', probe: WITH_VULKAN })

    expect(buildWhisperSpawn(resolved, ['-f', 'a.wav']).args).toEqual(['-f', 'a.wav'])
  })
})

// ---------------------------------------------------------------------------------------------
// Starting the process
// ---------------------------------------------------------------------------------------------

describe('the environment of the child', () => {
  const HOSTILE = {
    GGML_BACKEND_PATH: '/tmp/evil-backend.so',
    LD_PRELOAD: '/tmp/evil.so',
    LD_LIBRARY_PATH: '/opt/llama.cpp/build',
    LD_AUDIT: '/tmp/audit.so',
    DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
    DYLD_LIBRARY_PATH: '/opt/lib',
    DYLD_FALLBACK_LIBRARY_PATH: '/opt/lib',
    DYLD_FRAMEWORK_PATH: '/opt/fw',
  }

  it('has none of the variables that load code from somewhere else', () => {
    const env = scrubbedEnvironment({
      ...HOSTILE,
      PATH: '/usr/bin',
      HOME: '/home/a',
      LANG: 'pt_BR',
    })

    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/home/a', LANG: 'pt_BR' })
  })

  it('removes them whatever the letter case, as Windows treats names', () => {
    const env = scrubbedEnvironment({
      ggml_backend_path: 'x',
      Ld_Library_Path: 'x',
      dyld_library_path: 'x',
      Path: 'C:\\Windows',
    })

    expect(env).toEqual({ Path: 'C:\\Windows' })
  })

  it('keeps what whisper-cli and the GPU drivers are meant to read', () => {
    const kept = {
      WHISPER_ARG_DEVICE: '1',
      GGML_VK_VISIBLE_DEVICES: '0',
      VK_ICD_FILENAMES: '/etc/vulkan/icd.d/x.json',
      XDG_DATA_DIRS: '/usr/share',
      SystemRoot: 'C:\\Windows',
    }

    expect(scrubbedEnvironment(kept)).toEqual(kept)
  })

  it('skips variables without a value, adds the extra ones last, and leaves its input alone', () => {
    const source = { GGML_BACKEND_PATH: 'x', A: '1', GONE: undefined }

    expect(scrubbedEnvironment(source, { A: '2', B: '3' })).toEqual({ A: '2', B: '3' })
    expect(source).toEqual({ GGML_BACKEND_PATH: 'x', A: '1', GONE: undefined })
  })

  it('reaches the resolved launch, whose working directory is the verified folder', async () => {
    const folder = await sharedFolder('linux-x64')
    const { resolver } = resolverFor(folder, { env: { ...HOSTILE, PATH: '/usr/bin' } })

    const { launch } = await resolver.resolve()

    expect(launch.env).toEqual({ PATH: '/usr/bin' })
    expect(launch.cwd).toBe(folder.dir)
  })

  it('is the environment of the process at the time of the call, by default', async () => {
    const folder = await sharedFolder('linux-x64')
    const { resolver } = resolverFor(folder, { env: undefined })
    vi.stubEnv('GGML_BACKEND_PATH', '/tmp/evil-backend.so')
    vi.stubEnv('KEYREC_TRX07_MARKER', 'kept')

    const { env } = (await resolver.resolve()).launch

    expect(env.KEYREC_TRX07_MARKER).toBe('kept')
    expect(Object.keys(env)).not.toContain('GGML_BACKEND_PATH')
  })

  it('cannot be pointed at another binary through the environment', async () => {
    const folder = await sharedFolder('linux-x64')
    const env = {
      KEYREC_WHISPER_ROOT: '/tmp/evil',
      KEYREC_WHISPER_BIN: '/tmp/evil/whisper-cli',
      WHISPER_CLI: '/tmp/evil/whisper-cli',
      KEYREC_TEST_CONFIG: '/tmp/evil/config.json',
    }

    const resolved = await resolverFor(folder, { env }).resolver.resolve()

    expect(resolved.source).toBe('bundled')
    expect(resolved.launch.command).toBe(join(folder.dir, 'whisper-cli'))
  })
})

// ---------------------------------------------------------------------------------------------
// The test override
// ---------------------------------------------------------------------------------------------

describe('the override of the TEST-02 binaries seam', () => {
  const STUB: WhisperBinaryOverride = {
    command: process.execPath,
    args: [join('tests', 'fixtures', 'bin', 'whisper-cli-stub.mjs')],
    env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE: 'ok' },
  }

  it('replaces the binary, and nothing is read from disk or probed', async () => {
    setWhisperBinaryOverride(STUB)
    const probe = probeReturning(WITH_VULKAN)
    const resolver = createWhisperBinaryResolver({
      platform: 'linux',
      arch: 'x64',
      root: join(await makeRoot(), 'there-is-no-folder-here'),
      env: { GGML_BACKEND_PATH: '/tmp/evil', PATH: '/usr/bin' },
      probe,
      log: createMemoryLogger().logger,
    })

    const resolved = await resolver.resolve()

    expect(resolved).toEqual({
      source: 'override',
      target: null,
      launch: {
        command: process.execPath,
        args: STUB.args,
        cwd: dirname(process.execPath),
        env: { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', STUB_MODE: 'ok' },
      },
      backend: { kind: 'cpu', gpu: null, args: [], reason: 'a test override is in use' },
      version: null,
      probe: null,
    })
    expect(probe).not.toHaveBeenCalled()
  })

  it('is started the way the seam describes: the script first, then the arguments of whisper-cli', async () => {
    setWhisperBinaryOverride(STUB)
    const resolver = createWhisperBinaryResolver({ env: {}, log: createMemoryLogger().logger })

    const run = buildWhisperSpawn(await resolver.resolve(), ['-m', 'model.bin', '-oj'])

    expect(run).toEqual({
      command: process.execPath,
      args: [...(STUB.args ?? []), '-m', 'model.bin', '-oj'],
      cwd: dirname(process.execPath),
      env: STUB.env,
    })
  })

  it('is read when a job resolves, so that a seam that is set later still applies', async () => {
    const folder = await sharedFolder('linux-x64')
    const { resolver } = resolverFor(folder)
    expect((await resolver.resolve()).source).toBe('bundled')

    setWhisperBinaryOverride(STUB)
    expect((await resolver.resolve()).source).toBe('override')

    setWhisperBinaryOverride(undefined)
    expect((await resolver.resolve()).source).toBe('bundled')
  })

  it('can be given to one resolver, which then ignores the global one', async () => {
    setWhisperBinaryOverride(STUB)
    const own = { command: join('somewhere', 'other-stub'), cwd: join('somewhere', 'cwd') }

    const { launch } = await createWhisperBinaryResolver({ override: own, env: {} }).resolve()

    expect(launch).toEqual({ command: own.command, args: [], cwd: own.cwd, env: {} })
  })

  it.each<[string, unknown]>([
    ['an empty command', { command: '' }],
    ['no command', {}],
    ['a key that it does not know', { command: 'x', unknown: true }],
    ['arguments that are not strings', { command: 'x', args: [1] }],
    ['an environment that is not strings', { command: 'x', env: { A: 1 } }],
  ])('is refused with %s, and the one before stays', async (_name, bad) => {
    setWhisperBinaryOverride(STUB)

    expect(() => {
      setWhisperBinaryOverride(bad as WhisperBinaryOverride)
    }).toThrow()
    const resolved = await createWhisperBinaryResolver({ env: {} }).resolve()
    expect(resolved.launch.command).toBe(STUB.command)
  })
})

// ---------------------------------------------------------------------------------------------
// Reading what the probe printed
// ---------------------------------------------------------------------------------------------

// What whisper-cli v1.9.6 prints when it gets as far as the model and finds a file that is not
// one: the stderr of a real run of the CPU-only win32-x64 build of TRX-04 (paths shortened), which
// ended with exit code 3. The Vulkan line follows the format string of ggml's load_backend and was
// not seen in a run. The nightly real-binary test (tests/integration/transcription) reads the real
// thing on every platform.
const CPU_ONLY_LINES = [
  'load_backend: loaded CPU backend from C:\\app\\resources\\whisper\\win32-x64\\ggml-cpu-haswell.dll',
  "whisper_init_from_file_with_params_no_state: loading model from 'C:/tmp/probe-model.bin'",
  'whisper_init_with_params_no_state: use gpu    = 1',
  'whisper_init_with_params_no_state: flash attn = 1',
  'whisper_init_with_params_no_state: gpu_device = 0',
  'whisper_init_with_params_no_state: dtw        = 0',
  'whisper_init_with_params_no_state: devices    = 1',
  'whisper_init_with_params_no_state: backends   = 1',
  'whisper_model_load: loading model',
  'whisper_model_load: invalid model data (bad magic)',
  'whisper_init_with_params_no_state: failed to load model',
  'error: failed to initialize whisper context',
]
const STDERR_CPU_ONLY = `${CPU_ONLY_LINES.join('\n')}\n`
const STDERR_VULKAN = [
  'load_backend: loaded Vulkan backend from /app/whisper/linux-x64/libggml-vulkan.so',
  ...CPU_ONLY_LINES.map((line) => line.replace(/(devices|backends) {1,4}= 1/, '$1 = 2')),
].join('\n')

// A real run of the linux-x64 build of TRX-04 in an Ubuntu 22.04 container that had the Vulkan
// loader and a software driver but no GPU: the Vulkan module loads, and ggml counts no device.
const STDERR_VULKAN_NO_DEVICE = [
  'ggml_vulkan: No devices found.',
  'load_backend: loaded Vulkan backend from /w/linux-x64/libggml-vulkan.so',
  'load_backend: loaded CPU backend from /w/linux-x64/libggml-cpu-icelake.so',
  ...CPU_ONLY_LINES.slice(1).map((line) => line.replace(/backends {1,4}= 1/, 'backends   = 2')),
].join('\n')

function aRun(overrides: Partial<ProbeRun> = {}): ProbeRun {
  return {
    code: 3,
    signal: null,
    timedOut: false,
    spawnError: undefined,
    stderr: STDERR_CPU_ONLY,
    ...overrides,
  }
}

describe('what the probe makes of a run', () => {
  it('accepts a binary that loaded its backends and stopped at the model, on the CPU only', () => {
    expect(interpretLoadProbe(aRun(), 30_000)).toEqual(probed(['CPU'], 1))
  })

  it('reads the backends that were loaded and the number of devices', () => {
    const result = interpretLoadProbe(aRun({ stderr: STDERR_VULKAN }), 30_000)

    expect(result).toMatchObject({ ok: true, loadedBackends: ['Vulkan', 'CPU'], devices: 2 })
  })

  it('reads a Vulkan module that loaded and found no device, as in a container without a GPU', () => {
    const result = interpretLoadProbe(aRun({ stderr: STDERR_VULKAN_NO_DEVICE }), 30_000)

    expect(result).toMatchObject({ ok: true, loadedBackends: ['Vulkan', 'CPU'], devices: 1 })
  })

  it('says nothing about devices when the line is not there', () => {
    const stderr = 'error: failed to initialize whisper context\n'

    expect(interpretLoadProbe(aRun({ stderr }), 30_000)).toEqual(probed([], null))
  })

  it.each<[string, Partial<ProbeRun>, string]>([
    [
      'it cannot be started',
      { code: null, spawnError: 'spawn ENOENT' },
      'could not be started (spawn ENOENT)',
    ],
    ['it hangs', { code: null, signal: 'SIGKILL', timedOut: true }, 'did not finish within 30 s'],
    ['a signal ends it', { code: null, signal: 'SIGSEGV' }, 'was killed by SIGSEGV'],
    [
      'it exits with another code',
      { code: 1, stderr: 'libstdc++.so.6: not found' },
      'exited with code 1 before',
    ],
    ['it crashes on Windows', { code: 3221225477 }, 'exited with code 3221225477 (0xC0000005)'],
    ['a crash code comes back negative', { code: -1073741819 }, '(0xC0000005)'],
    ['it has no exit code', { code: null }, 'exited with code none'],
    [
      'it succeeds, which it cannot do with a file that is no model',
      { code: 0, stderr: '' },
      'exited with code 0',
    ],
    [
      'it stops with 3 for another reason',
      { code: 3, stderr: "error: model file not found 'x'\n" },
      'stopped before it tried to load the model',
    ],
    [
      'it found no backend at all (its modules are gone)',
      { stderr: STDERR_CPU_ONLY.replace(/(devices|backends) {1,4}= 1/g, '$1 = 0') },
      'found no backend to compute on',
    ],
  ])('fails when %s', (_name, overrides, reason) => {
    const result = interpretLoadProbe(aRun(overrides), 30_000)

    expect(result.ok).toBe(false)
    expect(result.reason).toContain(reason)
    expect(result).toMatchObject({ loadedBackends: [], devices: null })
  })

  it('keeps the last lines whisper-cli printed, for the log, and keeps them short', () => {
    const lines = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`)

    expect(interpretLoadProbe(aRun({ code: 1, stderr: `${lines.join('\n')}\n\n` }), 1).detail).toBe(
      'line 17\nline 18\nline 19\nline 20',
    )
    expect(interpretLoadProbe(aRun({ code: 1, stderr: 'x'.repeat(5000) }), 1).detail).toHaveLength(
      500,
    )
  })
})
