import { expect, vi, type Mock } from 'vitest'
import type { Command, Levels, Notification, Reply } from '../shared/ipc/recorder'
import type { MeterHandle } from './audio/meter'
import type { CaptureEnvironment } from './environment'
import type { SessionBridge } from './session'

// Fakes for the tests of the capture page. jsdom has no MediaRecorder, no AudioContext and no media
// devices, so the page's code runs against these: tracks that end when told to, a recorder that
// emits chunks when told to and says `stop` the way a browser does, an audio graph that only keeps
// a record of what was connected, and a bridge that records what the page sends to main. They model
// what the browser does (and what was seen it do on Electron 45.5.0), nothing more.

export type TrackKind = 'video' | 'audio'

let trackCount = 0

export class FakeTrack {
  readonly id: string
  readonly kind: TrackKind
  readyState: 'live' | 'ended' = 'live'
  settings: MediaTrackSettings
  readonly stop = vi.fn(() => {
    this.readyState = 'ended'
  })
  private readonly listeners = new Set<() => void>()

  constructor(kind: TrackKind, settings: MediaTrackSettings = {}, ended = false) {
    trackCount += 1
    this.id = `${kind}-${trackCount}`
    this.kind = kind
    this.settings = settings
    if (ended) this.readyState = 'ended'
  }

  addEventListener(type: string, listener: () => void): void {
    if (type === 'ended') this.listeners.add(listener)
  }

  removeEventListener(type: string, listener: () => void): void {
    if (type === 'ended') this.listeners.delete(listener)
  }

  /** The source ends by itself (the person stops sharing, a device is unplugged). */
  end(): void {
    this.readyState = 'ended'
    for (const listener of [...this.listeners]) listener()
  }

  get listenerCount(): number {
    return this.listeners.size
  }

  getSettings(): MediaTrackSettings {
    return this.settings
  }
}

export class FakeStream {
  readonly tracks: FakeTrack[]

  constructor(tracks: readonly FakeTrack[] = []) {
    this.tracks = [...tracks]
  }

  getTracks(): FakeTrack[] {
    return [...this.tracks]
  }

  getVideoTracks(): FakeTrack[] {
    return this.tracks.filter((track) => track.kind === 'video')
  }

  getAudioTracks(): FakeTrack[] {
    return this.tracks.filter((track) => track.kind === 'audio')
  }
}

export function asStream(stream: FakeStream): MediaStream {
  return stream as unknown as MediaStream
}

export class FakeNode {
  readonly connected: FakeNode[] = []
  disconnected = false
  readonly gain = { value: 1 }
  /** Only a destination node has a stream. */
  stream: FakeStream | undefined

  connect(target: FakeNode): FakeNode {
    this.connected.push(target)
    return target
  }

  disconnect(): void {
    this.disconnected = true
  }
}

export class FakeAudioContext {
  state: 'suspended' | 'running' | 'closed' = 'running'
  readonly nodes: FakeNode[] = []
  readonly sources: { node: FakeNode; stream: FakeStream }[] = []
  readonly destinations: FakeNode[] = []
  readonly gains: FakeNode[] = []
  readonly events: string[] = []
  /** When true, `resume()` leaves the context suspended, as a browser that refuses autoplay does. */
  stubbornlySuspended = false
  private readonly shared: string[]

  /** `shared` is the list of events of the whole environment, which a close is told to as well. */
  constructor(shared: string[] = []) {
    this.shared = shared
  }

  readonly resume = vi.fn(() => {
    this.events.push('resume')
    if (!this.stubbornlySuspended) this.state = 'running'
    return Promise.resolve()
  })

  readonly close = vi.fn(() => {
    this.shared.push('context.close')
    this.events.push('close')
    this.state = 'closed'
    return Promise.resolve()
  })

  createGain(): FakeNode {
    const node = new FakeNode()
    this.nodes.push(node)
    this.gains.push(node)
    return node
  }

  createMediaStreamSource(stream: FakeStream): FakeNode {
    const node = new FakeNode()
    this.nodes.push(node)
    this.sources.push({ node, stream })
    return node
  }

  createMediaStreamDestination(): FakeNode {
    const node = new FakeNode()
    node.stream = new FakeStream([new FakeTrack('audio')])
    this.nodes.push(node)
    this.destinations.push(node)
    return node
  }
}

export type RecorderState = 'inactive' | 'recording' | 'paused'

export class FakeRecorder {
  state: RecorderState = 'inactive'
  mimeType: string
  readonly stream: FakeStream
  readonly options: MediaRecorderOptions
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: ((event: { error: unknown }) => void) | null = null
  timeslice: number | undefined
  readonly calls: string[] = []
  /** What `stop()` does: say `stop` ('normal'), say nothing ('silent') or throw ('throws'). */
  stopMode: 'normal' | 'silent' | 'throws' = 'normal'
  /** What `start()` does when it is asked to throw. */
  startThrows: Error | undefined
  /** A last chunk that `stop()` emits before it says `stop`, as a browser does. */
  finalChunk: Uint8Array | undefined

  constructor(stream: FakeStream, options: MediaRecorderOptions) {
    this.stream = stream
    this.options = options
    this.mimeType = options.mimeType ?? ''
  }

  start(timeslice?: number): void {
    this.calls.push('start')
    if (this.startThrows !== undefined) throw this.startThrows
    this.timeslice = timeslice
    this.state = 'recording'
  }

  pause(): void {
    this.calls.push('pause')
    this.state = 'paused'
  }

  resume(): void {
    this.calls.push('resume')
    this.state = 'recording'
  }

  requestData(): void {
    this.calls.push('requestData')
    if (this.state === 'inactive') throw new DOMException('inactive', 'InvalidStateError')
  }

  stop(): void {
    this.calls.push('stop')
    if (this.stopMode === 'throws') throw new DOMException('cannot stop', 'InvalidStateError')
    if (this.state === 'inactive') throw new DOMException('inactive', 'InvalidStateError')
    this.state = 'inactive'
    if (this.stopMode === 'silent') return
    queueMicrotask(() => {
      if (this.finalChunk !== undefined) this.emit(this.finalChunk)
      this.onstop?.()
    })
  }

  /** The recorder makes a chunk. */
  emit(bytes: Uint8Array): void {
    this.ondataavailable?.({ data: blobOf(bytes) })
  }

  /** The encoder fails: the recorder has stopped by itself. */
  fail(error: unknown): void {
    this.state = 'inactive'
    this.onerror?.({ error })
  }
}

/** A Blob stand-in with the one method that the page uses, and a read time that a test controls. */
export interface FakeBlob {
  readonly size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

export function blobOf(bytes: Uint8Array, read?: Promise<void>): Blob {
  const blob: FakeBlob = {
    size: bytes.byteLength,
    async arrayBuffer() {
      if (read !== undefined) await read
      return bytes.slice().buffer
    },
  }
  return blob as unknown as Blob
}

export interface FakeMeters {
  readonly handle: MeterHandle
  readonly dispose: ReturnType<typeof vi.fn<() => void>>
}

/** A request for a stream that the browser refuses. `reason` is what the promise rejects with. */
export class Refusal {
  readonly reason: unknown

  constructor(reason: unknown) {
    this.reason = reason
  }
}

export function refuses(reason: unknown): Refusal {
  return new Refusal(reason)
}

export interface FakeEnvironmentOptions {
  /** The stream that `getDisplayMedia` gives. A function is called each time; a Refusal rejects. */
  display?: FakeStream | Refusal | (() => Promise<FakeStream>)
  mic?: FakeStream | Refusal
  /** Mime types that `isTypeSupported` says yes to. Default: VP9 and Opus, and Opus alone. */
  supported?: readonly string[]
  /** `attachMeters` rejects with this. */
  metersFail?: Error
}

export const DEFAULT_SUPPORTED = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'audio/webm;codecs=opus',
] as const

/** What `attachMeters` is called with: the context, the taps, the callback, and the options. */
export type AttachMetersCall = (
  context: FakeAudioContext,
  sources: Record<string, unknown>,
  onLevels: (levels: Record<string, { rms: number; peak: number }>) => void,
  meterOptions?: { onError?: (error: Error) => void },
) => Promise<MeterHandle>

export interface FakeEnvironment {
  readonly env: CaptureEnvironment
  readonly contexts: FakeAudioContext[]
  readonly recorders: FakeRecorder[]
  readonly getDisplayMedia: Mock<(constraints: unknown) => Promise<MediaStream>>
  readonly getUserMedia: Mock<(constraints: unknown) => Promise<MediaStream>>
  readonly attachMeters: Mock<AttachMetersCall>
  /** What the meters were attached to, and the callback they report through. */
  readonly meters: {
    sources: Record<string, unknown>
    onLevels: (levels: Record<string, { rms: number; peak: number }>) => void
    onError: ((error: Error) => void) | undefined
    handle: FakeMeters
    context: FakeAudioContext
  }[]
  /** The order of the events that matter for a release, across the meters and the contexts. */
  readonly events: string[]
  clock: { now: number }
}

export function createFakeEnvironment(options: FakeEnvironmentOptions = {}): FakeEnvironment {
  const contexts: FakeAudioContext[] = []
  const recorders: FakeRecorder[] = []
  const events: string[] = []
  const meters: FakeEnvironment['meters'] = []
  const clock = { now: 1_764_000_000_000 }
  const supported = new Set<string>(options.supported ?? DEFAULT_SUPPORTED)

  const answer = async (
    value: FakeStream | Refusal | (() => Promise<FakeStream>),
  ): Promise<FakeStream> => {
    if (value instanceof Refusal) throw value.reason
    if (typeof value === 'function') return value()
    return value
  }

  const getDisplayMedia = vi.fn<(constraints: unknown) => Promise<MediaStream>>(async () =>
    asStream(
      await answer(
        options.display ??
          new FakeStream([new FakeTrack('video', { width: 1920, height: 1080, frameRate: 30 })]),
      ),
    ),
  )
  const getUserMedia = vi.fn<(constraints: unknown) => Promise<MediaStream>>(async () =>
    asStream(await answer(options.mic ?? new FakeStream([new FakeTrack('audio')]))),
  )

  const attachMeters = vi.fn<AttachMetersCall>(
    (context, sources, onLevels, meterOptions): Promise<MeterHandle> => {
      if (options.metersFail !== undefined) return Promise.reject(options.metersFail)
      const dispose = vi.fn(() => {
        context.events.push('meters.dispose')
        events.push('meters.dispose')
      })
      const handle: FakeMeters = { handle: { dispose }, dispose }
      meters.push({
        sources,
        onLevels,
        onError: meterOptions?.onError,
        handle,
        context,
      })
      return Promise.resolve(handle.handle)
    },
  )

  const env = {
    getDisplayMedia,
    getUserMedia,
    createAudioContext: () => {
      const context = new FakeAudioContext(events)
      contexts.push(context)
      return context as unknown as AudioContext
    },
    createStream: (tracks: readonly unknown[]) =>
      new FakeStream(tracks as FakeTrack[]) as unknown as MediaStream,
    createRecorder: (stream: unknown, recorderOptions: MediaRecorderOptions) => {
      const recorder = new FakeRecorder(stream as FakeStream, recorderOptions)
      recorders.push(recorder)
      return recorder as unknown as MediaRecorder
    },
    isTypeSupported: (mimeType: string) => supported.has(mimeType),
    attachMeters,
    now: () => clock.now,
  } as unknown as CaptureEnvironment

  return {
    env,
    contexts,
    recorders,
    getDisplayMedia,
    getUserMedia,
    attachMeters,
    meters,
    events,
    clock,
  }
}

export interface FakeBridge {
  readonly bridge: SessionBridge
  readonly chunks: { track: string; bytes: Uint8Array }[]
  readonly levels: Levels[]
  readonly notifications: Notification[]
  /** Makes the next `chunk` calls wait for this promise. */
  gateChunks(gate: Promise<void> | undefined): void
  /** Makes the next `chunk` call fail. */
  failNextChunk(error: Error): void
  /** Makes every `levels` call fail (or, with `undefined`, work again). */
  failLevels(error: Error | undefined): void
}

export function createFakeBridge(): FakeBridge {
  const chunks: FakeBridge['chunks'] = []
  const levels: Levels[] = []
  const notifications: Notification[] = []
  let gate: Promise<void> | undefined
  let failure: Error | undefined
  let levelsFailure: Error | undefined

  const bridge: SessionBridge = {
    async chunk(payload) {
      if (failure !== undefined) {
        const error = failure
        failure = undefined
        throw error
      }
      if (gate !== undefined) await gate
      chunks.push({ track: payload.track, bytes: payload.bytes })
    },
    levels(payload) {
      if (levelsFailure !== undefined) return Promise.reject(levelsFailure)
      levels.push(payload)
      return Promise.resolve()
    },
    notify(payload) {
      notifications.push(payload)
      return Promise.resolve()
    },
  }
  return {
    bridge,
    chunks,
    levels,
    notifications,
    gateChunks(next) {
      gate = next
    },
    failNextChunk(error) {
      failure = error
    },
    failLevels(error) {
      levelsFailure = error
    },
  }
}

/**
 * A string that contains `text`, as an asymmetric matcher: `expect.stringContaining` is typed `any`,
 * which the linter does not let into an object, and this is typed as what it stands for.
 */
export function containing(text: string): string {
  return expect.stringContaining(text) as string
}

/** The command that main sends, without having to spell the whole object. */
export function command<T extends Command['type']>(
  type: T,
  fields: Omit<Extract<Command, { type: T }>, 'type' | 'id'> = {} as never,
  id = 'c1',
): Extract<Command, { type: T }> {
  return { type, id, ...fields } as Extract<Command, { type: T }>
}

export type { Reply }

/** Lets every promise that is ready run. */
export async function flush(times = 5): Promise<void> {
  for (let index = 0; index < times; index += 1) await Promise.resolve()
}
