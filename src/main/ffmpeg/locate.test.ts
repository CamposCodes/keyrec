import { spawnSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { isPackaged: false, getAppPath: vi.fn(() => '/the/app') },
}))

vi.mock('electron', () => ({ app: electron.app }))

import ffmpegPin from '../../../resources/ffmpeg/VERSION.json'
import { TARGET_KEYS } from '../../../scripts/fetch-ffmpeg.mjs'
import { isKeyrecError, type ErrorCode, type KeyrecError } from '../../shared/errors'
import { createMemoryLogger } from '../log'
import {
  buildFfmpegSpawn,
  createFfmpegLocator,
  defaultFfmpegRoot,
  ffmpegTargetKey,
  FFMPEG_TARGETS,
  isFfmpegTarget,
  scrubbedFfmpegEnvironment,
  setFfmpegBinaryOverride,
  type FfmpegBinaryOverride,
  type FfmpegLocatorDeps,
  type FfmpegTarget,
} from './locate'
import * as locateModule from './locate'

// Unit tests of the ffmpeg locator (CAP-02). Every folder is built here from small made-up files, and
// the platform, the CPU and the environment are passed in, so that all six targets run on any machine.
// The real programs are checked where they are still the pinned bytes: scripts/fetch-ffmpeg.mjs and
// its tests.

// Writing folders of files takes a while on a Windows machine that is busy with something else.
vi.setConfig({ testTimeout: 20_000 })

const MISSING: ErrorCode = 'CAP_E_FFMPEG_MISSING'
const ALL_TARGETS = Object.keys(FFMPEG_TARGETS) as FfmpegTarget[]
const FAKE_BYTES = 'not really ffmpeg'

const roots: string[] = []

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'keyrec-cap02-locate-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  setFfmpegBinaryOverride(undefined)
  electron.app.isPackaged = false
  Reflect.deleteProperty(process, 'resourcesPath')
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

/** The platform and CPU that a target stands for. */
function split(target: FfmpegTarget): { platform: string; arch: string } {
  const [platform = '', arch = ''] = target.split('-')
  return { platform, arch }
}

/** Writes `ffmpeg` and `ffprobe` of a target (both, or the ones named) into `<root>/<target>/`. */
async function install(
  root: string,
  target: FfmpegTarget,
  tools: readonly ('ffmpeg' | 'ffprobe')[] = ['ffmpeg', 'ffprobe'],
): Promise<string> {
  const dir = join(root, target)
  await mkdir(dir, { recursive: true })
  for (const tool of tools) {
    const file = join(dir, FFMPEG_TARGETS[target][tool])
    await writeFile(file, FAKE_BYTES)
    await chmod(file, 0o755)
  }
  return dir
}

function depsFor(
  root: string,
  target: FfmpegTarget,
  extra: FfmpegLocatorDeps = {},
): FfmpegLocatorDeps {
  return {
    ...split(target),
    root,
    minBytes: 1,
    env: {},
    log: createMemoryLogger().logger,
    ...extra,
  }
}

async function failureOf(promise: Promise<unknown>): Promise<KeyrecError> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  expect(isKeyrecError(error)).toBe(true)
  return error as KeyrecError
}

// ---------------------------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------------------------

describe('the targets', () => {
  it('are the ones that scripts/fetch-ffmpeg.mjs installs', () => {
    expect([...ALL_TARGETS].sort()).toEqual([...TARGET_KEYS].sort())
  })

  it('name the files that the pinned archives hold', () => {
    const platforms = ffmpegPin.platforms as Record<string, { binaries?: Record<string, unknown> }>
    for (const target of ALL_TARGETS) {
      const binaries = platforms[target]?.binaries
      // A target that has no build yet (macOS) lists no files.
      if (binaries === undefined) continue
      expect(Object.keys(binaries).sort(), target).toEqual(
        [FFMPEG_TARGETS[target].ffmpeg, FFMPEG_TARGETS[target].ffprobe].sort(),
      )
    }
  })

  it.each(ALL_TARGETS)('%s is the target of its platform and CPU', (target) => {
    const { platform, arch } = split(target)

    expect(ffmpegTargetKey(platform, arch)).toBe(target)
    expect(isFfmpegTarget(target)).toBe(true)
  })

  it.each([
    ['linux', 'ia32'],
    ['linux', 'arm'],
    ['win32', 'ia32'],
    ['freebsd', 'x64'],
    ['darwin', 'ppc64'],
    ['constructor', 'x64'],
  ])('has no build for %s on %s', (platform, arch) => {
    expect(isFfmpegTarget(`${platform}-${arch}`)).toBe(false)
    let thrown: unknown
    try {
      ffmpegTargetKey(platform, arch)
    } catch (error) {
      thrown = error
    }

    expect(isKeyrecError(thrown) && thrown.code).toBe(MISSING)
    expect((thrown as KeyrecError).message).toBe(`There is no ffmpeg build for ${platform}-${arch}`)
    expect((thrown as KeyrecError).details).toEqual({ platform, arch })
  })

  it('look for the folders next to the resources of a packaged app, and in the checkout otherwise', () => {
    expect(defaultFfmpegRoot()).toBe(join('/the/app', 'resources', 'bin'))

    electron.app.isPackaged = true
    Object.defineProperty(process, 'resourcesPath', { value: '/the/res', configurable: true })

    expect(defaultFfmpegRoot()).toBe(join('/the/res', 'bin'))
  })
})

// ---------------------------------------------------------------------------------------------
// Locating
// ---------------------------------------------------------------------------------------------

describe('locate', () => {
  it.each(ALL_TARGETS)('finds the programs of %s and says how to start them', async (target) => {
    const root = await makeRoot()
    const dir = await install(root, target)
    const locator = createFfmpegLocator(depsFor(root, target, { env: { KEEP: '1' } }))

    const found = await locator.locate()

    expect(found.target).toBe(target)
    expect(found.dir).toBe(dir)
    expect(found.ffmpeg).toEqual({
      source: 'bundled',
      launch: {
        command: join(dir, FFMPEG_TARGETS[target].ffmpeg),
        args: [],
        cwd: dir,
        env: { KEEP: '1' },
      },
    })
    expect(found.ffprobe.launch.command).toBe(join(dir, FFMPEG_TARGETS[target].ffprobe))
    expect(found.ffprobe.source).toBe('bundled')
  })

  it('uses this machine and the folders of the app when it is given nothing', async () => {
    electron.app.getAppPath.mockReturnValue(await makeRoot())
    const locator = createFfmpegLocator({ log: createMemoryLogger().logger })

    const error = await failureOf(locator.locate())

    expect(error.code).toBe(MISSING)
    expect(error.message).toContain(`ffmpeg for ${process.platform}-${process.arch} cannot be used`)
  })

  it('reads the root again at every search, when it is a function', async () => {
    const first = await makeRoot()
    const second = await makeRoot()
    await install(second, 'linux-x64')
    const root = vi.fn().mockReturnValueOnce(first).mockReturnValue(second)
    const locator = createFfmpegLocator(depsFor('', 'linux-x64', { root }))

    await failureOf(locator.locate())
    const found = await locator.locate()

    expect(found.dir).toBe(join(second, 'linux-x64'))
    expect(root).toHaveBeenCalledTimes(2)
  })

  describe('refuses', () => {
    const target: FfmpegTarget = 'linux-x64'

    it('a folder that does not exist, and says how to fix it', async () => {
      const root = await makeRoot()
      const locator = createFfmpegLocator(depsFor(root, target))

      const error = await failureOf(locator.locate())

      expect(error.code).toBe(MISSING)
      expect(error.message).toBe(
        'ffmpeg for linux-x64 cannot be used: ffmpeg is missing. ' +
          'Reinstall the app, or in a development checkout run "npm run fetch:ffmpeg".',
      )
      expect(error.details).toEqual({ target, problems: 1 })
    })

    it('a folder that has ffprobe and no ffmpeg', async () => {
      const root = await makeRoot()
      await install(root, 'win32-arm64', ['ffprobe'])
      const locator = createFfmpegLocator(depsFor(root, 'win32-arm64'))

      expect((await failureOf(locator.locate())).message).toContain('ffmpeg.exe is missing')
    })

    it('a folder where a program should be', async () => {
      const root = await makeRoot()
      const dir = await install(root, target, ['ffprobe'])
      await mkdir(join(dir, 'ffmpeg'))
      const locator = createFfmpegLocator(depsFor(root, target))

      expect((await failureOf(locator.locate())).message).toContain('ffmpeg is not a regular file')
    })

    it('a link, even one that leads to a real program', async (context) => {
      const root = await makeRoot()
      const dir = await install(root, target, ['ffprobe'])
      await writeFile(join(root, 'real-ffmpeg'), FAKE_BYTES)
      try {
        await symlink(join(root, 'real-ffmpeg'), join(dir, 'ffmpeg'))
      } catch {
        // Windows lets only an administrator or a developer-mode user make a link.
        context.skip()
      }
      const locator = createFfmpegLocator(depsFor(root, target))

      expect((await failureOf(locator.locate())).message).toContain('ffmpeg is not a regular file')
    })

    it('a file that is too small to be ffmpeg', async () => {
      const root = await makeRoot()
      await install(root, target)
      const locator = createFfmpegLocator(depsFor(root, target, { minBytes: 1024 * 1024 }))

      const message = (await failureOf(locator.locate())).message

      expect(message).toContain(`ffmpeg is only ${FAKE_BYTES.length} bytes, too small to be ffmpeg`)
      expect(message).not.toContain('ffprobe')
    })

    it('uses a floor of 1 MiB unless it is told another', async () => {
      const root = await makeRoot()
      await install(root, target)
      const locator = createFfmpegLocator({
        ...split(target),
        root,
        env: {},
        log: createMemoryLogger().logger,
      })

      expect((await failureOf(locator.locate())).message).toContain('too small to be ffmpeg')
    })

    it.skipIf(process.platform === 'win32')('a program that is not executable', async () => {
      const root = await makeRoot()
      const dir = await install(root, target)
      await chmod(join(dir, 'ffmpeg'), 0o644)
      const locator = createFfmpegLocator(depsFor(root, target))

      expect((await failureOf(locator.locate())).message).toContain('ffmpeg is not executable')
    })

    it('a CPU or platform that has no build', async () => {
      const root = await makeRoot()
      const locator = createFfmpegLocator({
        ...depsFor(root, target),
        platform: 'linux',
        arch: 'ia32',
      })

      const error = await failureOf(locator.locate())

      expect(error.code).toBe(MISSING)
      expect(error.message).toBe('There is no ffmpeg build for linux-ia32')
    })
  })

  describe('remembers', () => {
    const target: FfmpegTarget = 'darwin-arm64'

    it('a search that worked, until it is told to forget it', async () => {
      const root = await makeRoot()
      const dir = await install(root, target)
      const memory = createMemoryLogger()
      const locator = createFfmpegLocator(depsFor(root, target, { log: memory.logger }))
      const first = await locator.locate()
      await rm(dir, { recursive: true })

      const second = await locator.locate()

      expect(second.dir).toBe(first.dir)
      expect(memory.records.filter((record) => record.msg === 'ffmpeg located')).toHaveLength(1)

      locator.reset()
      expect((await failureOf(locator.locate())).code).toBe(MISSING)
    })

    it('nothing about a search that failed, so that a repaired install works without a restart', async () => {
      const root = await makeRoot()
      const locator = createFfmpegLocator(depsFor(root, target))
      await failureOf(locator.locate())

      await install(root, target)

      expect((await locator.locate()).target).toBe(target)
    })

    it('one search for two calls that come together', async () => {
      const root = await makeRoot()
      await install(root, target)
      const memory = createMemoryLogger()
      const locator = createFfmpegLocator(depsFor(root, target, { log: memory.logger }))

      const [one, two] = await Promise.all([locator.locate(), locator.locate()])

      expect(one.dir).toBe(two.dir)
      expect(memory.records.filter((record) => record.msg === 'ffmpeg located')).toHaveLength(1)
      expect(memory.records[0]).toMatchObject({
        level: 'info',
        scope: 'test',
        msg: 'ffmpeg located',
        data: { target },
      })
      // The logger hides the home folder in a path, so only its end is compared.
      expect(String(memory.records[0]?.data?.dir)).toMatch(/darwin-arm64$/)
    })
  })
})

// ---------------------------------------------------------------------------------------------
// The environment and the command line
// ---------------------------------------------------------------------------------------------

describe('scrubbedFfmpegEnvironment', () => {
  it('drops what loads code or writes a file from elsewhere, whatever the case, and keeps the rest', () => {
    const env = scrubbedFfmpegEnvironment({
      LD_PRELOAD: '/evil.so',
      ld_library_path: '/evil',
      LD_AUDIT: '/audit.so',
      FFREPORT: 'file=/etc/passwd',
      ffreport: 'file=/etc/shadow',
      DYLD_INSERT_LIBRARIES: '/evil.dylib',
      dyld_library_path: '/evil',
      Path: 'C:\\Windows',
      HOME: '/home/u',
      NOT_SET: undefined,
    })

    expect(env).toEqual({ Path: 'C:\\Windows', HOME: '/home/u' })
  })

  it('puts the extra variables on top', () => {
    expect(scrubbedFfmpegEnvironment({ A: '1', B: '2' }, { B: 'x', C: '3' })).toEqual({
      A: '1',
      B: 'x',
      C: '3',
    })
    expect(scrubbedFfmpegEnvironment({ LD_PRELOAD: '/x' }, { LD_PRELOAD: '/mine' })).toEqual({
      LD_PRELOAD: '/mine',
    })
  })

  it('is what the locator hands to the child', async () => {
    const root = await makeRoot()
    await install(root, 'linux-x64')
    const locator = createFfmpegLocator(
      depsFor(root, 'linux-x64', {
        env: { LD_PRELOAD: '/evil.so', LANG: 'C', FFREPORT: 'file=x' },
      }),
    )

    const { ffmpeg, ffprobe } = await locator.locate()

    expect(ffmpeg.launch.env).toEqual({ LANG: 'C' })
    expect(ffprobe.launch.env).toEqual({ LANG: 'C' })
  })
})

describe('buildFfmpegSpawn', () => {
  it('puts the arguments of the program behind those of the launch, and copies the environment', () => {
    const launch = {
      command: '/node',
      args: ['/stub.mjs'],
      cwd: '/work',
      env: { A: '1' },
    }

    const run = buildFfmpegSpawn(launch, ['-y', '-i', '/in.webm', '/out.webm'])

    expect(run).toEqual({
      command: '/node',
      args: ['/stub.mjs', '-y', '-i', '/in.webm', '/out.webm'],
      cwd: '/work',
      env: { A: '1' },
    })
    expect(run.env).not.toBe(launch.env)
  })
})

// ---------------------------------------------------------------------------------------------
// The test override
// ---------------------------------------------------------------------------------------------

describe('the test override', () => {
  const stub = (
    name: string,
  ): { command: string; args: string[]; env: Record<string, string> } => ({
    command: process.execPath,
    args: [join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures', 'bin', name)],
    env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE: 'ok' },
  })

  it('stands in for both programs without looking at any folder', async () => {
    const override: FfmpegBinaryOverride = {
      ffmpeg: { command: '/stubs/node', args: ['ffmpeg-stub.mjs'], env: { STUB_MODE: 'slow' } },
      ffprobe: { command: '/stubs/node', cwd: '/elsewhere' },
    }
    const locator = createFfmpegLocator({
      override,
      root: join(await makeRoot(), 'nowhere'),
      env: { LD_PRELOAD: '/evil.so', KEEP: '1' },
      log: createMemoryLogger().logger,
    })

    const found = await locator.locate()

    expect(found.target).toBeNull()
    expect(found.dir).toBeNull()
    expect(found.ffmpeg).toEqual({
      source: 'override',
      launch: {
        command: '/stubs/node',
        args: ['ffmpeg-stub.mjs'],
        cwd: dirname('/stubs/node'),
        env: { KEEP: '1', STUB_MODE: 'slow' },
      },
    })
    expect(found.ffprobe.launch).toEqual({
      command: '/stubs/node',
      args: [],
      cwd: '/elsewhere',
      env: { KEEP: '1' },
    })
  })

  it('keeps the arguments of the override apart from the ones the caller keeps', async () => {
    const args = ['a']
    const locator = createFfmpegLocator({
      override: { ffmpeg: { command: 'x', args }, ffprobe: { command: 'y' } },
      log: createMemoryLogger().logger,
    })

    const { ffmpeg } = await locator.locate()
    args.push('b')

    expect(ffmpeg.launch.args).toEqual(['a'])
  })

  it('replaces only the program that it names, and the other one is still looked up', async () => {
    const root = await makeRoot()
    await install(root, 'linux-x64', ['ffprobe'])
    const locator = createFfmpegLocator(
      depsFor(root, 'linux-x64', { override: { ffmpeg: { command: '/stubs/node' } } }),
    )

    const found = await locator.locate()

    expect(found.ffmpeg.source).toBe('override')
    expect(found.ffprobe.source).toBe('bundled')
    expect(found.target).toBe('linux-x64')
  })

  it('still demands ffmpeg when it replaces only ffprobe', async () => {
    const root = await makeRoot()
    await install(root, 'linux-x64', ['ffprobe'])
    const locator = createFfmpegLocator(
      depsFor(root, 'linux-x64', { override: { ffprobe: { command: '/stubs/node' } } }),
    )

    expect((await failureOf(locator.locate())).message).toContain('ffmpeg is missing')
  })

  it('needs no ffprobe, which a package leaves out, and points at where it would be', async () => {
    const root = await makeRoot()
    const dir = await install(root, 'win32-x64', ['ffmpeg'])
    const locator = createFfmpegLocator(depsFor(root, 'win32-x64'))

    const found = await locator.locate()

    expect(found.ffmpeg.launch.command).toBe(join(dir, 'ffmpeg.exe'))
    expect(found.ffprobe).toMatchObject({
      source: 'bundled',
      launch: { command: join(dir, 'ffprobe.exe') },
    })

    const bare = createFfmpegLocator(
      depsFor(root, 'win32-x64', { override: { ffmpeg: { command: '/stubs/node' } } }),
    )
    expect((await bare.locate()).ffprobe.launch.command).toBe(join(dir, 'ffprobe.exe'))
  })

  it('is the one set with setFfmpegBinaryOverride, until a locator has its own, or it is taken away', async () => {
    const root = await makeRoot()
    const locator = createFfmpegLocator({ root, log: createMemoryLogger().logger })
    setFfmpegBinaryOverride({
      ffmpeg: { command: '/one' },
      ffprobe: { command: '/one-probe', args: ['p'] },
    })

    const found = await locator.locate()
    expect(found.ffmpeg.launch.command).toBe('/one')
    expect(found.ffprobe.launch).toMatchObject({ command: '/one-probe', args: ['p'] })

    const own = createFfmpegLocator({
      root,
      override: { ffmpeg: { command: '/own' }, ffprobe: { command: '/own-probe' } },
      log: createMemoryLogger().logger,
    })
    expect((await own.locate()).ffmpeg.launch.command).toBe('/own')

    setFfmpegBinaryOverride(undefined)
    // The folder of this machine's own target is looked at, so the file is ffmpeg.exe on Windows.
    expect((await failureOf(locator.locate())).message).toMatch(/ffmpeg(\.exe)? is missing/)
  })

  it('replaces one program with the setter and leaves the other to the folder', async () => {
    const root = await makeRoot()
    await install(root, 'linux-x64', ['ffprobe'])
    const locator = createFfmpegLocator(depsFor(root, 'linux-x64'))

    setFfmpegBinaryOverride({ ffmpeg: { command: '/stub' } })
    const found = await locator.locate()

    expect([found.ffmpeg.source, found.ffprobe.source]).toEqual(['override', 'bundled'])
  })

  it('does not make a later search skip a program that an override had covered', async () => {
    const root = await makeRoot()
    await install(root, 'linux-x64', ['ffprobe'])
    const locator = createFfmpegLocator(depsFor(root, 'linux-x64'))
    setFfmpegBinaryOverride({ ffmpeg: { command: '/stub' } })
    expect((await locator.locate()).ffmpeg.source).toBe('override')

    setFfmpegBinaryOverride(undefined)

    expect((await failureOf(locator.locate())).message).toContain('ffmpeg is missing')
  })

  it.each([
    ['an unknown tool', { ffplay: { command: 'x' } }],
    ['a program given as itself, not inside ffmpeg or ffprobe', { command: 'x' }],
    ['an unknown key', { ffmpeg: { command: 'x', shell: true } }],
    ['no command', { ffmpeg: { args: [] } }],
    ['an empty command', { ffmpeg: { command: '' } }],
    ['arguments that are not text', { ffmpeg: { command: 'x', args: [1] } }],
    ['an environment that is not text', { ffprobe: { command: 'x', env: { A: 1 } } }],
    ['an empty working directory', { ffprobe: { command: 'x', cwd: '' } }],
  ])('rejects %s', (_name, override) => {
    expect(() => {
      setFfmpegBinaryOverride(override as FfmpegBinaryOverride)
    }).toThrow()
  })

  it('is exported under the name that the binaries seam of TEST-02 looks for', () => {
    // src/main/testing/seams/binaries.ts (FFMPEG_SETTER_NAME) finds it by name in this module, and
    // calls it with both tools at once, and with undefined to take them away.
    const exported = locateModule as unknown as Record<string, unknown>

    expect(typeof exported.setFfmpegBinaryOverride).toBe('function')
  })

  it('takes what the seam hands it: the commands of both stubs and the variables that they read', async () => {
    const locator = createFfmpegLocator({
      env: { PATH: '/bin', LD_PRELOAD: '/evil.so' },
      log: createMemoryLogger().logger,
    })
    const env = { ELECTRON_RUN_AS_NODE: '1', STUB_MODE: 'ok', STUB_CALLS_FILE: '/calls.jsonl' }
    setFfmpegBinaryOverride({
      ffmpeg: { command: process.execPath, args: ['/tests/fixtures/bin/ffmpeg-stub.mjs'], env },
      ffprobe: { command: process.execPath, args: ['/tests/fixtures/bin/ffprobe-stub.mjs'], env },
    })

    const { ffmpeg, ffprobe } = await locator.locate()

    expect(ffmpeg.launch).toEqual({
      command: process.execPath,
      args: ['/tests/fixtures/bin/ffmpeg-stub.mjs'],
      cwd: dirname(process.execPath),
      env: { PATH: '/bin', ...env },
    })
    expect(ffprobe.launch.args).toEqual(['/tests/fixtures/bin/ffprobe-stub.mjs'])
  })

  it('runs the stubs of TEST-04 through the launch that the locator hands out', async () => {
    setFfmpegBinaryOverride({ ffmpeg: stub('ffmpeg-stub.mjs'), ffprobe: stub('ffprobe-stub.mjs') })
    const locator = createFfmpegLocator({ log: createMemoryLogger().logger })
    const { ffmpeg, ffprobe } = await locator.locate()

    const run = (launch: typeof ffmpeg.launch): { status: number | null; stdout: string } => {
      const spawn = buildFfmpegSpawn(launch, ['-version'])
      const result = spawnSync(spawn.command, spawn.args, {
        cwd: spawn.cwd,
        env: spawn.env,
        encoding: 'utf8',
        windowsHide: true,
      })
      return { status: result.status, stdout: result.stdout }
    }

    expect(run(ffmpeg.launch).stdout).toMatch(/^ffmpeg version /)
    expect(run(ffprobe.launch).stdout).toMatch(/^ffprobe version /)
    expect(run(ffmpeg.launch).status).toBe(0)
    expect(
      await readFile(join(dirname(ffmpeg.launch.args[0] ?? ''), 'ffmpeg-stub.mjs'), 'utf8'),
    ).toContain('A stand-in for the pinned ffmpeg')
  })
})
