import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { open, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import type { Readable } from 'node:stream'
import { KeyrecError, type ErrorCode } from '../../shared/errors'
import { createLogger, type Logger } from '../log'
import {
  buildFfmpegSpawn,
  createFfmpegLocator,
  type FfmpegLaunch,
  type FfmpegLocation,
  type FfmpegLocator,
} from './locate'
import {
  blamesInput,
  compressVp9Args,
  DEFAULT_INPUT_FORMAT,
  DEFAULT_MP4_FPS,
  ENCODERS_ARGS,
  exitCodeText,
  exportMp4Args,
  isFullyQualified,
  isInputFormat,
  isMp4Encoder,
  isWav16kMono,
  MAX_AUDIO_TRACK,
  MP4_QUALITY_SETTINGS,
  parseEncoderList,
  parseInputListing,
  planJobPaths,
  planMp4Encoders,
  ProgressParser,
  probeArgs,
  readWavHeader,
  recoverArgs,
  renderNodesIn,
  remuxArgs,
  reportsFullDisk,
  StderrDigest,
  summarizeFailure,
  wav16kArgs,
  wav16kDurationMs,
  type CommandPlan,
  type CompressionPlan,
  type DecoderPolicy,
  type EncoderAttempt,
  type FfmpegJobKind,
  type FfmpegProgress,
  type InputFormat,
  type JobPaths,
  type MediaProbe,
  type Mp4Encoder,
  type Mp4Quality,
} from './jobs'

// FfmpegService (CAP-07, docs/plan/02-capture.md): runs the bundled ffmpeg for the four jobs of jobs.ts.
//
//   const ffmpeg = getFfmpegService()
//   await ffmpeg.remux({ input: '<dir>/video.part.webm', output: '<dir>/video.webm' })
//   await ffmpeg.wav16k({ input: '<dir>/audio.part.webm', output: '<dir>/audio-16k.wav', onProgress, signal })
//   await ffmpeg.recover({ input, output })                    // a file that a crash cut short
//   await ffmpeg.exportMp4({ input, output, quality: 'high' })
//   await ffmpeg.compressVp9({ input, output, inputFormat: 'mp4', decoders: 'import', plan })
//   const probe = await ffmpeg.probe({ input, inputFormat: 'mp4', decoders: 'import' })   // what a file holds
//
// What a job does, in order. It checks its paths (absolute, the right extension, not its own input) and
// that the input exists and the output folder does; it asks the locator (locate.ts) for the program;
// it starts ffmpeg without a shell, with the arguments of jobs.ts, writing to `<output>.tmp`; it reads
// `-progress` from stdout (`onProgress`) and the log from stderr; and when ffmpeg exits with 0 it
// checks what it wrote, flushes it to disk and renames it onto `output`. So `output` is either what
// it was before the job or the whole new file, and a failed or cancelled job leaves no `.tmp` behind.
//
// Errors are `KeyrecError`s, and nothing else comes out of a job except a cancel:
//   CAP_E_FFMPEG_MISSING  the program is not there, cannot be started, or the locator says so
//   CAP_E_FFMPEG_FAILED   ffmpeg failed, was ended by a signal, stopped responding, or wrote a file that
//                         holds no media (not for wav16k: a WAV of no length has `durationMs` 0); the
//                         message has the lines of its log that say why, `details.tail` the last ones
//   CAP_E_DISK            the log says the disk is full
//   STO_E_PATH_INVALID    a path is not absolute, the extension does not fit the job, input = output
//   STO_E_FILE_MISSING    the input is not there
//   STO_E_OUTPUT_NOT_WRITABLE  the output folder is not there
//   STO_E_FINALIZE        the finished file could not be renamed onto `output`
// The container of remux and recover is the extension of `output`: `.webm` takes VP8, VP9 and AV1 with
// Vorbis or Opus, and a recording that MediaRecorder made with H.264 has to be `.mkv`, or the WebM muxer
// refuses it (its message is quoted in the error). The audio of such a recording is read by wav16k all the
// same, and every audio stream survives a remux, so that `track` can pick one later.
//
// A cancel (the `signal` given to the job, or `dispose()`) rejects with an `AbortError`:
// `isFfmpegCancelled(error)`. A running ffmpeg gets SIGTERM, which it answers by finishing its file, and
// SIGKILL after `killGraceMs`; on Windows a kill is immediate.
//
// ffprobe. Nothing here runs it, and the app does not need it: the duration of a job's result is the
// last `out_time` of its own `-progress` (within a frame of what ffprobe prints for the container: the
// real-binary tests compare the two), a WAV is checked by reading its 44 byte header (`readWavHeader`),
// and the length of the input comes from the banner of ffmpeg itself, or from the caller
// (`durationHintMs`). ffprobe is only for the tests, which use the copy that `npm run fetch:ffmpeg`
// installs. The package leaves it out (about 140 MB of a Windows x64 install, electron-builder.yml),
// and `locate()` checks ffmpeg only ("From CAP-07" in docs/plan/CHANGE-REQUESTS.md).
//
// Why a job can fall back. exportMp4 tries the encoders of `planMp4Encoders` in order. A hardware
// encoder can be in the binary and still not work (a driver, a missing GPU, a pixel format: on one of the
// machines of this project the Intel MFT refused yuv420p), and whether it works is known only by running
// it. An attempt that fails for a reason other than the input or the disk, or that stops responding, is
// followed by the next one; the error of the last attempt is the one that is thrown.
//
// Priority. The jobs run at the priority of the app. Below normal was tried for exportMp4 and dropped:
// with every core busy (a test run, a transcription) the same 3 s export took 5 to 80 s where it takes
// 0.4 to 1.8 s at normal priority, and a process that gets no CPU prints nothing, so the watchdog for
// hung encoders (`stallTimeoutMs`) took it for one.

// What a caller of the service needs to name, from one place.
export type {
  CompressionPlan,
  DecoderPolicy,
  EncoderAttempt,
  FfmpegJobKind,
  FfmpegProgress,
  InputFormat,
  MediaProbe,
  Mp4Encoder,
  Mp4Quality,
} from './jobs'

/** What `spawn` returns for `stdio: ['ignore', 'pipe', 'pipe']`. */
export type FfmpegChild = ChildProcessByStdio<null, Readable, Readable>

export type SpawnProcess = (
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env: Record<string, string> },
) => FfmpegChild

const defaultSpawn: SpawnProcess = (command, args, options) =>
  spawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    shell: false,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

/** What the service needs of the file system. A test replaces the parts it wants to break. */
export interface FileOps {
  stat(path: string): Promise<{ size: number; isFile(): boolean; isDirectory(): boolean }>
  /** Removes a file, and does not mind that it is missing. */
  remove(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  /** The first `length` bytes of a file, or fewer if it is shorter. */
  readHead(path: string, length: number): Promise<Uint8Array>
  /** `fsync`. */
  flush(path: string): Promise<void>
  sleep(ms: number): Promise<void>
}

const defaultFiles: FileOps = {
  stat: (path) => stat(path),
  remove: (path) => rm(path, { force: true, maxRetries: 5, retryDelay: 100 }),
  rename: (from, to) => rename(from, to),
  async readHead(path, length) {
    const handle = await open(path, 'r')
    try {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, 0)
      return buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  },
  async flush(path) {
    const handle = await open(path, 'r+')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
  },
  sleep: (ms) =>
    new Promise((done) => {
      setTimeout(done, ms)
    }),
}

/** The VA-API render nodes of a Linux machine, `/dev/dri/renderD128` and so on. None where there is no such folder. */
async function defaultRenderNodes(): Promise<readonly string[]> {
  try {
    return renderNodesIn('/dev/dri', await readdir('/dev/dri'))
  } catch {
    return []
  }
}

export const DEFAULT_STALL_TIMEOUT_MS = 60_000
export const DEFAULT_KILL_GRACE_MS = 2_000
/** After SIGKILL: how long to wait for the process to be gone before giving up on it. */
const GIVE_UP_AFTER_KILL_MS = 3_000
/** After `exit`: how long the pipes may take to close. */
const PIPES_CLOSE_MS = 2_000
/** `dispose()` waits this long for the jobs it has stopped. */
const DISPOSE_WAIT_MS = 4_000
/** The most that is read from a program's stdout when the text itself is wanted (the encoder list). */
const COLLECT_LIMIT = 4 * 1024 * 1024
const RENAME_RETRY_CODES: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY'])
const RENAME_RETRY_DELAYS_MS: readonly number[] = [25, 50, 100, 200, 400, 800]

// ---------------------------------------------------------------------------------------------
// The public shapes
// ---------------------------------------------------------------------------------------------

export interface RunOptions {
  /**
   * Cancels the job. ffmpeg is stopped, `.tmp` is removed, and the job rejects with an `AbortError`
   * (`isFfmpegCancelled`). A signal that is already aborted rejects without starting anything.
   */
  readonly signal?: AbortSignal
  /** Called as ffmpeg reports, about twice a second. A listener that throws is logged and ignored. */
  readonly onProgress?: (progress: FfmpegProgress) => void
}

export interface JobFiles {
  /** Absolute path of the file to read. */
  readonly input: string
  /**
   * Absolute path of the file to write: `.webm` or `.mkv` for remux and recover, `.wav` for wav16k, `.mp4`
   * for exportMp4. It is replaced whole, or not at all.
   */
  readonly output: string
  /** What the input is: only the demuxer of this format is tried. Default `webm`, which every recording is. */
  readonly inputFormat?: InputFormat
  /**
   * The length of the input in ms, when the caller knows it. A file that MediaRecorder wrote says
   * nothing about its length, so without this the progress of wav16k and exportMp4 has no `fraction`.
   * The length ffmpeg reads from the input itself wins.
   */
  readonly durationHintMs?: number
  /**
   * `import` for a file that KEYREC did not write (an imported video): ffmpeg may use only the
   * decoders of IMPORT_DECODER_WHITELIST. Default: ffmpeg's own choice.
   */
  readonly decoders?: DecoderPolicy
}

export interface ProbeOptions extends RunOptions {
  /** Absolute path of the file to look into. */
  readonly input: string
  readonly inputFormat: InputFormat
  readonly decoders?: DecoderPolicy
}

export type RemuxOptions = JobFiles & RunOptions
export type RecoverOptions = JobFiles & RunOptions

export type Wav16kOptions = JobFiles &
  RunOptions & {
    /**
     * The audio stream to read, counted among the audio streams of the input from 0. Default 0. A
     * recording with the microphone and the system sound as two streams is read one at a time.
     */
    readonly track?: number
  }

export type ExportMp4Options = JobFiles &
  RunOptions & {
    /** Default `high`. */
    readonly quality?: Mp4Quality
    /** The video bit rate in kbit/s, instead of the one of `quality`. */
    readonly videoBitrateKbps?: number
    /** Frames per second of the result. Default 30. */
    readonly fps?: number
    /** `auto` (default): the encoder of the OS, then libopenh264. Anything else: that one only. */
    readonly encoder?: Mp4Encoder | 'auto'
    /**
     * May `auto` end with libopenh264, which ffmpeg carries inside? Default true. Cisco's patent
     * licence covers only the binary that Cisco ships (docs/plan/deps-audit.md, section 8.3), so this is
     * where to say no if that matters; the export then needs an encoder of the OS.
     */
    readonly softwareFallback?: boolean
  }

export type CompressVp9Options = JobFiles &
  RunOptions & {
    /** How the copy is made: `planCompression` of the probe of the input. */
    readonly plan: CompressionPlan
  }

export interface FfmpegJobResult {
  readonly job: FfmpegJobKind
  /** The path that was asked for: the file now exists there. */
  readonly output: string
  readonly bytes: number
  /** How much media the output holds: the last `out_time` of ffmpeg, or the length of the WAV. `null` if unknown. */
  readonly durationMs: number | null
  /** Wall-clock time of the whole job, in ms. */
  readonly elapsedMs: number
  /** exportMp4: the encoder that made the video. */
  readonly encoder?: Mp4Encoder
  /** recover: the input ended before its last cluster was complete, as expected after a crash. */
  readonly truncated?: boolean
}

export interface FfmpegServiceDeps {
  /** Finds the programs. Default: `createFfmpegLocator()`, which also honours the override of the test seam. */
  readonly locator?: Pick<FfmpegLocator, 'locate' | 'reset'>
  readonly spawn?: SpawnProcess
  readonly log?: Logger
  /** Default `process.platform`. */
  readonly platform?: string
  /** A job that prints nothing for this long is hung, and is stopped. Default 60 s. */
  readonly stallTimeoutMs?: number
  /** The time between SIGTERM and SIGKILL. Default 2 s. */
  readonly killGraceMs?: number
  /** The VA-API render nodes of the machine. Default: the `renderD*` files of `/dev/dri`. */
  readonly renderNodes?: () => Promise<readonly string[]>
  readonly files?: Partial<FileOps>
  /** Wall clock in ms. Default `Date.now`. */
  readonly now?: () => number
}

// ---------------------------------------------------------------------------------------------
// Cancelling
// ---------------------------------------------------------------------------------------------

function cancelledError(reason: unknown): Error {
  const error = new Error('The ffmpeg job was cancelled', { cause: reason })
  error.name = 'AbortError'
  return error
}

/** Whether `error` is what a job rejects with when it is cancelled (by its `signal` or by `dispose()`). */
export function isFfmpegCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

// ---------------------------------------------------------------------------------------------
// One process
// ---------------------------------------------------------------------------------------------

interface ProcessRequest {
  readonly launch: FfmpegLaunch
  readonly args: readonly string[]
  readonly spawnProcess: SpawnProcess
  readonly signal: AbortSignal | undefined
  readonly stallTimeoutMs: number
  readonly killGraceMs: number
  readonly digest: StderrDigest
  /** Gets every piece of stdout, as text. */
  readonly onStdout: (text: string) => void
}

interface ProcessOutcome {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
  readonly cancelled: boolean
  readonly stalled: boolean
  /** The program could not be started (ENOENT, EACCES...). */
  readonly spawnError: NodeJS.ErrnoException | undefined
}

/** How a process that did not succeed ended, for an error message: `exited with code 183`. */
function describeEnd(outcome: ProcessOutcome): string {
  if (outcome.stalled) return 'stopped responding'
  if (outcome.signal !== null) return `was ended by ${outcome.signal}`
  return `exited with code ${exitCodeText(outcome.code)}`
}

function asErrno(error: unknown): NodeJS.ErrnoException {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * Starts the program and resolves when it is gone. It never rejects: how it ended is in the outcome.
 * `cancelled` is set when the signal fired, `stalled` when the program printed nothing for
 * `stallTimeoutMs`; in both cases it was killed.
 */
function runProcess(request: ProcessRequest): Promise<ProcessOutcome> {
  const { signal, digest } = request
  return new Promise<ProcessOutcome>((resolve) => {
    let cancelled = false
    let stalled = false
    let settled = false
    let terminating = false
    let spawnError: NodeJS.ErrnoException | undefined
    let child: FfmpegChild | undefined
    let stallTimer: NodeJS.Timeout | undefined
    let killTimer: NodeJS.Timeout | undefined
    let giveUpTimer: NodeJS.Timeout | undefined
    let exitTimer: NodeJS.Timeout | undefined

    const onAbort = (): void => {
      cancelled = true
      terminate()
    }

    const finish = (code: number | null, exitSignal: NodeJS.Signals | null): void => {
      if (settled) return
      settled = true
      clearTimeout(stallTimer)
      clearTimeout(killTimer)
      clearTimeout(giveUpTimer)
      clearTimeout(exitTimer)
      signal?.removeEventListener('abort', onAbort)
      digest.end()
      resolve({ code, signal: exitSignal, cancelled, stalled, spawnError })
    }

    const kill = (name: NodeJS.Signals): void => {
      try {
        child?.kill(name)
      } catch {
        // Already gone.
      }
    }

    function terminate(): void {
      if (terminating || child === undefined) return
      terminating = true
      kill('SIGTERM')
      killTimer = setTimeout(() => {
        kill('SIGKILL')
      }, request.killGraceMs)
      giveUpTimer = setTimeout(() => {
        finish(null, null)
      }, request.killGraceMs + GIVE_UP_AFTER_KILL_MS)
    }

    const armStall = (): void => {
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        stalled = true
        terminate()
      }, request.stallTimeoutMs)
    }

    if (signal?.aborted === true) {
      cancelled = true
      finish(null, null)
      return
    }

    const launched = buildFfmpegSpawn(request.launch, request.args)
    try {
      child = request.spawnProcess(launched.command, launched.args, {
        cwd: launched.cwd,
        env: launched.env,
      })
    } catch (error) {
      spawnError = asErrno(error)
      finish(null, null)
      return
    }
    const running = child

    running.stdout.setEncoding('utf8')
    running.stderr.setEncoding('utf8')
    running.stdout.on('data', (text: string) => {
      armStall()
      request.onStdout(text)
    })
    running.stderr.on('data', (text: string) => {
      armStall()
      digest.push(text)
    })
    // A reader that has gone away must not take the app down with an unhandled error event.
    running.stdout.on('error', () => undefined)
    running.stderr.on('error', () => undefined)
    running.on('error', (error) => {
      spawnError = asErrno(error)
      // Without a pid the program never started, and no `close` is certain to follow.
      if (running.pid === undefined) finish(null, null)
    })
    running.on('exit', (code, exitSignal) => {
      // `close` follows once the pipes are drained. If they are held open, do not wait for ever.
      exitTimer = setTimeout(() => {
        finish(code, exitSignal)
      }, PIPES_CLOSE_MS)
    })
    running.on('close', (code, exitSignal) => {
      finish(code, exitSignal)
    })

    armStall()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

// ---------------------------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------------------------

/** One command line to try, and what it asks of ffmpeg that the log should say. */
interface Attempt {
  readonly args: readonly string[]
  readonly encoder?: Mp4Encoder
}

interface JobSpec {
  readonly job: FfmpegJobKind
  readonly input: string
  readonly output: string
  readonly inputFormat: InputFormat
  readonly durationHintMs: number | null
  readonly signal: AbortSignal | undefined
  readonly onProgress: ((progress: FfmpegProgress) => void) | undefined
  /** Does the job copy the streams, so that the bytes written say how far it is? */
  readonly copies: boolean
  /** The command lines to try, in order; the first that works is the result. */
  readonly attempts: (paths: JobPaths) => Promise<readonly Attempt[]>
}

type AttemptResult =
  | { readonly ok: true; readonly digest: StderrDigest; readonly last: FfmpegProgress | undefined }
  | { readonly ok: false; readonly error: KeyrecError; readonly retry: boolean }

function checkInteger(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a whole number from ${min} to ${max}`)
  }
}

function checkHint(value: number | undefined): number | null {
  if (value === undefined) return null
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError('durationHintMs must be a number of milliseconds, 0 or more')
  }
  return value
}

function inputFormatOf(value: InputFormat | undefined): InputFormat {
  const format = value ?? DEFAULT_INPUT_FORMAT
  if (!isInputFormat(format)) throw new RangeError(`inputFormat must be one of webm, wav, mp4`)
  return format
}

export class FfmpegService {
  private readonly locator: Pick<FfmpegLocator, 'locate' | 'reset'>
  private readonly spawnProcess: SpawnProcess
  private readonly log: Logger
  private readonly platform: string
  private readonly stallTimeoutMs: number
  private readonly killGraceMs: number
  private readonly renderNodes: () => Promise<readonly string[]>
  private readonly files: FileOps
  private readonly now: () => number
  /** Aborted by `dispose()`; every job listens to it next to its own signal. */
  private readonly lifetime = new AbortController()
  private readonly running = new Set<Promise<unknown>>()
  /** The outputs that a job is writing, so that two jobs never write one file. */
  private readonly claimed = new Set<string>()
  private encoders: Promise<ReadonlySet<string>> | undefined
  private disposed = false

  constructor(deps: FfmpegServiceDeps = {}) {
    this.locator = deps.locator ?? createFfmpegLocator()
    this.spawnProcess = deps.spawn ?? defaultSpawn
    this.log = deps.log ?? createLogger('ffmpeg.service')
    this.platform = deps.platform ?? process.platform
    this.stallTimeoutMs = deps.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS
    this.killGraceMs = deps.killGraceMs ?? DEFAULT_KILL_GRACE_MS
    this.renderNodes = deps.renderNodes ?? defaultRenderNodes
    this.files = { ...defaultFiles, ...deps.files }
    this.now = deps.now ?? Date.now
  }

  // --- jobs ---------------------------------------------------------------------------------

  /** `video.part.webm` into a WebM with a duration and an index, without re-encoding it. */
  async remux(options: RemuxOptions): Promise<FfmpegJobResult> {
    return this.start(this.copySpec('remux', options, remuxArgs))
  }

  /** The same for a file that a crash cut short: whatever is readable is kept. */
  async recover(options: RecoverOptions): Promise<FfmpegJobResult> {
    return this.start(this.copySpec('recover', options, recoverArgs))
  }

  /** The audio of the input as 16 kHz mono signed 16-bit PCM, the format whisper.cpp reads. */
  async wav16k(options: Wav16kOptions): Promise<FfmpegJobResult> {
    const track = options.track ?? 0
    checkInteger('track', track, 0, MAX_AUDIO_TRACK)
    return this.start({
      ...this.baseSpec('wav16k', options),
      copies: false,
      attempts: (paths) =>
        Promise.resolve([
          {
            args: wav16kArgs({
              ...this.commandPlan(paths, options.inputFormat, options.decoders),
              track,
            }),
          },
        ]),
    })
  }

  /** An H.264 + AAC MP4, by the first encoder of `planMp4Encoders` that works. */
  async exportMp4(options: ExportMp4Options): Promise<FfmpegJobResult> {
    const level = options.quality ?? 'high'
    if (!Object.hasOwn(MP4_QUALITY_SETTINGS, level)) {
      throw new RangeError('quality must be high, medium or low')
    }
    const quality = MP4_QUALITY_SETTINGS[level]
    const videoKbps = options.videoBitrateKbps ?? quality.videoKbps
    checkInteger('videoBitrateKbps', videoKbps, 100, 200_000)
    const fps = options.fps ?? DEFAULT_MP4_FPS
    checkInteger('fps', fps, 1, 120)
    const requested = options.encoder ?? 'auto'
    if (requested !== 'auto' && !isMp4Encoder(requested)) {
      throw new RangeError(`encoder must be auto or one of the H.264 encoders of jobs.ts`)
    }
    const softwareFallback = options.softwareFallback ?? true

    return this.start({
      ...this.baseSpec('exportMp4', options),
      copies: false,
      attempts: async (paths) => {
        const plan = await this.mp4Encoders({ encoder: requested, softwareFallback })
        if (plan.length === 0) {
          throw new KeyrecError(
            'CAP_E_FFMPEG_FAILED',
            requested === 'auto'
              ? 'This ffmpeg has no H.264 encoder that KEYREC can use'
              : `This ffmpeg does not have the ${requested} encoder`,
            { details: { job: 'exportMp4', requested, softwareFallback } },
          )
        }
        const vaapiDevice = await this.vaapiDevice()
        return plan.map((attempt) => ({
          encoder: attempt.encoder,
          args: exportMp4Args({
            ...this.commandPlan(paths, options.inputFormat),
            attempt,
            videoKbps,
            audioKbps: quality.audioKbps,
            fps,
            vaapiDevice,
          }),
        }))
      },
    })
  }

  /**
   * The compact copy of a long video: WebM with VP9 and Opus, as `plan` says (`planCompression`). It
   * takes about as long as the video plays on an ordinary machine, so it reports its progress and is
   * cancelled like any other job; whoever runs it decides when a copy that grows too big is not worth it.
   */
  async compressVp9(options: CompressVp9Options): Promise<FfmpegJobResult> {
    const { plan } = options
    checkInteger('plan.width', plan.width, 2, 16_384)
    checkInteger('plan.height', plan.height, 2, 16_384)
    checkInteger('plan.crf', plan.crf, 0, 63)
    checkInteger('plan.threads', plan.threads, 1, 64)
    checkInteger('plan.keyframeInterval', plan.keyframeInterval, 1, 10_000)
    return this.start({
      ...this.baseSpec('compressVp9', options),
      copies: false,
      attempts: (paths) =>
        Promise.resolve([
          {
            args: compressVp9Args({
              ...this.commandPlan(paths, options.inputFormat, options.decoders),
              compression: plan,
            }),
          },
        ]),
    })
  }

  /**
   * What a file holds: its container, length and streams, from the `Input #0` listing of ffmpeg (see
   * `probeArgs` and `parseInputListing`). Rejects with STO_E_PATH_INVALID for a path that is not
   * absolute or not a file, STO_E_FILE_MISSING for one that is not there, CAP_E_FFMPEG_MISSING without
   * the program, and CAP_E_FFMPEG_FAILED when ffmpeg could not open the file (no listing): the message
   * has the lines of its log that say why, without the path. A cancel rejects with an AbortError.
   */
  probe(options: ProbeOptions): Promise<MediaProbe> {
    const work = this.runProbe(options)
    this.running.add(work)
    const forget = (): void => {
      this.running.delete(work)
    }
    work.then(forget, forget)
    return work
  }

  // --- the machine --------------------------------------------------------------------------

  /** Finds the programs (and says why not). Cached after the first success; a failure is not. */
  locate(): Promise<FfmpegLocation> {
    return this.locator.locate()
  }

  /** Forgets what was found about the programs and their encoders, so that the next job looks again. */
  reset(): void {
    this.locator.reset()
    this.encoders = undefined
  }

  /** The names that `ffmpeg -encoders` lists, asked once. */
  detectEncoders(): Promise<ReadonlySet<string>> {
    this.encoders ??= this.listEncoders().catch((error: unknown) => {
      this.encoders = undefined
      throw error
    })
    return this.encoders
  }

  /**
   * The H.264 encoders exportMp4 would try on this machine, in order. This is the hardware encoder
   * detection: what the binary has (`ffmpeg -encoders`) put in the order of `planMp4Encoders`. Whether the
   * first one works here is only found out by using it.
   */
  async mp4Encoders(
    options: { readonly encoder?: Mp4Encoder | 'auto'; readonly softwareFallback?: boolean } = {},
  ): Promise<EncoderAttempt[]> {
    const available = await this.detectEncoders()
    return planMp4Encoders({
      available,
      platform: this.platform,
      requested: options.encoder ?? 'auto',
      softwareFallback: options.softwareFallback ?? true,
      vaapiDevice: await this.vaapiDevice(),
    })
  }

  /**
   * Stops every job that is running (they reject with an AbortError) and refuses new ones. Call it when
   * the app quits: a child process does not end with its parent, and a Windows one would finish its
   * export with nobody to want it. It resolves once they are gone, or after four seconds.
   */
  async dispose(): Promise<void> {
    if (!this.disposed) {
      this.disposed = true
      this.lifetime.abort(new Error('The ffmpeg service was shut down'))
    }
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<void>((done) => {
      timer = setTimeout(done, DISPOSE_WAIT_MS)
      timer.unref()
    })
    try {
      await Promise.race([Promise.allSettled([...this.running]), timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  // --- internals ----------------------------------------------------------------------------

  private async vaapiDevice(): Promise<string | undefined> {
    if (this.platform !== 'linux') return undefined
    return (await this.renderNodes())[0]
  }

  private async listEncoders(): Promise<ReadonlySet<string>> {
    const { ffmpeg } = await this.locator.locate()
    const digest = new StderrDigest()
    let listing = ''
    const outcome = await runProcess({
      launch: ffmpeg.launch,
      args: ENCODERS_ARGS,
      spawnProcess: this.spawnProcess,
      signal: this.lifetime.signal,
      stallTimeoutMs: this.stallTimeoutMs,
      killGraceMs: this.killGraceMs,
      digest,
      onStdout: (text) => {
        if (listing.length < COLLECT_LIMIT) listing += text
      },
    })
    if (outcome.cancelled) throw cancelledError(this.lifetime.signal.reason)
    if (outcome.spawnError !== undefined) {
      // The list itself is forgotten by `detectEncoders`, which does not keep a failure.
      this.locator.reset()
      throw this.notStarted(outcome.spawnError)
    }
    const names = parseEncoderList(listing)
    const ended = outcome.stalled || outcome.signal !== null || outcome.code !== 0
    if (ended || names.size === 0) {
      const reason = ended ? `it ${describeEnd(outcome)}` : 'its list was empty'
      throw new KeyrecError(
        'CAP_E_FFMPEG_FAILED',
        `ffmpeg could not list its encoders: ${reason}`,
        {
          details: { exitCode: outcome.code, signal: outcome.signal, tail: digest.tail.slice(-8) },
        },
      )
    }
    return names
  }

  private async runProbe(options: ProbeOptions): Promise<MediaProbe> {
    if (this.disposed) {
      throw new KeyrecError('CAP_E_FFMPEG_FAILED', 'The ffmpeg service has been shut down')
    }
    const inputFormat = inputFormatOf(options.inputFormat)
    if (!isFullyQualified(options.input, this.platform)) {
      throw new KeyrecError('STO_E_PATH_INVALID', 'The input of the probe is not an absolute path')
    }
    const signal =
      options.signal === undefined
        ? this.lifetime.signal
        : AbortSignal.any([options.signal, this.lifetime.signal])
    if (signal.aborted) throw cancelledError(signal.reason)
    let info: Awaited<ReturnType<FileOps['stat']>>
    try {
      info = await this.files.stat(options.input)
    } catch (error) {
      throw new KeyrecError('STO_E_FILE_MISSING', 'The input of the probe is missing', {
        cause: error,
      })
    }
    if (!info.isFile()) {
      throw new KeyrecError('STO_E_PATH_INVALID', 'The input of the probe is not a file')
    }
    const { ffmpeg } = await this.locator.locate()
    const digest = new StderrDigest()
    const outcome = await runProcess({
      launch: ffmpeg.launch,
      args: probeArgs({
        input: options.input,
        inputFormat,
        ...(options.decoders === undefined ? {} : { decoders: options.decoders }),
      }),
      spawnProcess: this.spawnProcess,
      signal,
      stallTimeoutMs: this.stallTimeoutMs,
      killGraceMs: this.killGraceMs,
      digest,
      onStdout: () => undefined,
    })
    if (outcome.cancelled) throw cancelledError(signal.reason)
    if (outcome.spawnError !== undefined) {
      this.reset()
      throw this.notStarted(outcome.spawnError)
    }
    // The listing is read whatever the exit code: a file whose streams cannot all be copied still has one.
    const probe = parseInputListing(digest.inputListing)
    if (probe === undefined || outcome.stalled) {
      const label = basename(options.input)
      const tail = digest.tail.map((line) =>
        line
          .replaceAll(options.input, label)
          .replaceAll(options.input.replaceAll('\\', '/'), label),
      )
      const summary = summarizeFailure(tail)
      throw new KeyrecError(
        'CAP_E_FFMPEG_FAILED',
        `ffmpeg probe ${describeEnd(outcome)}${summary === '' ? '' : `: ${summary}`}`,
        {
          details: {
            job: 'probe',
            exitCode: outcome.code,
            signal: outcome.signal,
            stalled: outcome.stalled,
            tail: tail.slice(-8),
          },
        },
      )
    }
    this.log.debug('An ffmpeg probe finished', {
      demuxer: probe.demuxer,
      durationMs: probe.durationMs,
      video: probe.video.length,
      audio: probe.audio.length,
    })
    return probe
  }

  private notStarted(error: NodeJS.ErrnoException): KeyrecError {
    return new KeyrecError(
      'CAP_E_FFMPEG_MISSING',
      `ffmpeg could not be started (${error.code ?? error.message}). Reinstall the app, or in a development checkout run "npm run fetch:ffmpeg".`,
      { cause: error, details: { errno: error.code } },
    )
  }

  private commandPlan(
    paths: JobPaths,
    inputFormat: InputFormat | undefined,
    decoders?: DecoderPolicy,
  ): CommandPlan {
    return {
      input: paths.input,
      tmp: paths.tmp,
      container: paths.container,
      inputFormat: inputFormatOf(inputFormat),
      ...(decoders === undefined ? {} : { decoders }),
    }
  }

  private baseSpec(
    job: FfmpegJobKind,
    options: JobFiles & RunOptions,
  ): Omit<JobSpec, 'copies' | 'attempts'> {
    return {
      job,
      input: options.input,
      output: options.output,
      inputFormat: inputFormatOf(options.inputFormat),
      durationHintMs: checkHint(options.durationHintMs),
      signal: options.signal,
      onProgress: options.onProgress,
    }
  }

  private copySpec(
    job: 'remux' | 'recover',
    options: JobFiles & RunOptions,
    build: (plan: CommandPlan) => string[],
  ): JobSpec {
    return {
      ...this.baseSpec(job, options),
      copies: true,
      attempts: (paths) =>
        Promise.resolve([{ args: build(this.commandPlan(paths, options.inputFormat)) }]),
    }
  }

  private start(spec: JobSpec): Promise<FfmpegJobResult> {
    const work = this.execute(spec)
    this.running.add(work)
    const forget = (): void => {
      this.running.delete(work)
    }
    work.then(forget, forget)
    return work
  }

  private async execute(spec: JobSpec): Promise<FfmpegJobResult> {
    const { job } = spec
    if (this.disposed) {
      throw new KeyrecError('CAP_E_FFMPEG_FAILED', 'The ffmpeg service has been shut down')
    }
    const paths = planJobPaths(job, spec.input, spec.output, this.platform)
    const signal =
      spec.signal === undefined
        ? this.lifetime.signal
        : AbortSignal.any([spec.signal, this.lifetime.signal])
    if (signal.aborted) throw cancelledError(signal.reason)

    // Claimed before the first await, so that two calls for one output cannot both get through.
    const claim = this.platform === 'win32' ? paths.output.toLowerCase() : paths.output
    if (this.claimed.has(claim)) {
      throw new KeyrecError(
        'CAP_E_FFMPEG_FAILED',
        'Another ffmpeg job is already writing this file',
      )
    }
    this.claimed.add(claim)
    try {
      const started = this.now()
      const inputBytes = await this.checkFiles(paths)
      const { ffmpeg } = await this.locator.locate()
      const attempts = await spec.attempts(paths)

      this.log.debug('An ffmpeg job starts', {
        job,
        input: basename(paths.input),
        output: basename(paths.output),
        attempts: attempts.length,
      })
      let failure: KeyrecError | undefined
      for (const [index, attempt] of attempts.entries()) {
        const result = await this.attempt(spec, paths, ffmpeg.launch, attempt, inputBytes, signal)
        if (result.ok) {
          return await this.finalize(spec, paths, attempt, result, started)
        }
        failure = result.error
        const next = attempts[index + 1]
        if (!result.retry || next === undefined) break
        this.log.warn('ffmpeg could not use an encoder, trying the next one', {
          job,
          encoder: attempt.encoder,
          code: result.error.code,
          tail: result.error.details?.tail,
          next: next.encoder,
        })
      }
      throw failure ?? new KeyrecError('CAP_E_FFMPEG_FAILED', `ffmpeg ${job} had nothing to run`)
    } catch (error) {
      if (isFfmpegCancelled(error)) {
        this.log.info('An ffmpeg job was cancelled', { job })
      } else {
        this.log.error('An ffmpeg job failed', { job, err: error })
      }
      throw error
    } finally {
      this.claimed.delete(claim)
    }
  }

  /** The input must be a file and the output folder must be there. Returns the size of the input. */
  private async checkFiles(paths: JobPaths): Promise<number> {
    let size: number
    try {
      const info = await this.files.stat(paths.input)
      if (!info.isFile()) {
        throw new KeyrecError('STO_E_PATH_INVALID', 'The input of the ffmpeg job is not a file')
      }
      size = info.size
    } catch (error) {
      if (error instanceof KeyrecError) throw error
      throw new KeyrecError(
        'STO_E_FILE_MISSING',
        'The input of the ffmpeg job is missing or cannot be read',
        {
          cause: error,
        },
      )
    }
    try {
      const folder = await this.files.stat(dirname(paths.output))
      if (folder.isDirectory()) return size
    } catch {
      // Falls through to the error below.
    }
    throw new KeyrecError('STO_E_OUTPUT_NOT_WRITABLE', 'The folder of the ffmpeg output is missing')
  }

  /** Runs ffmpeg once and says how it went. Throws only for a cancel and for a program that is not there. */
  private async attempt(
    spec: JobSpec,
    paths: JobPaths,
    launch: FfmpegLaunch,
    attempt: Attempt,
    inputBytes: number,
    signal: AbortSignal,
  ): Promise<AttemptResult> {
    const { job } = spec
    const digest = new StderrDigest()
    // An object, because TypeScript does not see an assignment that a callback makes to a `let`.
    const seen: { last?: FfmpegProgress } = {}
    let listenerFailed = false
    const parser = new ProgressParser({
      durationMs: () => digest.inputDurationMs ?? spec.durationHintMs,
      inputBytes: spec.copies ? inputBytes : null,
    })
    const outcome = await runProcess({
      launch,
      args: attempt.args,
      spawnProcess: this.spawnProcess,
      signal,
      stallTimeoutMs: this.stallTimeoutMs,
      killGraceMs: this.killGraceMs,
      digest,
      onStdout: (text) => {
        for (const progress of parser.push(text)) {
          seen.last = progress
          if (spec.onProgress === undefined) continue
          try {
            spec.onProgress(progress)
          } catch (error) {
            if (!listenerFailed) this.log.warn('A progress listener threw', { job, err: error })
            listenerFailed = true
          }
        }
      },
    })

    if (outcome.cancelled) {
      await this.discard(paths.tmp)
      throw cancelledError(signal.reason)
    }
    if (outcome.spawnError !== undefined) {
      // A program that went missing since it was found: look again next time.
      this.reset()
      await this.discard(paths.tmp)
      throw this.notStarted(outcome.spawnError)
    }
    if (outcome.code === 0 && !outcome.stalled) {
      // ffmpeg exits with 0 for an input that has its header and its tracks and not one frame, and writes
      // a file that holds nothing. For a WAV that is a recording with no sound, which whisper takes as it
      // takes any other (`durationMs` is 0); for anything else the file that was asked for was not made,
      // and another encoder would not make it.
      if (!digest.outputEmpty || spec.job === 'wav16k') return { ok: true, digest, last: seen.last }
      await this.discard(paths.tmp)
      return { ok: false, error: this.noMedia(spec, paths, digest), retry: false }
    }

    await this.discard(paths.tmp)
    return {
      ok: false,
      error: this.failure(spec, paths, outcome, digest),
      retry: outcome.stalled || (!blamesInput(digest.tail) && !reportsFullDisk(digest.tail)),
    }
  }

  private noMedia(spec: JobSpec, paths: JobPaths, digest: StderrDigest): KeyrecError {
    return new KeyrecError(
      'CAP_E_FFMPEG_FAILED',
      `ffmpeg ${spec.job} wrote no media: the input holds nothing that can be read`,
      {
        details: {
          job: spec.job,
          tail: digest.tail.map((line) => scrubPaths(line, paths)).slice(-8),
        },
      },
    )
  }

  private failure(
    spec: JobSpec,
    paths: JobPaths,
    outcome: ProcessOutcome,
    digest: StderrDigest,
  ): KeyrecError {
    const code: ErrorCode = reportsFullDisk(digest.tail) ? 'CAP_E_DISK' : 'CAP_E_FFMPEG_FAILED'
    const tail = digest.tail.map((line) => scrubPaths(line, paths))
    const summary = summarizeFailure(tail)
    return new KeyrecError(
      code,
      `ffmpeg ${spec.job} ${describeEnd(outcome)}${summary === '' ? '' : `: ${summary}`}`,
      {
        details: {
          job: spec.job,
          exitCode: outcome.code,
          signal: outcome.signal,
          stalled: outcome.stalled,
          tail: tail.slice(-8),
        },
      },
    )
  }

  /** ffmpeg said 0: check what it wrote, make it durable and put it under its real name. */
  private async finalize(
    spec: JobSpec,
    paths: JobPaths,
    attempt: Attempt,
    result: Extract<AttemptResult, { ok: true }>,
    started: number,
  ): Promise<FfmpegJobResult> {
    const { job } = spec
    try {
      const wrote = await this.files.stat(paths.tmp).catch(() => undefined)
      if (wrote?.isFile() !== true || wrote.size === 0) {
        throw new KeyrecError('CAP_E_FFMPEG_FAILED', `ffmpeg ${job} finished but wrote nothing`, {
          details: { job, tail: result.digest.tail.slice(-8) },
        })
      }
      let durationMs = result.last === undefined ? null : result.last.outTimeMs
      if (job === 'wav16k') {
        const header = readWavHeader(await this.files.readHead(paths.tmp, 4096), wrote.size)
        if (!isWav16kMono(header) || header === undefined) {
          throw new KeyrecError(
            'CAP_E_FFMPEG_FAILED',
            'ffmpeg wav16k wrote a file that is not 16 kHz mono 16-bit PCM',
            { details: { job, ...(header ?? {}) } },
          )
        }
        durationMs = wav16kDurationMs(header.dataBytes)
      }
      await this.files.flush(paths.tmp).catch((error: unknown) => {
        // Durability is a bonus here, and some file systems refuse it: the rename is what matters.
        this.log.warn('The output of an ffmpeg job could not be flushed', { job, err: error })
      })
      await this.moveIntoPlace(paths.tmp, paths.output)

      const elapsedMs = this.now() - started
      this.log.info('An ffmpeg job finished', {
        job,
        elapsedMs,
        bytes: wrote.size,
        durationMs,
        encoder: attempt.encoder,
      })
      return {
        job,
        output: paths.output,
        bytes: wrote.size,
        durationMs,
        elapsedMs,
        ...(attempt.encoder === undefined ? {} : { encoder: attempt.encoder }),
        ...(job === 'recover' ? { truncated: result.digest.inputEndedPrematurely } : {}),
      }
    } catch (error) {
      await this.discard(paths.tmp)
      throw error
    }
  }

  /**
   * `rename`, which on Windows fails for a moment (EPERM, EACCES, EBUSY) while a virus scanner or an
   * indexer holds the file that was just written. It is retried a few times with growing waits, on every
   * platform: the same codes elsewhere mean a real problem, which then takes a second and a half longer
   * to be reported.
   */
  private async moveIntoPlace(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.files.rename(from, to)
        return
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        const delay = RENAME_RETRY_DELAYS_MS[attempt]
        if (delay === undefined || code === undefined || !RENAME_RETRY_CODES.has(code)) {
          throw new KeyrecError('STO_E_FINALIZE', undefined, { cause: error })
        }
        await this.files.sleep(delay)
      }
    }
  }

  private async discard(path: string): Promise<void> {
    try {
      await this.files.remove(path)
    } catch (error) {
      this.log.warn('A temporary ffmpeg output could not be removed', { err: error })
    }
  }
}

/** The paths of a job replaced by names, so that an error message holds no folder of the person's. */
function scrubPaths(line: string, paths: JobPaths): string {
  let scrubbed = line
  for (const [path, label] of [
    [paths.tmp, basename(paths.tmp)],
    [paths.output, basename(paths.output)],
    [paths.input, basename(paths.input)],
  ] as const) {
    for (const variant of new Set([path, path.replaceAll('\\', '/')])) {
      scrubbed = scrubbed.replaceAll(variant, label)
    }
  }
  return scrubbed
}

// ---------------------------------------------------------------------------------------------
// The one the app uses
// ---------------------------------------------------------------------------------------------

export function createFfmpegService(deps: FfmpegServiceDeps = {}): FfmpegService {
  return new FfmpegService(deps)
}

let active: FfmpegService | undefined

/**
 * The service of the app. It is made the first time it is asked for, with the locator of locate.ts, so
 * the stubs of the test seam reach it too. `src/main/modules/ffmpeg.ts` shuts it down when the app quits.
 */
export function getFfmpegService(): FfmpegService {
  active ??= createFfmpegService()
  return active
}

/** Test seam: use `service` (or, with `undefined`, make a new one the next time). */
export function setFfmpegService(service: FfmpegService | undefined): void {
  active = service
}

/** Stops the jobs of the app's service and forgets it. */
export async function disposeFfmpegService(): Promise<void> {
  const service = active
  active = undefined
  await service?.dispose()
}
