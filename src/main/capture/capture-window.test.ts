import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeyrecError } from '../../shared/errors'
import { IpcError } from '../../shared/ipc/core'
import type { Command, PreparedCapture, Reply } from '../../shared/ipc/recorder'
import { createMemoryLogger } from '../log'
import {
  CaptureCancelledError,
  CaptureTimeoutError,
  CaptureWindow,
  COMMAND_TIMEOUT_MS,
  DEFAULT_FRAME_RATE,
  disposeCaptureWindow,
  getCaptureWindow,
  IDLE_CLOSE_MS,
  isScreenRefusal,
  READY_TIMEOUT_MS,
  setCaptureHost,
  setCaptureWindow,
  STOP_TIMEOUT_MS,
  toCaptureRequest,
  type CaptureFailure,
  type CaptureHost,
  type CaptureHostWindow,
  type CaptureSpec,
  type ChunkSink,
} from './capture-window'
import { setCaptureFaults, type CaptureFaults } from './test-faults'

// The controller of the capture window (CAP-06), against a fake window: what it sends, what it does
// with the answers, the order it keeps, and what it does when the page is slow, silent or gone.

const SPEC: CaptureSpec = { video: {}, mic: {}, systemAudio: {} }

const PREPARED: PreparedCapture = {
  video: { width: 1920, height: 1080, frameRate: 30 },
  mic: true,
  systemAudio: 'active',
  tracks: {
    video: { mimeType: 'video/webm;codecs=vp9,opus' },
    audio: { mimeType: 'audio/webm;codecs=opus' },
  },
}

type Responder = (command: Command) => Reply | undefined

function defaultResponse(command: Command): Reply | undefined {
  switch (command.type) {
    case 'prepare':
      return { type: 'prepare', id: command.id, prepared: PREPARED }
    case 'start':
      return { type: 'start', id: command.id, at: 1_764_000_000_000 }
    case 'pause':
      return { type: 'pause', id: command.id, at: 1_764_000_001_000 }
    case 'resume':
      return { type: 'resume', id: command.id, at: 1_764_000_002_000 }
    case 'stop':
      return { type: 'stop', id: command.id, at: 1_764_000_003_000, complete: true }
    case 'cancel':
      return { type: 'cancel', id: command.id }
    case 'setGain':
      return { type: 'setGain', id: command.id }
  }
}

class FakeWindow implements CaptureHostWindow {
  readonly id: number
  readonly sent: Command[] = []
  readonly loaded: Promise<void>
  closed = false
  /** The window is gone (it crashed or was closed): it answers nothing any more. */
  gone = false
  sendResult = true
  sendThrows = false
  respond: Responder = defaultResponse
  private readonly goneListeners: ((reason: string) => void)[] = []
  private readonly controller: () => CaptureWindow
  private rejectLoaded: (error: Error) => void = () => undefined

  constructor(id: number, controller: () => CaptureWindow) {
    this.id = id
    this.controller = controller
    // It settles only when a test makes the page fail to load. The controller does not wait for it:
    // the page says "ready" itself, see `host.autoReady`.
    this.loaded = new Promise<void>((_resolve, reject) => {
      this.rejectLoaded = reject
    })
    this.loaded.catch(() => undefined)
  }

  send(command: Command): boolean {
    if (this.sendThrows) throw new Error('the webContents is destroyed')
    this.sent.push(command)
    if (!this.sendResult) return false
    const reply = this.respond(command)
    if (reply !== undefined) {
      queueMicrotask(() => {
        if (!this.gone) this.controller().receiveReply(this.id, reply)
      })
    }
    return true
  }

  onGone(listener: (reason: string) => void): void {
    this.goneListeners.push(listener)
  }

  close(): void {
    this.closed = true
    this.gone = true
  }

  failToLoad(error: Error): void {
    this.rejectLoaded(error)
  }

  crash(reason = 'crashed'): void {
    this.gone = true
    for (const listener of this.goneListeners) listener(reason)
  }

  get types(): string[] {
    return this.sent.map((command) => command.type)
  }
}

/** The host of a test: it makes fake windows, and what a test sets on it is done to each one. */
interface FakeHost extends CaptureHost {
  /** The page says "ready" by itself when the window opens. */
  autoReady: boolean
  /** Called with every window that is opened, before the controller sees it. */
  setUp?: (window: FakeWindow) => void
}

interface Rig {
  readonly controller: CaptureWindow
  readonly windows: FakeWindow[]
  readonly host: FakeHost
  readonly logs: ReturnType<typeof createMemoryLogger>
  /** The window that is open now. */
  readonly window: () => FakeWindow
}

function rig(
  options: {
    readyTimeoutMs?: number
    commandTimeoutMs?: number
    stopTimeoutMs?: number
    idleCloseMs?: number
    respond?: Responder
  } = {},
): Rig {
  const windows: FakeWindow[] = []
  const logs = createMemoryLogger('capture.window')
  // The host and the controller need each other: the host reaches the controller when a window opens,
  // which is after both exist.
  const host: FakeHost = {
    autoReady: true,
    open() {
      const window = new FakeWindow(100 + windows.length, () => controller)
      if (options.respond !== undefined) window.respond = options.respond
      host.setUp?.(window)
      windows.push(window)
      if (host.autoReady) {
        queueMicrotask(() => {
          controller.receiveNotification(window.id, { type: 'ready' })
        })
      }
      return window
    },
  }
  const controller = new CaptureWindow({
    host,
    log: logs.logger,
    readyTimeoutMs: options.readyTimeoutMs,
    commandTimeoutMs: options.commandTimeoutMs,
    stopTimeoutMs: options.stopTimeoutMs,
    idleCloseMs: options.idleCloseMs,
  })
  return {
    controller,
    windows,
    host,
    logs,
    window: () => {
      const window = windows.at(-1)
      if (window === undefined) throw new Error('no window was opened')
      return window
    },
  }
}

/** A sink that records what it is given. */
function sinkOf(): ChunkSink & { chunks: { track: string; bytes: number[] }[] } {
  const chunks: { track: string; bytes: number[] }[] = []
  return {
    chunks,
    write(track, chunk) {
      chunks.push({ track, bytes: [...chunk] })
    },
  }
}

function chunk(
  track: 'video' | 'audio',
  ...bytes: number[]
): { track: 'video' | 'audio'; bytes: Uint8Array<ArrayBuffer> } {
  return { track, bytes: Uint8Array.from(bytes) }
}

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
}

/** Runs the controller to a prepared capture. */
async function prepared(rigged: Rig): Promise<void> {
  await rigged.controller.prepare(SPEC)
}

/** Runs the controller to a recording. */
async function recording(rigged: Rig, sink: ChunkSink = sinkOf()): Promise<ChunkSink> {
  await prepared(rigged)
  await rigged.controller.start(sink)
  return sink
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  setCaptureHost(undefined)
  setCaptureWindow(undefined)
  vi.useRealTimers()
})

describe('what to capture', () => {
  it('fills in the defaults of the recording machine', () => {
    expect(toCaptureRequest({ video: {}, mic: {}, systemAudio: {} })).toEqual({
      video: { frameRate: DEFAULT_FRAME_RATE },
      mic: { echoCancellation: false, gain: 1 },
      systemAudio: { gain: 1 },
    })
    expect(DEFAULT_FRAME_RATE).toBe(30)
  })

  it('keeps what it is given, and leaves the device out when none was named', () => {
    expect(
      toCaptureRequest({
        video: { frameRate: 15 },
        mic: { deviceId: 'usb', echoCancellation: true, gain: 0.5 },
        systemAudio: { gain: 2 },
      }),
    ).toEqual({
      video: { frameRate: 15 },
      mic: { deviceId: 'usb', echoCancellation: true, gain: 0.5 },
      systemAudio: { gain: 2 },
    })
  })

  it('passes a source that is not recorded as null', () => {
    expect(toCaptureRequest({ video: null, mic: {}, systemAudio: null })).toEqual({
      video: null,
      mic: { echoCancellation: false, gain: 1 },
      systemAudio: null,
    })
  })
})

describe('prepare', () => {
  it('opens the window, waits for the page to say it is ready, sends the request, and returns what the page found', async () => {
    const rigged = rig()
    const result = await rigged.controller.prepare({
      video: { frameRate: 24 },
      mic: { deviceId: 'usb' },
      systemAudio: null,
    })

    expect(result).toEqual(PREPARED)
    expect(rigged.windows).toHaveLength(1)
    expect(rigged.window().sent).toEqual([
      {
        type: 'prepare',
        id: 'c1',
        request: {
          video: { frameRate: 24 },
          mic: { deviceId: 'usb', echoCancellation: false, gain: 1 },
          systemAudio: null,
        },
      },
    ])
    expect(rigged.controller.captureState).toBe('prepared')
    expect(rigged.controller.isOpen).toBe(true)
  })

  it('sends nothing until the page is ready', async () => {
    const rigged = rig()
    rigged.host.autoReady = false
    const pending = rigged.controller.prepare(SPEC)
    await flush()
    expect(rigged.window().sent).toEqual([])
    expect(rigged.controller.captureState).toBe('preparing')

    rigged.controller.receiveNotification(rigged.window().id, { type: 'ready' })
    await pending
    expect(rigged.window().types).toEqual(['prepare'])
  })

  it('uses the window it opened for the next recording, and opens none in between', async () => {
    const rigged = rig()
    await recording(rigged)
    await rigged.controller.stop()
    await rigged.controller.prepare(SPEC)
    expect(rigged.windows).toHaveLength(1)
    expect(rigged.window().types).toEqual(['prepare', 'start', 'stop', 'prepare'])
  })

  it('refuses to prepare while a capture is open', async () => {
    const rigged = rig()
    await prepared(rigged)
    await expect(rigged.controller.prepare(SPEC)).rejects.toThrow(
      /idle capture window, and it is prepared/u,
    )
  })

  it('rejects with the code of what the page says went wrong, and is idle again', async () => {
    const rigged = rig({
      respond: (command) =>
        command.type === 'prepare'
          ? {
              type: 'error',
              id: command.id,
              error: {
                code: 'CAP_E_PERMISSION_MIC',
                message: 'NotAllowedError: Permission denied',
              },
            }
          : defaultResponse(command),
    })
    const error = await rigged.controller.prepare(SPEC).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(KeyrecError)
    expect((error as KeyrecError).code).toBe('CAP_E_PERMISSION_MIC')
    expect((error as KeyrecError).message).toContain('Permission denied')
    expect(rigged.controller.captureState).toBe('idle')
  })

  it('tells a screen that was refused from one that was not allowed, and from one that failed', async () => {
    type Failure = {
      code?: 'CAP_E_STREAM' | 'CAP_E_PERMISSION_SCREEN'
      message: string
      refused?: true
    }
    const failing = (error: Failure): Rig =>
      rig({
        respond: (command) =>
          command.type === 'prepare'
            ? { type: 'error', id: command.id, error }
            : defaultResponse(command),
      })
    const prepareFailure = (error: Failure): Promise<unknown> =>
      failing(error)
        .controller.prepare(SPEC)
        .catch((caught: unknown) => caught)

    const refused = await prepareFailure({
      code: 'CAP_E_STREAM',
      message: 'refused, or cancelled',
      refused: true,
    })
    expect(refused).toBeInstanceOf(KeyrecError)
    expect((refused as KeyrecError).code).toBe('CAP_E_STREAM')
    expect(isScreenRefusal(refused)).toBe(true)

    // A refusal without a code is still a refusal of a stream.
    const bare = await prepareFailure({ message: 'cancelled', refused: true })
    expect((bare as KeyrecError).code).toBe('CAP_E_STREAM')
    expect(isScreenRefusal(bare)).toBe(true)

    const denied = await prepareFailure({ code: 'CAP_E_PERMISSION_SCREEN', message: 'not allowed' })
    expect(isScreenRefusal(denied)).toBe(false)
    const failed = await prepareFailure({ code: 'CAP_E_STREAM', message: 'no device' })
    expect(isScreenRefusal(failed)).toBe(false)
    expect(isScreenRefusal(new Error('x'))).toBe(false)
    expect(isScreenRefusal(undefined)).toBe(false)
  })

  it('rejects with a plain error when the failure has no code', async () => {
    const rigged = rig({
      respond: (command) =>
        command.type === 'prepare'
          ? { type: 'error', id: command.id, error: { message: 'something odd' } }
          : defaultResponse(command),
    })
    const error = await rigged.controller.prepare(SPEC).catch((caught: unknown) => caught)
    expect(error).not.toBeInstanceOf(KeyrecError)
    expect((error as Error).message).toBe('something odd')
  })

  it('can wait for as long as a person takes at a picker: a prepare has no time limit', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'prepare' ? undefined : defaultResponse(command)),
    })
    let settled = false
    void rigged.controller.prepare(SPEC).then(
      () => {
        settled = true
      },
      () => {
        settled = true
      },
    )
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
    expect(settled).toBe(false)
    expect(rigged.controller.captureState).toBe('preparing')
  })

  it('shares one window between a warm-up and a prepare that comes at once', async () => {
    const rigged = rig()
    rigged.host.autoReady = false
    const warm = rigged.controller.warmUp()
    const prepare = rigged.controller.prepare(SPEC)
    await flush()
    expect(rigged.windows).toHaveLength(1)
    rigged.controller.receiveNotification(rigged.window().id, { type: 'ready' })
    await Promise.all([warm, prepare])
    expect(rigged.windows).toHaveLength(1)
  })
})

describe('the window that cannot be opened', () => {
  it('rejects with CAP_E_STREAM when the page does not become ready in time, and closes it', async () => {
    const rigged = rig()
    rigged.host.autoReady = false
    const pending = rigged.controller.prepare(SPEC)
    const rejected = expect(pending).rejects.toSatisfy(
      (error: unknown) => error instanceof KeyrecError && error.code === 'CAP_E_STREAM',
    )
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS)
    await rejected
    expect(rigged.window().closed).toBe(true)
    expect(rigged.controller.captureState).toBe('idle')
    expect(rigged.controller.isOpen).toBe(false)

    // The next try opens a new window.
    rigged.host.autoReady = true
    await rigged.controller.prepare(SPEC)
    expect(rigged.windows).toHaveLength(2)
  })

  it('does not wait out the time when the page fails to load', async () => {
    const rigged = rig()
    rigged.host.autoReady = false
    const pending = rigged.controller.prepare(SPEC)
    const rejected = expect(pending).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof KeyrecError &&
        error.code === 'CAP_E_STREAM' &&
        error.message.includes('could not load'),
    )
    rigged.window().failToLoad(new Error('ERR_FILE_NOT_FOUND'))
    await rejected
    expect(rigged.window().closed).toBe(true)
  })

  it('rejects a warm-up the same way', async () => {
    const rigged = rig()
    rigged.host.autoReady = false
    const warm = rigged.controller.warmUp()
    const rejected = expect(warm).rejects.toBeInstanceOf(KeyrecError)
    rigged.window().failToLoad(new Error('x'))
    await rejected
  })

  it('rejects when the command cannot be delivered', async () => {
    const rigged = rig()
    rigged.host.setUp = (window) => {
      window.sendResult = false
    }
    const error = await rigged.controller.prepare(SPEC).catch((caught: unknown) => caught)
    expect((error as KeyrecError).code).toBe('CAP_E_STREAM')
    expect(rigged.controller.captureState).toBe('idle')
  })

  it('rejects when sending throws, and logs it', async () => {
    const rigged = rig()
    rigged.host.setUp = (window) => {
      window.sendThrows = true
    }
    const error = await rigged.controller.prepare(SPEC).catch((caught: unknown) => caught)
    expect((error as KeyrecError).code).toBe('CAP_E_STREAM')
    expect(rigged.logs.records.some((record) => record.msg === 'A command could not be sent')).toBe(
      true,
    )
  })
})

describe('recording', () => {
  it('starts with the sink in place, and says when the recorders started', async () => {
    const rigged = rig()
    await prepared(rigged)
    const sink = sinkOf()
    const started = await rigged.controller.start(sink)
    expect(started).toEqual({ startedAt: 1_764_000_000_000 })
    expect(rigged.controller.captureState).toBe('recording')
  })

  it('hands each chunk to the sink at once, inside the call, untouched and in order', async () => {
    const rigged = rig()
    const sink = await recording(rigged)
    const first = chunk('video', 1, 2, 3)
    const written: unknown[] = []
    const spy = vi.spyOn(sink, 'write').mockImplementation((_track, bytes) => {
      written.push(bytes)
    })
    rigged.controller.receiveChunk(rigged.window().id, first)
    // Synchronously: nothing was awaited to get here.
    expect(spy).toHaveBeenCalledTimes(1)
    // The very bytes that arrived, not a copy.
    expect(written[0]).toBe(first.bytes)
    rigged.controller.receiveChunk(rigged.window().id, chunk('audio', 9))
    rigged.controller.receiveChunk(rigged.window().id, chunk('video', 4))
    expect(spy.mock.calls.map(([track]) => track)).toEqual(['video', 'audio', 'video'])
  })

  it('does not change a chunk that it passes on', async () => {
    const rigged = rig()
    const sink = await recording(rigged)
    const bytes = Uint8Array.from([5, 6, 7])
    rigged.controller.receiveChunk(rigged.window().id, { track: 'video', bytes })
    expect([...bytes]).toEqual([5, 6, 7])
    expect((sink as ReturnType<typeof sinkOf>).chunks).toEqual([
      { track: 'video', bytes: [5, 6, 7] },
    ])
  })

  it('keeps the chunks that arrive while paused and while stopping', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'stop' ? undefined : defaultResponse(command)),
    })
    const sink = await recording(rigged)
    await rigged.controller.pause()
    rigged.controller.receiveChunk(rigged.window().id, chunk('video', 1))
    expect(rigged.controller.captureState).toBe('paused')
    const stopping = rigged.controller.stop()
    await flush()
    expect(rigged.controller.captureState).toBe('stopping')
    // The last chunks arrive while the stop is waiting for its answer.
    rigged.controller.receiveChunk(rigged.window().id, chunk('video', 2))
    rigged.controller.receiveReply(rigged.window().id, {
      type: 'stop',
      id: 'c4',
      at: 1_764_000_003_000,
      complete: true,
    })
    await stopping
    expect((sink as ReturnType<typeof sinkOf>).chunks.map((entry) => entry.bytes)).toEqual([
      [1],
      [2],
    ])
  })

  it('does not wait for a sink that returns a promise, and does not let a rejection of it escape', async () => {
    const rigged = rig()
    const rejection = Promise.reject(new Error('CAP_E_DISK'))
    const sink: ChunkSink = { write: () => rejection }
    await recording(rigged, sink)
    expect(() => {
      rigged.controller.receiveChunk(rigged.window().id, chunk('video', 1))
    }).not.toThrow()
    await flush()
  })

  it('lets a sink that throws fail the call, so that the page knows', async () => {
    const rigged = rig()
    await recording(rigged, {
      write: () => {
        throw new Error('the writer is broken')
      },
    })
    expect(() => {
      rigged.controller.receiveChunk(rigged.window().id, chunk('video', 1))
    }).toThrow('the writer is broken')
  })

  it('pauses and resumes, and says when', async () => {
    const rigged = rig()
    await recording(rigged)
    expect(await rigged.controller.pause()).toBe(1_764_000_001_000)
    expect(rigged.controller.captureState).toBe('paused')
    expect(await rigged.controller.resume()).toBe(1_764_000_002_000)
    expect(rigged.controller.captureState).toBe('recording')
  })

  it('stops: every chunk is with the sink when it returns, and the sink is let go', async () => {
    const rigged = rig()
    const sink = (await recording(rigged)) as ReturnType<typeof sinkOf>
    rigged.controller.receiveChunk(rigged.window().id, chunk('video', 1))
    const stopped = await rigged.controller.stop()
    expect(stopped).toEqual({ stoppedAt: 1_764_000_003_000, complete: true })
    expect(rigged.controller.captureState).toBe('idle')
    // A chunk that comes after is nobody's: it is dropped, and the first one is logged.
    rigged.controller.receiveChunk(rigged.window().id, chunk('video', 2))
    rigged.controller.receiveChunk(rigged.window().id, chunk('video', 3))
    expect(sink.chunks).toHaveLength(1)
    const warnings = rigged.logs.records.filter((record) =>
      record.msg.startsWith('A chunk arrived'),
    )
    expect(warnings).toHaveLength(1)
  })

  it('reports a stop that is not complete', async () => {
    const rigged = rig({
      respond: (command) =>
        command.type === 'stop'
          ? { type: 'stop', id: command.id, at: 7, complete: false }
          : defaultResponse(command),
    })
    await recording(rigged)
    expect(await rigged.controller.stop()).toEqual({ stoppedAt: 7, complete: false })
  })

  it('goes back to idle when the recorders cannot start, and the sink is not kept', async () => {
    const rigged = rig({
      respond: (command) =>
        command.type === 'start'
          ? { type: 'error', id: command.id, error: { code: 'CAP_E_ENCODER', message: 'no' } }
          : defaultResponse(command),
    })
    await prepared(rigged)
    const sink = sinkOf()
    const error = await rigged.controller.start(sink).catch((caught: unknown) => caught)
    expect((error as KeyrecError).code).toBe('CAP_E_ENCODER')
    expect(rigged.controller.captureState).toBe('idle')
    rigged.controller.receiveChunk(rigged.window().id, chunk('video', 1))
    expect(sink.chunks).toEqual([])
  })

  it('refuses every step that does not fit the state', async () => {
    const rigged = rig()
    await expect(rigged.controller.start(sinkOf())).rejects.toThrow(
      /start\(\) needs a prepared capture, and it is idle/u,
    )
    await expect(rigged.controller.pause()).rejects.toThrow(/pause\(\) needs a recording/u)
    await expect(rigged.controller.resume()).rejects.toThrow(/resume\(\) needs a paused capture/u)
    await expect(rigged.controller.stop()).rejects.toThrow(/stop\(\) needs a recording/u)
    await prepared(rigged)
    await expect(rigged.controller.stop()).rejects.toThrow(/and it is prepared/u)
  })
})

describe('the level of a source', () => {
  it('is sent to the page, and needs a capture that is open', async () => {
    const rigged = rig()
    await expect(rigged.controller.setGain('mic', 2)).rejects.toThrow(/needs a prepared capture/u)
    await prepared(rigged)
    await rigged.controller.setGain('mic', 2)
    expect(rigged.window().sent.at(-1)).toMatchObject({ type: 'setGain', source: 'mic', gain: 2 })
  })
})

describe('what the page reports', () => {
  it('passes the levels to the listeners, and stops when they unsubscribe', async () => {
    const rigged = rig()
    await prepared(rigged)
    const seen: unknown[] = []
    const off = rigged.controller.onLevels((levels) => seen.push(levels))
    rigged.controller.receiveLevels(rigged.window().id, { mic: { rms: -20, peak: -19 } })
    off()
    rigged.controller.receiveLevels(rigged.window().id, { mic: { rms: -30, peak: -29 } })
    expect(seen).toEqual([{ mic: { rms: -20, peak: -19 } }])
  })

  it('tells the listeners which source ended, and logs it', async () => {
    const rigged = rig()
    await recording(rigged)
    const ended: string[] = []
    rigged.controller.onTrackEnded((track) => ended.push(track))
    rigged.controller.receiveNotification(rigged.window().id, {
      type: 'trackEnded',
      track: 'video',
    })
    rigged.controller.receiveNotification(rigged.window().id, { type: 'trackEnded', track: 'mic' })
    expect(ended).toEqual(['video', 'mic'])
    // It stays a recording: what an ended source means is for the caller to decide.
    expect(rigged.controller.captureState).toBe('recording')
    expect(
      rigged.logs.records.filter((record) => record.msg === 'A source ended by itself'),
    ).toHaveLength(2)
  })

  it('tells the listeners about a failure, with its code when there is one', async () => {
    const rigged = rig()
    await recording(rigged)
    const failures: CaptureFailure[] = []
    rigged.controller.onFailure((failure) => failures.push(failure))
    rigged.controller.receiveNotification(rigged.window().id, {
      type: 'failed',
      code: 'CAP_E_ENCODER',
      message: 'The video recorder failed',
    })
    rigged.controller.receiveNotification(rigged.window().id, {
      type: 'failed',
      message: 'A chunk could not be sent',
    })
    expect(failures).toEqual([
      { code: 'CAP_E_ENCODER', message: 'The video recorder failed' },
      { message: 'A chunk could not be sent' },
    ])
    const record = rigged.logs.records.find(
      (entry) => entry.msg === 'The capture window reported a failure',
    )
    expect(record?.code).toBe('CAP_E_ENCODER')
  })

  it('does not let a listener that throws keep the others from hearing', async () => {
    const rigged = rig()
    await prepared(rigged)
    const heard: unknown[] = []
    rigged.controller.onLevels(() => {
      throw new Error('a bad listener')
    })
    rigged.controller.onLevels((levels) => heard.push(levels))
    rigged.controller.receiveLevels(rigged.window().id, {})
    expect(heard).toEqual([{}])
    expect(rigged.logs.records.some((record) => record.msg === 'A listener threw')).toBe(true)
  })

  it('ignores a second "ready"', async () => {
    const rigged = rig()
    await prepared(rigged)
    expect(() => {
      rigged.controller.receiveNotification(rigged.window().id, { type: 'ready' })
    }).not.toThrow()
    expect(rigged.controller.captureState).toBe('prepared')
  })
})

describe('who may call', () => {
  const calls: [string, (controller: CaptureWindow, senderId: number) => void][] = [
    [
      'a chunk',
      (controller, id) => {
        controller.receiveChunk(id, chunk('video', 1))
      },
    ],
    [
      'levels',
      (controller, id) => {
        controller.receiveLevels(id, {})
      },
    ],
    [
      'a notification',
      (controller, id) => {
        controller.receiveNotification(id, { type: 'ready' })
      },
    ],
    [
      'a reply',
      (controller, id) => {
        controller.receiveReply(id, { type: 'cancel', id: 'c1' })
      },
    ],
  ]

  it.each(calls)('refuses %s from a page that is not the capture window', async (_name, call) => {
    const rigged = rig()
    await recording(rigged)
    let thrown: unknown
    try {
      call(rigged.controller, 9999)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(IpcError)
    expect((thrown as IpcError).code).toBe('IPC_E_SENDER')
  })

  it.each(calls)('refuses %s while no window is open', (_name, call) => {
    const rigged = rig()
    expect(() => {
      call(rigged.controller, 100)
    }).toThrow(IpcError)
  })

  it('knows its sender by the id of the window, and only while the window exists', async () => {
    const rigged = rig()
    expect(rigged.controller.isCaptureSender(100)).toBe(false)
    await prepared(rigged)
    expect(rigged.controller.isCaptureSender(rigged.window().id)).toBe(true)
    expect(rigged.controller.isCaptureSender(rigged.window().id + 1)).toBe(false)
  })

  it('tells the id of its window, for the plan of the display-media handler, once it has one', async () => {
    const rigged = rig()
    expect(rigged.controller.webContentsId).toBeUndefined()
    await rigged.controller.warmUp()
    expect(rigged.controller.webContentsId).toBe(rigged.window().id)
    // A window that closes takes its id with it, and the next one has another.
    rigged.window().crash()
    expect(rigged.controller.webContentsId).toBeUndefined()
    await rigged.controller.warmUp()
    expect(rigged.controller.webContentsId).toBe(rigged.window().id)
    expect(rigged.windows).toHaveLength(2)
    expect(rigged.windows[0]?.id).not.toBe(rigged.windows[1]?.id)
  })

  it('does not stream a chunk from the pop-up into the recording', async () => {
    const rigged = rig()
    const sink = (await recording(rigged)) as ReturnType<typeof sinkOf>
    expect(() => {
      rigged.controller.receiveChunk(7, chunk('video', 1))
    }).toThrow(IpcError)
    expect(sink.chunks).toEqual([])
  })
})

describe('replies', () => {
  it('rejects a command when the page answers it with another type of reply', async () => {
    const rigged = rig({
      respond: (command) =>
        command.type === 'start'
          ? { type: 'pause', id: command.id, at: 1 }
          : defaultResponse(command),
    })
    await prepared(rigged)
    await expect(rigged.controller.start(sinkOf())).rejects.toThrow(
      /answered a start command with a pause/u,
    )
  })

  it('ignores a reply for a command that is not waiting any more', async () => {
    const rigged = rig()
    await prepared(rigged)
    rigged.controller.receiveReply(rigged.window().id, { type: 'cancel', id: 'c999' })
    expect(rigged.logs.records.some((record) => record.msg.startsWith('A reply arrived'))).toBe(
      true,
    )
  })

  it('gives each command an id of its own', async () => {
    const rigged = rig()
    await recording(rigged)
    await rigged.controller.pause()
    expect(rigged.window().sent.map((command) => command.id)).toEqual(['c1', 'c2', 'c3'])
  })
})

describe('time', () => {
  it('gives up on a command that is not answered', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'pause' ? undefined : defaultResponse(command)),
    })
    await recording(rigged)
    const pending = rigged.controller.pause()
    const rejected = expect(pending).rejects.toThrow(/did not answer pause within 10000 ms/u)
    await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS)
    await rejected
    // The state did not move.
    expect(rigged.controller.captureState).toBe('recording')
  })

  it('gives a stop twice the time of the page, and then tells the page to let go', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'stop' ? undefined : defaultResponse(command)),
    })
    await recording(rigged)
    const pending = rigged.controller.stop()
    const rejected = expect(pending).rejects.toThrow(/did not answer stop within 10000 ms/u)
    await vi.advanceTimersByTimeAsync(STOP_TIMEOUT_MS - 1)
    expect(rigged.controller.captureState).toBe('stopping')
    await vi.advanceTimersByTimeAsync(1)
    await rejected
    expect(rigged.controller.captureState).toBe('idle')
    expect(rigged.window().types.at(-1)).toBe('cancel')
    expect(STOP_TIMEOUT_MS).toBe(2 * 5000)
  })

  it('takes the limits it is given', async () => {
    const rigged = rig({
      commandTimeoutMs: 50,
      respond: (command) => (command.type === 'pause' ? undefined : defaultResponse(command)),
    })
    await recording(rigged)
    const rejected = expect(rigged.controller.pause()).rejects.toThrow(/within 50 ms/u)
    await vi.advanceTimersByTimeAsync(50)
    await rejected
  })
})

describe('the faults of a test run', () => {
  const faults = (over: Partial<CaptureFaults>): CaptureFaults => ({
    stopTimeout: () => false,
    trackEndedAfterMs: () => undefined,
    enospcChunk: () => undefined,
    ...over,
  })

  afterEach(() => {
    setCaptureFaults(undefined)
  })

  it('stopTimeout: the stop is not sent, and fails after the stop timeout as a hung page would', async () => {
    const rigged = rig()
    await recording(rigged)
    setCaptureFaults(faults({ stopTimeout: () => true }))
    const pending = rigged.controller.stop()
    const rejected = expect(pending).rejects.toBeInstanceOf(CaptureTimeoutError)
    await vi.advanceTimersByTimeAsync(STOP_TIMEOUT_MS)
    await rejected
    expect(rigged.window().types).not.toContain('stop')
    expect(rigged.window().types.at(-1)).toBe('cancel')
  })

  it('trackEnded@ms: that long into the recording the screen track ends, and only then', async () => {
    setCaptureFaults(faults({ trackEndedAfterMs: () => 2000 }))
    const rigged = rig()
    const ended = vi.fn()
    rigged.controller.onTrackEnded(ended)
    await recording(rigged)
    await vi.advanceTimersByTimeAsync(1999)
    expect(ended).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(ended).toHaveBeenCalledExactlyOnceWith('video')
  })

  it('micEnded@ms: that long into the recording the microphone track ends, not the screen', async () => {
    setCaptureFaults(faults({ micEndedAfterMs: () => 1500 }))
    const rigged = rig()
    const ended = vi.fn()
    rigged.controller.onTrackEnded(ended)
    await recording(rigged)
    await vi.advanceTimersByTimeAsync(1499)
    expect(ended).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(ended).toHaveBeenCalledExactlyOnceWith('mic')
  })

  it('trackEnded@ms: nothing ends once the recording is over', async () => {
    setCaptureFaults(faults({ trackEndedAfterMs: () => 2000 }))
    const rigged = rig()
    const ended = vi.fn()
    rigged.controller.onTrackEnded(ended)
    await recording(rigged)
    await rigged.controller.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(ended).not.toHaveBeenCalled()
  })

  it('does nothing outside a test run', async () => {
    const rigged = rig()
    const ended = vi.fn()
    rigged.controller.onTrackEnded(ended)
    await recording(rigged)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(ended).not.toHaveBeenCalled()
    await rigged.controller.stop()
    expect(rigged.window().types).toContain('stop')
  })
})

describe('cancel', () => {
  it('ends a prepare that waits for a picker, and tells the page to let go', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'prepare' ? undefined : defaultResponse(command)),
    })
    const preparing = rigged.controller.prepare(SPEC)
    const rejected = expect(preparing).rejects.toBeInstanceOf(CaptureCancelledError)
    await flush()

    await rigged.controller.cancel()
    await rejected

    expect(rigged.window().types).toEqual(['prepare', 'cancel'])
    expect(rigged.controller.captureState).toBe('idle')
    // The page answers the prepare late, after all: nobody is waiting for it.
    rigged.controller.receiveReply(rigged.window().id, {
      type: 'prepare',
      id: 'c1',
      prepared: PREPARED,
    })
    expect(rigged.controller.captureState).toBe('idle')
  })

  it('ends a prepare that is still waiting for the window to load, and sends it nothing', async () => {
    const rigged = rig()
    rigged.host.autoReady = false
    const preparing = rigged.controller.prepare(SPEC)
    const rejected = expect(preparing).rejects.toBeInstanceOf(CaptureCancelledError)
    await flush()

    await rigged.controller.cancel()
    rigged.controller.receiveNotification(rigged.window().id, { type: 'ready' })
    await rejected

    expect(rigged.window().types).toEqual([])
    expect(rigged.controller.captureState).toBe('idle')
  })

  it('is harmless when nothing is open, and opens no window to find that out', async () => {
    const rigged = rig()
    await expect(rigged.controller.cancel()).resolves.toBeUndefined()
    expect(rigged.windows).toHaveLength(0)
  })

  it('releases a prepared capture', async () => {
    const rigged = rig()
    await prepared(rigged)
    await rigged.controller.cancel()
    expect(rigged.controller.captureState).toBe('idle')
    expect(rigged.window().types).toEqual(['prepare', 'cancel'])
  })

  it('abandons a recording: the sink is let go and a stop that waits is rejected', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'stop' ? undefined : defaultResponse(command)),
    })
    const sink = (await recording(rigged)) as ReturnType<typeof sinkOf>
    const stopping = rigged.controller.stop()
    const rejected = expect(stopping).rejects.toBeInstanceOf(CaptureCancelledError)
    await flush()
    await rigged.controller.cancel()
    await rejected
    rigged.controller.receiveChunk(rigged.window().id, chunk('video', 1))
    expect(sink.chunks).toEqual([])
    expect(rigged.controller.captureState).toBe('idle')
  })

  it('never rejects, even when the page does not confirm it', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'cancel' ? undefined : defaultResponse(command)),
    })
    await prepared(rigged)
    const cancelling = rigged.controller.cancel()
    await vi.advanceTimersByTimeAsync(COMMAND_TIMEOUT_MS)
    await expect(cancelling).resolves.toBeUndefined()
    expect(
      rigged.logs.records.some(
        (record) => record.msg === 'The capture window did not confirm the cancel',
      ),
    ).toBe(true)
  })

  it('does nothing once the controller is disposed', async () => {
    const rigged = rig()
    rigged.controller.dispose()
    await expect(rigged.controller.cancel()).resolves.toBeUndefined()
  })
})

describe('a window that goes away', () => {
  it('fails the command that waits, tells the listeners, lets go of the sink, and opens a new window next time', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'stop' ? undefined : defaultResponse(command)),
    })
    const sink = (await recording(rigged)) as ReturnType<typeof sinkOf>
    const failures: CaptureFailure[] = []
    rigged.controller.onFailure((failure) => failures.push(failure))
    const stopping = rigged.controller.stop()
    const rejected = expect(stopping).rejects.toSatisfy(
      (error: unknown) => error instanceof KeyrecError && error.code === 'CAP_E_STREAM',
    )
    await flush()

    rigged.window().crash('crashed')
    await rejected

    expect(failures).toEqual([
      { code: 'CAP_E_STREAM', message: 'The capture window stopped unexpectedly' },
    ])
    expect(rigged.controller.captureState).toBe('idle')
    expect(rigged.controller.isOpen).toBe(false)
    expect(sink.chunks).toEqual([])
    expect(
      rigged.logs.records.some(
        (record) => record.msg === 'The capture window is gone' && record.level === 'error',
      ),
    ).toBe(true)

    await rigged.controller.prepare(SPEC)
    expect(rigged.windows).toHaveLength(2)
  })

  it('does not call a window that goes away while idle a failure of a recording', async () => {
    const rigged = rig({ idleCloseMs: 60_000 })
    await prepared(rigged)
    await rigged.controller.cancel()
    const failures: CaptureFailure[] = []
    rigged.controller.onFailure((failure) => failures.push(failure))
    rigged.window().crash('closed')
    expect(failures).toEqual([])
    expect(rigged.controller.isOpen).toBe(false)
  })

  it('fails a prepare that waits for the page', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'prepare' ? undefined : defaultResponse(command)),
    })
    const preparing = rigged.controller.prepare(SPEC)
    const rejected = expect(preparing).rejects.toBeInstanceOf(KeyrecError)
    await flush()
    rigged.window().crash()
    await rejected
    expect(rigged.controller.captureState).toBe('idle')
  })

  it('fails a window that goes away while it is still loading', async () => {
    const rigged = rig()
    rigged.host.autoReady = false
    const preparing = rigged.controller.prepare(SPEC)
    const rejected = expect(preparing).rejects.toBeInstanceOf(KeyrecError)
    await flush()
    rigged.window().crash()
    await rejected
    expect(rigged.controller.captureState).toBe('idle')
  })

  it('ignores the news of a window that it has already let go of', async () => {
    const rigged = rig({ idleCloseMs: 0 })
    await prepared(rigged)
    await rigged.controller.cancel()
    await vi.advanceTimersByTimeAsync(0)
    const old = rigged.window()
    expect(old.closed).toBe(true)
    await rigged.controller.prepare(SPEC)
    // The old window reports that it closed: the new one is not affected.
    old.crash('closed')
    expect(rigged.controller.isOpen).toBe(true)
    expect(rigged.controller.captureState).toBe('prepared')
  })
})

describe('the window while idle', () => {
  it('closes a minute after the last recording', async () => {
    const rigged = rig()
    await recording(rigged)
    await rigged.controller.stop()
    expect(rigged.controller.isOpen).toBe(true)
    await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS - 1)
    expect(rigged.window().closed).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(rigged.window().closed).toBe(true)
    expect(rigged.controller.isOpen).toBe(false)
  })

  it('stays open for a recording that starts within that minute, and the clock starts again after it', async () => {
    const rigged = rig()
    await recording(rigged)
    await rigged.controller.stop()
    await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS - 1000)
    await recording(rigged)
    await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS * 2)
    // It is being used: nothing closes it.
    expect(rigged.window().closed).toBe(false)
    await rigged.controller.stop()
    await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS)
    expect(rigged.window().closed).toBe(true)
    expect(rigged.windows).toHaveLength(1)
  })

  it('does not close a window that is busy when the timer comes', async () => {
    const rigged = rig({
      idleCloseMs: 100,
      respond: (command) => (command.type === 'prepare' ? undefined : defaultResponse(command)),
    })
    await rigged.controller.warmUp()
    const preparing = rigged.controller.prepare(SPEC)
    preparing.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(1000)
    expect(rigged.window().closed).toBe(false)
  })

  it('opens ahead of time for a warm-up, and closes if nothing comes', async () => {
    const rigged = rig()
    await rigged.controller.warmUp()
    expect(rigged.windows).toHaveLength(1)
    expect(rigged.window().types).toEqual([])
    await vi.advanceTimersByTimeAsync(IDLE_CLOSE_MS)
    expect(rigged.window().closed).toBe(true)
  })

  it('has the first prepare find the window that a warm-up opened', async () => {
    const rigged = rig()
    await rigged.controller.warmUp()
    await rigged.controller.prepare(SPEC)
    expect(rigged.windows).toHaveLength(1)
  })

  it('closes at once with an idle time of 0', async () => {
    const rigged = rig({ idleCloseMs: 0 })
    await prepared(rigged)
    await rigged.controller.cancel()
    await vi.advanceTimersByTimeAsync(0)
    expect(rigged.window().closed).toBe(true)
  })
})

describe('dispose', () => {
  it('closes the window, rejects what waits, and forgets the listeners', async () => {
    const rigged = rig({
      respond: (command) => (command.type === 'prepare' ? undefined : defaultResponse(command)),
    })
    const heard: unknown[] = []
    rigged.controller.onLevels((levels) => heard.push(levels))
    const preparing = rigged.controller.prepare(SPEC)
    const rejected = expect(preparing).rejects.toBeInstanceOf(KeyrecError)
    await flush()
    const window = rigged.window()

    rigged.controller.dispose()
    await rejected

    expect(window.closed).toBe(true)
    expect(rigged.controller.isOpen).toBe(false)
    expect(rigged.controller.captureState).toBe('idle')
    expect(heard).toEqual([])
  })

  it('rejects a window that is still loading', async () => {
    const rigged = rig()
    rigged.host.autoReady = false
    const preparing = rigged.controller.prepare(SPEC)
    const rejected = expect(preparing).rejects.toBeInstanceOf(KeyrecError)
    await flush()
    rigged.controller.dispose()
    await rejected
  })

  it('may be called twice, and refuses every command after it', async () => {
    const rigged = rig()
    rigged.controller.dispose()
    rigged.controller.dispose()
    await expect(rigged.controller.prepare(SPEC)).rejects.toThrow(/disposed/u)
    await expect(rigged.controller.warmUp()).rejects.toThrow(/disposed/u)
    await expect(rigged.controller.start(sinkOf())).rejects.toThrow(/disposed/u)
    await expect(rigged.controller.pause()).rejects.toThrow(/disposed/u)
    await expect(rigged.controller.resume()).rejects.toThrow(/disposed/u)
    await expect(rigged.controller.stop()).rejects.toThrow(/disposed/u)
    await expect(rigged.controller.setGain('mic', 1)).rejects.toThrow(/disposed/u)
  })

  it('does not keep the process alive for an idle timer', async () => {
    const rigged = rig()
    await prepared(rigged)
    await rigged.controller.cancel()
    expect(vi.getTimerCount()).toBe(1)
    rigged.controller.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the controller of the app', () => {
  function stubHost(): CaptureHost {
    return {
      open: () => {
        throw new Error('not opened in this test')
      },
    }
  }

  it('needs a host, which the module of the app gives it when the app is ready', () => {
    setCaptureHost(undefined)
    expect(() => getCaptureWindow()).toThrow(/no host yet/u)
  })

  it('is one controller, made when it is first asked for', () => {
    setCaptureHost(stubHost())
    const first = getCaptureWindow()
    expect(getCaptureWindow()).toBe(first)
    expect(first.isOpen).toBe(false)
  })

  it('is disposed when the host is replaced, and made again with the new one', async () => {
    setCaptureHost(stubHost())
    const first = getCaptureWindow()
    setCaptureHost(stubHost())
    await expect(first.prepare(SPEC)).rejects.toThrow(/disposed/u)
    expect(getCaptureWindow()).not.toBe(first)
  })

  it('can be replaced by a controller of a test, which disposes of the one it replaces', async () => {
    setCaptureHost(stubHost())
    const own = getCaptureWindow()
    const fake = rig().controller
    setCaptureWindow(fake)
    expect(getCaptureWindow()).toBe(fake)
    await expect(own.prepare(SPEC)).rejects.toThrow(/disposed/u)
    // The same controller twice is left alone.
    setCaptureWindow(fake)
    await expect(fake.warmUp()).resolves.toBeUndefined()
  })

  it('can be disposed of and forgotten, twice', () => {
    setCaptureHost(stubHost())
    const first = getCaptureWindow()
    disposeCaptureWindow()
    disposeCaptureWindow()
    expect(getCaptureWindow()).not.toBe(first)
  })
})
