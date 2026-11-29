import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { KeyrecError } from '../shared/errors'
import { defineUtilityContract } from '../shared/utility/contract'
import {
  PROTOCOL_VERSION,
  type InitMessage,
  type PortMessageEvent,
  type ToMainMessage,
  type UtilityLogLevel,
} from '../shared/utility/protocol'
import { FakeHost, FakeParentPort, type FakePort } from '../main/utility/fakeHost.testkit'
import {
  processEnvironment,
  runUtilityProcess,
  type RuntimeEnvironment,
  type UtilityHandlers,
  type UtilityRuntimeOptions,
} from './runtime'

// ARCH-13: the utility-process half of the channel, run in this process against fake ports.

const contract = defineUtilityContract({
  requests: {
    add: {
      request: z.strictObject({ a: z.number(), b: z.number().default(1) }),
      response: z.strictObject({ sum: z.number() }),
    },
    slow: { request: z.void(), response: z.strictObject({ aborted: z.boolean() }) },
    boom: { request: z.void(), response: z.void() },
    badResponse: { request: z.void(), response: z.strictObject({ n: z.number() }) },
    noisy: { request: z.void(), response: z.void() },
  },
  events: {
    tick: { payload: z.strictObject({ n: z.number() }) },
  },
})

type Handlers = UtilityHandlers<typeof contract>

/** Handlers for some of the requests only, so that a test says what it needs and nothing else. */
const partial = (handlers: Partial<Handlers>): Handlers => handlers as Handlers

const settle = (): Promise<void> =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

interface Rig {
  readonly runtime: ReturnType<typeof runUtilityProcess<typeof contract>>
  /** Everything the process sent to main, in order. */
  readonly received: ToMainMessage[]
  readonly mainPort: FakePort
  readonly parentPort: FakeParentPort
  readonly exit: ReturnType<typeof vi.fn<(code: number) => void>>
  readonly reportError: ReturnType<typeof vi.fn<(message: string, error?: unknown) => void>>
  /** Hands over the channel, as main does after the fork. */
  init(overrides?: Partial<InitMessage>): Promise<void>
  /** Sends a message to the process, as main does. */
  send(message: unknown): Promise<void>
  /** What the process sent, of one kind. */
  of<K extends ToMainMessage['kind']>(kind: K): Extract<ToMainMessage, { kind: K }>[]
}

function connect(options: Partial<UtilityRuntimeOptions<typeof contract>> = {}): Rig {
  const host = new FakeHost()
  const { port1, port2 } = host.createChannel()
  const parentPort = new FakeParentPort()
  const exit = vi.fn<(code: number) => void>()
  const reportError = vi.fn<(message: string, error?: unknown) => void>()
  const environment: RuntimeEnvironment = { parentPort, pid: 777, exit, reportError }

  const handlers: Handlers = {
    add: ({ a, b }) => ({ sum: a + b }),
    slow: async (_payload, { signal }) => {
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => {
          resolve()
        })
      })
      return { aborted: signal.aborted }
    },
    boom: () => {
      throw new Error('handler exploded')
    },
    badResponse: () => ({ n: 'not a number' }) as never,
    noisy: (_payload, { log }) => {
      log.info('from a handler', { step: 1 })
    },
  }
  const runtime = runUtilityProcess(contract, { handlers, ...options }, environment)

  const received: ToMainMessage[] = []
  port1.on('message', (event: PortMessageEvent) => {
    received.push(event.data as ToMainMessage)
  })
  port1.start()

  const init: InitMessage = {
    kind: 'init',
    protocol: PROTOCOL_VERSION,
    name: 'transcriber',
    logLevel: 'debug',
  }
  return {
    runtime,
    received,
    mainPort: port1,
    parentPort,
    exit,
    reportError,
    init: async (overrides = {}) => {
      parentPort.deliver({ data: { ...init, ...overrides }, ports: [port2] })
      await settle()
    },
    send: async (message) => {
      port1.postMessage(message)
      await settle()
    },
    of: <K extends ToMainMessage['kind']>(kind: K) =>
      received.filter(
        (message): message is Extract<ToMainMessage, { kind: K }> => message.kind === kind,
      ),
  }
}

async function ready(options: Partial<UtilityRuntimeOptions<typeof contract>> = {}): Promise<Rig> {
  const rig = connect(options)
  await rig.init()
  return rig
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the handshake', () => {
  it('says nothing until the channel arrives, then says ready with its pid', async () => {
    const rig = connect()
    await settle()
    expect(rig.received).toEqual([])
    await rig.init()
    expect(rig.received).toEqual([{ kind: 'ready', pid: 777, protocol: PROTOCOL_VERSION }])
  })

  it('takes a channel that arrived before it was listening (the parent port queues)', async () => {
    const host = new FakeHost()
    const { port1, port2 } = host.createChannel()
    const parentPort = new FakeParentPort()
    // Main posts the channel while the child is still loading its script.
    parentPort.deliver({
      data: { kind: 'init', protocol: PROTOCOL_VERSION, name: 'x', logLevel: 'info' },
      ports: [port2],
    })
    const seen: unknown[] = []
    port1.on('message', (event: PortMessageEvent) => {
      seen.push(event.data)
    })
    port1.start()
    runUtilityProcess(
      contract,
      { handlers: partial({}) },
      { parentPort, pid: 5, exit: vi.fn(), reportError: vi.fn() },
    )
    await settle()
    expect(seen).toEqual([{ kind: 'ready', pid: 5, protocol: PROTOCOL_VERSION }])
  })

  it('ignores whatever else arrives on the parent port', async () => {
    const rig = await ready()
    rig.parentPort.deliver({
      data: { kind: 'init', protocol: 1, name: 'again', logLevel: 'info' },
      ports: [],
    })
    await settle()
    expect(rig.of('ready')).toHaveLength(1)
    expect(rig.exit).not.toHaveBeenCalled()
  })

  it('exits with code 1 when the first message is not an init message', async () => {
    const rig = connect()
    rig.parentPort.deliver({ data: { hello: 'world' }, ports: [] })
    await settle()
    expect(rig.exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(rig.reportError).toHaveBeenCalledWith(
      expect.stringContaining('not a channel'),
      expect.any(String),
    )
  })

  it('exits with code 1 when the init message brought no port', async () => {
    const rig = connect()
    rig.parentPort.deliver({
      data: { kind: 'init', protocol: PROTOCOL_VERSION, name: 'x', logLevel: 'info' },
    })
    await settle()
    expect(rig.exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(rig.reportError).toHaveBeenCalledWith(expect.any(String), 'no port came with it')
  })
})

describe('requests', () => {
  it('runs the handler and answers with its result', async () => {
    const rig = await ready()
    await rig.send({ kind: 'request', id: 1, type: 'add', payload: { a: 2, b: 3 } })
    expect(rig.of('result')).toEqual([{ kind: 'result', id: 1, value: { sum: 5 } }])
  })

  it('gives the handler the parsed payload, with the defaults of the schema applied', async () => {
    const add = vi.fn<Handlers['add']>(({ a, b }) => ({ sum: a + b }))
    const rig = await ready({ handlers: partial({ add }) })
    await rig.send({ kind: 'request', id: 1, type: 'add', payload: { a: 4 } })
    expect(add).toHaveBeenCalledWith(
      { a: 4, b: 1 },
      expect.objectContaining({ id: 1, type: 'add' }),
    )
    expect(rig.of('result')[0]?.value).toEqual({ sum: 5 })
  })

  it('answers an async handler when it is done, and runs several at a time', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const rig = await ready({
      handlers: partial({
        add: async ({ a }) => {
          if (a === 1) await gate
          return { sum: a }
        },
      }),
    })
    await rig.send({ kind: 'request', id: 1, type: 'add', payload: { a: 1 } })
    await rig.send({ kind: 'request', id: 2, type: 'add', payload: { a: 2 } })
    // The second finished while the first still waits.
    expect(rig.of('result').map((result) => result.id)).toEqual([2])
    release()
    await settle()
    expect(rig.of('result').map((result) => result.id)).toEqual([2, 1])
  })

  it('fails a request that has no handler, including a name that only the prototype has', async () => {
    const rig = await ready()
    await rig.send({ kind: 'request', id: 1, type: 'nope' })
    await rig.send({ kind: 'request', id: 2, type: 'constructor' })
    expect(rig.of('failure')).toEqual([
      {
        kind: 'failure',
        id: 1,
        error: { name: 'UnknownRequest', message: 'There is no handler for nope' },
      },
      {
        kind: 'failure',
        id: 2,
        error: { name: 'UnknownRequest', message: 'There is no handler for constructor' },
      },
    ])
  })

  it('fails a request whose payload does not match the contract, without running the handler', async () => {
    const add = vi.fn<Handlers['add']>(() => ({ sum: 0 }))
    const rig = await ready({ handlers: partial({ add }) })
    await rig.send({ kind: 'request', id: 1, type: 'add', payload: { a: 'two' } })
    expect(add).not.toHaveBeenCalled()
    expect(rig.of('failure')[0]?.error).toMatchObject({ name: 'InvalidRequest' })
    expect(rig.of('failure')[0]?.error.message).toContain('add: a:')
  })

  it('fails a request when the handler throws, and keeps running', async () => {
    const rig = await ready()
    await rig.send({ kind: 'request', id: 1, type: 'boom' })
    expect(rig.of('failure')[0]).toMatchObject({
      id: 1,
      error: { name: 'Error', message: 'handler exploded' },
    })
    await rig.send({ kind: 'request', id: 2, type: 'add', payload: { a: 1 } })
    expect(rig.of('result')).toHaveLength(1)
    expect(rig.exit).not.toHaveBeenCalled()
  })

  it('fails a request when the handler rejects with something that is not an error', async () => {
    const rig = await ready({
      // Not an Error, on purpose: JavaScript lets anything be thrown.
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      handlers: partial({ boom: () => Promise.reject('just text') }),
    })
    await rig.send({ kind: 'request', id: 1, type: 'boom' })
    expect(rig.of('failure')[0]?.error).toEqual({ name: 'NonError', message: 'just text' })
  })

  it('carries the registered code of a KeyrecError across the channel', async () => {
    const rig = await ready({
      handlers: partial({
        boom: () => {
          throw new KeyrecError('TRX_E_BAD_OUTPUT', 'whisper wrote garbage')
        },
      }),
    })
    await rig.send({ kind: 'request', id: 1, type: 'boom' })
    expect(rig.of('failure')[0]?.error).toMatchObject({
      name: 'KeyrecError',
      message: 'whisper wrote garbage',
      code: 'TRX_E_BAD_OUTPUT',
    })
  })

  it('fails a request whose result does not match the contract, and sends no result', async () => {
    const rig = await ready()
    await rig.send({ kind: 'request', id: 1, type: 'badResponse' })
    expect(rig.of('result')).toEqual([])
    expect(rig.of('failure')[0]?.error).toMatchObject({ name: 'InvalidResponse' })
  })

  it('answers a request that has no payload', async () => {
    const rig = await ready()
    await rig.send({ kind: 'request', id: 1, type: 'noisy' })
    expect(rig.of('result')).toEqual([{ kind: 'result', id: 1, value: undefined }])
  })
})

describe('aborting', () => {
  it('aborts the signal of the request that main gave up on, and drops its answer', async () => {
    const rig = await ready()
    await rig.send({ kind: 'request', id: 1, type: 'slow' })
    await rig.send({ kind: 'abort', id: 1 })
    expect(rig.of('result')).toEqual([])
    expect(rig.of('failure')).toEqual([])
  })

  it('drops the failure of an aborted request too', async () => {
    const rig = await ready({
      handlers: partial({
        slow: async (_payload, { signal }) => {
          await new Promise<void>((resolve) => {
            signal.addEventListener('abort', () => {
              resolve()
            })
          })
          throw new Error('cancelled')
        },
      }),
    })
    await rig.send({ kind: 'request', id: 1, type: 'slow' })
    await rig.send({ kind: 'abort', id: 1 })
    expect(rig.of('failure')).toEqual([])
  })

  it('ignores an abort for a request that is not running', async () => {
    const rig = await ready()
    await rig.send({ kind: 'abort', id: 99 })
    expect(rig.of('failure')).toEqual([])
    expect(rig.exit).not.toHaveBeenCalled()
  })

  it('only aborts the request that was named', async () => {
    const signals = new Map<number, AbortSignal>()
    const rig = await ready({
      handlers: partial({
        slow: (_payload, { id, signal }) => {
          signals.set(id, signal)
          return new Promise<never>(() => undefined)
        },
      }),
    })
    await rig.send({ kind: 'request', id: 1, type: 'slow' })
    await rig.send({ kind: 'request', id: 2, type: 'slow' })
    await rig.send({ kind: 'abort', id: 2 })
    expect(signals.get(1)?.aborted).toBe(false)
    expect(signals.get(2)?.aborted).toBe(true)
  })
})

describe('events', () => {
  it('sends an event with its validated payload, from a handler and from the runtime', async () => {
    const rig = await ready({
      handlers: partial({
        add: ({ a }, { emit }) => {
          emit('tick', { n: a })
          return { sum: a }
        },
      }),
    })
    await rig.send({ kind: 'request', id: 1, type: 'add', payload: { a: 3 } })
    rig.runtime.emit('tick', { n: 4 })
    await settle()
    expect(rig.of('event')).toEqual([
      { kind: 'event', type: 'tick', payload: { n: 3 } },
      { kind: 'event', type: 'tick', payload: { n: 4 } },
    ])
  })

  it('works when emit is taken off the runtime', async () => {
    const rig = await ready()
    const { emit } = rig.runtime
    emit('tick', { n: 1 })
    await settle()
    expect(rig.of('event')).toHaveLength(1)
  })

  it('does not send an event whose payload does not match, and logs why', async () => {
    const rig = await ready()
    rig.runtime.emit('tick', { n: 'one' } as never)
    await settle()
    expect(rig.of('event')).toEqual([])
    expect(rig.of('log')[0]).toMatchObject({
      level: 'error',
      msg: 'An event whose payload does not match the contract was not sent',
    })
  })

  it('does not send an event that the contract does not declare', async () => {
    const rig = await ready()
    rig.runtime.emit('tock' as never, {} as never)
    await settle()
    expect(rig.of('event')).toEqual([])
    expect(rig.of('log')[0]).toMatchObject({
      level: 'error',
      msg: 'An event that the contract does not declare was not sent',
    })
  })
})

describe('logging', () => {
  it('sends a line over the channel with its level, scope and fields', async () => {
    const rig = await ready()
    rig.runtime.log.child('whisper').child('stderr').warn('slow disk', { mbps: 3 })
    rig.runtime.log.info('plain')
    await settle()
    expect(rig.of('log')).toEqual([
      {
        kind: 'log',
        level: 'warn',
        scope: 'whisper.stderr',
        msg: 'slow disk',
        fields: { mbps: 3 },
      },
      { kind: 'log', level: 'info', scope: '', msg: 'plain' },
    ])
  })

  it('names the scope of a handler after its request', async () => {
    const rig = await ready()
    await rig.send({ kind: 'request', id: 1, type: 'noisy' })
    expect(rig.of('log')).toEqual([
      { kind: 'log', level: 'info', scope: 'noisy', msg: 'from a handler', fields: { step: 1 } },
    ])
  })

  it('exposes the scope of a logger', () => {
    const rig = connect()
    expect(rig.runtime.log.scope).toBe('')
    expect(rig.runtime.log.child('a').child('b').scope).toBe('a.b')
  })

  it('sends an error as its name, message, stack and code', async () => {
    const rig = await ready()
    rig.runtime.log.error('failed', { err: new KeyrecError('CAP_E_DISK'), code: 'CAP_E_DISK' })
    await settle()
    const [line] = rig.of('log')
    expect(line?.fields).toMatchObject({
      code: 'CAP_E_DISK',
      err: { name: 'KeyrecError', code: 'CAP_E_DISK' },
    })
  })

  it('leaves out what is below the level main asked for', async () => {
    const rig = connect()
    await rig.init({ logLevel: 'warn' })
    rig.runtime.log.debug('d')
    rig.runtime.log.info('i')
    rig.runtime.log.warn('w')
    rig.runtime.log.error('e')
    await settle()
    expect(rig.of('log').map((line) => line.msg)).toEqual(['w', 'e'])
  })

  it('keeps the lines logged before the channel was up, and sends them after ready', async () => {
    const rig = connect()
    rig.runtime.log.info('while loading', { n: 1 })
    await settle()
    expect(rig.received).toEqual([])
    await rig.init()
    expect(rig.received.map((message) => message.kind)).toEqual(['ready', 'log'])
    expect(rig.of('log')[0]?.msg).toBe('while loading')
  })

  it('keeps at most 100 lines for that moment', async () => {
    const rig = connect()
    for (let index = 0; index < 150; index += 1) rig.runtime.log.info(`line ${String(index)}`)
    await rig.init()
    expect(rig.of('log')).toHaveLength(100)
    expect(rig.of('log').at(-1)?.msg).toBe('line 99')
  })

  it('clips a long message and cleans the scope', async () => {
    const rig = await ready()
    rig.runtime.log.child('a b/c').info('m'.repeat(5_000))
    await settle()
    const [line] = rig.of('log')
    expect(line?.scope).toBe('a_b_c')
    expect(line?.msg).toHaveLength(2_000)
  })

  it('never throws, whatever it is given', async () => {
    const rig = await ready()
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(() => {
      rig.runtime.log.info('x', proxy)
      rig.runtime.log.info(undefined as unknown as string)
    }).not.toThrow()
  })

  it.each<UtilityLogLevel>(['debug', 'info', 'warn', 'error'])('has a %s method', async (level) => {
    const rig = await ready()
    rig.runtime.log[level]('hello')
    await settle()
    expect(rig.of('log')[0]).toMatchObject({ level, msg: 'hello' })
  })
})

describe('shutting down', () => {
  it('aborts the requests, runs onShutdown, closes the channel and exits with 0', async () => {
    const order: string[] = []
    let signal: AbortSignal | undefined
    const rig = await ready({
      handlers: partial({
        slow: (_payload, context) => {
          signal = context.signal
          return new Promise<never>(() => undefined)
        },
      }),
      onShutdown: async () => {
        order.push(`aborted=${String(signal?.aborted)}`)
        await settle()
        order.push('cleaned up')
      },
    })
    await rig.send({ kind: 'request', id: 1, type: 'slow' })
    await rig.send({ kind: 'shutdown' })
    await settle()
    expect(order).toEqual(['aborted=true', 'cleaned up'])
    expect(rig.exit).toHaveBeenCalledExactlyOnceWith(0)
    expect(rig.mainPort.closed).toBe(true)
  })

  it('exits at once when there is nothing to clean up', async () => {
    const rig = await ready()
    await rig.send({ kind: 'shutdown' })
    expect(rig.exit).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('exits even when onShutdown fails, and reports it', async () => {
    const rig = await ready({
      onShutdown: () => {
        throw new Error('cleanup broke')
      },
    })
    await rig.send({ kind: 'shutdown' })
    expect(rig.reportError).toHaveBeenCalledWith('onShutdown failed', expect.any(Error))
    expect(rig.exit).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('runs once, however many times it is asked', async () => {
    const onShutdown = vi.fn()
    const rig = await ready({ onShutdown })
    await rig.send({ kind: 'shutdown' })
    // Again, as a second message that was already on its way.
    rig.mainPort.postMessage({ kind: 'shutdown' })
    await settle()
    expect(onShutdown).toHaveBeenCalledTimes(1)
    expect(rig.exit).toHaveBeenCalledTimes(1)
  })

  it('fails a request that arrives while it shuts down', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const rig = await ready({ onShutdown: () => gate })
    await rig.send({ kind: 'shutdown' })
    await rig.send({ kind: 'request', id: 5, type: 'add', payload: { a: 1 } })
    expect(rig.of('failure')).toEqual([
      {
        kind: 'failure',
        id: 5,
        error: { name: 'ShuttingDown', message: 'The process is shutting down' },
      },
    ])
    release()
    await settle()
    expect(rig.exit).toHaveBeenCalledExactlyOnceWith(0)
  })

  it('runs the same sequence when the channel closes, because main is gone', async () => {
    const onShutdown = vi.fn()
    const rig = await ready({ onShutdown })
    rig.mainPort.close()
    await settle()
    expect(onShutdown).toHaveBeenCalledTimes(1)
    expect(rig.exit).toHaveBeenCalledExactlyOnceWith(0)
  })
})

describe('what main sends that is not a message', () => {
  it('is ignored, and said so in the log', async () => {
    const rig = await ready()
    await rig.send({ kind: 'dance' })
    await rig.send('hello')
    expect(rig.of('log').map((line) => line.msg)).toEqual([
      'Ignored an invalid message from the main process',
      'Ignored an invalid message from the main process',
    ])
    expect(rig.exit).not.toHaveBeenCalled()
  })
})

describe('when the channel cannot carry a message', () => {
  it('reports it on stderr and keeps running', async () => {
    const rig = await ready()
    // The process's end of the channel is the peer of the main port.
    const processPort = rig.mainPort.peer
    if (processPort === undefined) throw new Error('no peer')
    processPort.failNextPost = new Error('DataCloneError')
    rig.runtime.emit('tick', { n: 1 })
    await settle()
    expect(rig.reportError).toHaveBeenCalledWith(
      'A event message could not be sent',
      expect.any(Error),
    )
    expect(rig.exit).not.toHaveBeenCalled()
  })
})

describe('processEnvironment', () => {
  const original = Object.getOwnPropertyDescriptor(process, 'parentPort')

  afterEach(() => {
    if (original === undefined) Reflect.deleteProperty(process, 'parentPort')
    else Object.defineProperty(process, 'parentPort', original)
  })

  it('refuses to run outside a utility process, where there is no parent port', () => {
    Reflect.deleteProperty(process, 'parentPort')
    expect(() => processEnvironment()).toThrow(/process\.parentPort is missing/)
    expect(() => runUtilityProcess(contract, { handlers: partial({}) })).toThrow(/utility process/)
    Object.defineProperty(process, 'parentPort', { value: null, configurable: true })
    expect(() => processEnvironment()).toThrow(/process\.parentPort is missing/)
  })

  it('wraps process.parentPort, process.exit and stderr', () => {
    const parentPort = new FakeParentPort()
    Object.defineProperty(process, 'parentPort', { value: parentPort, configurable: true })
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    const environment = processEnvironment()
    expect(environment.parentPort).toBe(parentPort)
    expect(environment.pid).toBe(process.pid)

    environment.exit(3)
    expect(exit).toHaveBeenCalledExactlyOnceWith(3)

    environment.reportError('plain problem')
    environment.reportError('with a cause', new Error('why'))
    expect(consoleError).toHaveBeenNthCalledWith(1, '[keyrec] plain problem')
    expect(consoleError).toHaveBeenNthCalledWith(2, '[keyrec] with a cause:', expect.any(Error))
  })
})
