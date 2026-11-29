import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { KeyrecError } from '../../shared/errors'
import { defineUtilityContract } from '../../shared/utility/contract'
import type { ToProcessMessage } from '../../shared/utility/protocol'
import { runUtilityProcess, type UtilityHandlers } from '../../utility/runtime'
import { transcriberContract } from '../../utility/transcriber/contract'
import { createTranscriberHandlers } from '../../utility/transcriber/handlers'
import { createMemoryLogger, defaultHub } from '../log'
import { FakeChild, FakeHost, FakePort, type ChildProgram } from './fakeHost.testkit'

// ARCH-13: the spawner against a fake Electron host. The child side is the real runtime
// (src/utility/runtime.ts) run in this process, or a handwritten child where a test needs to do
// what the real one never would. tests/integration/utility runs the same thing in a real Electron.

const electron = vi.hoisted(() => ({
  utilityProcess: { fork: vi.fn() },
  MessageChannelMain: vi.fn(),
}))
vi.mock('electron', () => electron)

import {
  createUtilityProcess,
  disposeAllUtilityProcesses,
  isUtilityProcessError,
  UtilityProcessError,
  type CreateUtilityProcessOptions,
  type UtilityProcessDefinition,
  type UtilityProcessHandle,
  type UtilityStatus,
} from './spawn'

const MODULE_PATH = '/app/out/main/chunks/test-worker.js'

const testContract = defineUtilityContract({
  requests: {
    ping: {
      request: z.strictObject({ echo: z.string().optional() }).optional(),
      response: z.strictObject({
        pong: z.literal(true),
        pid: z.number(),
        echo: z.string().optional(),
      }),
    },
    slow: { request: z.void(), response: z.strictObject({ aborted: z.boolean() }) },
    boom: { request: z.strictObject({ code: z.string().optional() }), response: z.void() },
    count: {
      request: z.strictObject({ to: z.number().int() }),
      response: z.strictObject({ counted: z.number() }),
    },
  },
  events: {
    tick: { payload: z.strictObject({ n: z.number().int() }) },
  },
})

/** What a child runs: the real runtime, with handlers for the test contract. */
const serve: ChildProgram = (environment) => {
  runUtilityProcess(
    testContract,
    {
      handlers: {
        ping: (payload) => ({
          pong: true as const,
          pid: environment.pid,
          ...(payload?.echo === undefined ? {} : { echo: payload.echo }),
        }),
        slow: async (_payload, { signal }) => {
          await new Promise<void>((resolve) => {
            signal.addEventListener('abort', () => {
              resolve()
            })
          })
          return { aborted: signal.aborted }
        },
        boom: ({ code }) => {
          throw code === undefined
            ? new Error('handler exploded')
            : Object.assign(new Error('coded'), { code })
        },
        count: ({ to }, { emit }) => {
          for (let n = 1; n <= to; n += 1) emit('tick', { n })
          return { counted: to }
        },
      },
    },
    environment,
  )
}

type TestHandle = UtilityProcessHandle<typeof testContract>

/** Handlers for some of the requests only. */
const partial = (handlers: Partial<UtilityHandlers<typeof testContract>>) =>
  handlers as UtilityHandlers<typeof testContract>

interface Rig {
  readonly host: FakeHost
  readonly handle: TestHandle
  readonly records: ReturnType<typeof createMemoryLogger>['records']
  readonly statuses: UtilityStatus[]
}

function setup(
  overrides: Partial<UtilityProcessDefinition<typeof testContract>> = {},
  options: CreateUtilityProcessOptions = {},
  program: ChildProgram | null = serve,
): Rig {
  const host = new FakeHost()
  host.program = program ?? undefined
  const memory = createMemoryLogger('utility.test', { level: 'debug' })
  const handle = createUtilityProcess(
    {
      name: 'test',
      modulePath: MODULE_PATH,
      contract: testContract,
      errorCode: 'TRX_E_WHISPER_FAILED',
      ...overrides,
    },
    { host, logger: memory.logger, logLevel: 'debug', ...options },
  )
  const statuses: UtilityStatus[] = []
  handle.onStatus((status) => statuses.push(status))
  return { host, handle, records: memory.records, statuses }
}

/** Lets pending messages, streams and timers due within `ms` run. */
async function flush(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
}

/** What main posted on the channel of this child, in order. */
function sentToChild(child: FakeChild): ToProcessMessage[] {
  return (child.childPort.peer as FakePort).sent as ToProcessMessage[]
}

/** The error a promise rejected with. */
async function rejection(promise: Promise<unknown>): Promise<UtilityProcessError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof UtilityProcessError) return error
    throw error
  }
  throw new Error('the promise resolved')
}

/** A handle that has started and is ready. */
async function started(overrides: Partial<UtilityProcessDefinition<typeof testContract>> = {}) {
  const rig = setup(overrides)
  await rig.handle.start()
  return rig
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(async () => {
  const done = disposeAllUtilityProcesses()
  await vi.advanceTimersByTimeAsync(10_000)
  await done
  vi.useRealTimers()
  vi.restoreAllMocks()
  electron.utilityProcess.fork.mockReset()
  electron.MessageChannelMain.mockReset()
})

describe('the definition', () => {
  const base = {
    modulePath: MODULE_PATH,
    contract: testContract,
    errorCode: 'TRX_E_WHISPER_FAILED',
  } as const

  it.each(['', 'Test', 'two words', '1abc', 'under_score', 'x'.repeat(33)])(
    'refuses %j as a name',
    (name) => {
      expect(() => createUtilityProcess({ ...base, name })).toThrow(
        /not a valid utility process name/,
      )
    },
  )

  it('refuses a module path that is not absolute', () => {
    expect(() =>
      createUtilityProcess({ ...base, name: 'rel', modulePath: 'out/worker.js' }),
    ).toThrow(/absolute modulePath/)
  })

  it('refuses a contract that does not come from defineUtilityContract', () => {
    expect(() =>
      createUtilityProcess({
        ...base,
        name: 'raw',
        contract: { requests: {}, events: {} } as never,
      }),
    ).toThrow(/needs a contract/)
  })

  it('refuses an error code that is not registered', () => {
    expect(() =>
      createUtilityProcess({ ...base, name: 'code', errorCode: 'TRX_E_MADE_UP' as never }),
    ).toThrow(/registered errorCode/)
  })

  it.each([
    ['requestTimeoutMs', { requestTimeoutMs: 0 }],
    ['startTimeoutMs', { startTimeoutMs: -1 }],
    ['stopGraceMs', { stopGraceMs: Number.NaN }],
    ['restart.windowMs', { restart: { windowMs: 0 } }],
    ['restart.baseDelayMs', { restart: { baseDelayMs: -5 } }],
    ['restart.maxDelayMs', { restart: { maxDelayMs: 0 } }],
  ])('refuses a %s that is not a positive number', (name, change) => {
    expect(() => createUtilityProcess({ ...base, name: 'num', ...change })).toThrow(
      new RegExp(name.replace('.', '\\.')),
    )
  })

  it.each([-1, 1.5, Number.NaN])('refuses restart.maxRestarts %s', (maxRestarts) => {
    expect(() => createUtilityProcess({ ...base, name: 'max', restart: { maxRestarts } })).toThrow(
      /maxRestarts/,
    )
  })

  it('accepts restart: false and a maxRestarts of 0', () => {
    expect(() => createUtilityProcess({ ...base, name: 'off', restart: false })).not.toThrow()
    expect(() =>
      createUtilityProcess({ ...base, name: 'zero', restart: { maxRestarts: 0 } }),
    ).not.toThrow()
  })

  it('refuses a name that a live process already has, and frees it on dispose', async () => {
    const first = createUtilityProcess({ ...base, name: 'twice' })
    expect(() => createUtilityProcess({ ...base, name: 'twice' })).toThrow(/already exists/)
    await first.dispose()
    expect(() => createUtilityProcess({ ...base, name: 'twice' }).dispose()).not.toThrow()
  })

  it('does not free the name of a newer process when an older one with that name is disposed again', async () => {
    const first = createUtilityProcess({ ...base, name: 'again' })
    await first.dispose()
    const second = createUtilityProcess({ ...base, name: 'again' })
    await first.dispose()
    expect(() => createUtilityProcess({ ...base, name: 'again' })).toThrow(/already exists/)
    await second.dispose()
  })
})

describe('start', () => {
  it('forks nothing until it is asked to', () => {
    const { handle, host } = setup()
    expect(host.forks).toEqual([])
    expect(handle.state).toBe('stopped')
    expect(handle.pid).toBeUndefined()
    expect(handle.name).toBe('test')
    expect(handle.restarts).toBe(0)
  })

  it('forks the module, with a service name and piped output, and hands over the channel', async () => {
    const { handle, host } = setup()
    await handle.start()
    expect(host.forks).toEqual([
      {
        modulePath: MODULE_PATH,
        args: [],
        options: { serviceName: 'keyrec-test', stdio: 'pipe' },
      },
    ])
    const [init] = host.last.posted
    expect(init?.message).toEqual({ kind: 'init', protocol: 1, name: 'test', logLevel: 'debug' })
    expect(init?.transfer).toHaveLength(1)
  })

  it('passes the arguments, environment, working directory and exec arguments of the definition', async () => {
    const { handle, host } = setup({
      args: ['--model', 'base'],
      env: { KEYREC_X: '1' },
      cwd: '/work',
      execArgv: ['--max-old-space-size=512'],
    })
    await handle.start()
    const [{ args, options }] = host.forks as [(typeof host.forks)[number]]
    expect(args).toEqual(['--model', 'base'])
    expect(options.cwd).toBe('/work')
    expect(options.execArgv).toEqual(['--max-old-space-size=512'])
    // Added to the environment of this process, not instead of it.
    expect(options.env?.KEYREC_X).toBe('1')
    expect(options.env?.PATH ?? options.env?.Path).toBe(process.env.PATH ?? process.env.Path)
  })

  it('becomes ready, with the pid of the process, and says so', async () => {
    const { handle, host, statuses, records } = setup()
    await handle.start()
    expect(handle.state).toBe('ready')
    expect(handle.pid).toBe(host.last.pid)
    expect(statuses).toEqual([{ type: 'ready', pid: host.last.pid, restarted: false }])
    expect(records.find((record) => record.msg === 'The utility process is ready')).toMatchObject({
      level: 'info',
      scope: 'utility.test',
      data: { pid: host.last.pid, restarted: false },
    })
  })

  it('is safe to call when it is already ready, or while it is starting', async () => {
    const { handle, host } = setup()
    const first = handle.start()
    const second = handle.start()
    await Promise.all([first, second])
    await handle.start()
    expect(host.forks).toHaveLength(1)
  })

  it('tells the process the level of the main log, whatever form it is given in', async () => {
    const byLevel = setup({ name: 'level-a' }, { logLevel: 'warn' })
    await byLevel.handle.start()
    expect(byLevel.host.last.posted[0]?.message).toMatchObject({ logLevel: 'warn' })

    const byFunction = setup({ name: 'level-b' }, { logLevel: () => 'error' })
    await byFunction.handle.start()
    expect(byFunction.host.last.posted[0]?.message).toMatchObject({ logLevel: 'error' })
  })

  it('takes the level of the default log hub when none is given', async () => {
    const { handle, host } = setup({}, { logLevel: undefined })
    await handle.start()
    expect(host.last.posted[0]?.message).toMatchObject({ logLevel: defaultHub.getLevel() })
  })

  it('uses the Electron host, and its own logger, when none is given', async () => {
    const host = new FakeHost()
    host.program = serve
    electron.utilityProcess.fork.mockImplementation((modulePath: string, args: string[], options) =>
      host.fork(modulePath, args, options as never),
    )
    electron.MessageChannelMain.mockImplementation(function () {
      return host.createChannel()
    })
    const handle = createUtilityProcess({
      name: 'electron',
      modulePath: MODULE_PATH,
      contract: testContract,
      errorCode: 'TRX_E_WHISPER_FAILED',
    })
    await handle.start()
    expect(electron.utilityProcess.fork).toHaveBeenCalledExactlyOnceWith(
      MODULE_PATH,
      [],
      expect.objectContaining({ serviceName: 'keyrec-electron', stdio: 'pipe' }),
    )
    expect(electron.MessageChannelMain).toHaveBeenCalledTimes(1)
    await expect(handle.request('ping')).resolves.toMatchObject({ pong: true })
  })
})

describe('requests', () => {
  it('answers a request with the result of the handler in the process', async () => {
    const { handle, host } = await started()
    await expect(handle.request('ping', { echo: 'hello' })).resolves.toEqual({
      pong: true,
      pid: host.last.pid,
      echo: 'hello',
    })
  })

  it('takes a request that has no payload, with or without options', async () => {
    const { handle } = await started()
    await expect(handle.request('ping')).resolves.toMatchObject({ pong: true })
    const slow = rejection(handle.request('slow', undefined, { timeoutMs: 10 }))
    await flush(10)
    expect(await slow).toMatchObject({ kind: 'timeout' })
  })

  it('runs several requests at once and gives each its own answer', async () => {
    const { handle } = await started()
    const [first, second] = await Promise.all([
      handle.request('count', { to: 3 }),
      handle.request('count', { to: 5 }),
    ])
    expect([first.counted, second.counted]).toEqual([3, 5])
  })

  it('delivers the events of the process, in order, to every listener of that event', async () => {
    const { handle } = await started()
    const first: number[] = []
    const second: number[] = []
    handle.onEvent('tick', ({ n }) => first.push(n))
    handle.onEvent('tick', ({ n }) => second.push(n * 10))
    await handle.request('count', { to: 3 })
    expect(first).toEqual([1, 2, 3])
    expect(second).toEqual([10, 20, 30])
  })

  it('stops delivering to a listener that unsubscribed', async () => {
    const { handle } = await started()
    const seen: number[] = []
    const off = handle.onEvent('tick', ({ n }) => seen.push(n))
    await handle.request('count', { to: 1 })
    off()
    off()
    await handle.request('count', { to: 1 })
    expect(seen).toEqual([1])
  })

  it('keeps delivering when a listener throws, and logs it', async () => {
    const { handle, records } = await started()
    const seen: number[] = []
    handle.onEvent('tick', () => {
      throw new Error('listener bug')
    })
    handle.onEvent('tick', ({ n }) => seen.push(n))
    await handle.request('count', { to: 2 })
    expect(seen).toEqual([1, 2])
    expect(
      records.filter((record) => record.msg === 'A utility event listener threw'),
    ).toHaveLength(2)
  })

  describe('that cannot be made', () => {
    it('rejects a payload that does not match the contract, and sends nothing', async () => {
      const { handle, host } = await started()
      const error = await rejection(handle.request('count', { to: 'three' } as never))
      expect(error).toMatchObject({
        kind: 'invalid',
        utility: 'test',
        code: 'TRX_E_WHISPER_FAILED',
      })
      expect(error.details).toMatchObject({ request: 'count' })
      expect(sentToChild(host.last).filter((message) => message.kind === 'request')).toEqual([])
    })

    it('names the root of a payload that is the wrong type altogether', async () => {
      const { handle } = await started()
      const error = await rejection(handle.request('count', 'three' as never))
      expect(error).toMatchObject({ kind: 'invalid' })
      expect(error.details?.issues).toEqual(expect.stringContaining('(root)'))
    })

    it('rejects a request that the contract does not have, including an inherited name', async () => {
      const { handle } = await started()
      expect(await rejection(handle.request('missing' as never, undefined as never))).toMatchObject(
        { kind: 'invalid' },
      )
      expect(
        await rejection(handle.request('constructor' as never, undefined as never)),
      ).toMatchObject({
        kind: 'invalid',
      })
    })

    it('rejects a request made before the process was started', async () => {
      const { handle } = setup()
      expect(await rejection(handle.request('ping'))).toMatchObject({ kind: 'stopped' })
    })

    it('rejects a request that the channel cannot carry', async () => {
      const { handle, host } = await started()
      ;(host.last.childPort.peer as FakePort).failNextPost = new Error('DataCloneError')
      const error = await rejection(handle.request('ping'))
      expect(error).toMatchObject({ kind: 'invalid' })
      expect(error.message).toContain('cannot be sent')
      // The next one is fine.
      await expect(handle.request('ping')).resolves.toMatchObject({ pong: true })
    })
  })

  describe('that fail', () => {
    it('rejects with the failure of the handler, under the code of the definition', async () => {
      const { handle } = await started()
      const error = await rejection(handle.request('boom', {}))
      expect(error).toMatchObject({
        kind: 'handler',
        code: 'TRX_E_WHISPER_FAILED',
        message: 'handler exploded',
      })
      expect(error.details).toMatchObject({ request: 'boom', remoteName: 'Error' })
      expect(error.details?.remoteStack).toEqual(expect.stringContaining('handler exploded'))
    })

    it('keeps the code of the failure when it is a registered one, so a worker can pick its own', async () => {
      const { handle } = await started()
      const error = await rejection(handle.request('boom', { code: 'TRX_E_BAD_OUTPUT' }))
      expect(error).toMatchObject({ kind: 'handler', code: 'TRX_E_BAD_OUTPUT' })
    })

    it('falls back to the code of the definition for a code that is not registered, and keeps it as detail', async () => {
      const { handle } = await started()
      const error = await rejection(handle.request('boom', { code: 'ENOENT' }))
      expect(error).toMatchObject({ code: 'TRX_E_WHISPER_FAILED' })
      expect(error.details).toMatchObject({ remoteCode: 'ENOENT' })
    })

    it('is an instance of both UtilityProcessError and KeyrecError', async () => {
      const { handle } = await started()
      const error = await rejection(handle.request('boom', {}))
      expect(isUtilityProcessError(error)).toBe(true)
      expect(error).toBeInstanceOf(KeyrecError)
      expect(isUtilityProcessError(new Error('x'))).toBe(false)
    })

    it('rejects a response that does not match the contract', async () => {
      const { handle, host, records } = setup({}, {}, null)
      const starting = handle.start()
      host.last.ready()
      await starting
      const pending = handle.request('count', { to: 1 })
      await flush()
      host.last.say({ kind: 'result', id: 1, value: { counted: 'many' } })
      const error = await rejection(pending)
      expect(error).toMatchObject({ kind: 'protocol' })
      expect(records.some((record) => record.msg.includes('invalid response'))).toBe(true)
    })

    it('ignores an answer to a request nobody is waiting for', async () => {
      const { handle, host } = setup({}, {}, null)
      const starting = handle.start()
      host.last.ready()
      await starting
      host.last.say({ kind: 'result', id: 999, value: { counted: 1 } })
      host.last.say({ kind: 'failure', id: 998, error: { name: 'E', message: 'm' } })
      await flush()
      expect(handle.state).toBe('ready')
    })
  })

  describe('with a timeout', () => {
    it('rejects when the process does not answer in time, and tells it to stop working on it', async () => {
      const { handle, host } = await started({ requestTimeoutMs: 1_000 })
      const pending = rejection(handle.request('slow'))
      await flush(999)
      expect(handle.state).toBe('ready')
      await flush(1)
      const error = await pending
      expect(error).toMatchObject({ kind: 'timeout' })
      expect(error.message).toContain('1000 ms')
      expect(sentToChild(host.last).at(-1)).toEqual({ kind: 'abort', id: 1 })
      // The process is left running, and answers the next request.
      await expect(handle.request('ping')).resolves.toMatchObject({ pong: true })
    })

    it('lets a request choose its own limit, and never times out with Infinity', async () => {
      const { handle } = await started({ requestTimeoutMs: 1_000 })
      const long = handle.request('slow', undefined, { timeoutMs: Number.POSITIVE_INFINITY })
      const settled = vi.fn()
      void long.then(settled, settled)
      const short = rejection(handle.request('slow', undefined, { timeoutMs: 50 }))
      await flush(50)
      expect(await short).toMatchObject({ kind: 'timeout' })
      await flush(3_600_000)
      expect(settled).not.toHaveBeenCalled()
    })

    it('uses 30 seconds when nothing says otherwise', async () => {
      const { handle } = await started()
      const pending = rejection(handle.request('slow'))
      await flush(29_999)
      await flush(1)
      expect(await pending).toMatchObject({ kind: 'timeout' })
    })

    it('stops the clock when the answer arrives', async () => {
      const { handle } = await started({ requestTimeoutMs: 1_000 })
      await handle.request('ping')
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  describe('with an abort signal', () => {
    it('rejects when the signal fires, and tells the process to abort the work', async () => {
      const { handle, host } = await started()
      const controller = new AbortController()
      const pending = rejection(handle.request('slow', undefined, { signal: controller.signal }))
      await flush()
      controller.abort()
      expect(await pending).toMatchObject({ kind: 'aborted' })
      expect(sentToChild(host.last).at(-1)).toEqual({ kind: 'abort', id: 1 })
    })

    it('rejects at once, and sends nothing, when the signal has already fired', async () => {
      const { handle, host } = await started()
      const controller = new AbortController()
      controller.abort()
      expect(
        await rejection(handle.request('ping', undefined, { signal: controller.signal })),
      ).toMatchObject({
        kind: 'aborted',
      })
      expect(sentToChild(host.last).filter((message) => message.kind === 'request')).toEqual([])
    })

    it('stops listening to the signal once the request is answered', async () => {
      const { handle } = await started()
      const controller = new AbortController()
      const remove = vi.spyOn(controller.signal, 'removeEventListener')
      await handle.request('ping', undefined, { signal: controller.signal })
      expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    })

    it('does not send an abort for a request that has not been sent yet', async () => {
      const { handle, host } = setup()
      const controller = new AbortController()
      const starting = handle.start()
      const pending = rejection(handle.request('ping', undefined, { signal: controller.signal }))
      controller.abort()
      expect(await pending).toMatchObject({ kind: 'aborted' })
      await starting
      expect(sentToChild(host.last).filter((message) => message.kind !== 'shutdown')).toEqual([])
    })
  })

  describe('made while the process starts', () => {
    it('waits for the process, and is sent when it is ready', async () => {
      const { handle } = setup()
      const starting = handle.start()
      const pending = handle.request('ping', { echo: 'early' })
      await starting
      await expect(pending).resolves.toMatchObject({ echo: 'early' })
    })

    it('counts its timeout from the moment it was made', async () => {
      const { handle, host } = setup({ requestTimeoutMs: 500, startTimeoutMs: 60_000 }, {}, null)
      const starting = rejection(handle.start())
      const pending = rejection(handle.request('ping'))
      await flush(500)
      expect(await pending).toMatchObject({ kind: 'timeout' })
      expect(sentToChild(host.last)).toEqual([])
      // The process never got ready, so the start is still waiting: stopping ends it.
      await handle.stop()
      expect(await starting).toMatchObject({ kind: 'stopped' })
    })
  })
})

describe('what the process sends that it should not', () => {
  it('ignores a message that is not one of the protocol, and says so', async () => {
    const { handle, host, records } = setup({}, {}, null)
    const starting = handle.start()
    host.last.ready()
    await starting
    host.last.say({ kind: 'dance' })
    host.last.say('hello')
    await flush()
    expect(handle.state).toBe('ready')
    expect(
      records.filter(
        (record) => record.msg === 'Ignored an invalid message from the utility process',
      ),
    ).toHaveLength(2)
  })

  it('ignores an event that the contract does not declare', async () => {
    const { handle, host, records } = setup({}, {}, null)
    const starting = handle.start()
    host.last.ready()
    await starting
    const seen = vi.fn()
    handle.onEvent('tick', seen)
    host.last.say({ kind: 'event', type: 'tock', payload: {} })
    host.last.say({ kind: 'event', type: 'constructor', payload: {} })
    await flush()
    expect(seen).not.toHaveBeenCalled()
    expect(
      records.filter(
        (record) => record.msg === 'Ignored an event that the contract does not declare',
      ),
    ).toHaveLength(2)
  })

  it('ignores an event whose payload does not match its schema', async () => {
    const { handle, host, records } = setup({}, {}, null)
    const starting = handle.start()
    host.last.ready()
    await starting
    const seen = vi.fn()
    handle.onEvent('tick', seen)
    host.last.say({ kind: 'event', type: 'tick', payload: { n: 'one' } })
    await flush()
    expect(seen).not.toHaveBeenCalled()
    expect(
      records.some(
        (record) => record.msg === 'Ignored an event whose payload does not match the contract',
      ),
    ).toBe(true)
  })

  it('says ready with pid 0 for a process that has no pid to give', async () => {
    const { handle, host, statuses } = setup({}, {}, null)
    const starting = handle.start()
    host.last.pid = undefined
    host.last.ready()
    await starting
    expect(statuses).toEqual([{ type: 'ready', pid: 0, restarted: false }])
  })

  it('ignores a message that arrives after the process is gone', async () => {
    const { handle, host } = await started()
    const seen = vi.fn()
    handle.onEvent('tick', seen)
    const mainPort = host.last.childPort.peer as FakePort
    host.last.exit(1)
    // A message that was already on its way when the process died.
    mainPort.emit('message', { data: { kind: 'event', type: 'tick', payload: { n: 1 } } })
    await flush()
    expect(seen).not.toHaveBeenCalled()
  })

  it('ignores a second ready message', async () => {
    const { handle, host, statuses } = setup({}, {}, null)
    const starting = handle.start()
    host.last.ready()
    await starting
    host.last.say({ kind: 'ready', pid: 1, protocol: 1 })
    await flush()
    expect(statuses.filter((status) => status.type === 'ready')).toHaveLength(1)
  })
})

describe('what the process says is logged', () => {
  it('writes the log lines of the process under its scope', async () => {
    const { handle, host, records } = setup({}, {}, null)
    const starting = handle.start()
    host.last.ready()
    await starting
    host.last.say({
      kind: 'log',
      level: 'warn',
      scope: 'whisper',
      msg: 'slow disk',
      fields: { mbps: 3 },
    })
    await flush()
    expect(records.find((record) => record.msg === 'slow disk')).toMatchObject({
      level: 'warn',
      scope: 'utility.test.whisper',
      data: { mbps: 3 },
    })
  })

  it('writes what it prints: stdout as info, stderr as warn', async () => {
    const { handle, host, records } = await started()
    host.last.print('stdout', 'hello from stdout\n')
    host.last.print('stderr', 'Error: boom\n')
    await flush()
    expect(records.find((record) => record.msg === 'hello from stdout')).toMatchObject({
      level: 'info',
      scope: 'utility.test.stdout',
    })
    expect(records.find((record) => record.msg === 'Error: boom')).toMatchObject({
      level: 'warn',
      scope: 'utility.test.stderr',
    })
    expect(handle.state).toBe('ready')
  })

  it('keeps reading what the process printed just before it exited', async () => {
    const { host, handle, records } = await started({ restart: false })
    // The exit is reported while the last lines are still in the pipe.
    host.last.print('stderr', 'Error: boom\n    at run (worker.js:1:1)\n')
    host.last.exit(1)
    await flush()
    expect(
      records
        .filter((record) => record.scope === 'utility.test.stderr')
        .map((record) => record.msg),
    ).toEqual(['Error: boom', '    at run (worker.js:1:1)'])
    expect(handle.state).toBe('failed')
  })

  it('forwards the logger of a handler', async () => {
    const { handle, records } = setup({}, {}, (environment) => {
      runUtilityProcess(
        testContract,
        {
          handlers: partial({
            ping: (_payload, { log }) => {
              log.info('pinged', { who: 'handler' })
              return { pong: true, pid: environment.pid }
            },
          }),
        },
        environment,
      )
    })
    await handle.start()
    await handle.request('ping')
    expect(records.find((record) => record.msg === 'pinged')).toMatchObject({
      scope: 'utility.test.ping',
      data: { who: 'handler' },
    })
  })

  it('applies the rate limit of the definition options to what the process prints', async () => {
    const { host, handle, records } = setup(
      {},
      { forwarding: { lines: { burst: 1, perSecond: 1 }, now: () => 0 } },
    )
    await handle.start()
    host.last.print('stderr', 'one\ntwo\nthree\n')
    await flush()
    expect(
      records
        .filter((record) => record.scope === 'utility.test.stderr')
        .map((record) => record.msg),
    ).toEqual(['one'])
    expect(records.some((record) => record.msg.includes('rate limit reached'))).toBe(true)
  })
})

describe('a crash', () => {
  it('rejects the request that was running, reports the crash and starts the process again', async () => {
    const { handle, host, statuses, records } = await started()
    const firstPid = handle.pid
    const pending = rejection(handle.request('slow'))
    await flush()
    host.last.exit(139)

    const error = await pending
    expect(error).toMatchObject({ kind: 'crashed', code: 'TRX_E_WHISPER_FAILED' })
    expect(error.message).toContain('exit code 139')
    expect(error.details).toMatchObject({ exitCode: 139, cause: 'exit' })
    expect(handle.state).toBe('restarting')
    expect(handle.pid).toBeUndefined()
    expect(statuses.at(-1)).toEqual({
      type: 'crashed',
      exitCode: 139,
      cause: 'exit',
      inFlight: 1,
      restartInMs: 250,
    })
    expect(records.find((record) => record.msg === 'The utility process crashed')).toMatchObject({
      level: 'error',
      code: 'TRX_E_WHISPER_FAILED',
      data: { exitCode: 139, cause: 'exit', inFlight: 1, restartInMs: 250 },
    })

    await flush(249)
    expect(host.forks).toHaveLength(1)
    await flush(1)
    expect(host.forks).toHaveLength(2)
    expect(handle.state).toBe('ready')
    expect(handle.pid).toBeDefined()
    expect(handle.pid).not.toBe(firstPid)
    expect(handle.restarts).toBe(1)
    expect(statuses.at(-1)).toEqual({ type: 'ready', pid: handle.pid, restarted: true })
    await expect(handle.request('ping')).resolves.toMatchObject({ pong: true, pid: handle.pid })
  })

  it('is one crash whether the channel closes before or after the exit event', async () => {
    for (const order of ['exit-first', 'close-first'] as const) {
      const rig = setup({ name: `order-${order}` })
      rig.host.exitOrder = order
      await rig.handle.start()
      rig.host.last.exit(1)
      await flush()
      // Whichever came first, the process died: the cause is its exit, not a channel that was lost.
      expect(rig.statuses.filter((status) => status.type === 'crashed')).toEqual([
        { type: 'crashed', exitCode: 1, cause: 'exit', inFlight: 0, restartInMs: 250 },
      ])
      await flush(250)
      expect(rig.host.forks).toHaveLength(2)
    }
  })

  it('does not kill a process again just because its channel closed first', async () => {
    const { host } = await started()
    host.exitOrder = 'close-first'
    host.last.exitOrder = 'close-first'
    const child = host.last
    child.exit(1)
    await flush(5_000)
    expect(child.kills).toBe(0)
  })

  it('counts an exit with code 0 that nobody asked for as a crash too', async () => {
    const { handle, host, statuses } = await started()
    host.last.exit(0)
    await flush()
    expect(statuses.at(-1)).toMatchObject({ type: 'crashed', exitCode: 0 })
    expect(handle.state).toBe('restarting')
  })

  it('keeps the listeners it had, so that the new process reports to them', async () => {
    const { handle, host } = await started()
    const seen: number[] = []
    handle.onEvent('tick', ({ n }) => seen.push(n))
    host.last.exit(1)
    await flush(250)
    await handle.request('count', { to: 2 })
    expect(seen).toEqual([1, 2])
  })

  it('holds a request made while it restarts, and sends it when the process is back', async () => {
    const { handle, host } = await started()
    host.last.exit(1)
    await flush()
    const waiting = handle.request('ping', { echo: 'during' })
    await flush(250)
    await expect(waiting).resolves.toMatchObject({ echo: 'during' })
  })

  it('lets start() join a restart that is under way', async () => {
    const { handle, host } = await started()
    host.last.exit(1)
    await flush()
    const joined = handle.start()
    await flush(250)
    await joined
    expect(handle.state).toBe('ready')
    expect(host.forks).toHaveLength(2)
  })

  it('waits longer after every crash, up to a limit', async () => {
    const { handle, host, statuses } = await started({
      restart: { maxRestarts: 10, baseDelayMs: 100, maxDelayMs: 500 },
    })
    const delays: (number | undefined)[] = []
    for (let crash = 0; crash < 5; crash += 1) {
      host.last.exit(1)
      await flush()
      const status = statuses.at(-1)
      delays.push(status?.type === 'crashed' ? status.restartInMs : undefined)
      await flush(500)
    }
    expect(delays).toEqual([100, 200, 400, 500, 500])
    expect(handle.state).toBe('ready')
  })

  it('gives up after too many crashes within the window, and says so', async () => {
    const { handle, host, statuses, records } = await started({ restart: { maxRestarts: 2 } })
    host.last.exit(1)
    await flush(250)
    host.last.exit(1)
    await flush(500)
    expect(handle.state).toBe('ready')
    const waiting = handle.request('slow')
    const assertion = rejection(waiting)
    await flush()
    host.last.exit(1)

    expect(await assertion).toMatchObject({ kind: 'crashed' })
    expect(handle.state).toBe('failed')
    expect(statuses.slice(-2)).toEqual([
      { type: 'crashed', exitCode: 1, cause: 'exit', inFlight: 1, restartInMs: undefined },
      { type: 'failed', restarts: 2 },
    ])
    expect(
      records.some(
        (record) => record.msg === 'The utility process cannot be kept running; giving up',
      ),
    ).toBe(true)
    await flush(60_000)
    expect(host.forks).toHaveLength(3)
  })

  it('rejects requests as unavailable once it has failed, until start() is called again', async () => {
    const { handle, host } = await started({ restart: false })
    host.last.exit(1)
    await flush()
    expect(handle.state).toBe('failed')
    expect(await rejection(handle.request('ping'))).toMatchObject({ kind: 'unavailable' })
    await handle.start()
    expect(handle.state).toBe('ready')
    expect(handle.restarts).toBe(0)
    await expect(handle.request('ping')).resolves.toMatchObject({ pong: true })
  })

  it('fails the requests that were waiting for a restart that never comes', async () => {
    const { handle, host } = await started({ restart: { maxRestarts: 1 } })
    host.last.exit(1)
    await flush()
    // This one waits for the restart...
    const waiting = rejection(handle.request('ping'))
    // ...which crashes before it is ready, and uses up the budget.
    host.program = undefined
    await flush(250)
    host.last.exit(2)
    expect(await waiting).toMatchObject({ kind: 'unavailable', code: 'TRX_E_WHISPER_FAILED' })
    expect(handle.state).toBe('failed')
  })

  it('does not count crashes that are further apart than the window', async () => {
    const { handle, host } = await started({ restart: { maxRestarts: 1, windowMs: 10_000 } })
    for (let crash = 0; crash < 4; crash += 1) {
      host.last.exit(1)
      await flush(250)
      expect(handle.state).toBe('ready')
      await flush(10_000)
    }
    expect(host.forks).toHaveLength(5)
  })

  it('rejects a request that is running when the restart policy is off, and does not restart', async () => {
    const { handle, host, statuses } = await started({ restart: false })
    const pending = rejection(handle.request('slow'))
    await flush()
    host.last.exit(1)
    expect(await pending).toMatchObject({ kind: 'crashed' })
    expect(statuses.slice(-2)).toMatchObject([
      { type: 'crashed', restartInMs: undefined },
      { type: 'failed' },
    ])
    await flush(60_000)
    expect(host.forks).toHaveLength(1)
  })

  it('does not let a throwing status listener hide the crash', async () => {
    const { handle, host, records } = await started()
    handle.onStatus(() => {
      throw new Error('listener bug')
    })
    host.last.exit(1)
    await flush(250)
    expect(handle.state).toBe('ready')
    expect(records.some((record) => record.msg === 'A utility status listener threw')).toBe(true)
  })

  it('stops delivering to a status listener that unsubscribed', async () => {
    const { handle, host } = await started()
    const seen = vi.fn()
    const off = handle.onStatus(seen)
    off()
    host.last.exit(1)
    await flush()
    expect(seen).not.toHaveBeenCalled()
  })

  it('logs the fatal error that V8 reports, without its report, and handles the exit after it', async () => {
    const { handle, host, records } = await started()
    host.last.emit('error', 'FatalError', 'file.js:1', 'a very long diagnostic report with paths')
    host.last.exit(133)
    await flush()
    const record = records.find((entry) => entry.msg === 'The utility process hit a fatal error')
    expect(record).toMatchObject({
      level: 'error',
      data: { type: 'FatalError', location: 'file.js:1' },
    })
    expect(JSON.stringify(record)).not.toContain('diagnostic report')
    expect(handle.state).toBe('restarting')
  })

  it('ignores what an old process still says after it has been replaced', async () => {
    const { handle, host } = await started()
    const old = host.last
    old.exit(1)
    await flush(250)
    const seen = vi.fn()
    handle.onEvent('tick', seen)
    old.say({ kind: 'event', type: 'tick', payload: { n: 7 } })
    await flush()
    expect(seen).not.toHaveBeenCalled()
  })
})

describe('a process that does not start', () => {
  it('is not retried when it dies before it ever says ready, and start() rejects', async () => {
    const { handle, host, statuses } = setup({}, {}, null)
    const starting = rejection(handle.start())
    host.last.exit(1)
    const error = await starting
    expect(error).toMatchObject({ kind: 'start-failed', code: 'TRX_E_WHISPER_FAILED' })
    expect(error.message).toContain('exit code 1')
    expect(handle.state).toBe('failed')
    expect(statuses).toEqual([
      { type: 'crashed', exitCode: 1, cause: 'exit', inFlight: 0, restartInMs: undefined },
      { type: 'failed', restarts: 0 },
    ])
    await flush(60_000)
    expect(host.forks).toHaveLength(1)
  })

  it('can be started again after that, from scratch', async () => {
    const { handle, host } = setup({}, {}, null)
    const first = rejection(handle.start())
    host.last.exit(1)
    await first
    host.program = serve
    await handle.start()
    expect(handle.state).toBe('ready')
    expect(host.forks).toHaveLength(2)
  })

  it('kills a process that does not say ready in time, and rejects start()', async () => {
    const { handle, host, records, statuses } = setup({ startTimeoutMs: 2_000 }, {}, null)
    const starting = rejection(handle.start())
    await flush(1_999)
    expect(host.last.kills).toBe(0)
    await flush(1)
    expect(host.last.kills).toBe(1)
    expect(
      records.some(
        (record) => record.msg === 'The utility process did not become ready in time; killing it',
      ),
    ).toBe(true)
    expect(await starting).toMatchObject({ kind: 'start-failed' })
    expect(statuses[0]).toMatchObject({ type: 'crashed', cause: 'start-timeout' })
    expect(handle.state).toBe('failed')
  })

  it('stops the start timer once the process is ready', async () => {
    const { handle } = await started()
    expect(vi.getTimerCount()).toBe(0)
    expect(handle.state).toBe('ready')
  })

  it('rejects start() when fork throws, as it does before the app is ready', async () => {
    const { handle, host, records } = setup()
    host.forkError = new Error('Cannot call fork before app is ready')
    const error = await rejection(handle.start())
    expect(error).toMatchObject({ kind: 'start-failed' })
    expect(handle.state).toBe('failed')
    expect(
      records.find((record) => record.msg === 'The utility process could not be started'),
    ).toMatchObject({
      level: 'error',
      code: 'TRX_E_WHISPER_FAILED',
    })
    // The channel that was made for it is closed, not left open.
    expect(host.channels).toHaveLength(1)
    expect(host.channels[0]?.port1.closed).toBe(true)
    expect(host.channels[0]?.port2.closed).toBe(true)
  })

  it('kills a process whose channel could not be set up, and does not count its exit as a crash', async () => {
    const { handle, host, statuses } = setup(
      {},
      {
        logLevel: () => {
          throw new Error('cannot tell the level')
        },
      },
    )
    expect(await rejection(handle.start())).toMatchObject({ kind: 'start-failed' })
    const child = host.last
    expect(child.kills).toBe(1)
    expect(handle.state).toBe('failed')
    // The process exits after it was killed. That exit was expected: no second crash.
    await flush()
    expect(child.exited).toBe(true)
    expect(statuses.filter((status) => status.type === 'crashed')).toEqual([
      {
        type: 'crashed',
        exitCode: undefined,
        cause: 'spawn-failed',
        inFlight: 0,
        restartInMs: undefined,
      },
    ])
    expect(host.channels[0]?.port1.closed).toBe(true)
  })

  it('keeps trying when a restart fails to start, within the budget', async () => {
    const { handle, host, statuses } = await started({ restart: { maxRestarts: 3 } })
    host.forkError = new Error('out of processes')
    host.last.exit(1)
    await flush(250)
    expect(statuses.filter((status) => status.type === 'crashed')).toHaveLength(2)
    expect(statuses.at(-1)).toMatchObject({
      type: 'crashed',
      cause: 'spawn-failed',
      restartInMs: 500,
    })
    host.forkError = undefined
    await flush(500)
    expect(handle.state).toBe('ready')
  })

  it('counts a restart that crashes before it is ready, and retries it', async () => {
    const { handle, host, statuses } = await started()
    host.program = undefined
    host.last.exit(1)
    await flush(250)
    expect(handle.state).toBe('starting')
    host.last.exit(2)
    await flush()
    expect(statuses.at(-1)).toMatchObject({ type: 'crashed', exitCode: 2, restartInMs: 500 })
    host.program = serve
    await flush(500)
    expect(handle.state).toBe('ready')
  })

  describe('a channel that closes while the process keeps running', () => {
    // The real runtime exits when its channel closes, so these processes are handwritten: alive, and
    // deaf. (A process that is gone is reported by its exit, whichever comes first.)
    async function deaf() {
      const rig = setup({}, {}, null)
      const starting = rig.handle.start()
      rig.host.last.ready()
      await starting
      return rig
    }

    it('is killed after a moment, and that is handled as a crash for that cause', async () => {
      const { handle, host, statuses, records } = await deaf()
      host.last.childPort.close()
      // Let the close be delivered. The process may be about to be reported as exited, so it is
      // given a moment before it is killed.
      await flush()
      await flush(999)
      expect(host.last.kills).toBe(0)
      await flush(1)
      expect(host.last.kills).toBe(1)
      expect(
        records.some(
          (record) =>
            record.msg === 'The channel to the utility process closed while it was still running',
        ),
      ).toBe(true)
      expect(statuses.at(-1)).toMatchObject({ type: 'crashed', cause: 'channel-closed' })
      host.program = serve
      await flush(250)
      expect(handle.state).toBe('ready')
    })

    it('is not killed twice when the channel reports its close twice', async () => {
      const { host } = await deaf()
      const child = host.last
      child.childPort.close()
      await flush()
      ;(child.childPort.peer as FakePort).emit('close')
      await flush(1_000)
      expect(child.kills).toBe(1)
    })

    it('is left to the stop that is under way when it closes during one', async () => {
      const { handle, host } = await deaf()
      const child = host.last
      const stopping = handle.stop()
      child.childPort.close()
      await flush(5_000)
      await stopping
      // Killed once, by the stop that gave up waiting for it, not again for its channel.
      expect(child.kills).toBe(1)
      expect(handle.state).toBe('stopped')
    })
  })
})

describe('stop', () => {
  it('asks the process to finish, waits for it, and is not a crash', async () => {
    const { handle, host, statuses } = await started()
    const pending = rejection(handle.request('slow'))
    await flush()
    const stopping = handle.stop()
    expect(handle.state).toBe('stopping')
    expect(await pending).toMatchObject({ kind: 'stopped' })
    await stopping
    expect(handle.state).toBe('stopped')
    expect(handle.pid).toBeUndefined()
    expect(host.last.exited).toBe(true)
    expect(host.last.kills).toBe(0)
    expect(statuses.map((status) => status.type)).toEqual(['ready', 'stopped'])
    await flush(60_000)
    expect(host.forks).toHaveLength(1)
  })

  it('sends the shutdown message first, and nothing after it', async () => {
    const { handle, host } = await started()
    const child = host.last
    await handle.stop()
    expect(sentToChild(child)).toEqual([{ kind: 'shutdown' }])
  })

  it('returns the same promise for a stop that is under way, and resolves at once when stopped', async () => {
    const { handle } = await started()
    const first = handle.stop()
    expect(handle.stop()).toBe(first)
    await first
    await expect(handle.stop()).resolves.toBeUndefined()
  })

  it('has nothing to do for a process that was never started', async () => {
    const { handle, statuses } = setup()
    await handle.stop()
    expect(handle.state).toBe('stopped')
    expect(statuses).toEqual([])
  })

  it('kills a process that is still starting, and rejects the start', async () => {
    const { handle, host } = setup({}, {}, null)
    const starting = rejection(handle.start())
    await handle.stop()
    expect(await starting).toMatchObject({ kind: 'stopped' })
    expect(host.last.kills).toBe(1)
    expect(handle.state).toBe('stopped')
  })

  it('cancels a restart that is waiting for its delay', async () => {
    const { handle, host, statuses } = await started()
    host.last.exit(1)
    await flush()
    const joined = rejection(handle.start())
    await handle.stop()
    expect(await joined).toMatchObject({ kind: 'stopped' })
    await flush(60_000)
    expect(host.forks).toHaveLength(1)
    expect(handle.state).toBe('stopped')
    expect(statuses.at(-1)).toEqual({ type: 'stopped' })
  })

  it('moves a failed process to stopped', async () => {
    const { handle, host } = await started({ restart: false })
    host.last.exit(1)
    await flush()
    await handle.stop()
    expect(handle.state).toBe('stopped')
  })

  it('rejects requests that were waiting for a restart', async () => {
    const { handle, host } = await started()
    host.last.exit(1)
    await flush()
    const waiting = rejection(handle.request('ping'))
    await handle.stop()
    expect(await waiting).toMatchObject({ kind: 'stopped' })
  })

  it('can be started again afterwards', async () => {
    const { handle, host } = await started()
    await handle.stop()
    await handle.start()
    expect(handle.state).toBe('ready')
    expect(host.forks).toHaveLength(2)
    await expect(handle.request('ping')).resolves.toMatchObject({ pong: true })
  })

  it('lets a start() that arrives during the stop wait for it, and then starts', async () => {
    const { handle, host } = await started()
    const stopping = handle.stop()
    const starting = handle.start()
    await stopping
    await starting
    expect(handle.state).toBe('ready')
    expect(host.forks).toHaveLength(2)
  })

  describe('when the process does not leave', () => {
    // A child that answers `ready` and then ignores everything, and does not die when killed.
    async function stubborn() {
      const rig = setup({ stopGraceMs: 1_000 }, {}, null)
      rig.host.exitOnKill = false
      const starting = rig.handle.start()
      rig.host.last.ready()
      await starting
      return rig
    }

    it('kills it after the grace period, then sends SIGKILL, then stops waiting', async () => {
      const { handle, host, records, statuses } = await stubborn()
      const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
      const child = host.last
      const pid = child.pid
      const stopping = handle.stop()

      await flush(999)
      expect(child.kills).toBe(0)
      await flush(1)
      expect(child.kills).toBe(1)
      expect(
        records.some(
          (record) => record.msg === 'The utility process did not exit when asked; killing it',
        ),
      ).toBe(true)

      await flush(749)
      expect(kill).not.toHaveBeenCalled()
      await flush(1)
      expect(kill).toHaveBeenCalledExactlyOnceWith(pid, 'SIGKILL')

      await flush(1_249)
      expect(handle.state).toBe('stopping')
      await flush(1)
      await stopping
      expect(handle.state).toBe('stopped')
      expect(
        records.some(
          (record) =>
            record.msg === 'The utility process did not report its exit; no longer waiting for it',
        ),
      ).toBe(true)

      // The exit that was waited for finally arrives. It changes nothing.
      child.exit(0)
      await flush()
      expect(handle.state).toBe('stopped')
      expect(statuses.filter((status) => status.type === 'crashed')).toEqual([])
    })

    it('stops waiting as soon as the process does exit after the kill', async () => {
      const { handle, host } = await stubborn()
      vi.spyOn(process, 'kill').mockImplementation(() => true)
      const stopping = handle.stop()
      await flush(1_000)
      host.last.exit(0)
      await stopping
      expect(handle.state).toBe('stopped')
      // Only the wait for the last of its output is left, and that ends by itself.
      await flush(1_000)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('survives a kill() that throws and a SIGKILL that is refused', async () => {
      const { handle, host, records } = await stubborn()
      const refuse = vi.spyOn(process, 'kill').mockImplementation(() => {
        throw new Error('EPERM')
      })
      vi.spyOn(host.last, 'kill').mockImplementation(() => {
        throw new Error('already gone')
      })
      const stopping = handle.stop()
      await flush(1_000 + 750 + 1_250)
      await stopping
      expect(refuse).toHaveBeenCalled()
      expect(handle.state).toBe('stopped')
      expect(records.some((record) => record.msg === 'Killing the utility process failed')).toBe(
        true,
      )
    })

    it('does not send SIGKILL to a process whose pid is gone', async () => {
      const { handle, host } = await stubborn()
      const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
      const stopping = handle.stop()
      await flush(1_000)
      host.last.pid = undefined
      await flush(750)
      expect(kill).not.toHaveBeenCalled()
      await flush(1_250)
      await stopping
    })
  })
})

describe('dispose', () => {
  it('stops the process, and the handle can no longer be started or asked anything', async () => {
    const { handle } = await started()
    await handle.dispose()
    expect(handle.state).toBe('stopped')
    expect(await rejection(handle.start())).toMatchObject({ kind: 'stopped' })
    expect(await rejection(handle.request('ping'))).toMatchObject({ kind: 'stopped' })
  })

  it('tells its status listeners that it stopped, and then forgets them', async () => {
    const { handle } = await started()
    const seen = vi.fn()
    handle.onStatus(seen)
    await handle.dispose()
    expect(seen).toHaveBeenCalledExactlyOnceWith({ type: 'stopped' })
  })

  it('is fine for a process that was never started', async () => {
    const { handle } = setup()
    await expect(handle.dispose()).resolves.toBeUndefined()
  })

  it('is what disposeAllUtilityProcesses does to every live process, whatever state it is in', async () => {
    const running = setup({ name: 'running' })
    await running.handle.start()
    const idle = setup({ name: 'idle' })
    const crashed = setup({ name: 'crashed', restart: false })
    await crashed.handle.start()
    crashed.host.last.exit(1)
    await flush()

    await disposeAllUtilityProcesses()
    expect(running.handle.state).toBe('stopped')
    expect(idle.handle.state).toBe('stopped')
    expect(crashed.handle.state).toBe('stopped')
    expect(await rejection(running.handle.start())).toMatchObject({ kind: 'stopped' })
  })

  it('never rejects, even when a process cannot be stopped', async () => {
    const { handle } = await started()
    vi.spyOn(handle, 'dispose').mockRejectedValue(new Error('stuck'))
    await expect(disposeAllUtilityProcesses()).resolves.toBeUndefined()
  })
})

describe('the transcriber stub, which is what this task ships', () => {
  function transcriber() {
    const host = new FakeHost()
    host.program = (environment) => {
      runUtilityProcess(transcriberContract, { handlers: createTranscriberHandlers() }, environment)
    }
    const memory = createMemoryLogger('utility.transcriber', { level: 'debug' })
    const handle = createUtilityProcess(
      {
        name: 'transcriber',
        modulePath: '/app/out/main/chunks/transcriber.js',
        contract: transcriberContract,
        errorCode: 'TRX_E_WHISPER_FAILED',
      },
      { host, logger: memory.logger, logLevel: 'debug' },
    )
    return { host, handle, records: memory.records }
  }

  it('answers a ping with its own process id', async () => {
    const { handle } = transcriber()
    await handle.start()
    const pong = await handle.request('ping', { echo: 'round trip' })
    // The stub answers with `process.pid`. The fake child runs in this process, so that is the pid of
    // the test run; in a real utility process it is the pid of the child (tests/integration/utility).
    expect(pong).toEqual({ pong: true, pid: process.pid, echo: 'round trip' })
  })

  it('reports progress while a job runs, and the result when it is done', async () => {
    const { handle } = transcriber()
    await handle.start()
    const progress: { stage: string; pct: number | null }[] = []
    handle.onEvent('progress', ({ stage, pct }) => progress.push({ stage, pct }))
    const job = handle.request('work', { jobId: 'job-1', steps: 4, intervalMs: 100 })
    await flush(400)
    await expect(job).resolves.toEqual({ jobId: 'job-1', completedSteps: 4, cancelled: false })
    expect(progress).toEqual([
      { stage: 'loading-model', pct: null },
      { stage: 'transcribing', pct: 25 },
      { stage: 'transcribing', pct: 50 },
      { stage: 'transcribing', pct: 75 },
      { stage: 'transcribing', pct: 100 },
    ])
  })

  it('stops a job when the caller aborts it', async () => {
    const { handle } = transcriber()
    await handle.start()
    const controller = new AbortController()
    const job = rejection(
      handle.request(
        'work',
        { jobId: 'job-2', steps: 100, intervalMs: 100 },
        { signal: controller.signal },
      ),
    )
    await flush(250)
    controller.abort()
    expect(await job).toMatchObject({ kind: 'aborted' })
  })

  it('survives a crash in the middle of a job: the job is lost, the process is back, a ping works', async () => {
    const { handle, host, records } = transcriber()
    await handle.start()
    const before = handle.pid
    const progress: number[] = []
    handle.onEvent('progress', ({ pct }) => progress.push(pct ?? -1))
    const job = rejection(handle.request('work', { jobId: 'job-3', steps: 10, intervalMs: 100 }))
    await flush(250)
    host.last.exit(137)

    expect(await job).toMatchObject({ kind: 'crashed', code: 'TRX_E_WHISPER_FAILED' })
    expect(progress.length).toBeGreaterThan(0)
    await flush(250)
    expect(handle.state).toBe('ready')
    expect(handle.pid).not.toBe(before)
    expect(await handle.request('ping')).toMatchObject({ pong: true })
    expect(records.some((record) => record.msg === 'The utility process crashed')).toBe(true)
  })

  it('rejects a job that does not match its contract before anything is sent', async () => {
    const { handle } = transcriber()
    await handle.start()
    expect(
      await rejection(handle.request('work', { jobId: '', steps: 0, intervalMs: -1 })),
    ).toMatchObject({
      kind: 'invalid',
    })
  })
})
