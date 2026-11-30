import { EventEmitter, once } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/the/app' } }))

import { isKeyrecError, KeyrecError, type ErrorCode } from '../../shared/errors'
import { silentWav } from '../../../tests/unit/stubs/helpers'
import { createMemoryLogger, type MemoryLogger } from '../log'
import type { FfmpegLocation } from './locate'
import {
  createFfmpegService,
  disposeFfmpegService,
  FfmpegService,
  getFfmpegService,
  isFfmpegCancelled,
  setFfmpegService,
  type FfmpegChild,
  type FfmpegServiceDeps,
  type FileOps,
  type SpawnProcess,
} from './service'

// Unit tests of FfmpegService (CAP-07) with no process and no disk: ffmpeg is a script that writes to the
// streams of a fake child, and the files are a map. They cover what the integration tests cannot make
// happen on demand: a program that cannot start, that ignores SIGTERM, that hangs, a disk that is full,
// a rename that fails for a moment. The same service against the stub of ffmpeg, in every one of its
// modes, is tests/integration/ffmpeg/service.stub.test.ts, and against the real program service.real.test.ts.

const INPUT = '/rec/video.part.webm'
const OUTPUT = '/rec/video.webm'
const WAV = '/rec/audio-16k.wav'
const MP4 = '/rec/out.mp4'

const LAUNCH = { command: '/opt/ffmpeg', args: ['--pre'], cwd: '/opt', env: { MARK: '1' } }
const LOCATION: FfmpegLocation = {
  target: null,
  dir: null,
  ffmpeg: { source: 'override', launch: LAUNCH },
  ffprobe: { source: 'override', launch: { ...LAUNCH, command: '/opt/ffprobe' } },
}

// ---------------------------------------------------------------------------------------------
// The fakes
// ---------------------------------------------------------------------------------------------

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  pid: number | undefined = 4242
  readonly signals: string[] = []
  /** What a kill does. By default the process ends at once, by that signal. */
  onKill: (signal: string) => void = (signal) => {
    void this.end(null, signal)
  }

  kill(signal?: string): boolean {
    this.signals.push(signal ?? 'SIGTERM')
    this.onKill(signal ?? 'SIGTERM')
    return true
  }

  print(text: string): void {
    this.stdout.write(text)
  }

  log(text: string): void {
    this.stderr.write(text)
  }

  /** The way a real process ends: the pipes are drained, then `exit`, then `close`. */
  async end(code: number | null, signal: string | null = null): Promise<void> {
    this.stdout.end()
    this.stderr.end()
    await Promise.all([once(this.stdout, 'end'), once(this.stderr, 'end')])
    this.emit('exit', code, signal)
    this.emit('close', code, signal)
  }
}

interface FakeFiles {
  readonly ops: FileOps
  readonly contents: Map<string, Buffer>
  readonly sleeps: number[]
  readonly calls: string[]
  readonly missingFolders: Set<string>
  failRename: (attempt: number) => NodeJS.ErrnoException | undefined
  failFlush: boolean
}

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: simulated`), { code })
}

function fakeFiles(initial: Readonly<Record<string, string | Buffer>> = {}): FakeFiles {
  const contents = new Map(Object.entries(initial).map(([path, data]) => [path, Buffer.from(data)]))
  const sleeps: number[] = []
  const calls: string[] = []
  const missingFolders = new Set<string>()
  let renames = 0
  const files: FakeFiles = {
    contents,
    sleeps,
    calls,
    missingFolders,
    failRename: () => undefined,
    failFlush: false,
    ops: {
      stat(path) {
        const data = contents.get(path)
        if (data !== undefined) {
          return Promise.resolve({
            size: data.length,
            isFile: () => true,
            isDirectory: () => false,
          })
        }
        // Any other path is a folder, unless the test says it is not there.
        if (missingFolders.has(path) || /\.[a-z0-9]+$/i.test(path)) {
          return Promise.reject(errno('ENOENT'))
        }
        return Promise.resolve({ size: 0, isFile: () => false, isDirectory: () => true })
      },
      remove(path) {
        calls.push(`remove ${path}`)
        contents.delete(path)
        return Promise.resolve()
      },
      rename(from, to) {
        renames += 1
        calls.push(`rename ${from} ${to}`)
        const failure = files.failRename(renames)
        if (failure !== undefined) return Promise.reject(failure)
        const data = contents.get(from)
        if (data === undefined) return Promise.reject(errno('ENOENT'))
        contents.set(to, data)
        contents.delete(from)
        return Promise.resolve()
      },
      readHead(path, length) {
        const data = contents.get(path)
        return data === undefined
          ? Promise.reject(errno('ENOENT'))
          : Promise.resolve(data.subarray(0, length))
      },
      flush(path) {
        calls.push(`flush ${path}`)
        return files.failFlush ? Promise.reject(errno('EINVAL')) : Promise.resolve()
      },
      sleep(ms) {
        sleeps.push(ms)
        return Promise.resolve()
      },
    },
  }
  return files
}

interface Spawned {
  readonly command: string
  readonly args: string[]
  readonly options: { readonly cwd: string; readonly env: Record<string, string> }
  readonly child: FakeChild
}

interface Context {
  readonly args: string[]
  /** The file that ffmpeg is asked to write: the last argument. */
  readonly tmp: string
  readonly files: FakeFiles
  /** The first thing it would print on stdout: a `-progress` block. */
  readonly block: (outTimeUs: number, end: boolean) => string
}

/** What one start of ffmpeg does. Resolves when the script is done. */
type Plan = (child: FakeChild, context: Context) => void | Promise<void>

const progressBlock = (outTimeUs: number, end: boolean): string =>
  `frame=1\nfps=0.00\ntotal_size=1000\nout_time_us=${outTimeUs}\nspeed=2x\nprogress=${end ? 'end' : 'continue'}\n`

/** ffmpeg that works: one block, an output file that suits the job, exit 0. */
const works: Plan = async (child, { tmp, files, block }) => {
  const wav = tmp.includes('.wav')
  files.contents.set(tmp, wav ? silentWav(2) : Buffer.from('media bytes'))
  child.print(block(wav ? 2_000_000 : 3_000_000, true))
  await child.end(0)
}

/** ffmpeg that fails with these lines of log. */
const fails =
  (code: number | null, log: string, signal: string | null = null): Plan =>
  async (child) => {
    child.log(log)
    await child.end(code, signal)
  }

interface Harness {
  readonly service: FfmpegService
  readonly spawned: Spawned[]
  readonly files: FakeFiles
  readonly memory: MemoryLogger
  readonly locator: { locate: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn> }
}

function harness(
  plans: readonly Plan[] = [works],
  options: { deps?: Partial<FfmpegServiceDeps>; files?: FakeFiles } = {},
): Harness {
  const files = options.files ?? fakeFiles({ [INPUT]: 'webm bytes of a recording' })
  const memory = createMemoryLogger('ffmpeg-test')
  const spawned: Spawned[] = []
  const queue = [...plans]
  const spawn: SpawnProcess = (command, args, spawnOptions) => {
    const child = new FakeChild()
    spawned.push({ command, args: [...args], options: spawnOptions, child })
    const plan = queue.shift() ?? plans.at(-1) ?? works
    const tmp = args.at(-1) ?? ''
    queueMicrotask(() => {
      void plan(child, { args: [...args], tmp, files, block: progressBlock })
    })
    return child as unknown as FfmpegChild
  }
  const locator = {
    locate: vi.fn(() => Promise.resolve(LOCATION)),
    reset: vi.fn(),
  }
  const service = createFfmpegService({
    locator,
    spawn,
    log: memory.logger,
    files: files.ops,
    platform: 'linux',
    renderNodes: () => Promise.resolve(['/dev/dri/renderD129', '/dev/dri/renderD128']),
    ...options.deps,
  })
  return { service, spawned, files, memory, locator }
}

async function failureOf(work: Promise<unknown>): Promise<KeyrecError> {
  try {
    await work
  } catch (error) {
    if (!isKeyrecError(error)) throw error
    return error
  }
  throw new Error('expected the job to fail, but it finished')
}

const codeOf = (error: KeyrecError): ErrorCode => error.code

/** The child that the n-th start of ffmpeg made (the first by default). */
function childOf(h: Harness, index = 0): FakeChild {
  const run = h.spawned[index]
  if (run === undefined) throw new Error(`ffmpeg was not started ${index + 1} time(s)`)
  return run.child
}

/** The `-encoders` listing of a machine, in the shape of the real one. */
const encodersText = (...names: string[]): string =>
  ` V..... = Video\n ------\n${names.map((name) => ` V....D ${name.padEnd(18)}  Description`).join('\n')}\n`

/** ffmpeg answering `-encoders`. */
const listsEncoders =
  (...names: string[]): Plan =>
  async (child) => {
    child.print(encodersText(...names))
    await child.end(0)
  }

afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------------------------
// A job that works
// ---------------------------------------------------------------------------------------------

describe('a job that works', () => {
  it('starts the program of the locator with its own arguments first, in its own folder, without a shell', async () => {
    const { service, spawned } = harness()

    await service.remux({ input: INPUT, output: OUTPUT })

    expect(spawned).toHaveLength(1)
    const [run] = spawned
    expect(run?.command).toBe('/opt/ffmpeg')
    expect(run?.args.slice(0, 3)).toEqual(['--pre', '-hide_banner', '-nostdin'])
    expect(run?.args.at(-1)).toBe(`${OUTPUT}.tmp`)
    expect(run?.options).toEqual({ cwd: '/opt', env: { MARK: '1' } })
  })

  it('flushes the output, renames it onto the name that was asked for, and reports what it holds', async () => {
    const { service, files } = harness()

    const result = await service.wav16k({ input: INPUT, output: WAV })

    expect(files.calls).toEqual([`flush ${WAV}.tmp`, `rename ${WAV}.tmp ${WAV}`])
    expect(files.contents.has(`${WAV}.tmp`)).toBe(false)
    expect(files.contents.get(WAV)?.length).toBe(silentWav(2).length)
    // The length comes from the header of the WAV: 2 s.
    expect(result).toMatchObject({
      job: 'wav16k',
      output: WAV,
      bytes: silentWav(2).length,
      durationMs: 2000,
    })
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(result).not.toHaveProperty('encoder')
    expect(result).not.toHaveProperty('truncated')
  })

  it('takes the length of a video from the last block of -progress', async () => {
    const { service } = harness()

    const result = await service.remux({ input: INPUT, output: OUTPUT })

    expect(result.durationMs).toBe(3000)
    expect(result.bytes).toBe('media bytes'.length)
  })

  it('has no length when ffmpeg printed no progress', async () => {
    const { service } = harness([
      async (child, { tmp, files }) => {
        files.contents.set(tmp, Buffer.from('bytes'))
        await child.end(0)
      },
    ])

    expect((await service.remux({ input: INPUT, output: OUTPUT })).durationMs).toBeNull()
  })

  it('tells a recovery whether the input ended early', async () => {
    const cut = harness([
      async (child, { tmp, files }) => {
        files.contents.set(tmp, Buffer.from('bytes'))
        child.log('[in#0/matroska,webm @ 000001d23e7b3040] File ended prematurely\n')
        await child.end(0)
      },
    ])
    expect((await cut.service.recover({ input: INPUT, output: OUTPUT })).truncated).toBe(true)

    const whole = harness()
    expect((await whole.service.recover({ input: INPUT, output: OUTPUT })).truncated).toBe(false)
  })

  it('reports progress as ffmpeg prints it, with the length from its banner', async () => {
    const seen: { fraction: number | null; done: boolean }[] = []
    const { service } = harness([
      async (child, { tmp, files, block }) => {
        files.contents.set(tmp, silentWav(1))
        child.log('  Duration: 00:00:04.00, start: 0.000000, bitrate: 181 kb/s\n')
        // The banner has to be read before the first block: let the stream deliver it.
        await new Promise((done) => setImmediate(done))
        child.print(block(1_000_000, false) + block(2_000_000, false))
        await new Promise((done) => setImmediate(done))
        child.print(block(4_000_000, true))
        await child.end(0)
      },
    ])

    await service.wav16k({
      input: INPUT,
      output: WAV,
      durationHintMs: 99_000,
      onProgress: (progress) => seen.push({ fraction: progress.fraction, done: progress.done }),
    })

    // 4 s from the banner, not the 99 s that the caller guessed.
    expect(seen).toEqual([
      { fraction: 0.25, done: false },
      { fraction: 0.5, done: false },
      { fraction: 1, done: true },
    ])
  })

  it('uses the length that the caller gave when the input does not say', async () => {
    const fractions: (number | null)[] = []
    const { service } = harness([
      async (child, { tmp, files, block }) => {
        files.contents.set(tmp, silentWav(1))
        child.print(block(500_000, false))
        await new Promise((done) => setImmediate(done))
        child.print(block(1_000_000, true))
        await child.end(0)
      },
    ])

    await service.wav16k({
      input: INPUT,
      output: WAV,
      durationHintMs: 2000,
      onProgress: (progress) => fractions.push(progress.fraction),
    })

    expect(fractions).toEqual([0.25, 1])
  })

  it('does not stop for a listener that throws, and says so once', async () => {
    const { service, memory } = harness([
      async (child, { tmp, files, block }) => {
        files.contents.set(tmp, Buffer.from('bytes'))
        child.print(block(1, false) + block(2, false) + block(3, true))
        await child.end(0)
      },
    ])
    const listener = vi.fn(() => {
      throw new Error('bug in the listener')
    })

    await expect(
      service.remux({ input: INPUT, output: OUTPUT, onProgress: listener }),
    ).resolves.toBeDefined()

    expect(listener).toHaveBeenCalledTimes(3)
    expect(
      memory.records.filter((record) => record.msg === 'A progress listener threw'),
    ).toHaveLength(1)
  })

  it('goes on when the output cannot be flushed, and says so', async () => {
    const files = fakeFiles({ [INPUT]: 'x' })
    files.failFlush = true
    const { service, memory } = harness([works], { files })

    await expect(service.remux({ input: INPUT, output: OUTPUT })).resolves.toBeDefined()

    expect(files.contents.has(OUTPUT)).toBe(true)
    expect(
      memory.records.some(
        (record) => record.msg === 'The output of an ffmpeg job could not be flushed',
      ),
    ).toBe(true)
  })

  it('survives the pipes of the child failing, which must not be an unhandled error', async () => {
    const { service } = harness([
      async (child, { tmp, files }) => {
        files.contents.set(tmp, Buffer.from('bytes'))
        child.stdout.emit('error', new Error('EPIPE'))
        child.stderr.emit('error', new Error('EPIPE'))
        await child.end(0)
      },
    ])

    await expect(service.remux({ input: INPUT, output: OUTPUT })).resolves.toBeDefined()
  })

  it('ends a job whose child exited but whose pipes never closed, after a short wait', async () => {
    vi.useFakeTimers()
    const { service } = harness([
      (child, { tmp, files }) => {
        files.contents.set(tmp, Buffer.from('bytes'))
        child.emit('exit', 0, null)
      },
    ])

    const job = service.remux({ input: INPUT, output: OUTPUT })
    await vi.advanceTimersByTimeAsync(2500)

    await expect(job).resolves.toMatchObject({ job: 'remux' })
  })
})

// ---------------------------------------------------------------------------------------------
// A job that fails
// ---------------------------------------------------------------------------------------------

describe('a job that fails', () => {
  it('says what ffmpeg exited with and the lines of its log that say why, and keeps no temporary file', async () => {
    const { service, files, memory } = harness([
      async (child, { tmp, files: store }) => {
        store.contents.set(tmp, Buffer.from('half a file'))
        child.log(
          '[in#0 @ 000001] EBML header parsing failed\n[in#0 @ 000001] Error opening input: Invalid data found when processing input\nError opening input files: Invalid data found when processing input\n',
        )
        await child.end(183)
      },
    ])

    const error = await failureOf(service.remux({ input: INPUT, output: OUTPUT }))

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
    expect(error.message).toBe(
      'ffmpeg remux exited with code 183: EBML header parsing failed | Error opening input: Invalid data found when processing input',
    )
    expect(error.details).toMatchObject({
      job: 'remux',
      exitCode: 183,
      stalled: false,
      signal: null,
    })
    expect(files.contents.has(`${OUTPUT}.tmp`)).toBe(false)
    expect(files.contents.has(OUTPUT)).toBe(false)
    expect(
      memory.records.some(
        (record) => record.level === 'error' && record.code === 'CAP_E_FFMPEG_FAILED',
      ),
    ).toBe(true)
  })

  it('names the file by its name, not its folder, in the message and in the details', async () => {
    const { service } = harness([
      fails(1, `Invalid data in ${INPUT}\nSomething failed at ${OUTPUT}.tmp\n`),
    ])

    const error = await failureOf(service.remux({ input: INPUT, output: OUTPUT }))

    expect(error.message).toContain('video.part.webm')
    expect(error.message).not.toContain('/rec/')
    expect(JSON.stringify(error.details)).not.toContain('/rec/')
    expect(JSON.stringify(error.details)).toContain('video.webm.tmp')
  })

  it('keeps the last lines of the log in the details, and no more than eight', async () => {
    const lines = Array.from({ length: 30 }, (_, index) => `line ${index}`).join('\n')
    const { service } = harness([fails(1, `${lines}\nError: it broke\n`)])

    const error = await failureOf(service.remux({ input: INPUT, output: OUTPUT }))

    const tail = (error.details as { tail: string[] }).tail
    expect(tail).toHaveLength(8)
    expect(tail.at(-1)).toBe('Error: it broke')
  })

  it('says that the disk is full as CAP_E_DISK', async () => {
    const { service } = harness([
      fails(
        1,
        '[out#0/webm @ 0001] av_interleaved_write_frame(): No space left on device\nError writing trailer\n',
      ),
    ])

    const error = await failureOf(service.remux({ input: INPUT, output: OUTPUT }))

    expect(codeOf(error)).toBe('CAP_E_DISK')
    expect(error.message).toContain('No space left on device')
  })

  it('says it when a signal ended ffmpeg, and prints the exit code of ffmpeg as a signed number', async () => {
    const killed = harness([fails(null, '', 'SIGSEGV')])
    expect((await failureOf(killed.service.remux({ input: INPUT, output: OUTPUT }))).message).toBe(
      'ffmpeg remux was ended by SIGSEGV',
    )

    const invalid = harness([
      fails(4_294_967_274, "Failed to set value '0:a:3' for option 'map': Invalid argument\n"),
    ])
    const error = await failureOf(invalid.service.wav16k({ input: INPUT, output: WAV, track: 3 }))
    expect(error.message).toContain('exited with code -22')
    expect((error.details as { exitCode: number }).exitCode).toBe(4_294_967_274)
  })

  it('does not take exit 0 for success when ffmpeg wrote nothing', async () => {
    const none = harness([(child) => child.end(0)])
    const error = await failureOf(none.service.remux({ input: INPUT, output: OUTPUT }))
    expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
    expect(error.message).toBe('ffmpeg remux finished but wrote nothing')

    const empty = harness([
      async (child, { tmp, files }) => {
        files.contents.set(tmp, Buffer.alloc(0))
        await child.end(0)
      },
    ])
    expect(await failureOf(empty.service.remux({ input: INPUT, output: OUTPUT }))).toMatchObject({
      message: 'ffmpeg remux finished but wrote nothing',
    })
    expect(empty.files.contents.has(`${OUTPUT}.tmp`)).toBe(false)
  })

  describe('an input that holds a header and tracks and not one frame', () => {
    /** What ffmpeg does for it: exits with 0, writes a file with nothing in it, and says so. */
    const writesNothing =
      (bytes: Buffer): Plan =>
      async (child, { tmp, files }) => {
        files.contents.set(tmp, bytes)
        child.log(
          '[out#0/webm @ 000001f15ed86580] video:0KiB audio:0KiB muxing overhead: unknown\n[out#0/webm @ 000001f15ed86580] Output file is empty, nothing was encoded\n',
        )
        await child.end(0)
      }

    it.each(['remux', 'recover'] as const)(
      '%s: is a failure that says so, and no file is made',
      async (job) => {
        const h = harness([writesNothing(Buffer.alloc(674, 1))])

        const error = await failureOf(h.service[job]({ input: INPUT, output: OUTPUT }))

        expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
        expect(error.message).toBe(
          `ffmpeg ${job} wrote no media: the input holds nothing that can be read`,
        )
        expect(JSON.stringify(error.details)).toContain('Output file is empty')
        expect(h.files.contents.has(OUTPUT)).toBe(false)
        expect(h.files.contents.has(`${OUTPUT}.tmp`)).toBe(false)
      },
    )

    it("exportMp4: is the input's fault, so no other encoder is tried", async () => {
      const h = harness(
        [
          listsEncoders('h264_videotoolbox', 'libopenh264'),
          writesNothing(Buffer.alloc(674, 1)),
          works,
        ],
        { deps: { platform: 'darwin' } },
      )

      const error = await failureOf(h.service.exportMp4({ input: INPUT, output: MP4 }))

      expect(error.message).toBe(
        'ffmpeg exportMp4 wrote no media: the input holds nothing that can be read',
      )
      // The list of encoders, and the one attempt.
      expect(h.spawned).toHaveLength(2)
    })

    it('wav16k: is a WAV of no length, which is what a recording with no sound is', async () => {
      const h = harness([writesNothing(silentWav(0))])

      const result = await h.service.wav16k({ input: INPUT, output: WAV })

      expect(result).toMatchObject({ job: 'wav16k', durationMs: 0, bytes: 44 })
      expect(h.files.contents.has(WAV)).toBe(true)
    })
  })

  it('checks that a wav16k output is the WAV that whisper reads, and refuses another', async () => {
    const wrong = harness([
      async (child, { tmp, files }) => {
        files.contents.set(tmp, Buffer.from('this is not a wav file, however long it is'))
        await child.end(0)
      },
    ])
    const error = await failureOf(wrong.service.wav16k({ input: INPUT, output: WAV }))
    expect(error.message).toBe('ffmpeg wav16k wrote a file that is not 16 kHz mono 16-bit PCM')
    expect(wrong.files.contents.has(WAV)).toBe(false)
    expect(wrong.files.contents.has(`${WAV}.tmp`)).toBe(false)

    // 44.1 kHz: a header that is a WAV, and the wrong one.
    const bytes = silentWav(1)
    bytes.writeUInt32LE(44_100, 24)
    const rate = harness([
      async (child, { tmp, files }) => {
        files.contents.set(tmp, bytes)
        await child.end(0)
      },
    ])
    expect(await failureOf(rate.service.wav16k({ input: INPUT, output: WAV }))).toMatchObject({
      details: expect.objectContaining({ sampleRate: 44_100, channels: 1 }) as unknown,
    })
  })

  it('does not replace the output that was there, and not when the rename itself fails', async () => {
    const files = fakeFiles({ [INPUT]: 'x', [OUTPUT]: 'the good one' })
    files.failRename = () => errno('ENOENT')
    const { service } = harness([works], { files })

    const error = await failureOf(service.remux({ input: INPUT, output: OUTPUT }))

    expect(codeOf(error)).toBe('STO_E_FINALIZE')
    expect(files.contents.get(OUTPUT)?.toString()).toBe('the good one')
    expect(files.contents.has(`${OUTPUT}.tmp`)).toBe(false)
  })

  it('retries a rename that fails for a moment (a scanner holding the file), with growing waits', async () => {
    const files = fakeFiles({ [INPUT]: 'x' })
    files.failRename = (attempt) =>
      attempt <= 3 ? errno(attempt === 1 ? 'EPERM' : attempt === 2 ? 'EBUSY' : 'EACCES') : undefined
    const { service } = harness([works], { files })

    await service.remux({ input: INPUT, output: OUTPUT })

    expect(files.sleeps).toEqual([25, 50, 100])
    expect(files.contents.has(OUTPUT)).toBe(true)
  })

  it('gives up on a rename that keeps failing, after six waits', async () => {
    const files = fakeFiles({ [INPUT]: 'x' })
    files.failRename = () => errno('EBUSY')
    const { service } = harness([works], { files })

    const error = await failureOf(service.remux({ input: INPUT, output: OUTPUT }))

    expect(codeOf(error)).toBe('STO_E_FINALIZE')
    expect(files.sleeps).toEqual([25, 50, 100, 200, 400, 800])
    expect(files.contents.has(`${OUTPUT}.tmp`)).toBe(false)
  })

  it('logs a temporary file that cannot be removed instead of hiding the real error', async () => {
    const files = fakeFiles({ [INPUT]: 'x' })
    files.ops.remove = () => Promise.reject(errno('EBUSY'))
    const { service, memory } = harness([fails(1, 'Error: boom\n')], { files })

    const error = await failureOf(service.remux({ input: INPUT, output: OUTPUT }))

    expect(error.message).toContain('boom')
    expect(
      memory.records.some(
        (record) => record.msg === 'A temporary ffmpeg output could not be removed',
      ),
    ).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------
// The program that cannot be started
// ---------------------------------------------------------------------------------------------

describe('a program that cannot be started', () => {
  it('a spawn error with no pid (ENOENT, EACCES): CAP_E_FFMPEG_MISSING, and the locator looks again next time', async () => {
    const h = harness([
      (child) => {
        child.pid = undefined
        child.emit('error', errno('ENOENT'))
      },
    ])

    const error = await failureOf(h.service.remux({ input: INPUT, output: OUTPUT }))

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_MISSING')
    expect(error.message).toContain('ENOENT')
    expect(error.message).toContain('npm run fetch:ffmpeg')
    expect(h.locator.reset).toHaveBeenCalledTimes(1)
    expect(h.files.contents.has(`${OUTPUT}.tmp`)).toBe(false)
  })

  it('a spawn that throws (a bad argument, no memory): the same', async () => {
    const memory = createMemoryLogger('x')
    const locator = { locate: vi.fn(() => Promise.resolve(LOCATION)), reset: vi.fn() }
    const service = new FfmpegService({
      locator,
      log: memory.logger,
      files: fakeFiles({ [INPUT]: 'x' }).ops,
      platform: 'linux',
      spawn: () => {
        throw errno('EINVAL')
      },
    })

    const error = await failureOf(service.remux({ input: INPUT, output: OUTPUT }))

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_MISSING')
    expect(locator.reset).toHaveBeenCalled()
  })

  it('an error that is not an Error is made into one', async () => {
    const service = new FfmpegService({
      locator: { locate: () => Promise.resolve(LOCATION), reset: () => undefined },
      log: createMemoryLogger('x').logger,
      files: fakeFiles({ [INPUT]: 'x' }).ops,
      platform: 'linux',
      spawn: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'a string, not an Error'
      },
    })

    expect((await failureOf(service.remux({ input: INPUT, output: OUTPUT }))).message).toContain(
      'a string, not an Error',
    )
  })

  it('a locator that fails fails the job with its own error, before anything is spawned', async () => {
    const missing = new KeyrecError('CAP_E_FFMPEG_MISSING', 'not installed')
    const h = harness([works], {
      deps: { locator: { locate: () => Promise.reject(missing), reset: () => undefined } },
    })

    const error = await failureOf(h.service.remux({ input: INPUT, output: OUTPUT }))

    expect(error).toBe(missing)
    expect(h.spawned).toEqual([])
  })

  it('locate() and reset() reach the locator', async () => {
    const h = harness()

    expect(await h.service.locate()).toBe(LOCATION)
    h.service.reset()

    expect(h.locator.reset).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------------------------
// Cancelling, hanging, shutting down
// ---------------------------------------------------------------------------------------------

describe('cancelling', () => {
  /** An ffmpeg that runs until it is killed, and says that it started. */
  const runs =
    (started: () => void): Plan =>
    (child, { tmp, files }) => {
      files.contents.set(tmp, Buffer.from('a partial output'))
      started()
    }

  it('sends SIGTERM, waits for the process, removes the partial output and rejects with an AbortError', async () => {
    const controller = new AbortController()
    const h = harness([runs(() => undefined)])

    const job = h.service.remux({ input: INPUT, output: OUTPUT, signal: controller.signal })
    await vi.waitFor(() => {
      expect(h.spawned).toHaveLength(1)
    })
    controller.abort()
    const error = await failureOf(job).catch((thrown: unknown) => thrown)

    expect(isFfmpegCancelled(error)).toBe(true)
    expect((error as Error).message).toBe('The ffmpeg job was cancelled')
    expect(h.spawned[0]?.child.signals).toEqual(['SIGTERM'])
    expect(h.files.contents.has(`${OUTPUT}.tmp`)).toBe(false)
    expect(h.files.contents.has(OUTPUT)).toBe(false)
  })

  it('keeps the reason that the caller gave as the cause', async () => {
    const controller = new AbortController()
    const h = harness([runs(() => undefined)])
    const job = h.service.remux({ input: INPUT, output: OUTPUT, signal: controller.signal })
    await vi.waitFor(() => {
      expect(h.spawned).toHaveLength(1)
    })
    const reason = new Error('the user pressed cancel')
    controller.abort(reason)

    const error = await job.catch((thrown: unknown) => thrown as Error)

    expect(isFfmpegCancelled(error)).toBe(true)
    expect((error as Error).cause).toBe(reason)
  })

  it('sends SIGKILL after the grace period to a process that ignores SIGTERM, and waits for it to be gone', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const h = harness([runs(() => undefined)], { deps: { killGraceMs: 1500 } })
    const job = h.service.remux({ input: INPUT, output: OUTPUT, signal: controller.signal })
    const settled = vi.fn()
    job.catch(() => undefined).finally(settled)
    await vi.advanceTimersByTimeAsync(0)
    const child = childOf(h)
    // It shrugs off SIGTERM and dies of SIGKILL.
    child.onKill = (signal) => {
      if (signal === 'SIGKILL') void child.end(null, 'SIGKILL')
    }

    controller.abort()
    await vi.advanceTimersByTimeAsync(1000)
    expect(child.signals).toEqual(['SIGTERM'])
    expect(settled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(600)
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL'])
    await vi.advanceTimersByTimeAsync(10)

    expect(isFfmpegCancelled(await job.catch((error: unknown) => error))).toBe(true)
  })

  it('gives up on a process that survives SIGKILL, after three more seconds', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const h = harness([runs(() => undefined)], { deps: { killGraceMs: 100 } })
    const job = h.service.remux({ input: INPUT, output: OUTPUT, signal: controller.signal })
    const result = job.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(0)
    const child = childOf(h)
    child.onKill = () => undefined

    controller.abort()
    await vi.advanceTimersByTimeAsync(100 + 3000 + 10)

    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(isFfmpegCancelled(await result)).toBe(true)
  })

  it('does not mind that kill() throws, as it does for a process that is already gone', async () => {
    const controller = new AbortController()
    const h = harness([runs(() => undefined)])
    const job = h.service.remux({ input: INPUT, output: OUTPUT, signal: controller.signal })
    await vi.waitFor(() => {
      expect(h.spawned).toHaveLength(1)
    })
    const child = childOf(h)
    child.onKill = (): void => {
      void child.end(null, 'SIGTERM')
      throw new Error('ESRCH')
    }

    controller.abort()

    expect(isFfmpegCancelled(await job.catch((error: unknown) => error))).toBe(true)
  })

  it('a signal that is already aborted rejects without starting anything, and without a lookup', async () => {
    const h = harness()

    const error = await h.service
      .remux({ input: INPUT, output: OUTPUT, signal: AbortSignal.abort() })
      .catch((e: unknown) => e)

    expect(isFfmpegCancelled(error)).toBe(true)
    expect(h.spawned).toEqual([])
    expect(h.locator.locate).not.toHaveBeenCalled()
  })

  it('a signal that fires between the checks and the start does not start ffmpeg either', async () => {
    const controller = new AbortController()
    const h = harness([works], {
      deps: {
        locator: {
          // The caller cancels while the program is being looked for.
          locate: () => {
            controller.abort()
            return Promise.resolve(LOCATION)
          },
          reset: () => undefined,
        },
      },
    })

    const error = await h.service
      .remux({ input: INPUT, output: OUTPUT, signal: controller.signal })
      .catch((e: unknown) => e)

    expect(isFfmpegCancelled(error)).toBe(true)
    expect(h.spawned).toEqual([])
  })

  it('removes its listener from the signal when the job is done', async () => {
    const controller = new AbortController()
    const remove = vi.spyOn(AbortSignal.prototype, 'removeEventListener')
    const h = harness()

    await h.service.remux({ input: INPUT, output: OUTPUT, signal: controller.signal })

    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    remove.mockRestore()
  })
})

describe('a process that hangs', () => {
  it('is killed when it prints nothing for the stall timeout, and the job fails as CAP_E_FFMPEG_FAILED', async () => {
    vi.useFakeTimers()
    const h = harness(
      [
        (child, { tmp, files }) => {
          files.contents.set(tmp, Buffer.from('a partial output'))
          child.log('some banner\n')
        },
      ],
      { deps: { stallTimeoutMs: 5000 } },
    )

    const job = failureOf(h.service.remux({ input: INPUT, output: OUTPUT }))
    await vi.advanceTimersByTimeAsync(4900)
    expect(h.spawned[0]?.child.signals).toEqual([])
    await vi.advanceTimersByTimeAsync(200)
    const error = await job

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_FAILED')
    expect(error.message).toBe('ffmpeg remux stopped responding: some banner')
    expect(h.spawned[0]?.child.signals).toEqual(['SIGTERM'])
    expect(h.files.contents.has(`${OUTPUT}.tmp`)).toBe(false)
  })

  it('any output counts as a sign of life, on stdout or on stderr', async () => {
    vi.useFakeTimers()
    const h = harness(
      [
        async (child, { tmp, files, block }) => {
          files.contents.set(tmp, Buffer.from('bytes'))
          for (let step = 0; step < 4; step += 1) {
            await new Promise((done) => setTimeout(done, 3000))
            if (step % 2 === 0) child.log('still working\n')
            else child.print(block(step, false))
          }
          await child.end(0)
        },
      ],
      { deps: { stallTimeoutMs: 5000 } },
    )

    const job = h.service.remux({ input: INPUT, output: OUTPUT })
    await vi.advanceTimersByTimeAsync(13_000)

    await expect(job).resolves.toMatchObject({ job: 'remux' })
    expect(h.spawned[0]?.child.signals).toEqual([])
  })
})

describe('dispose', () => {
  const hangs: Plan = (child, { tmp, files }) => {
    files.contents.set(tmp, Buffer.from('partial'))
    child.log('started\n')
  }

  it('cancels what is running and refuses what comes after', async () => {
    const h = harness([hangs])
    const job = h.service.remux({ input: INPUT, output: OUTPUT })
    await vi.waitFor(() => {
      expect(h.spawned).toHaveLength(1)
    })

    await h.service.dispose()

    expect(isFfmpegCancelled(await job.catch((error: unknown) => error))).toBe(true)
    expect(h.spawned[0]?.child.signals).toEqual(['SIGTERM'])
    const late = await failureOf(h.service.remux({ input: INPUT, output: OUTPUT }))
    expect(codeOf(late)).toBe('CAP_E_FFMPEG_FAILED')
    expect(late.message).toBe('The ffmpeg service has been shut down')
    // A second dispose is fine.
    await expect(h.service.dispose()).resolves.toBeUndefined()
  })

  it('does not wait for ever for a process that will not die: four seconds at most', async () => {
    vi.useFakeTimers()
    const h = harness([hangs], { deps: { killGraceMs: 60_000 } })
    const job = h.service.remux({ input: INPUT, output: OUTPUT })
    const outcome = job.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(0)
    childOf(h).onKill = () => undefined

    let done = false
    const disposing = h.service.dispose().then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(3900)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await disposing

    expect(done).toBe(true)
    // The job is still hanging; it ends when its own timers do.
    await vi.advanceTimersByTimeAsync(80_000)
    expect(isFfmpegCancelled(await outcome)).toBe(true)
  })

  it('has nothing to wait for when nothing runs', async () => {
    const h = harness()
    await expect(h.service.dispose()).resolves.toBeUndefined()
  })
})

// ---------------------------------------------------------------------------------------------
// Checks before the run
// ---------------------------------------------------------------------------------------------

describe('what is checked before ffmpeg runs', () => {
  it('a relative path, a wrong extension and an output that is the input: STO_E_PATH_INVALID', async () => {
    const h = harness()
    for (const [input, output] of [
      ['video.part.webm', OUTPUT],
      [INPUT, 'video.webm'],
      [INPUT, '/rec/video.mp4'],
      [INPUT, INPUT],
    ] as const) {
      const error = await failureOf(h.service.remux({ input, output }))
      expect(codeOf(error)).toBe('STO_E_PATH_INVALID')
    }
    expect(h.spawned).toEqual([])
  })

  it('an input that is missing, and an input that is a folder', async () => {
    const h = harness()
    expect(
      codeOf(await failureOf(h.service.remux({ input: '/rec/nothing.webm', output: OUTPUT }))),
    ).toBe('STO_E_FILE_MISSING')

    const folder = harness([works], { files: fakeFiles({ [INPUT]: 'x' }) })
    folder.files.ops.stat = () =>
      Promise.resolve({ size: 0, isFile: () => false, isDirectory: () => true })
    expect(
      codeOf(await failureOf(folder.service.remux({ input: '/rec/a-folder', output: OUTPUT }))),
    ).toBe('STO_E_PATH_INVALID')
    expect(h.spawned).toEqual([])
  })

  it('an output folder that is not there, or that is a file: STO_E_OUTPUT_NOT_WRITABLE', async () => {
    const files = fakeFiles({ [INPUT]: 'x', '/a-file-not-a-folder': 'x' })
    files.missingFolders.add('/gone')
    const h = harness([works], { files })

    const gone = await failureOf(h.service.remux({ input: INPUT, output: '/gone/video.webm' }))
    const file = await failureOf(
      h.service.remux({ input: INPUT, output: '/a-file-not-a-folder/video.webm' }),
    )

    expect(codeOf(gone)).toBe('STO_E_OUTPUT_NOT_WRITABLE')
    expect(codeOf(file)).toBe('STO_E_OUTPUT_NOT_WRITABLE')
    expect(h.spawned).toEqual([])
  })

  it('two jobs for one output: the second is refused, and the claim ends with the first', async () => {
    const h = harness([works])
    const first = h.service.remux({ input: INPUT, output: OUTPUT })

    const second = await failureOf(h.service.remux({ input: INPUT, output: OUTPUT }))
    await first

    expect(second.message).toBe('Another ffmpeg job is already writing this file')
    await expect(h.service.remux({ input: INPUT, output: OUTPUT })).resolves.toBeDefined()
  })

  it('a claim is released when the job fails, too', async () => {
    const h = harness([fails(1, 'Error: boom\n'), works])

    await failureOf(h.service.remux({ input: INPUT, output: OUTPUT }))

    await expect(h.service.remux({ input: INPUT, output: OUTPUT })).resolves.toBeDefined()
  })

  it('refuses options that make no sense, as a rejection', async () => {
    const h = harness()
    const bad = [
      h.service.wav16k({ input: INPUT, output: WAV, track: -1 }),
      h.service.wav16k({ input: INPUT, output: WAV, track: 32 }),
      h.service.wav16k({ input: INPUT, output: WAV, durationHintMs: -1 }),
      h.service.wav16k({ input: INPUT, output: WAV, durationHintMs: Number.POSITIVE_INFINITY }),
      h.service.remux({ input: INPUT, output: OUTPUT, inputFormat: 'flac' as 'wav' }),
      h.service.exportMp4({ input: INPUT, output: MP4, fps: 121 }),
      h.service.exportMp4({ input: INPUT, output: MP4, videoBitrateKbps: 200_001 }),
      h.service.exportMp4({ input: INPUT, output: MP4, quality: 'best' as 'high' }),
      h.service.exportMp4({ input: INPUT, output: MP4, encoder: 'libx264' as 'auto' }),
    ]
    for (const work of bad) await expect(work).rejects.toThrow(RangeError)
    expect(h.spawned).toEqual([])
  })

  it('reads the input as the format it is told, and as webm otherwise', async () => {
    const h = harness()

    await h.service.wav16k({ input: INPUT, output: WAV, inputFormat: 'wav' })
    await h.service.remux({ input: INPUT, output: OUTPUT })

    const formats = h.spawned.map((run) => run.args[run.args.indexOf('-i') - 1])
    expect(formats).toEqual(['wav', 'matroska,webm'])
  })

  it('compares outputs without regard to case where the platform does, and not elsewhere', async () => {
    const lower = harness([works], { deps: { platform: 'linux' } })
    const a = lower.service.remux({ input: INPUT, output: '/rec/A.webm' })
    const b = lower.service.remux({ input: INPUT, output: '/rec/a.webm' })
    await expect(Promise.all([a, b])).resolves.toHaveLength(2)

    // On Windows one file has one name whatever its case; paths are drive paths there.
    const win = harness([works], { deps: { platform: 'win32' } })
    win.files.contents.set('C:\\rec\\video.part.webm', Buffer.from('x'))
    const c = win.service.remux({ input: 'C:\\rec\\video.part.webm', output: 'C:\\rec\\A.webm' })
    const d = await failureOf(
      win.service.remux({ input: 'C:\\rec\\video.part.webm', output: 'c:\\REC\\a.WEBM' }),
    )
    expect(d.message).toBe('Another ffmpeg job is already writing this file')
    await c
  })
})

// ---------------------------------------------------------------------------------------------
// The encoders
// ---------------------------------------------------------------------------------------------

describe('detecting the encoders', () => {
  it('asks ffmpeg once, caches the answer, and asks again after reset()', async () => {
    const h = harness([listsEncoders('libopenh264', 'h264_vaapi', 'aac')])

    const first = await h.service.detectEncoders()
    const second = await h.service.detectEncoders()

    expect([...first].sort()).toEqual(['aac', 'h264_vaapi', 'libopenh264'])
    expect(second).toBe(first)
    expect(h.spawned).toHaveLength(1)
    expect(h.spawned[0]?.args).toEqual(['--pre', '-hide_banner', '-nostdin', '-encoders'])
    h.service.reset()
    await h.service.detectEncoders()
    expect(h.spawned).toHaveLength(2)
  })

  it('does not cache a failure, so that a repaired install works', async () => {
    const h = harness([fails(1, 'Error: no\n'), listsEncoders('libopenh264')])

    const error = await failureOf(h.service.detectEncoders())
    const names = await h.service.detectEncoders()

    expect(error.message).toContain('ffmpeg could not list its encoders: it exited with code 1')
    expect([...names]).toEqual(['libopenh264'])
  })

  it('an empty list is a failure, not a machine without encoders', async () => {
    const h = harness([listsEncoders()])

    expect((await failureOf(h.service.detectEncoders())).message).toBe(
      'ffmpeg could not list its encoders: its list was empty',
    )
  })

  it('a program that is ended by a signal, or hangs, does not give a list either', async () => {
    const crashed = harness([fails(null, '', 'SIGSEGV')])
    expect((await failureOf(crashed.service.detectEncoders())).message).toBe(
      'ffmpeg could not list its encoders: it was ended by SIGSEGV',
    )

    vi.useFakeTimers()
    const hung = harness(
      [
        (child) => {
          child.log('starting\n')
        },
      ],
      { deps: { stallTimeoutMs: 1000 } },
    )
    const asking = failureOf(hung.service.detectEncoders())
    await vi.advanceTimersByTimeAsync(1100)

    expect((await asking).message).toBe('ffmpeg could not list its encoders: it stopped responding')
  })

  it('forgets the encoders of a program that has gone missing, as well as the program', async () => {
    const h = harness([
      listsEncoders('libopenh264'),
      (child) => {
        child.pid = undefined
        child.emit('error', errno('ENOENT'))
      },
      listsEncoders('libopenh264', 'h264_mf'),
    ])
    expect([...(await h.service.detectEncoders())]).toEqual(['libopenh264'])

    // The job cannot start (the binary was replaced or removed under the app).
    const error = await failureOf(h.service.remux({ input: INPUT, output: OUTPUT }))
    expect(codeOf(error)).toBe('CAP_E_FFMPEG_MISSING')

    // The next question goes to the program again, not to what the old one said.
    expect([...(await h.service.detectEncoders())].sort()).toEqual(['h264_mf', 'libopenh264'])
  })

  it('a program that cannot start: CAP_E_FFMPEG_MISSING, with a lookup next time', async () => {
    const h = harness([
      (child) => {
        child.pid = undefined
        child.emit('error', errno('EACCES'))
      },
    ])

    const error = await failureOf(h.service.detectEncoders())

    expect(codeOf(error)).toBe('CAP_E_FFMPEG_MISSING')
    expect(h.locator.reset).toHaveBeenCalled()
  })

  it('is cancelled by dispose()', async () => {
    const h = harness([
      (child) => {
        child.log('started\n')
      },
    ])
    const asking = h.service.detectEncoders().catch((error: unknown) => error)
    await vi.waitFor(() => {
      expect(h.spawned).toHaveLength(1)
    })

    await h.service.dispose()

    expect(isFfmpegCancelled(await asking)).toBe(true)
  })

  it('reads at most a few megabytes of the listing', async () => {
    const huge = ` ------\n${' V....D h264_mf  x\n'.repeat(1000)}${'y'.repeat(5 * 1024 * 1024)}\n`
    const h = harness([
      async (child) => {
        child.print(huge)
        await child.end(0)
      },
    ])

    expect((await h.service.detectEncoders()).has('h264_mf')).toBe(true)
  })

  it('plans what to try from the platform: the OS first, libopenh264 last, VA-API only with a render node', async () => {
    const all = ['h264_mf', 'h264_videotoolbox', 'h264_vaapi', 'libopenh264']
    const plan = async (platform: string, renderNodes: readonly string[]) => {
      const h = harness([listsEncoders(...all)], {
        deps: { platform, renderNodes: () => Promise.resolve(renderNodes) },
      })
      return (await h.service.mp4Encoders()).map(
        ({ encoder, hardware }) => `${encoder}${hardware ? ':hw' : ''}`,
      )
    }

    expect(await plan('win32', [])).toEqual(['h264_mf:hw', 'h264_mf', 'libopenh264'])
    expect(await plan('darwin', [])).toEqual(['h264_videotoolbox:hw', 'libopenh264'])
    expect(await plan('linux', ['/dev/dri/renderD128'])).toEqual(['h264_vaapi:hw', 'libopenh264'])
    expect(await plan('linux', [])).toEqual(['libopenh264'])
  })
})

describe('exportMp4', () => {
  const ENCODERS = ['h264_mf', 'h264_videotoolbox', 'h264_vaapi', 'libopenh264', 'aac']

  /** The `-c:v` of each run of a job (the first spawn is the encoder list). */
  const encodersTried = (h: Harness): (string | undefined)[] =>
    h.spawned.slice(1).map((run) => run.args[run.args.indexOf('-c:v') + 1])

  it('tries the next encoder when one fails, and the result says which one made the file', async () => {
    const h = harness(
      [listsEncoders(...ENCODERS), fails(8, "Unknown encoder 'h264_vaapi'\n"), works],
      { deps: { platform: 'linux' } },
    )

    const result = await h.service.exportMp4({ input: INPUT, output: MP4 })

    expect(encodersTried(h)).toEqual(['h264_vaapi', 'libopenh264'])
    expect(result.encoder).toBe('libopenh264')
    expect(h.files.contents.has(MP4)).toBe(true)
    expect(h.files.contents.has(`${MP4}.tmp`)).toBe(false)
    expect(
      h.memory.records.filter(
        (record) => record.level === 'warn' && record.msg.includes('trying the next one'),
      ),
    ).toHaveLength(1)
  })

  it('opens the first render node, in the order that the machine lists them, and uploads the frames', async () => {
    const h = harness([listsEncoders(...ENCODERS), works], { deps: { platform: 'linux' } })

    await h.service.exportMp4({ input: INPUT, output: MP4 })

    const args = h.spawned[1]?.args ?? []
    expect(args[args.indexOf('-vaapi_device') + 1]).toBe('/dev/dri/renderD129')
    expect(args[args.indexOf('-vf') + 1]).toContain('hwupload')
  })

  it('does not try another encoder when the input is to blame, or the disk is full', async () => {
    const input = harness(
      [
        listsEncoders(...ENCODERS),
        fails(183, 'Error opening input: Invalid data found when processing input\n'),
        works,
      ],
      {
        deps: { platform: 'darwin' },
      },
    )
    const blamed = await failureOf(input.service.exportMp4({ input: INPUT, output: MP4 }))
    expect(blamed.message).toContain('Invalid data found')
    expect(encodersTried(input)).toEqual(['h264_videotoolbox'])

    const disk = harness(
      [listsEncoders(...ENCODERS), fails(1, 'No space left on device\n'), works],
      {
        deps: { platform: 'darwin' },
      },
    )
    expect(codeOf(await failureOf(disk.service.exportMp4({ input: INPUT, output: MP4 })))).toBe(
      'CAP_E_DISK',
    )
    expect(encodersTried(disk)).toEqual(['h264_videotoolbox'])
  })

  it('tries the next encoder when one hangs, which is what a hardware encoder does on a broken driver', async () => {
    vi.useFakeTimers()
    const h = harness(
      [
        listsEncoders(...ENCODERS),
        (child) => {
          child.log('opening the encoder\n')
        },
        works,
      ],
      { deps: { platform: 'darwin', stallTimeoutMs: 1000 } },
    )

    const job = h.service.exportMp4({ input: INPUT, output: MP4 })
    await vi.advanceTimersByTimeAsync(1100)
    const result = await job

    expect(encodersTried(h)).toEqual(['h264_videotoolbox', 'libopenh264'])
    expect(result.encoder).toBe('libopenh264')
  })

  it('throws the error of the last encoder when all of them fail', async () => {
    const h = harness(
      [listsEncoders(...ENCODERS), fails(8, 'Error: first\n'), fails(8, 'Error: second\n')],
      { deps: { platform: 'darwin' } },
    )

    const error = await failureOf(h.service.exportMp4({ input: INPUT, output: MP4 }))

    expect(encodersTried(h)).toEqual(['h264_videotoolbox', 'libopenh264'])
    expect(error.message).toContain('second')
  })

  it('stops at once when it is cancelled, and tries nothing else', async () => {
    const controller = new AbortController()
    const h = harness(
      [
        listsEncoders(...ENCODERS),
        (child) => {
          child.log('encoding\n')
        },
        works,
      ],
      { deps: { platform: 'darwin' } },
    )
    const job = h.service.exportMp4({ input: INPUT, output: MP4, signal: controller.signal })
    await vi.waitFor(() => {
      expect(h.spawned).toHaveLength(2)
    })

    controller.abort()

    expect(isFfmpegCancelled(await job.catch((error: unknown) => error))).toBe(true)
    expect(h.spawned).toHaveLength(2)
  })

  it('honours softwareFallback: false, and a named encoder', async () => {
    const off = harness([listsEncoders(...ENCODERS), fails(8, 'Error: no\n'), works], {
      deps: { platform: 'darwin' },
    })
    await failureOf(off.service.exportMp4({ input: INPUT, output: MP4, softwareFallback: false }))
    expect(encodersTried(off)).toEqual(['h264_videotoolbox'])

    const named = harness([listsEncoders(...ENCODERS), works], { deps: { platform: 'darwin' } })
    const result = await named.service.exportMp4({
      input: INPUT,
      output: MP4,
      encoder: 'libopenh264',
    })
    expect(result.encoder).toBe('libopenh264')
    expect(encodersTried(named)).toEqual(['libopenh264'])
  })

  it('says when there is nothing to try, without running ffmpeg for the job', async () => {
    const none = harness([listsEncoders('aac', 'pcm_s16le')])
    const error = await failureOf(none.service.exportMp4({ input: INPUT, output: MP4 }))
    expect(error.message).toBe('This ffmpeg has no H.264 encoder that KEYREC can use')
    expect(none.spawned).toHaveLength(1)

    const lacking = harness([listsEncoders('libopenh264')])
    expect(
      (
        await failureOf(
          lacking.service.exportMp4({ input: INPUT, output: MP4, encoder: 'h264_mf' }),
        )
      ).message,
    ).toBe('This ffmpeg does not have the h264_mf encoder')
  })

  it('takes the rate of the quality, or the one it is given, and the frame rate', async () => {
    const h = harness([listsEncoders(...ENCODERS), works, works], { deps: { platform: 'darwin' } })

    await h.service.exportMp4({ input: INPUT, output: MP4, quality: 'low' })
    await h.service.exportMp4({
      input: INPUT,
      output: '/rec/two.mp4',
      videoBitrateKbps: 1234,
      fps: 60,
    })

    const [, low, custom] = h.spawned
    expect(low?.args[low.args.indexOf('-b:v') + 1]).toBe('2000k')
    expect(low?.args[low.args.indexOf('-b:a') + 1]).toBe('64k')
    expect(custom?.args[custom.args.indexOf('-b:v') + 1]).toBe('1234k')
    expect(custom?.args[custom.args.indexOf('-r') + 1]).toBe('60')
  })
})

// ---------------------------------------------------------------------------------------------
// The service of the app
// ---------------------------------------------------------------------------------------------

describe('the service of the app', () => {
  beforeEach(() => {
    setFfmpegService(undefined)
  })

  afterEach(() => {
    setFfmpegService(undefined)
  })

  it('is made once, on first use, and can be replaced', () => {
    const first = getFfmpegService()
    expect(getFfmpegService()).toBe(first)
    expect(first).toBeInstanceOf(FfmpegService)

    const other = createFfmpegService({ log: createMemoryLogger('x').logger })
    setFfmpegService(other)
    expect(getFfmpegService()).toBe(other)
    setFfmpegService(undefined)
    expect(getFfmpegService()).not.toBe(other)
  })

  it('disposeFfmpegService stops it and forgets it, and does nothing when there is none', async () => {
    await expect(disposeFfmpegService()).resolves.toBeUndefined()

    const service = createFfmpegService({ log: createMemoryLogger('x').logger })
    const dispose = vi.spyOn(service, 'dispose')
    setFfmpegService(service)

    await disposeFfmpegService()

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(getFfmpegService()).not.toBe(service)
  })

  it('a service made with the defaults has a locator, and a file system, and a spawn of its own', () => {
    const deps: FfmpegServiceDeps = {}
    expect(() => createFfmpegService(deps)).not.toThrow()
  })
})
