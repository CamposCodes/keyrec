import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { isPackaged: false, getAppPath: vi.fn(() => '/the/app') },
}))
vi.mock('electron', () => ({ app: electron.app }))

import {
  buildFfmpegSpawn,
  createFfmpegLocator,
  setFfmpegBinaryOverride,
} from '../../../src/main/ffmpeg/locate'
import {
  buildWhisperSpawn,
  createWhisperBinaryResolver,
  setWhisperBinaryOverride,
} from '../../../src/main/transcription/binary'
import { CallLog } from '../../../src/main/testing/log'
import {
  FFMPEG_SETTER_NAME,
  STUB_SCRIPTS,
  buildStubLaunch,
  installBinariesSeam,
  normalizeChoice,
  readStubCalls,
  validStubMode,
  type Applier,
  type BinariesOptions,
  type BinaryOverride,
  type FfmpegApplier,
  type FfmpegOverride,
} from '../../../src/main/testing/seams/binaries'
import { FaultRegistry } from '../../../src/main/testing/seams/faults'

const execFileAsync = promisify(execFile)
const STUBS_DIR = join(import.meta.dirname, '..', '..', 'fixtures', 'bin')

let work: string
beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'keyrec-test02-binaries-'))
})
afterEach(async () => {
  setWhisperBinaryOverride(undefined)
  setFfmpegBinaryOverride(undefined)
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

function options(overrides: Partial<BinariesOptions> = {}): BinariesOptions {
  return {
    whisper: normalizeChoice(undefined),
    ffmpeg: normalizeChoice(undefined),
    ffprobe: normalizeChoice(undefined),
    stubsDir: STUBS_DIR,
    callsFile: join(work, 'calls.jsonl'),
    ...overrides,
  }
}

describe('the stub contract', () => {
  it('knows the modes of each stub', () => {
    expect(validStubMode('whisper-cli', 'ok')).toBeUndefined()
    expect(validStubMode('whisper-cli', 'noModel')).toBeUndefined()
    expect(validStubMode('whisper-cli', 'fail')).toMatch(/not a mode of the whisper-cli stub/)
    expect(validStubMode('ffmpeg', 'fail:remux')).toBeUndefined()
    expect(validStubMode('ffmpeg', 'progress')).toBeUndefined()
    expect(validStubMode('ffprobe', 'crash')).toMatch(/not a mode of the ffprobe stub/)
  })

  it('reads a choice as a mode and extra variables', () => {
    expect(normalizeChoice(undefined)).toEqual({ mode: 'ok', env: {} })
    expect(normalizeChoice('slow')).toEqual({ mode: 'slow', env: {} })
    expect(normalizeChoice({ env: { STUB_SLOW_MS: '800' } })).toEqual({
      mode: 'ok',
      env: { STUB_SLOW_MS: '800' },
    })
    expect(normalizeChoice({ mode: 'hang' })).toEqual({ mode: 'hang', env: {} })
  })

  it('starts a stub as `process.execPath <script>` with ELECTRON_RUN_AS_NODE, STUB_MODE and the calls file', () => {
    const launch = buildStubLaunch({
      tool: 'whisper-cli',
      choice: { mode: 'crash', env: { STUB_SLOW_MS: '10' } },
      stubsDir: '/stubs',
      callsFile: '/calls.jsonl',
      execPath: '/the/electron',
    })
    expect(launch.command).toBe('/the/electron')
    expect(launch.args).toEqual([join('/stubs', 'whisper-cli-stub.mjs')])
    expect(launch.env).toEqual({
      STUB_SLOW_MS: '10',
      ELECTRON_RUN_AS_NODE: '1',
      STUB_MODE: 'crash',
      STUB_CALLS_FILE: '/calls.jsonl',
    })
  })

  it('does not let a test unset ELECTRON_RUN_AS_NODE or the mode through `env`', () => {
    const launch = buildStubLaunch({
      tool: 'ffmpeg',
      choice: { mode: 'ok', env: { ELECTRON_RUN_AS_NODE: '0', STUB_MODE: 'fail' } },
      stubsDir: '/s',
      callsFile: '/c',
      execPath: '/e',
    })
    expect(launch.env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(launch.env.STUB_MODE).toBe('ok')
  })

  it('has a script for every stub in tests/fixtures/bin', { timeout: 60_000 }, async () => {
    const runs = Object.entries(STUB_SCRIPTS).map(async ([tool, script]) => {
      // whisper-cli says --version, ffmpeg and ffprobe say -version.
      const flag = tool === 'whisper-cli' ? '--version' : '-version'
      await execFileAsync(process.execPath, [join(STUBS_DIR, script), flag], {
        env: { ...process.env, STUB_MODE: 'ok' },
        timeout: 50_000,
      })
    })
    await expect(Promise.all(runs)).resolves.toHaveLength(3)
  })
})

describe('installBinariesSeam', () => {
  function setup(extra: { ffmpeg?: boolean; faults?: string[] } = {}) {
    const whisper = vi.fn<Applier>()
    const ffmpeg = vi.fn<FfmpegApplier>()
    const log = new CallLog()
    const faults = new FaultRegistry(extra.faults ?? [])
    const installed = installBinariesSeam(options(), {
      execPath: '/the/electron',
      whisperApplier: whisper,
      ffmpegApplier: extra.ffmpeg === true ? ffmpeg : undefined,
      faults,
      log,
    })
    return { whisper, ffmpeg, log, faults, installed }
  }

  it('hands the whisper resolver the stub launch of the TRX-07 override', () => {
    const { whisper } = setup()
    expect(whisper).toHaveBeenCalledOnce()
    const [override] = whisper.mock.calls[0] as [BinaryOverride]
    expect(override.command).toBe('/the/electron')
    expect(override.args).toEqual([join(STUBS_DIR, 'whisper-cli-stub.mjs')])
    expect(override.env).toMatchObject({
      ELECTRON_RUN_AS_NODE: '1',
      STUB_MODE: 'ok',
      STUB_CALLS_FILE: join(work, 'calls.jsonl'),
    })
  })

  it('hands over only what the strict schemas of the setters know: command, args and env', () => {
    const { whisper, ffmpeg } = setup({ ffmpeg: true })
    const [asked] = whisper.mock.calls[0] as [BinaryOverride]
    expect(Object.keys(asked).sort()).toEqual(['args', 'command', 'env'])
    const [pair] = ffmpeg.mock.calls[0] as [FfmpegOverride]
    expect(Object.keys(pair).sort()).toEqual(['ffmpeg', 'ffprobe'])
    for (const tool of [pair.ffmpeg, pair.ffprobe]) {
      expect(Object.keys(tool ?? {}).sort()).toEqual(['args', 'command', 'env'])
    }
  })

  it('reports ffmpeg and ffprobe as pending until src/main/ffmpeg/locate.ts has its setter', () => {
    expect(setup().installed.handle.status()).toEqual({
      'whisper-cli': 'applied',
      ffmpeg: 'pending',
      ffprobe: 'pending',
    })
    expect(FFMPEG_SETTER_NAME).toBe('setFfmpegBinaryOverride')
  })

  it('applies the stubs of ffmpeg and ffprobe with one call of the setter, as CAP-02 takes them', () => {
    const { ffmpeg, installed } = setup({ ffmpeg: true })
    expect(installed.handle.status()).toEqual({
      'whisper-cli': 'applied',
      ffmpeg: 'applied',
      ffprobe: 'applied',
    })
    expect(ffmpeg).toHaveBeenCalledOnce()
    const [pair] = ffmpeg.mock.calls[0] as [FfmpegOverride]
    expect(pair.ffmpeg?.command).toBe('/the/electron')
    expect(pair.ffmpeg?.args).toEqual([join(STUBS_DIR, 'ffmpeg-stub.mjs')])
    expect(pair.ffprobe?.args).toEqual([join(STUBS_DIR, 'ffprobe-stub.mjs')])
    expect(pair.ffmpeg?.env).toMatchObject({ ELECTRON_RUN_AS_NODE: '1', STUB_MODE: 'ok' })
    expect(pair.ffprobe?.env).toMatchObject({ ELECTRON_RUN_AS_NODE: '1', STUB_MODE: 'ok' })
  })

  it('changes the mode of one stub for the next run and records it', () => {
    const { whisper, installed, log } = setup()
    installed.handle.setMode('whisper-cli', 'slow', { STUB_SLOW_MS: '50' })
    expect(whisper).toHaveBeenCalledTimes(2)
    const [override] = whisper.mock.calls[1] as [BinaryOverride]
    expect(override.env).toMatchObject({ STUB_MODE: 'slow', STUB_SLOW_MS: '50' })
    expect(installed.handle.launches()['whisper-cli'].mode).toBe('slow')
    expect(log.list({ seam: 'binaries', name: 'setMode' })).toHaveLength(1)
  })

  it('hands the pair over again when the mode of either ffmpeg tool changes', () => {
    const { ffmpeg, installed } = setup({ ffmpeg: true })
    installed.handle.setMode('ffprobe', 'fail')
    expect(ffmpeg).toHaveBeenCalledTimes(2)
    const [pair] = ffmpeg.mock.calls[1] as [FfmpegOverride]
    expect(pair.ffprobe?.env?.STUB_MODE).toBe('fail')
    expect(pair.ffmpeg?.env?.STUB_MODE).toBe('ok')
    installed.handle.setMode('ffmpeg', 'slow', { STUB_SLOW_MS: '20' })
    const [third] = ffmpeg.mock.calls[2] as [FfmpegOverride]
    expect(third.ffmpeg?.env).toMatchObject({ STUB_MODE: 'slow', STUB_SLOW_MS: '20' })
    expect(third.ffprobe?.env?.STUB_MODE).toBe('fail')
  })

  it('refuses a mode the stub does not have', () => {
    const { installed } = setup()
    expect(() => {
      installed.handle.setMode('whisper-cli', 'explode')
    }).toThrow(/not a mode/)
  })

  it('turns the ffmpeg stub into `fail:<job>` for an ffmpegFail fault, and not the ffprobe one', () => {
    const { ffmpeg, installed } = setup({ ffmpeg: true, faults: ['ffmpegFail:wav16k'] })
    const launches = installed.handle.launches()
    expect(launches.ffmpeg.mode).toBe('fail:wav16k')
    expect(launches.ffprobe.mode).toBe('ok')
    const [pair] = ffmpeg.mock.calls[0] as [FfmpegOverride]
    expect(pair.ffmpeg?.env?.STUB_MODE).toBe('fail:wav16k')
    expect(pair.ffprobe?.env?.STUB_MODE).toBe('ok')
  })

  it('follows an ffmpegFail fault that is added while the app runs', () => {
    const { ffmpeg, installed, faults } = setup({ ffmpeg: true })
    expect(installed.handle.launches().ffmpeg.mode).toBe('ok')
    faults.add('ffmpegFail:all')
    expect(installed.handle.launches().ffmpeg.mode).toBe('fail')
    const [pair] = ffmpeg.mock.lastCall as [FfmpegOverride]
    expect(pair.ffmpeg?.env?.STUB_MODE).toBe('fail')
    faults.remove('ffmpegFail')
    expect(installed.handle.launches().ffmpeg.mode).toBe('ok')
    const [restored] = ffmpeg.mock.lastCall as [FfmpegOverride]
    expect(restored.ffmpeg?.env?.STUB_MODE).toBe('ok')
  })

  it('clears every override when it is disposed, and no longer follows the faults', () => {
    const { whisper, ffmpeg, installed, faults } = setup({ ffmpeg: true })
    installed.dispose()
    expect(whisper).toHaveBeenLastCalledWith(undefined)
    expect(ffmpeg).toHaveBeenLastCalledWith(undefined)
    const calls = ffmpeg.mock.calls.length
    faults.add('ffmpegFail:remux')
    expect(ffmpeg.mock.calls.length).toBe(calls)
  })

  it('stops when a stub script is missing, and says how to run the real programs', () => {
    expect(() =>
      installBinariesSeam(options({ stubsDir: join(work, 'nowhere') }), {
        execPath: '/e',
        whisperApplier: vi.fn(),
        faults: new FaultRegistry(),
        log: new CallLog(),
      }),
    ).toThrow(/stub is not at .*binaries: false/s)
  })

  it('stops on a mode the stub does not have', () => {
    expect(() =>
      installBinariesSeam(options({ whisper: normalizeChoice('fail:x') }), {
        execPath: '/e',
        whisperApplier: vi.fn(),
        faults: new FaultRegistry(),
        log: new CallLog(),
      }),
    ).toThrow(/not a mode of the whisper-cli stub/)
  })
})

// These start real child processes: a loaded CI machine needs more than Vitest's 5 s.
describe('with the real stubs and the real whisper resolver', { timeout: 60_000 }, () => {
  it('resolves to the stub, which runs and writes its call to the calls file', async () => {
    const installed = installBinariesSeam(options(), {
      execPath: process.execPath,
      whisperApplier: setWhisperBinaryOverride,
      faults: new FaultRegistry(),
      log: new CallLog(),
    })

    const resolved = await createWhisperBinaryResolver().resolve()
    expect(resolved.source).toBe('override')
    expect(resolved.launch.command).toBe(process.execPath)
    expect(resolved.launch.env.STUB_MODE).toBe('ok')

    const spawn = buildWhisperSpawn(resolved, ['--version'])
    const result = spawnSync(spawn.command, spawn.args, {
      env: spawn.env,
      cwd: spawn.cwd,
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('whisper.cpp version: 1.9.6')

    const calls = installed.handle.calls('whisper-cli')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ tool: 'whisper-cli', mode: 'ok', argv: ['--version'] })

    installed.handle.clearCalls()
    expect(installed.handle.calls()).toEqual([])
    expect(readStubCalls(join(work, 'calls.jsonl'))).toEqual([])
  })

  it('makes the stub crash the way whisper-cli does when the mode says so', async () => {
    installBinariesSeam(options({ whisper: normalizeChoice('noModel') }), {
      execPath: process.execPath,
      whisperApplier: setWhisperBinaryOverride,
      faults: new FaultRegistry(),
      log: new CallLog(),
    })
    const resolved = await createWhisperBinaryResolver().resolve()
    const wav = join(STUBS_DIR, '..', 'media', 'speech-16k-mono.wav')
    const spawn = buildWhisperSpawn(resolved, ['-m', join(work, 'missing.bin'), '-f', wav])
    const result = spawnSync(spawn.command, spawn.args, {
      env: spawn.env,
      encoding: 'utf8',
      timeout: 30_000,
    })
    expect(result.status).toBe(3)
    expect(result.stderr).toContain('model file not found')
  })

  it('removes the override again on dispose', async () => {
    const installed = installBinariesSeam(options(), {
      execPath: process.execPath,
      whisperApplier: setWhisperBinaryOverride,
      faults: new FaultRegistry(),
      log: new CallLog(),
    })
    installed.dispose()
    // Without an override the resolver looks for the real binary, which a test machine may not have.
    await expect(
      createWhisperBinaryResolver({ root: join(work, 'no-whisper') }).resolve(),
    ).rejects.toThrow(/whisper-cli/)
  })
})

// CAP-02's locator takes both tools in one call and checks the pair with a strict schema, so a seam
// that handed it anything else (a `mode` field, one tool's shape) would throw at start-up. These
// tests run the real `setFfmpegBinaryOverride` and the real locator.
describe('with the real stubs and the real ffmpeg locator (CAP-02)', { timeout: 60_000 }, () => {
  afterEach(() => {
    setFfmpegBinaryOverride(undefined)
  })

  function install(extra: { faults?: string[]; ffmpeg?: string } = {}) {
    return installBinariesSeam(options({ ffmpeg: normalizeChoice(extra.ffmpeg ?? 'ok') }), {
      execPath: process.execPath,
      whisperApplier: setWhisperBinaryOverride,
      ffmpegApplier: setFfmpegBinaryOverride,
      faults: new FaultRegistry(extra.faults ?? []),
      log: new CallLog(),
    })
  }

  it('is accepted by the strict schema, and the locator then answers with the stubs', async () => {
    const installed = install()
    expect(installed.handle.status().ffmpeg).toBe('applied')

    const located = await createFfmpegLocator().locate()
    expect(located.ffmpeg.source).toBe('override')
    expect(located.ffprobe.source).toBe('override')
    // Both tools are overridden: no folder was looked at, so a machine without ffmpeg is fine.
    expect(located.dir).toBeNull()
    expect(located.ffmpeg.launch.command).toBe(process.execPath)
    expect(located.ffmpeg.launch.args).toEqual([join(STUBS_DIR, 'ffmpeg-stub.mjs')])
    expect(located.ffprobe.launch.args).toEqual([join(STUBS_DIR, 'ffprobe-stub.mjs')])
    expect(located.ffmpeg.launch.env.STUB_MODE).toBe('ok')
  })

  it('runs the ffmpeg and ffprobe stubs, and the calls file shows both', async () => {
    const installed = install()
    const located = await createFfmpegLocator().locate()
    const ffmpeg = buildFfmpegSpawn(located.ffmpeg.launch, ['-version'])
    const ffprobe = buildFfmpegSpawn(located.ffprobe.launch, ['-version'])
    const [first, second] = await Promise.all(
      [ffmpeg, ffprobe].map((spawn) =>
        execFileAsync(spawn.command, spawn.args, {
          env: spawn.env,
          cwd: spawn.cwd,
          timeout: 50_000,
        }),
      ),
    )
    expect(first?.stdout).toContain('ffmpeg version')
    expect(second?.stdout).toContain('ffprobe version')
    expect(
      installed.handle
        .calls()
        .map((call) => call.tool)
        .sort(),
    ).toEqual(['ffmpeg', 'ffprobe'])
  })

  it('turns an ffmpegFail fault into a failing ffmpeg stub that the locator hands out', async () => {
    const installed = install({ faults: ['ffmpegFail:remux'] })
    const located = await createFfmpegLocator().locate()
    expect(located.ffmpeg.launch.env.STUB_MODE).toBe('fail:remux')
    expect(located.ffprobe.launch.env.STUB_MODE).toBe('ok')

    installed.handle.setMode('ffmpeg', 'slow')
    expect((await createFfmpegLocator().locate()).ffmpeg.launch.env.STUB_MODE).toBe('fail:remux')
  })

  it('removes the override again on dispose', async () => {
    install().dispose()
    // Without an override the locator looks for the real programs, which a test machine may not have.
    await expect(createFfmpegLocator({ root: join(work, 'no-ffmpeg') }).locate()).rejects.toThrow(
      /ffmpeg/i,
    )
  })
})
