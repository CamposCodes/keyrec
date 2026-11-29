import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChannelPort, ParentPortLike, PortMessageEvent } from '../../shared/utility/protocol'
import type { RuntimeEnvironment } from '../../utility/runtime'
import type { UtilityChild, UtilityForkOptions, UtilityHost } from './spawn'

// A stand-in for the Electron half of the spawner (ARCH-13): ports, a utility process and the host
// that forks it. It is support code for tests, so the coverage gate leaves it out (`*.testkit.ts`).
//
// The messages travel the way they do in Electron: through a structured clone, and after the
// receiver has had a turn (a microtask), so a test that forgets to wait sees what a real one would.
// A child can run the real runtime of src/utility/runtime.ts in this process, through
// `FakeHost.program`, or be driven by hand through `FakeChild.say` and `FakeChild.exit`.

/** One end of a channel. `close` closes both ends, as `MessagePortMain` does, and each emits `close`. */
export class FakePort extends EventEmitter implements ChannelPort {
  peer: FakePort | undefined
  started = false
  closed = false
  /** Everything posted through this end, in order, as the caller passed it. */
  readonly sent: unknown[] = []
  /** Make the next `postMessage` throw, as a message that cannot be cloned does. */
  failNextPost: Error | undefined
  private readonly inbox: PortMessageEvent[] = []

  start(): void {
    this.started = true
    this.flush()
  }

  postMessage(message: unknown): void {
    if (this.failNextPost !== undefined) {
      const error = this.failNextPost
      this.failNextPost = undefined
      throw error
    }
    this.sent.push(message)
    if (this.closed) return
    const data = structuredClone(message)
    queueMicrotask(() => {
      this.peer?.receive({ data })
    })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    queueMicrotask(() => {
      this.emit('close')
      this.peer?.remoteClosed()
    })
  }

  receive(event: PortMessageEvent): void {
    if (this.closed) return
    this.inbox.push(event)
    if (this.started) this.flush()
  }

  remoteClosed(): void {
    if (this.closed) return
    this.closed = true
    this.emit('close')
  }

  private flush(): void {
    for (const event of this.inbox.splice(0)) this.emit('message', event)
  }
}

/** `process.parentPort`: messages wait until a listener is attached, as in Electron. */
export class FakeParentPort implements ParentPortLike {
  private readonly listeners: ((event: PortMessageEvent) => void)[] = []
  private readonly queued: PortMessageEvent[] = []

  on(_event: 'message', listener: (event: PortMessageEvent) => void): this {
    this.listeners.push(listener)
    for (const event of this.queued.splice(0)) listener(event)
    return this
  }

  deliver(event: PortMessageEvent): void {
    if (this.listeners.length === 0) this.queued.push(event)
    else for (const listener of this.listeners) listener(event)
  }
}

/** Starts whatever the child runs, in this process, given the child's side of the world. */
export type ChildProgram = (environment: RuntimeEnvironment) => void

export type ExitOrder = 'exit-first' | 'close-first'

export class FakeChild extends EventEmitter implements UtilityChild {
  pid: number | undefined
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly parentPort = new FakeParentPort()
  /** What main posted on the parent port. */
  readonly posted: { message: unknown; transfer: ChannelPort[] }[] = []
  /** How many times `kill()` was called. */
  kills = 0
  exited = false
  /** `kill()` ends the process with exit code 0, as SIGTERM does to a process that handles nothing. */
  exitOnKill = true
  /** Where `exit` closes the channel relative to the `exit` event. Both orders happen in Electron. */
  exitOrder: ExitOrder = 'exit-first'

  constructor(pid: number) {
    super()
    this.pid = pid
  }

  /** The channel end that main transferred: the process's side. */
  get childPort(): FakePort {
    const port = this.posted[0]?.transfer[0]
    if (!(port instanceof FakePort)) throw new Error('the init message carried no port')
    return port
  }

  postMessage(message: unknown, transfer: ChannelPort[] = []): void {
    this.posted.push({ message, transfer })
    // The port is handed over, not cloned. The message is cloned.
    this.parentPort.deliver({ data: structuredClone(message), ports: transfer })
  }

  kill(): boolean {
    this.kills += 1
    if (this.exited) return false
    if (this.exitOnKill) {
      queueMicrotask(() => {
        this.exit(0)
      })
    }
    return true
  }

  /** The process ends: the streams end, the channel closes and `exit` is emitted. */
  exit(code: number): void {
    if (this.exited) return
    this.exited = true
    this.pid = undefined
    this.stdout.end()
    this.stderr.end()
    const port = this.posted[0]?.transfer[0]
    const closeChannel = (): void => {
      if (port instanceof FakePort) port.close()
    }
    if (this.exitOrder === 'close-first') closeChannel()
    this.emit('exit', code)
    if (this.exitOrder === 'exit-first') closeChannel()
  }

  /** The process says something on the channel, as a handwritten child would. */
  say(message: unknown): void {
    this.childPort.postMessage(message)
  }

  /** What a child does once it has loaded its script and got the channel: start it and say `ready`. */
  ready(): void {
    this.childPort.start()
    this.say({ kind: 'ready', pid: this.pid ?? 0, protocol: 1 })
  }

  /** The process writes to its stdout or stderr. */
  print(stream: 'stdout' | 'stderr', text: string): void {
    this[stream].write(text)
  }

  /** The parts of the process's environment that the runtime uses, wired to this fake. */
  environment(): RuntimeEnvironment {
    return {
      parentPort: this.parentPort,
      pid: this.pid ?? 0,
      exit: (code) => {
        this.exit(code)
      },
      reportError: (message, error) => {
        const detail = error instanceof Error ? error.message : JSON.stringify(error)
        this.stderr.write(`${message}${error === undefined ? '' : `: ${detail}`}\n`)
      },
    }
  }
}

export interface ForkRecord {
  readonly modulePath: string
  readonly args: string[]
  readonly options: UtilityForkOptions
}

export class FakeHost implements UtilityHost {
  readonly children: FakeChild[] = []
  readonly forks: ForkRecord[] = []
  /** Every channel that was created, in order. */
  readonly channels: { readonly port1: FakePort; readonly port2: FakePort }[] = []
  /** What each forked child runs. `undefined`: nothing, the test drives the child by hand. */
  program: ChildProgram | undefined
  /** Make `fork` throw, as it does before the app is ready. */
  forkError: Error | undefined
  /** Applied to every child that is forked. */
  exitOrder: ExitOrder = 'exit-first'
  /** Whether a forked child ends when it is killed. */
  exitOnKill = true
  private nextPid = 4_000

  get last(): FakeChild {
    const child = this.children.at(-1)
    if (child === undefined) throw new Error('nothing has been forked')
    return child
  }

  fork(modulePath: string, args: string[], options: UtilityForkOptions): FakeChild {
    if (this.forkError !== undefined) throw this.forkError
    this.forks.push({ modulePath, args, options })
    this.nextPid += 1
    const child = new FakeChild(this.nextPid)
    child.exitOrder = this.exitOrder
    child.exitOnKill = this.exitOnKill
    this.children.push(child)
    queueMicrotask(() => child.emit('spawn'))
    // The child loads its script right away. Messages to it wait until it listens.
    this.program?.(child.environment())
    return child
  }

  createChannel(): { readonly port1: FakePort; readonly port2: FakePort } {
    const port1 = new FakePort()
    const port2 = new FakePort()
    port1.peer = port2
    port2.peer = port1
    this.channels.push({ port1, port2 })
    return { port1, port2 }
  }
}
