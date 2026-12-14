import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import { createFfmpegLocator, setFfmpegBinaryOverride } from '../../../src/main/ffmpeg/locate'
import {
  createFfmpegService,
  isFfmpegCancelled,
  type FfmpegService,
  type FfmpegServiceDeps,
} from '../../../src/main/ffmpeg/service'
import { planCompression, type FfmpegProgress } from '../../../src/main/ffmpeg/jobs'
import { isKeyrecError, type ErrorCode } from '../../../src/shared/errors'
import { createMemoryLogger, type MemoryLogger } from '../../../src/main/log'
import {
  isAlive,
  MEDIA,
  readCalls,
  stubLaunch,
  waitUntil,
  type StubCall,
} from '../../unit/stubs/helpers'
import { makeTmpDir, type TmpDir } from '../helpers/tmpdir'

// FfmpegService (CAP-07) against the ffmpeg stub of TEST-04, in every mode of the stub: the real
// service starts a real child process that answers the way ffmpeg does (tests/fixtures/bin/ffmpeg-stub.mjs).
// What the stub cannot say, whether the output is a good WebM or WAV, is in service.real.test.ts, which
// runs the pinned ffmpeg and is tagged `real-binary`.

// Every run of a stub is a new Node process, and a job that tries three encoders starts four. That is
// about 3 s on a quiet machine and several times that on one whose cores are all busy (a test run on a
// laptop that other test runs share), which is more than the 30 s that the integration project allows.
// A test that times out also removes its folder under a stub that is still running.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 })

const SAMPLE_WEBM = `${MEDIA}/sample.webm`
const SPEECH_WAV = `${MEDIA}/speech-16k-mono.wav`

interface Harness {
  readonly dir: TmpDir
  readonly service: FfmpegService
  readonly callsFile: string
  readonly memory: MemoryLogger
}

interface HarnessOptions {
  readonly mode?: string
  readonly env?: Record<string, string>
  readonly deps?: Partial<FfmpegServiceDeps>
}

/** The service of the app, with the stubs standing in for ffmpeg and ffprobe, as the `binaries` seam sets them. */
async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const dir = await makeTmpDir('keyrec-cap07-')
  const callsFile = dir.join('calls.jsonl')
  const memory = createMemoryLogger('ffmpeg-it')
  const toOverride = (tool: 'ffmpeg' | 'ffprobe') => {
    const launch = stubLaunch(tool, {
      mode: tool === 'ffmpeg' ? (options.mode ?? 'ok') : 'ok',
      callsFile,
      env: options.env,
    })
    return { command: launch.command, args: launch.args, env: launch.env }
  }
  const locator = createFfmpegLocator({
    override: { ffmpeg: toOverride('ffmpeg'), ffprobe: toOverride('ffprobe') },
    log: memory.logger,
  })
  const service = createFfmpegService({
    locator,
    log: memory.logger,
    // A render node that the stub never opens, so that Linux plans a VA-API attempt as it would for real.
    renderNodes: () => Promise.resolve(['/dev/dri/renderD128']),
    ...options.deps,
  })
  return { dir, service, callsFile, memory }
}

/** `<tmp>/gravações 2026/` with a recording in it: the folder of a Brazilian user, with a space. */
async function session(
  h: Harness,
  name = 'gravações 2026',
): Promise<{ folder: string; input: string }> {
  const input = await h.dir.write(`${name}/video.part.webm`, await readFile(SAMPLE_WEBM))
  return { folder: dirname(input), input }
}

/** The runs of a job, in order: the `-encoders` of the encoder list has no job and is left out. */
async function jobCalls(h: Harness): Promise<StubCall[]> {
  return (await readCalls(h.callsFile)).filter((call) => typeof call.job === 'string')
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  )
}

async function failureOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work
  } catch (error) {
    return error
  }
  throw new Error('expected the job to fail, but it finished')
}

function codeOf(error: unknown): ErrorCode | undefined {
  return isKeyrecError(error) ? error.code : undefined
}

/** The encoder that exportMp4 tries first on this machine, with the encoder list of the stub. */
const OS_ENCODER: Readonly<Record<string, string>> = { win32: 'h264_mf', linux: 'h264_vaapi' }
const firstEncoder = OS_ENCODER[process.platform] ?? 'libopenh264'

describe('ok: the four jobs write their output and report it', () => {
  it('remux: writes the file under its name, leaves no .tmp, and records the command it ran', async () => {
    const h = await harness()
    const { folder, input } = await session(h)
    const output = join(folder, 'video.webm')

    const result = await h.service.remux({ input, output })

    expect(result).toMatchObject({ job: 'remux', output, bytes: (await stat(SAMPLE_WEBM)).size })
    expect(result.durationMs).toBe(3000)
    expect(await readFile(output)).toEqual(await readFile(SAMPLE_WEBM))
    expect(await exists(`${output}.tmp`)).toBe(false)

    const [call] = await readCalls(h.callsFile)
    expect(call).toMatchObject({ tool: 'ffmpeg', mode: 'ok', job: 'remux' })
    const argv = call?.argv ?? []
    // The rules of the change requests: absolute paths, forced format, one protocol, overwrite.
    expect(argv).toContain('-y')
    expect(
      argv.slice(argv.indexOf('-protocol_whitelist'), argv.indexOf('-protocol_whitelist') + 2),
    ).toEqual(['-protocol_whitelist', 'file'])
    expect(argv.slice(argv.indexOf('-i') - 2, argv.indexOf('-i') + 2)).toEqual([
      '-f',
      'matroska,webm',
      '-i',
      input,
    ])
    expect(argv.at(-1)).toBe(`${output}.tmp`)
    expect(argv.at(-3)).toBe('-f')
  })

  it('recover: is told from remux by its flags, and says whether the input was cut short', async () => {
    const h = await harness()
    const { folder, input } = await session(h)

    const result = await h.service.recover({ input, output: join(folder, 'video.webm') })

    expect(result).toMatchObject({ job: 'recover', truncated: false })
    expect((await readCalls(h.callsFile))[0]?.job).toBe('recover')
  })

  it('wav16k: hands back a 16 kHz mono WAV and reads its length from the header', async () => {
    const h = await harness()
    const { folder, input } = await session(h)
    const output = join(folder, 'audio-16k.wav')

    const result = await h.service.wav16k({ input, output, track: 1 })

    expect(result).toMatchObject({ job: 'wav16k', output, durationMs: 11_000 })
    expect(await readFile(output)).toEqual(await readFile(SPEECH_WAV))
    const call = (await readCalls(h.callsFile))[0]
    expect(call?.job).toBe('wav16k')
    expect(call?.argv).toEqual(
      expect.arrayContaining(['-map', '0:a:1', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le']),
    )
  })

  it('exportMp4: uses the encoder of the OS first and says which one it was', async () => {
    const h = await harness()
    const { folder, input } = await session(h)
    const output = join(folder, 'out.mp4')

    const result = await h.service.exportMp4({ input, output, quality: 'medium' })

    expect(result).toMatchObject({ job: 'exportMp4', encoder: firstEncoder })
    expect(await exists(output)).toBe(true)
    const [call] = await jobCalls(h)
    expect(call?.argv).toEqual(
      expect.arrayContaining(['-c:v', firstEncoder, '-b:v', '4000k', '-r', '30']),
    )
  })

  it('replaces an output that is already there, whole, and ignores a .tmp that a crash left', async () => {
    const h = await harness()
    const { folder, input } = await session(h)
    const output = join(folder, 'video.webm')
    await writeFile(output, 'an older recording')
    await writeFile(`${output}.tmp`, 'what a killed run left behind')

    await h.service.remux({ input, output })

    expect(await readFile(output)).toEqual(await readFile(SAMPLE_WEBM))
    expect(await exists(`${output}.tmp`)).toBe(false)
  })

  it('runs two jobs at once, one per output, and refuses a second one for the same output', async () => {
    const h = await harness({ mode: 'slow', env: { STUB_SLOW_MS: '600' } })
    const { folder, input } = await session(h)

    const first = h.service.remux({ input, output: join(folder, 'video.webm') })
    const other = h.service.wav16k({ input, output: join(folder, 'audio-16k.wav') })
    const same = await failureOf(h.service.remux({ input, output: join(folder, 'video.webm') }))

    expect(codeOf(same)).toBe('CAP_E_FFMPEG_FAILED')
    expect((same as Error).message).toMatch(/already writing/)
    expect((await Promise.all([first, other])).map((result) => result.job)).toEqual([
      'remux',
      'wav16k',
    ])
    // The claim ends with the job: the same output can be written again.
    await expect(
      h.service.remux({ input, output: join(folder, 'video.webm') }),
    ).resolves.toBeDefined()
  })
})

describe('progress: the blocks of -progress reach the caller', () => {
  it('mode progress: five blocks, in order, with a fraction from the length that the caller gave', async () => {
    const h = await harness({ mode: 'progress' })
    const { folder, input } = await session(h)
    const seen: FfmpegProgress[] = []

    await h.service.wav16k({
      input,
      output: join(folder, 'audio-16k.wav'),
      durationHintMs: 11_000,
      onProgress: (progress) => seen.push(progress),
    })

    expect(seen).toHaveLength(5)
    expect(seen.map((progress) => progress.done)).toEqual([false, false, false, false, true])
    const times = seen.map((progress) => progress.outTimeMs)
    expect([...times].sort((a, b) => a - b)).toEqual(times)
    const fractions = seen.map((progress) => progress.fraction ?? -1)
    expect(fractions.every((fraction) => fraction >= 0 && fraction <= 1)).toBe(true)
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions)
    expect(fractions.at(-1)).toBe(1)
  })

  it('a job that copies has a fraction without being told the length: the bytes written over the bytes read', async () => {
    const h = await harness({ mode: 'progress' })
    const { folder, input } = await session(h)
    const seen: FfmpegProgress[] = []

    await h.service.remux({
      input,
      output: join(folder, 'video.webm'),
      onProgress: (progress) => seen.push(progress),
    })

    expect(seen.every((progress) => progress.fraction !== null)).toBe(true)
  })

  it('a job with no length and nothing to copy has no fraction, and says so', async () => {
    const h = await harness({ mode: 'progress' })
    const { folder, input } = await session(h)
    const seen: FfmpegProgress[] = []

    await h.service.wav16k({
      input,
      output: join(folder, 'audio-16k.wav'),
      onProgress: (progress) => seen.push(progress),
    })

    expect(seen.slice(0, -1).every((progress) => progress.fraction === null)).toBe(true)
    expect(seen.at(-1)?.fraction).toBe(1)
  })

  it('a listener that throws does not stop the job, and is logged once', async () => {
    const h = await harness({ mode: 'progress' })
    const { folder, input } = await session(h)

    await expect(
      h.service.remux({
        input,
        output: join(folder, 'video.webm'),
        onProgress: () => {
          throw new Error('listener bug')
        },
      }),
    ).resolves.toBeDefined()

    expect(
      h.memory.records.filter((record) => record.msg === 'A progress listener threw'),
    ).toHaveLength(1)
  })
})

describe('slow: a running job can be cancelled', () => {
  it('stops the process, removes the partial output and rejects with an AbortError', async () => {
    const h = await harness({
      mode: 'slow',
      env: { STUB_SLOW_MS: '20000', STUB_MAX_LIFETIME_MS: '80000' },
    })
    const { folder, input } = await session(h)
    const output = join(folder, 'audio-16k.wav')
    const controller = new AbortController()

    const job = h.service.wav16k({
      input,
      output,
      signal: controller.signal,
      // The first block says that ffmpeg is running and has opened its output.
      onProgress: () => {
        controller.abort()
      },
    })
    const error = await failureOf(job)

    expect(isFfmpegCancelled(error)).toBe(true)
    expect(await exists(output)).toBe(false)
    expect(await exists(`${output}.tmp`)).toBe(false)
    const [call] = await readCalls(h.callsFile)
    expect(call?.mode).toBe('slow')
    // The service waited for the process: it is gone when the promise settles.
    expect(await waitUntil(() => !isAlive(call?.pid ?? -1), 5000)).toBe(true)
  })

  it('leaves the output that was there before untouched', async () => {
    const h = await harness({
      mode: 'slow',
      env: { STUB_SLOW_MS: '20000', STUB_MAX_LIFETIME_MS: '80000' },
    })
    const { folder, input } = await session(h)
    const output = join(folder, 'video.webm')
    await writeFile(output, 'the recording from before')
    const controller = new AbortController()

    const error = await failureOf(
      h.service.remux({
        input,
        output,
        signal: controller.signal,
        onProgress: () => {
          controller.abort()
        },
      }),
    )

    expect(isFfmpegCancelled(error)).toBe(true)
    expect(await readFile(output, 'utf8')).toBe('the recording from before')
    expect(await exists(`${output}.tmp`)).toBe(false)
  })

  it('a signal that is already aborted rejects without starting anything', async () => {
    const h = await harness()
    const { folder, input } = await session(h)

    const error = await failureOf(
      h.service.remux({ input, output: join(folder, 'video.webm'), signal: AbortSignal.abort() }),
    )

    expect(isFfmpegCancelled(error)).toBe(true)
    expect(await readCalls(h.callsFile)).toEqual([])
  })

  it('dispose() cancels what is running, and refuses what comes after', async () => {
    const h = await harness({
      mode: 'slow',
      env: { STUB_SLOW_MS: '20000', STUB_MAX_LIFETIME_MS: '80000' },
    })
    const { folder, input } = await session(h)
    const running = h.service.remux({
      input,
      output: join(folder, 'video.webm'),
      onProgress: () => void h.service.dispose(),
    })

    const error = await failureOf(running)
    await h.service.dispose()

    expect(isFfmpegCancelled(error)).toBe(true)
    const late = await failureOf(h.service.remux({ input, output: join(folder, 'other.webm') }))
    expect(codeOf(late)).toBe('CAP_E_FFMPEG_FAILED')
    expect((late as Error).message).toMatch(/shut down/)
  })
})

describe('fail: ffmpeg reports an error', () => {
  it.each([
    [
      'remux',
      (h: Harness, input: string, folder: string) =>
        h.service.remux({ input, output: join(folder, 'video.webm') }),
    ],
    [
      'recover',
      (h: Harness, input: string, folder: string) =>
        h.service.recover({ input, output: join(folder, 'video.webm') }),
    ],
    [
      'wav16k',
      (h: Harness, input: string, folder: string) =>
        h.service.wav16k({ input, output: join(folder, 'audio-16k.wav') }),
    ],
  ])(
    '%s: CAP_E_FFMPEG_FAILED with the line of the log that says why, and no file left',
    async (job, run) => {
      const h = await harness({ mode: 'fail' })
      const { folder, input } = await session(h)

      const error = await failureOf(run(h, input, folder))

      expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
      const message = (error as Error).message
      expect(message).toContain(`ffmpeg ${job} exited with code 183`)
      expect(message).toContain('Invalid data found when processing input')
      // No folder of the person's in what travels to the log and to the screen.
      expect(message).not.toContain(h.dir.path)
      const details = (error as { details?: { tail?: string[]; exitCode?: number } }).details
      expect(details?.exitCode).toBe(183)
      expect(details?.tail?.join('\n')).not.toContain(h.dir.path)
      expect(await exists(join(folder, 'video.webm'))).toBe(false)
      expect(await exists(join(folder, 'audio-16k.wav'))).toBe(false)
      expect(await exists(join(folder, 'video.webm.tmp'))).toBe(false)
      expect(await exists(join(folder, 'audio-16k.wav.tmp'))).toBe(false)
      // An input that ffmpeg cannot read is the input's fault: nothing else was tried.
      expect(await readCalls(h.callsFile)).toHaveLength(1)
    },
  )

  it('fail:<job> fails that job only', async () => {
    const h = await harness({ mode: 'fail:wav16k' })
    const { folder, input } = await session(h)

    const wav = await failureOf(h.service.wav16k({ input, output: join(folder, 'audio-16k.wav') }))
    const video = await h.service.remux({ input, output: join(folder, 'video.webm') })

    expect(codeOf(wav)).toBe('CAP_E_FFMPEG_FAILED')
    expect(video.job).toBe('remux')
  })

  it('does not replace the output that was there, and says so in the log', async () => {
    const h = await harness({ mode: 'fail' })
    const { folder, input } = await session(h)
    const output = join(folder, 'video.webm')
    await writeFile(output, 'the good recording')

    await failureOf(h.service.remux({ input, output }))

    expect(await readFile(output, 'utf8')).toBe('the good recording')
    expect(
      h.memory.records.some(
        (record) => record.level === 'error' && record.code === 'CAP_E_FFMPEG_FAILED',
      ),
    ).toBe(true)
  })

  it('exportMp4 in mode fail: tries every encoder, and the error is the last one', async () => {
    const h = await harness({ mode: 'fail:exportMp4' })
    const { folder, input } = await session(h)

    const error = await failureOf(h.service.exportMp4({ input, output: join(folder, 'out.mp4') }))

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
    expect((error as Error).message).toContain('Unknown encoder')
    const encoders = (await jobCalls(h)).map((call) => call.argv[call.argv.indexOf('-c:v') + 1])
    expect(encoders.at(-1)).toBe('libopenh264')
    expect(encoders[0]).toBe(firstEncoder)
    expect(await exists(join(folder, 'out.mp4.tmp'))).toBe(false)
  })
})

describe('hardware encoder detection and the fallback to libopenh264', () => {
  it('fail:exportMp4:hw: a hardware encoder that fails is followed by libopenh264, which makes the file', async () => {
    const h = await harness({ mode: 'fail:exportMp4:hw' })
    const { folder, input } = await session(h)
    const output = join(folder, 'out.mp4')

    const result = await h.service.exportMp4({ input, output })

    expect(result.encoder).toBe('libopenh264')
    expect(await exists(output)).toBe(true)
    const attempts = (await jobCalls(h)).map((call) => ({
      encoder: call.argv[call.argv.indexOf('-c:v') + 1],
      hardware: call.argv.includes('-hw_encoding'),
    }))
    expect(attempts.at(-1)).toEqual({ encoder: 'libopenh264', hardware: false })
    if (process.platform === 'win32') {
      // Media Foundation's hardware encoder, then its software one, then libopenh264.
      expect(attempts).toEqual([
        { encoder: 'h264_mf', hardware: true },
        { encoder: 'h264_mf', hardware: false },
        { encoder: 'libopenh264', hardware: false },
      ])
    }
    expect(
      h.memory.records.some(
        (record) => record.msg === 'ffmpeg could not use an encoder, trying the next one',
      ),
    ).toBe(true)
  })

  it('softwareFallback: false ends the chain at the encoders of the OS', async () => {
    const h = await harness({ mode: 'fail:exportMp4:hw', deps: {} })
    const { folder, input } = await session(h)

    const error = await failureOf(
      h.service.exportMp4({ input, output: join(folder, 'out.mp4'), softwareFallback: false }),
    )

    // Where the OS has an encoder in this stub's list (Windows, Linux) it was tried and failed; on macOS
    // the list has none of the OS's, so there is nothing to try at all.
    expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
    const calls = await readCalls(h.callsFile)
    expect(calls.some((call) => call.argv.includes('libopenh264'))).toBe(false)
  })

  it('an encoder that the binary does not have is not tried: STUB_ENCODERS narrows the list', async () => {
    const h = await harness({ env: { STUB_ENCODERS: 'libopenh264,aac' } })
    const { folder, input } = await session(h)

    expect(await h.service.mp4Encoders()).toEqual([{ encoder: 'libopenh264', hardware: false }])
    const result = await h.service.exportMp4({ input, output: join(folder, 'out.mp4') })

    expect(result.encoder).toBe('libopenh264')
  })

  it('an explicit encoder is the only one used', async () => {
    const h = await harness()
    const { folder, input } = await session(h)

    const result = await h.service.exportMp4({
      input,
      output: join(folder, 'out.mp4'),
      encoder: 'libopenh264',
    })

    expect(result.encoder).toBe('libopenh264')
    expect(await readCalls(h.callsFile)).toHaveLength(2) // the encoder list, then the job
  })

  it('asks for the encoder list once, and again after reset()', async () => {
    const h = await harness()
    const asked = async (): Promise<number> =>
      (await readCalls(h.callsFile)).filter((call) => call.argv.includes('-encoders')).length

    await h.service.mp4Encoders()
    await h.service.mp4Encoders()
    expect(await asked()).toBe(1)
    h.service.reset()
    await h.service.mp4Encoders()
    expect(await asked()).toBe(2)
  })

  it('a binary with no H.264 encoder at all: CAP_E_FFMPEG_FAILED, and nothing is run', async () => {
    const h = await harness({ env: { STUB_ENCODERS: 'aac,pcm_s16le' } })
    const { folder, input } = await session(h)

    const error = await failureOf(h.service.exportMp4({ input, output: join(folder, 'out.mp4') }))

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
    expect((error as Error).message).toMatch(/no H\.264 encoder/)
    expect((await readCalls(h.callsFile)).every((call) => call.argv.includes('-encoders'))).toBe(
      true,
    )
  })

  it('an encoder that the binary lacks, asked for by name', async () => {
    const h = await harness({ env: { STUB_ENCODERS: 'libopenh264' } })
    const { folder, input } = await session(h)

    const error = await failureOf(
      h.service.exportMp4({ input, output: join(folder, 'out.mp4'), encoder: 'h264_mf' }),
    )

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
    expect((error as Error).message).toContain('does not have the h264_mf encoder')
  })
})

describe('what is checked before ffmpeg runs', () => {
  it.each([
    [
      'a relative input',
      (folder: string) => ({ input: 'video.part.webm', output: join(folder, 'video.webm') }),
      'STO_E_PATH_INVALID',
    ],
    [
      'a relative output',
      (folder: string) => ({ input: join(folder, 'video.part.webm'), output: 'video.webm' }),
      'STO_E_PATH_INVALID',
    ],
    [
      'an output that the job does not write',
      (folder: string) => ({
        input: join(folder, 'video.part.webm'),
        output: join(folder, 'video.mp4'),
      }),
      'STO_E_PATH_INVALID',
    ],
    [
      'an input that is missing',
      (folder: string) => ({
        input: join(folder, 'nothing.webm'),
        output: join(folder, 'video.webm'),
      }),
      'STO_E_FILE_MISSING',
    ],
    [
      'an input that is a folder',
      (folder: string) => ({ input: folder, output: join(folder, 'video.webm') }),
      'STO_E_PATH_INVALID',
    ],
    [
      'an output folder that is missing',
      (folder: string) => ({
        input: join(folder, 'video.part.webm'),
        output: join(folder, 'no', 'such', 'video.webm'),
      }),
      'STO_E_OUTPUT_NOT_WRITABLE',
    ],
  ] as const)(
    '%s: refused with the right code, without starting ffmpeg',
    async (_name, paths, code) => {
      const h = await harness()
      const { folder } = await session(h)

      const error = await failureOf(h.service.remux(paths(folder)))

      expect(codeOf(error)).toBe(code)
      expect(await readCalls(h.callsFile)).toEqual([])
    },
  )

  it('refuses options that make no sense, as a rejection', async () => {
    const h = await harness()
    const { folder, input } = await session(h)
    const output = join(folder, 'audio-16k.wav')

    await expect(h.service.wav16k({ input, output, track: -1 })).rejects.toThrow(RangeError)
    await expect(h.service.wav16k({ input, output, track: 1.5 })).rejects.toThrow(RangeError)
    await expect(h.service.wav16k({ input, output, durationHintMs: Number.NaN })).rejects.toThrow(
      /durationHintMs/,
    )
    await expect(h.service.wav16k({ input, output, inputFormat: 'ogg' as 'webm' })).rejects.toThrow(
      /inputFormat/,
    )
    await expect(
      h.service.exportMp4({ input, output: join(folder, 'o.mp4'), fps: 0 }),
    ).rejects.toThrow(RangeError)
    await expect(
      h.service.exportMp4({ input, output: join(folder, 'o.mp4'), videoBitrateKbps: 5 }),
    ).rejects.toThrow(RangeError)
    await expect(
      h.service.exportMp4({ input, output: join(folder, 'o.mp4'), quality: 'ultra' as 'high' }),
    ).rejects.toThrow(/quality/)
    await expect(
      h.service.exportMp4({ input, output: join(folder, 'o.mp4'), encoder: 'libx264' as 'auto' }),
    ).rejects.toThrow(/encoder/)
    expect(await readCalls(h.callsFile)).toEqual([])
  })
})

describe('the program', () => {
  it('a program that is not there: CAP_E_FFMPEG_MISSING from the locator, and nothing is run', async () => {
    const dir = await makeTmpDir('keyrec-cap07-')
    const memory = createMemoryLogger('ffmpeg-it')
    // No override and an empty folder where the <platform>-<arch> folders should be.
    const locator = createFfmpegLocator({ root: dir.path, log: memory.logger })
    const service = createFfmpegService({ locator, log: memory.logger })
    const input = await dir.write('video.part.webm', await readFile(SAMPLE_WEBM))

    const error = await failureOf(service.remux({ input, output: dir.join('video.webm') }))

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_MISSING')
    expect(await exists(dir.join('video.webm.tmp'))).toBe(false)
  })

  it('finds the stubs through the override that the binaries seam of the test build sets, with no locator of its own', async () => {
    // What src/main/testing/seams/binaries.ts does for the app: one call with both stubs, found by its name.
    const dir = await makeTmpDir('keyrec-cap07-')
    const callsFile = dir.join('calls.jsonl')
    const asOverride = (tool: 'ffmpeg' | 'ffprobe') => {
      const launch = stubLaunch(tool, { mode: 'ok', callsFile })
      return { command: launch.command, args: launch.args, env: launch.env }
    }
    const input = await dir.write('video.part.webm', await readFile(SAMPLE_WEBM))
    setFfmpegBinaryOverride({ ffmpeg: asOverride('ffmpeg'), ffprobe: asOverride('ffprobe') })
    try {
      // The defaults: createFfmpegLocator() inside, which reads the override at each lookup.
      const service = createFfmpegService({ log: createMemoryLogger('ffmpeg-it').logger })

      const result = await service.remux({ input, output: dir.join('video.webm') })

      expect(result.job).toBe('remux')
      expect((await readCalls(callsFile)).map((call) => call.job)).toEqual(['remux'])
    } finally {
      setFfmpegBinaryOverride(undefined)
    }
  })
})

describe('probe: what a file that KEYREC did not write holds', () => {
  async function imported(h: Harness, name: string): Promise<string> {
    return h.dir.write(`Vídeos do curso/${name}`, await readFile(`${MEDIA}/import-speech.mp4`))
  }

  it('reads the listing of the input, with the whitelists before the -i and no output file', async () => {
    const h = await harness()
    const input = await imported(h, 'aula 1.mp4')

    const probe = await h.service.probe({ input, inputFormat: 'mp4', decoders: 'import' })

    expect(probe).toMatchObject({ demuxer: 'mov,mp4,m4a,3gp,3g2,mj2', durationMs: 11_000 })
    expect(probe.video.map((stream) => stream.codec)).toEqual(['h264'])
    expect(probe.audio.map((stream) => stream.codec)).toEqual(['aac'])
    const [call] = await readCalls(h.callsFile)
    expect(call?.job).toBe('probe')
    const argv = call?.argv ?? []
    const input0 = argv.indexOf('-i')
    expect(argv.indexOf('-format_whitelist')).toBeLessThan(input0)
    expect(argv.indexOf('-codec_whitelist')).toBeLessThan(input0)
    expect(argv.slice(-4)).toEqual(['0', '-f', 'null', '-'])
  })

  it('reads the capture that STUB_PROBE_LISTING names, with the length and rate it is told', async () => {
    const h = await harness({
      env: {
        STUB_PROBE_LISTING: 'video-only',
        STUB_PROBE_DURATION_US: String(7 * 3600 * 1e6),
        STUB_PROBE_BITRATE_KBPS: '900',
      },
    })
    const input = await imported(h, 'tela.mp4')

    const probe = await h.service.probe({ input, inputFormat: 'mp4', decoders: 'import' })

    expect(probe).toMatchObject({ durationMs: 7 * 3_600_000, bitRateKbps: 900, audio: [] })
  })

  it('fail: CAP_E_FFMPEG_FAILED with the reason, and nothing of the folder', async () => {
    const h = await harness({ mode: 'fail:probe' })
    const input = await imported(h, 'aula 1.mp4')

    const error = await failureOf(h.service.probe({ input, inputFormat: 'mp4' }))

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
    expect((error as Error).message).toContain('Invalid data found when processing input')
    expect((error as Error).message).not.toContain(h.dir.path)
    expect(JSON.stringify((error as { details?: unknown }).details)).not.toContain(h.dir.path)
  })

  it('refuses a path that is not absolute, or not there, before ffmpeg runs', async () => {
    const h = await harness()

    expect(
      codeOf(await failureOf(h.service.probe({ input: 'aula.mp4', inputFormat: 'mp4' }))),
    ).toBe('STO_E_PATH_INVALID')
    expect(
      codeOf(
        await failureOf(h.service.probe({ input: h.dir.join('none.mp4'), inputFormat: 'mp4' })),
      ),
    ).toBe('STO_E_FILE_MISSING')
    expect(
      codeOf(await failureOf(h.service.probe({ input: h.dir.path, inputFormat: 'mp4' }))),
    ).toBe('STO_E_PATH_INVALID')
    expect(await readCalls(h.callsFile)).toHaveLength(0)
  })

  it('a probe that is cancelled rejects with an AbortError', async () => {
    const h = await harness()
    const input = await imported(h, 'aula 1.mp4')
    const controller = new AbortController()
    controller.abort()

    const error = await failureOf(
      h.service.probe({ input, inputFormat: 'mp4', signal: controller.signal }),
    )

    expect(isFfmpegCancelled(error)).toBe(true)
  })

  it('wav16k of an imported file: the demuxer of its container and the decoders of the import', async () => {
    const h = await harness()
    const input = await imported(h, 'aula 1.mp4')

    await h.service.wav16k({
      input,
      output: h.dir.join('Vídeos do curso', 'audio-16k.wav'),
      inputFormat: 'mp4',
      decoders: 'import',
    })

    const argv = (await jobCalls(h))[0]?.argv ?? []
    const input0 = argv.indexOf('-i')
    expect(argv.slice(input0 - 2, input0)).toEqual(['-f', 'mov,mp4,m4a,3gp,3g2,mj2'])
    expect(argv.indexOf('-codec_whitelist')).toBeGreaterThan(-1)
    expect(argv.indexOf('-codec_whitelist')).toBeLessThan(input0)
  })
})

describe('compressVp9: the compact copy of a long imported video', () => {
  async function imported(h: Harness): Promise<string> {
    return h.dir.write('2026-12-14 aula/aula.mp4', await readFile(`${MEDIA}/import-speech.mp4`))
  }

  async function planOf(h: Harness, input: string) {
    return planCompression(
      await h.service.probe({ input, inputFormat: 'mp4', decoders: 'import' }),
      4,
    )
  }

  it('writes the copy under its name, with progress against the length it was given', async () => {
    const h = await harness({ mode: 'progress' })
    const input = await imported(h)
    const output = join(dirname(input), 'aula-compact.webm')
    const seen: FfmpegProgress[] = []

    const result = await h.service.compressVp9({
      input,
      output,
      inputFormat: 'mp4',
      decoders: 'import',
      durationHintMs: 11_000,
      plan: await planOf(h, input),
      onProgress: (progress) => seen.push(progress),
    })

    const original = (await stat(input)).size
    expect(result).toMatchObject({ job: 'compressVp9', output, bytes: Math.round(original / 4) })
    expect(await exists(`${output}.tmp`)).toBe(false)
    expect(seen.map((progress) => progress.fraction)).toEqual([0.2, 0.4, 0.6, 0.8, 1])
    expect(seen.at(-1)?.bytes).toBe(Math.round(original / 4))
    const argv = (await jobCalls(h)).find((call) => call.job === 'compressVp9')?.argv ?? []
    expect(argv.slice(argv.indexOf('-c:v'), argv.indexOf('-c:v') + 2)).toEqual([
      '-c:v',
      'libvpx-vp9',
    ])
    expect(argv).toContain('-codec_whitelist')
  })

  it('STUB_COMPRESS_RATIO makes the copy as big as it says, for the test of a copy not worth keeping', async () => {
    const h = await harness({ env: { STUB_COMPRESS_RATIO: '1.5' } })
    const input = await imported(h)
    const seen: FfmpegProgress[] = []

    const result = await h.service.compressVp9({
      input,
      output: join(dirname(input), 'aula-compact.webm'),
      inputFormat: 'mp4',
      plan: await planOf(h, input),
      onProgress: (progress) => seen.push(progress),
    })

    expect(result.bytes).toBe(Math.round((await stat(input)).size * 1.5))
    expect(seen.at(-1)?.bytes).toBe(result.bytes)
  })

  it('slow: a cancel stops it and leaves nothing behind', async () => {
    const h = await harness({ mode: 'slow', env: { STUB_SLOW_MS: '20000' } })
    const input = await imported(h)
    const output = join(dirname(input), 'aula-compact.webm')
    const plan = await planOf(h, input)
    const controller = new AbortController()

    const work = h.service.compressVp9({
      input,
      output,
      inputFormat: 'mp4',
      plan,
      signal: controller.signal,
      onProgress: () => {
        controller.abort()
      },
    })

    expect(isFfmpegCancelled(await failureOf(work))).toBe(true)
    expect(await exists(output)).toBe(false)
    expect(await exists(`${output}.tmp`)).toBe(false)
  })

  it('fail:compressVp9 fails the copy only, and keeps the original', async () => {
    const h = await harness({ mode: 'fail:compressVp9' })
    const input = await imported(h)
    const plan = await planOf(h, input)

    const error = await failureOf(
      h.service.compressVp9({
        input,
        output: join(dirname(input), 'aula-compact.webm'),
        inputFormat: 'mp4',
        plan,
      }),
    )

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
    expect((error as Error).message).not.toContain(h.dir.path)
    expect((await stat(input)).size).toBe((await stat(`${MEDIA}/import-speech.mp4`)).size)
  })

  it('refuses a plan that makes no sense, before ffmpeg runs', async () => {
    const h = await harness()
    const input = await imported(h)
    const plan = await planOf(h, input)
    const calls = (await readCalls(h.callsFile)).length

    await expect(
      h.service.compressVp9({
        input,
        output: join(dirname(input), 'aula-compact.webm'),
        plan: { ...plan, crf: 99 },
      }),
    ).rejects.toThrow(RangeError)
    expect(await readCalls(h.callsFile)).toHaveLength(calls)
  })
})
