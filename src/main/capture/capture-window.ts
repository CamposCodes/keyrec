import { KeyrecError, type ErrorCode } from '../../shared/errors'
import { IpcError } from '../../shared/ipc/core'
import type {
  AudioSource,
  CaptureRequest,
  Chunk,
  Command,
  Levels,
  Notification,
  PreparedCapture,
  RecorderTrack,
  Reply,
  SourceTrack,
} from '../../shared/ipc/recorder'
import { createLogger, type Logger } from '../log'
import { captureFaults } from './test-faults'

// The main-process end of the capture window (CAP-06): the controller that the recording machine
// (CAP-09) uses to record. The window itself is a hidden page (src/capture-renderer) that holds the
// streams, the WebAudio mixer and the two MediaRecorders, so that hiding or closing the pop-up never
// stops a recording (docs/plan/02 section 2). This file sends it commands and receives what it
// reports; the wire format and its rules are in src/shared/ipc/recorder.ts, and the Electron window
// is made by ./capture-window-host.ts (this file touches no Electron API, so a test runs it as it is).
//
// Use (CAP-09 owns the order of these steps, the ChunkWriter, and the plan of the display-media
// handler: src/main/capture/display-media.ts, CAP-05, answers the page's `getDisplayMedia` from a plan
// that is armed beforehand and can be bound to this window's id):
//
//   const capture = getCaptureWindow()
//   const off = capture.onTrackEnded((track) => ...)            // before anything is opened
//   await capture.warmUp()                                      // the window exists: its id is known
//   const lease = armDisplayMedia({ source, systemAudio: true, webContentsId: capture.webContentsId })
//   const prepared = await capture.prepare({ video: {}, mic: {}, systemAudio: {} })
//   const writer = await ChunkWriter.open({ dir, sources, tracks: prepared.tracks })
//   // ... the countdown, with the streams already open ...
//   const { startedAt } = await capture.start(writer)           // chunks flow into writer.write
//   const at = await capture.pause()                            // and resume()
//   const { stoppedAt, complete } = await capture.stop()        // after this, the writer can close
//
// The steps
//   prepare   opens the screen, the microphone and the system audio, builds the mixer and the meters
//             and negotiates the codecs, and records nothing. It is the part that runs before the
//             countdown ("streams are acquired first"), and by itself it is a mic test: the meters
//             report from here on. It can wait for a long time, behind a picker, and `cancel()` ends
//             that wait.
//   start     starts the recorders. `sink` gets every chunk, from then until `stop` returns.
//   stop      flushes the recorders, waits for the last chunk (5 s at most, in the page) and releases
//             everything. Every chunk has reached the sink when it returns.
//   cancel    releases everything without recording: the countdown was cancelled, or a prepare failed
//             half way. It works in any state and never rejects.
//
// What happens by itself, and what the caller sees
//   - `onTrackEnded(track)` the screen or window went away (the person stopped sharing from the OS),
//     or a device was unplugged. For `video` the caller stops the recording and keeps what it has;
//     for `mic` and `system` it warns and goes on (docs/plan/02 section 4).
//   - `onFailure(failure)`  the page reported a failure while recording (an encoder error), or the
//     window itself is gone (a crash). After a crash every waiting command rejects with
//     `CAP_E_STREAM`, the state is `idle`, and the sink is let go: the caller closes the writer.
//   - `onLevels(levels)`    what the meters read, at most 20 times a second.
//
// The sink gets each chunk inside the IPC handler, before any `await`, because the ChunkWriter keeps
// the order of the calls to `write` and an `await` in front of one can reorder two messages
// (docs/plan/CHANGE-REQUESTS.md, "From CAP-03"). It is not given a copy: the chunk is the buffer
// that arrived, and nothing here modifies it afterwards.
//
// One recording at a time. The window is opened by the first command and stays for a minute after
// the last one, so that a second recording starts without opening a page (`warmUp()` opens it ahead
// of time, for a hotkey that must not wait).

/** The page has this long to load and say it is ready. A page that never does is broken, not slow. */
export const READY_TIMEOUT_MS = 15_000

/** What a command that does no waiting of its own may take. */
export const COMMAND_TIMEOUT_MS = 10_000

/**
 * How long `stop` waits for the page. The page gives its recorders 5 s to finish (docs/plan/02
 * section 4) and then sends the chunks it has, so this is twice that: it only fires for a page that
 * has stopped answering.
 */
export const STOP_TIMEOUT_MS = 10_000

/** How long the window stays open after a recording or a prepare, for the next one. */
export const IDLE_CLOSE_MS = 60_000

export type CaptureState = 'idle' | 'preparing' | 'prepared' | 'recording' | 'paused' | 'stopping'

/**
 * What to record. A source that is `null` is not recorded, and a field that is left out has the
 * default the recording machine would pick.
 *
 *  - `video`        the screen or window that the display-media handler hands over (CAP-05), at
 *                   `frameRate` (30). `null` is an audio-only recording.
 *  - `mic`          the microphone. `deviceId` is a preference (the default device takes over if
 *                   it is gone), `echoCancellation` is off, `gain` is 1.
 *  - `systemAudio`  what the computer plays, which comes with the screen. It may turn out to be
 *                   unavailable (`PreparedCapture.systemAudio`).
 */
export interface CaptureSpec {
  readonly video: Partial<NonNullable<CaptureRequest['video']>> | null
  readonly mic: {
    readonly deviceId?: string
    readonly echoCancellation?: boolean
    readonly gain?: number
  } | null
  readonly systemAudio: { readonly gain?: number } | null
}

export const DEFAULT_FRAME_RATE = 30

/** The wire form of a spec: every default filled in. */
export function toCaptureRequest(spec: CaptureSpec): CaptureRequest {
  return {
    video:
      spec.video === null
        ? null
        : { ...spec.video, frameRate: spec.video.frameRate ?? DEFAULT_FRAME_RATE },
    mic:
      spec.mic === null
        ? null
        : {
            ...(spec.mic.deviceId === undefined ? {} : { deviceId: spec.mic.deviceId }),
            echoCancellation: spec.mic.echoCancellation ?? false,
            gain: spec.mic.gain ?? 1,
          },
    systemAudio: spec.systemAudio === null ? null : { gain: spec.systemAudio.gain ?? 1 },
  }
}

/** Where chunks go. The ChunkWriter (CAP-03) is one: `ChunkWriter.write` fits this. */
export interface ChunkSink {
  write(track: RecorderTrack, chunk: Uint8Array): unknown
}

export interface StartedCapture {
  /** Wall clock (ms since the epoch) when the recorders started: `startedAt` of the manifest. */
  readonly startedAt: number
}

export interface StoppedCapture {
  /** Wall clock when the last chunk had been sent. */
  readonly stoppedAt: number
  /**
   * False when a recorder did not finish in time or a chunk could not be sent: the recording ends
   * where its data ends, and is flagged as partial.
   */
  readonly complete: boolean
}

export interface CaptureFailure {
  readonly code?: ErrorCode
  /** For the log. It holds no device name and no window title. */
  readonly message: string
}

/**
 * Whether an error of `prepare` is a screen request that was refused: main's display-media handler
 * said no (no plan armed, another window, an expired plan), or the person cancelled the picker of a
 * Wayland portal. Both reach the page as an `AbortError`, and neither is a permission problem. The
 * recording machine goes back to idle without a word when the portal was cancelled, and otherwise
 * says that the screen could not be opened.
 */
export function isScreenRefusal(error: unknown): boolean {
  return error instanceof KeyrecError && error.details?.['refused'] === true
}

/** A command that was waiting when `cancel()` was called (a `prepare` behind a picker, say). */
export class CaptureCancelledError extends Error {
  override readonly name = 'CaptureCancelledError'

  constructor(message = 'The capture was cancelled') {
    super(message)
  }
}

/** The page did not answer a command in time. For `stop`, the chunks that did arrive are in the sink. */
export class CaptureTimeoutError extends Error {
  override readonly name = 'CaptureTimeoutError'
  readonly command: string

  constructor(command: string, timeoutMs: number) {
    super(`The capture window did not answer ${command} within ${timeoutMs} ms`)
    this.command = command
  }
}

// ---------------------------------------------------------------------------------------------
// The window, as this class needs it
// ---------------------------------------------------------------------------------------------

/** One hidden capture window. ./capture-window-host.ts makes the real one. */
export interface CaptureHostWindow {
  /** `WebContents.id`: the caller of every `recorder.*` channel is checked against it. */
  readonly id: number
  /** Settles when the page has loaded. Rejects when it could not. */
  readonly loaded: Promise<void>
  /** Sends a command. False when it could not be delivered. */
  send(command: Command): boolean
  /** `listener` is called, once, when the window or its process is gone. `reason` is for the log. */
  onGone(listener: (reason: string) => void): void
  /** Closes the window. It is not "gone" afterwards: the owner asked for it. */
  close(): void
}

export interface CaptureHost {
  /** Creates the hidden window and starts loading its page. */
  open(): CaptureHostWindow
}

export interface CaptureWindowOptions {
  readonly host: CaptureHost
  /** Default: `createLogger('capture.window')`. */
  readonly log?: Logger
  /** Default `READY_TIMEOUT_MS`. */
  readonly readyTimeoutMs?: number
  /** Default `COMMAND_TIMEOUT_MS`. */
  readonly commandTimeoutMs?: number
  /** Default `STOP_TIMEOUT_MS`. */
  readonly stopTimeoutMs?: number
  /** Default `IDLE_CLOSE_MS`. 0 closes the window as soon as it is not needed. */
  readonly idleCloseMs?: number
}

/** A command without its `id`, which the controller gives. */
type CommandBody = Command extends infer C ? (C extends unknown ? Omit<C, 'id'> : never) : never

type ReplyOf<Type extends Command['type']> = Extract<Reply, { type: Type }>

interface Pending {
  readonly type: Command['type']
  readonly resolve: (reply: Reply) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout> | undefined
}

interface ReadyWaiter {
  readonly resolve: () => void
  readonly reject: (error: Error) => void
}

function ignore(): void {
  // Deliberately empty: the failure was reported another way.
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  )
}

// ---------------------------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------------------------

export class CaptureWindow {
  private readonly host: CaptureHost
  private readonly log: Logger
  private readonly readyTimeoutMs: number
  private readonly commandTimeoutMs: number
  private readonly stopTimeoutMs: number
  private readonly idleCloseMs: number

  private readonly levelListeners = new Set<(levels: Levels) => void>()
  private readonly endedListeners = new Set<(track: SourceTrack) => void>()
  private readonly failureListeners = new Set<(failure: CaptureFailure) => void>()
  private readonly pending = new Map<string, Pending>()

  private window: CaptureHostWindow | undefined
  private opening: Promise<CaptureHostWindow> | undefined
  private readyWaiter: ReadyWaiter | undefined
  private ready = false
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private state: CaptureState = 'idle'
  /** Changes whenever a capture is cancelled or lost: what a command that waited compares with. */
  private generation = 0
  private sink: ChunkSink | undefined
  private commandCount = 0
  private chunksDropped = 0
  private disposed = false

  constructor(options: CaptureWindowOptions) {
    this.host = options.host
    this.log = options.log ?? createLogger('capture.window')
    this.readyTimeoutMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS
    this.commandTimeoutMs = options.commandTimeoutMs ?? COMMAND_TIMEOUT_MS
    this.stopTimeoutMs = options.stopTimeoutMs ?? STOP_TIMEOUT_MS
    this.idleCloseMs = options.idleCloseMs ?? IDLE_CLOSE_MS
  }

  // -------------------------------------------------------------------------------------------
  // What the caller sees
  // -------------------------------------------------------------------------------------------

  /** Where a recording is: `idle` until `prepare`, and `idle` again after `stop`, `cancel` or a crash. */
  get captureState(): CaptureState {
    return this.state
  }

  /** Whether the hidden window exists (it may be open and idle). */
  get isOpen(): boolean {
    return this.window !== undefined
  }

  /**
   * `WebContents.id` of the hidden window, or `undefined` while there is none (before the first
   * `warmUp` or `prepare`, after the window closed). The display-media handler (CAP-05) can be
   * bound to it with `armDisplayMedia({ webContentsId })`, so that only this window may take the
   * screen stream. It changes when the window is made again, so read it after `warmUp()`, right
   * before the plan is armed.
   */
  get webContentsId(): number | undefined {
    return this.window?.id
  }

  /** Calls `listener` with what the meters read. Returns the function that unsubscribes. */
  onLevels(listener: (levels: Levels) => void): () => void {
    this.levelListeners.add(listener)
    return () => {
      this.levelListeners.delete(listener)
    }
  }

  /** Calls `listener` when a source ends by itself. Returns the function that unsubscribes. */
  onTrackEnded(listener: (track: SourceTrack) => void): () => void {
    this.endedListeners.add(listener)
    return () => {
      this.endedListeners.delete(listener)
    }
  }

  /** Calls `listener` when a recording fails, or the window is gone. Returns the function that unsubscribes. */
  onFailure(listener: (failure: CaptureFailure) => void): () => void {
    this.failureListeners.add(listener)
    return () => {
      this.failureListeners.delete(listener)
    }
  }

  /**
   * Opens the window ahead of time, so that the first `prepare` does not wait for a page to load.
   * It does not start anything. Rejects with `CAP_E_STREAM` if the page cannot be loaded.
   */
  async warmUp(): Promise<void> {
    this.assertLive()
    await this.ensureWindow()
    if (this.current === 'idle') this.scheduleIdleClose()
  }

  /**
   * Opens what the spec asks for, and says what it got. Rejects with a `KeyrecError` whose code
   * says why: `CAP_E_PERMISSION_SCREEN` or `CAP_E_PERMISSION_MIC` (the permission policy or the OS
   * said no), `CAP_E_STREAM` (a device is missing or busy, or the window crashed), `CAP_E_ENCODER`
   * (no codec). A `CAP_E_STREAM` for which `isScreenRefusal(error)` is true is a screen request
   * that main's display-media handler refused or a Wayland portal that the person cancelled: it is
   * not a permission problem, and not a stream that failed. Rejects with `CaptureCancelledError` when
   * `cancel()` was called meanwhile. Nothing stays open after a rejection.
   */
  async prepare(spec: CaptureSpec): Promise<PreparedCapture> {
    this.assertLive()
    if (this.state !== 'idle') {
      throw new Error(`prepare() needs an idle capture window, and it is ${this.state}`)
    }
    this.state = 'preparing'
    const generation = this.generation
    try {
      const window = await this.ensureWindow()
      // `cancel()` may have run while the window was loading.
      if (this.generation !== generation) throw new CaptureCancelledError()
      const reply = await this.request(window, { type: 'prepare', request: toCaptureRequest(spec) })
      if (this.generation !== generation) {
        // Cancelled while the page waited for a picker, and it answered all the same.
        throw new CaptureCancelledError()
      }
      this.state = 'prepared'
      this.log.info('The capture is prepared', {
        video: reply.prepared.video !== null,
        mic: reply.prepared.mic,
        systemAudio: reply.prepared.systemAudio,
        tracks: Object.keys(reply.prepared.tracks),
      })
      return reply.prepared
    } catch (error) {
      if (this.generation === generation) this.becomeIdle()
      throw error
    }
  }

  /**
   * Starts the recorders. Every chunk goes to `sink` until `stop` returns. The sink is in place
   * before the command is sent: the first chunk can arrive within a second.
   */
  async start(sink: ChunkSink): Promise<StartedCapture> {
    this.assertLive()
    if (this.state !== 'prepared') {
      throw new Error(`start() needs a prepared capture, and it is ${this.state}`)
    }
    const window = this.requireWindow()
    const generation = this.generation
    this.sink = sink
    try {
      const reply = await this.request(window, { type: 'start' })
      if (this.generation !== generation) throw new CaptureCancelledError()
      this.state = 'recording'
      this.log.info('The capture started')
      this.armTrackEndedFault(generation)
      return { startedAt: reply.at }
    } catch (error) {
      // The page releases everything when its recorders cannot start.
      if (this.generation === generation) this.becomeIdle()
      throw error
    }
  }

  /** Pauses both recorders. Resolves with the wall clock of the pause. */
  async pause(): Promise<number> {
    this.assertLive()
    if (this.state !== 'recording') {
      throw new Error(`pause() needs a recording, and it is ${this.state}`)
    }
    const reply = await this.request(this.requireWindow(), { type: 'pause' })
    if (this.current === 'recording') this.state = 'paused'
    return reply.at
  }

  /** Resumes both recorders. Resolves with the wall clock of the resume. */
  async resume(): Promise<number> {
    this.assertLive()
    if (this.state !== 'paused') {
      throw new Error(`resume() needs a paused capture, and it is ${this.state}`)
    }
    const reply = await this.request(this.requireWindow(), { type: 'resume' })
    if (this.current === 'paused') this.state = 'recording'
    return reply.at
  }

  /**
   * Flushes the recorders and releases everything. When it resolves every chunk has been given to
   * the sink, so the writer can be closed. It rejects only when the page does not answer at all
   * (a crash, or 10 s of silence): the chunks that did arrive are in the sink.
   */
  async stop(): Promise<StoppedCapture> {
    this.assertLive()
    if (this.state !== 'recording' && this.state !== 'paused') {
      throw new Error(`stop() needs a recording, and it is ${this.state}`)
    }
    const window = this.requireWindow()
    const generation = this.generation
    this.state = 'stopping'
    try {
      const reply = captureFaults()?.stopTimeout()
        ? await this.unansweredStop()
        : await this.request(window, { type: 'stop' })
      this.log.info('The capture stopped', { complete: reply.complete })
      return { stoppedAt: reply.at, complete: reply.complete }
    } catch (error) {
      if (!(error instanceof CaptureCancelledError)) {
        // A page that does not answer may still hold streams: tell it to let go, and do not wait.
        this.log.error('The capture window did not finish the recording', { err: error })
        this.sendWithoutReply(window, { type: 'cancel' })
      }
      throw error
    } finally {
      if (this.generation === generation) this.becomeIdle()
    }
  }

  /**
   * Releases whatever is open, without recording. Safe in every state and from anywhere: a
   * `prepare` that is waiting rejects with `CaptureCancelledError`. Never rejects.
   */
  async cancel(): Promise<void> {
    if (this.disposed) return
    this.generation += 1
    const window = this.window
    this.becomeIdle()
    // Whatever waits for the page (a prepare behind a picker, a stop) will not get its answer.
    this.rejectPending(new CaptureCancelledError())
    if (window === undefined || !this.ready) return
    try {
      await this.request(window, { type: 'cancel' })
    } catch (error) {
      this.log.warn('The capture window did not confirm the cancel', { err: error })
    }
  }

  /** Changes the level of a source while it is open. Resolves when the page has applied it. */
  async setGain(source: AudioSource, gain: number): Promise<void> {
    this.assertLive()
    if (this.state === 'idle') throw new Error('setGain() needs a prepared capture')
    await this.request(this.requireWindow(), { type: 'setGain', source, gain })
  }

  /** Closes the window and lets go of everything. The controller cannot be used afterwards. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.generation += 1
    this.clearIdleTimer()
    this.state = 'idle'
    this.sink = undefined
    const gone = new KeyrecError('CAP_E_STREAM', 'The capture window was closed')
    this.readyWaiter?.reject(gone)
    this.readyWaiter = undefined
    this.rejectPending(gone)
    const window = this.window
    this.window = undefined
    this.opening = undefined
    this.ready = false
    window?.close()
    this.levelListeners.clear()
    this.endedListeners.clear()
    this.failureListeners.clear()
  }

  // -------------------------------------------------------------------------------------------
  // What the IPC handlers call (src/main/ipc/handlers/recorder.ts)
  // -------------------------------------------------------------------------------------------

  /** Whether the call comes from the capture window. The handlers refuse every other sender. */
  isCaptureSender(senderId: number): boolean {
    return this.window !== undefined && this.window.id === senderId
  }

  /**
   * Hands a chunk to the sink. It runs inside the IPC handler and must stay synchronous: see the
   * header. A chunk that arrives with no recording under way is dropped and counted, and the first
   * one is logged.
   */
  receiveChunk(senderId: number, chunk: Chunk): void {
    this.assertSender(senderId)
    const state = this.state
    const sink = this.sink
    if (
      sink === undefined ||
      (state !== 'recording' && state !== 'paused' && state !== 'stopping')
    ) {
      this.chunksDropped += 1
      if (this.chunksDropped === 1) {
        this.log.warn('A chunk arrived with no recording under way and was dropped', { state })
      }
      return
    }
    const result = sink.write(chunk.track, chunk.bytes)
    // A writer that rejects reports the failure itself (`onError`); the promise it returns must not
    // turn into an unhandled rejection.
    if (isPromiseLike(result)) result.then(undefined, ignore)
  }

  receiveLevels(senderId: number, levels: Levels): void {
    this.assertSender(senderId)
    this.notifyListeners(this.levelListeners, levels, 'levels')
  }

  receiveNotification(senderId: number, notification: Notification): void {
    this.assertSender(senderId)
    switch (notification.type) {
      case 'ready': {
        this.ready = true
        this.readyWaiter?.resolve()
        this.readyWaiter = undefined
        return
      }
      case 'trackEnded': {
        this.log.warn('A source ended by itself', { track: notification.track })
        this.notifyListeners(this.endedListeners, notification.track, 'track ended')
        return
      }
      case 'failed': {
        const failure: CaptureFailure =
          notification.code === undefined
            ? { message: notification.message }
            : { code: notification.code, message: notification.message }
        this.log.error('The capture window reported a failure', {
          ...(failure.code === undefined ? {} : { code: failure.code }),
          reason: failure.message,
        })
        this.notifyListeners(this.failureListeners, failure, 'failure')
        return
      }
    }
  }

  receiveReply(senderId: number, reply: Reply): void {
    this.assertSender(senderId)
    const pending = this.pending.get(reply.id)
    if (pending === undefined) {
      // The command timed out or was cancelled, and the page answered later.
      this.log.debug('A reply arrived for a command that is no longer waiting', {
        type: reply.type,
      })
      return
    }
    this.pending.delete(reply.id)
    clearTimeout(pending.timer)
    if (reply.type === 'error') {
      const { code, message, refused } = reply.error
      if (refused === true) {
        pending.reject(new KeyrecError(code ?? 'CAP_E_STREAM', message, { details: { refused } }))
      } else {
        pending.reject(code === undefined ? new Error(message) : new KeyrecError(code, message))
      }
    } else if (reply.type !== pending.type) {
      pending.reject(
        new Error(`The capture window answered a ${pending.type} command with a ${reply.type}`),
      )
    } else {
      pending.resolve(reply)
    }
  }

  // -------------------------------------------------------------------------------------------
  // Inside
  // -------------------------------------------------------------------------------------------

  /** The state, read afresh: the compiler narrows `this.state` across an `await`, wrongly. */
  private get current(): CaptureState {
    return this.state
  }

  private assertLive(): void {
    if (this.disposed) throw new Error('The capture window has been disposed')
  }

  private assertSender(senderId: number): void {
    if (!this.isCaptureSender(senderId)) {
      throw new IpcError('IPC_E_SENDER', 'only the capture window may call the recorder channels')
    }
  }

  private requireWindow(): CaptureHostWindow {
    if (this.window === undefined || !this.ready) {
      throw new KeyrecError('CAP_E_STREAM', 'The capture window is not open')
    }
    return this.window
  }

  private notifyListeners<T>(
    listeners: ReadonlySet<(value: T) => void>,
    value: T,
    what: string,
  ): void {
    for (const listener of [...listeners]) {
      try {
        listener(value)
      } catch (error) {
        this.log.warn('A listener threw', { err: error, event: what })
      }
    }
  }

  private timeoutFor(type: Command['type']): number | undefined {
    // A prepare may wait for the person at a picker: only `cancel` ends it.
    if (type === 'prepare') return undefined
    return type === 'stop' ? this.stopTimeoutMs : this.commandTimeoutMs
  }

  /** Sends a command and waits for its reply (for ever, in the case of a prepare). */
  private request<Body extends CommandBody>(
    window: CaptureHostWindow,
    body: Body,
  ): Promise<ReplyOf<Body['type']>> {
    this.commandCount += 1
    const id = `c${this.commandCount}`
    const command = { ...body, id }
    const timeoutMs = this.timeoutFor(body.type)
    return new Promise<ReplyOf<Body['type']>>((resolve, reject) => {
      const timer =
        timeoutMs === undefined
          ? undefined
          : setTimeout(() => {
              this.pending.delete(id)
              reject(new CaptureTimeoutError(body.type, timeoutMs))
            }, timeoutMs)
      this.pending.set(id, {
        type: body.type,
        // `receiveReply` has checked the type of the reply against the one of the command.
        resolve: (reply) => {
          resolve(reply as ReplyOf<Body['type']>)
        },
        reject,
        timer,
      })
      let delivered = false
      try {
        delivered = window.send(command)
      } catch (error) {
        this.log.warn('A command could not be sent', { err: error, type: body.type })
      }
      if (!delivered) {
        this.pending.delete(id)
        clearTimeout(timer)
        reject(new KeyrecError('CAP_E_STREAM', 'The capture window could not be reached'))
      }
    })
  }

  /** Sends a command whose answer nobody waits for. */
  private sendWithoutReply(window: CaptureHostWindow, body: CommandBody): void {
    this.commandCount += 1
    try {
      window.send({ ...body, id: `c${this.commandCount}` })
    } catch {
      // The window may be gone. Whatever it holds goes with it.
    }
  }

  private rejectPending(error: Error): void {
    for (const [id, pending] of [...this.pending]) {
      this.pending.delete(id)
      clearTimeout(pending.timer)
      pending.reject(error)
    }
  }

  /** The recording is over, one way or another: nothing is open and the sink is let go. */
  /**
   * The `stopTimeout` fault of a test run (./test-faults.ts): `stop` is never sent, so the page never
   * answers it, and the stop fails after the same timeout as a page that hangs.
   */
  private unansweredStop(): Promise<ReplyOf<'stop'>> {
    this.log.warn('Test fault stopTimeout: the stop is not sent to the capture window')
    const timeoutMs = this.stopTimeoutMs
    return new Promise((_resolve, reject) => {
      setTimeout(() => {
        reject(new CaptureTimeoutError('stop', timeoutMs))
      }, timeoutMs)
    })
  }

  /**
   * The `trackEnded@<ms>` and `micEnded@<ms>` faults of a test run (./test-faults.ts): that long into
   * the recording the screen (or microphone) track ends, which main hears as the page's `trackEnded`
   * notification.
   */
  private armTrackEndedFault(generation: number): void {
    const faults = captureFaults()
    this.armEndedTrack(generation, 'video', faults?.trackEndedAfterMs())
    this.armEndedTrack(generation, 'mic', faults?.micEndedAfterMs?.())
  }

  private armEndedTrack(generation: number, track: SourceTrack, afterMs: number | undefined): void {
    if (afterMs === undefined) return
    setTimeout(() => {
      if (
        this.generation !== generation ||
        (this.current !== 'recording' && this.current !== 'paused')
      ) {
        return
      }
      this.log.warn('Test fault: a track ends', { track, afterMs })
      this.notifyListeners(this.endedListeners, track, 'track ended')
    }, afterMs)
  }

  private becomeIdle(): void {
    this.state = 'idle'
    this.sink = undefined
    this.chunksDropped = 0
    this.scheduleIdleClose()
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer)
    this.idleTimer = undefined
  }

  private scheduleIdleClose(): void {
    this.clearIdleTimer()
    if (this.window === undefined || this.disposed) return
    const timer = setTimeout(() => {
      this.idleTimer = undefined
      if (this.state === 'idle') this.closeWindow()
    }, this.idleCloseMs)
    // A closing app must not wait for a window that nobody needs.
    timer.unref()
    this.idleTimer = timer
  }

  /** Closes the window because it is not needed, which is not a failure. */
  private closeWindow(): void {
    const window = this.window
    this.window = undefined
    this.opening = undefined
    this.ready = false
    window?.close()
  }

  private ensureWindow(): Promise<CaptureHostWindow> {
    this.clearIdleTimer()
    if (this.opening !== undefined) return this.opening
    if (this.window !== undefined && this.ready) return Promise.resolve(this.window)
    return this.openWindow()
  }

  private openWindow(): Promise<CaptureHostWindow> {
    const window = this.host.open()
    this.window = window
    this.ready = false
    window.onGone((reason) => {
      this.handleGone(window, reason)
    })

    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new KeyrecError('CAP_E_STREAM', 'The capture window did not become ready in time'))
      }, this.readyTimeoutMs)
      this.readyWaiter = {
        resolve: () => {
          clearTimeout(timer)
          resolve()
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        },
      }
      // A page that fails to load will never say it is ready: do not wait for the timeout.
      window.loaded.catch((cause: unknown) => {
        this.readyWaiter?.reject(
          new KeyrecError('CAP_E_STREAM', 'The capture window could not load its page', { cause }),
        )
      })
    })

    const opening = ready.then(
      () => window,
      (error: unknown) => {
        // The page is no use: drop it, so that the next attempt starts from a new one.
        if (this.window === window) this.closeWindow()
        throw error
      },
    )
    this.opening = opening
    const forget = (): void => {
      if (this.opening === opening) this.opening = undefined
    }
    opening.then(forget, forget)
    return opening
  }

  /** The window went away on its own (a crash, or something closed it). */
  private handleGone(window: CaptureHostWindow, reason: string): void {
    if (this.window !== window) return
    this.window = undefined
    this.opening = undefined
    this.ready = false
    this.generation += 1
    this.clearIdleTimer()
    const wasActive = this.state !== 'idle'
    const error = new KeyrecError('CAP_E_STREAM', 'The capture window stopped unexpectedly')
    this.readyWaiter?.reject(error)
    this.readyWaiter = undefined
    this.rejectPending(error)
    this.state = 'idle'
    this.sink = undefined
    this.log.error('The capture window is gone', { reason, wasActive, code: error.code })
    if (wasActive) {
      this.notifyListeners(
        this.failureListeners,
        { code: error.code, message: error.message },
        'failure',
      )
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The one controller of the app
// ---------------------------------------------------------------------------------------------

let host: CaptureHost | undefined
let instance: CaptureWindow | undefined

/**
 * Tells the app how to open the capture window. src/main/modules/capture-window.ts does it when the
 * app is ready, with the Electron window of ./capture-window-host.ts. A test passes a fake, or
 * `undefined` to forget it. Any controller that exists is disposed of.
 */
export function setCaptureHost(next: CaptureHost | undefined): void {
  instance?.dispose()
  instance = undefined
  host = next
}

/** Replaces the controller (a test passes one with a fake host). `undefined` forgets it. */
export function setCaptureWindow(next: CaptureWindow | undefined): void {
  if (instance !== next) instance?.dispose()
  instance = next
}

/** The controller of the app. It opens no window until something asks it to. */
export function getCaptureWindow(): CaptureWindow {
  if (instance !== undefined) return instance
  if (host === undefined) {
    throw new Error(
      'The capture window has no host yet: src/main/modules/capture-window.ts sets it when the app is ready',
    )
  }
  instance = new CaptureWindow({ host })
  return instance
}

/** Closes the window and forgets the controller. Safe to call twice. */
export function disposeCaptureWindow(): void {
  instance?.dispose()
  instance = undefined
}
