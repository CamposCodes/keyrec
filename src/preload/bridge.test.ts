import type { IpcRenderer } from 'electron'
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { z } from 'zod'
import {
  buildRegistry,
  decodeIpcError,
  defineContract,
  expectedApiKeys,
  IpcError,
  registry as appRegistry,
  type KeyrecApi,
} from '../shared/ipc'
import { createKeyrecBridge, type BridgeChannels, type BridgeIpc } from './bridge'

// ARCH-12: the bridge that becomes `window.keyrec`. These tests run it against a fake `ipcRenderer`
// (a real EventEmitter, like Electron's, plus an `invoke` mock), with the real contract registry
// and with fixture contracts. preload-build.test.ts runs the built bundle, and the Playwright launch
// spec (tests/e2e/launch.spec.ts) checks `window.keyrec` in the real app.

/** Electron's `ipcRenderer` as far as the bridge goes: an emitter that also has `invoke`. */
class FakeIpcRenderer extends EventEmitter {
  readonly invoke = vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(() =>
    Promise.resolve(undefined),
  )

  /** What Electron does when main sends: every listener gets the event first, then the arguments. */
  deliver(channel: string, ...args: unknown[]): void {
    this.emit(channel, { sender: { secret: 'ipcRenderer' }, senderId: 1 }, ...args)
  }
}

const demo = defineContract({
  invoke: {
    'demo.echo': { request: z.strictObject({ text: z.string() }), response: z.string() },
    'demo.ping': { request: z.void(), response: z.void() },
  },
  events: {
    'demo.tick': { payload: z.number() },
    'demo.reset': { payload: z.void() },
  },
})
const tools = defineContract({
  invoke: { 'tools.version': { request: z.void(), response: z.string() } },
  events: { 'tools.progress': { payload: z.number() } },
})
const fixture = buildRegistry({ './demo.ts': demo, './tools.ts': tools })

// The shape of the fixture bridge, written out the way a renderer would type it.
interface FixtureBridge {
  demo: {
    echo(payload: { text: string }): Promise<string>
    ping(): Promise<void>
    onTick(listener: (n: number) => void): () => void
    onReset(listener: (payload: undefined) => void): () => void
  }
  tools: {
    version(): Promise<string>
    onProgress(listener: (n: number) => void): () => void
  }
}

function make(channels: BridgeChannels = fixture): {
  ipc: FakeIpcRenderer
  bridge: FixtureBridge
} {
  const ipc = new FakeIpcRenderer()
  return { ipc, bridge: createKeyrecBridge(channels, ipc) as unknown as FixtureBridge }
}

/** The keys of every namespace of a bridge, sorted: the tree that `expectedApiKeys` lists. */
function keyTree(bridge: object): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(bridge).map(([namespace, members]: [string, object]) => [
      namespace,
      Object.keys(members).sort(),
    ]),
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the key tree', () => {
  it('has exactly the keys that the contract gives window.keyrec, and nothing else', () => {
    const { bridge } = make()

    expect(keyTree(bridge)).toEqual(expectedApiKeys(fixture))
    expect(keyTree(bridge)).toEqual({
      demo: ['echo', 'onReset', 'onTick', 'ping'],
      tools: ['onProgress', 'version'],
    })
  })

  it('has exactly the keys of the real contracts in src/shared/ipc, with no `platform`', () => {
    const bridge = createKeyrecBridge(appRegistry, new FakeIpcRenderer())

    expect(keyTree(bridge)).toEqual(expectedApiKeys(appRegistry))
    expect(Object.keys(bridge)).not.toContain('platform')
    // The first real domain (ARCH-20) is there, so the comparison above is not about nothing.
    expect(keyTree(bridge)['log']).toContain('rendererError')
  })

  it('has a function for every key, and no other value', () => {
    const bridge = createKeyrecBridge(appRegistry, new FakeIpcRenderer())

    for (const [namespace, members] of Object.entries(bridge)) {
      expect(typeof members, namespace).toBe('object')
      for (const [key, member] of Object.entries(members as object)) {
        expect(typeof member, `${namespace}.${key}`).toBe('function')
      }
    }
    expect(Object.getOwnPropertySymbols(bridge)).toEqual([])
  })

  it('is empty for a contract without channels', () => {
    const { bridge } = make({ invoke: new Map(), events: new Map() })

    expect(Object.keys(bridge)).toEqual([])
  })

  it('freezes the bridge and every namespace', () => {
    const { bridge } = make()

    expect(Object.isFrozen(bridge)).toBe(true)
    expect(Object.isFrozen(bridge.demo)).toBe(true)
    expect(Object.isFrozen(bridge.tools)).toBe(true)
    expect(() => {
      ;(bridge.demo as { echo: unknown }).echo = () => 'replaced'
    }).toThrow(TypeError)
  })

  it('never hands out ipcRenderer, or one of its methods', () => {
    const ipc = new FakeIpcRenderer()
    const bridge = createKeyrecBridge(fixture, ipc)
    const forbidden = new Set<unknown>([
      ipc,
      ipc.invoke,
      ipc.on,
      ipc.once,
      ipc.emit,
      ipc.removeListener,
      ipc.removeAllListeners,
    ])

    const reachable: unknown[] = []
    const visit = (value: unknown): void => {
      reachable.push(value)
      if (typeof value === 'object' && value !== null) Object.values(value).forEach(visit)
    }
    visit(bridge)

    expect(reachable.some((value) => forbidden.has(value))).toBe(false)
    // The functions are the bridge's own: they are not `ipc.on` under another name.
    expect(bridge).not.toHaveProperty('ipcRenderer')
    expect(bridge).not.toHaveProperty('electron')
  })

  it('defines every key as an own property, whatever the name is', async () => {
    // `toString` and `constructor` are valid channel words and exist on every object.
    const registry = buildRegistry({
      './odd.ts': defineContract({
        invoke: {
          'constructor.valueOf': { request: z.void(), response: z.string() },
          'demo.toString': { request: z.void(), response: z.string() },
        },
        events: { 'demo.hasOwnProperty': { payload: z.number() } },
      }),
    })
    const { ipc, bridge } = make(registry)
    const odd = bridge as unknown as Record<string, Record<string, (...args: unknown[]) => unknown>>
    ipc.invoke.mockResolvedValue('value')

    expect(Object.keys(odd).sort()).toEqual(['constructor', 'demo'])
    expect(Object.keys(odd['demo'] ?? {}).sort()).toEqual(['onHasOwnProperty', 'toString'])
    await expect(odd['constructor']?.['valueOf']?.()).resolves.toBe('value')
    await expect(odd['demo']?.['toString']?.()).resolves.toBe('value')
    expect(ipc.invoke).toHaveBeenNthCalledWith(1, 'constructor.valueOf')
    expect(ipc.invoke).toHaveBeenNthCalledWith(2, 'demo.toString')
  })

  it('refuses two channels that would become one key', () => {
    // `x.progress` (event) subscribes as `onProgress`, which `x.onProgress` (invoke) already is.
    // buildRegistry refuses it for the real contracts; the bridge does not rely on that.
    const channels: BridgeChannels = {
      invoke: new Map([
        ['x.onProgress', { channel: 'x.onProgress', namespace: 'x', method: 'onProgress' }],
      ]),
      events: new Map([
        ['x.progress', { channel: 'x.progress', namespace: 'x', listener: 'onProgress' }],
      ]),
    }

    expect(() => createKeyrecBridge(channels, new FakeIpcRenderer())).toThrow(
      /window\.keyrec\.x\.onProgress would be defined twice \(channel x\.progress\)/,
    )
  })

  it('is typed as KeyrecApi, the type that the renderer sees', () => {
    const bridge = createKeyrecBridge(appRegistry, new FakeIpcRenderer())

    expectTypeOf(bridge).toEqualTypeOf<KeyrecApi>()
    // The real ipcRenderer fits the shape that the bridge asks of it.
    expectTypeOf<Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>>().toExtend<BridgeIpc>()
  })
})

describe('calls (ipcRenderer.invoke)', () => {
  it('sends the channel and the payload, and resolves with what main answered', async () => {
    const { ipc, bridge } = make()
    const payload = { text: 'hello' }
    ipc.invoke.mockResolvedValueOnce('HELLO')

    await expect(bridge.demo.echo(payload)).resolves.toBe('HELLO')

    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith('demo.echo', payload)
    // The very object: the bridge copies nothing (the context bridge and Electron's structured
    // clone do), and changes nothing.
    expect(ipc.invoke.mock.calls[0]?.[1]).toBe(payload)
  })

  it('sends no argument for a channel that has no payload', async () => {
    const { ipc, bridge } = make()

    await bridge.demo.ping()

    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith('demo.ping')
    expect(ipc.invoke.mock.calls[0]).toHaveLength(1)
  })

  it('sends at most one argument', async () => {
    const { ipc, bridge } = make()
    const loose = bridge.demo.echo as unknown as (...args: unknown[]) => Promise<string>

    await loose({ text: 'a' })
    await loose(undefined)
    await loose()

    // The router refuses a second argument (IPC_E_PAYLOAD), so the bridge never sends one.
    expect(ipc.invoke.mock.calls.map((call) => call.length)).toEqual([2, 2, 1])
  })

  it('answers a second argument as the router does, and does not call main', async () => {
    const { ipc, bridge } = make()
    const loose = bridge.demo.echo as unknown as (...args: unknown[]) => Promise<string>

    const failure: unknown = await loose({ text: 'a' }, { text: 'b' }).catch(
      (error: unknown) => error,
    )

    expect(failure).toBeInstanceOf(Error)
    expect(failure).toHaveProperty(
      'message',
      'IPC_E_PAYLOAD: demo.echo: expected at most one argument',
    )
    expect(decodeIpcError(failure)).toEqual({
      code: 'IPC_E_PAYLOAD',
      message: 'demo.echo: expected at most one argument',
    })
    expect(ipc.invoke).not.toHaveBeenCalled()
  })

  it('does not validate: main does, so a payload that is wrong still goes to main', async () => {
    const { ipc, bridge } = make()
    const loose = bridge.demo.echo as unknown as (payload: unknown) => Promise<string>
    const wrong = { text: 42, extra: true }

    await loose(wrong)

    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith('demo.echo', wrong)
  })

  it('returns a promise even for a call that fails at once', async () => {
    const { bridge } = make()
    const loose = bridge.demo.echo as unknown as (...args: unknown[]) => Promise<string>

    const call = loose(1, 2)

    expect(call).toBeInstanceOf(Promise)
    await expect(call).rejects.toThrow('IPC_E_PAYLOAD')
  })
})

describe('failed calls', () => {
  async function failureOf(rejection: unknown): Promise<unknown> {
    const { ipc, bridge } = make()
    ipc.invoke.mockRejectedValueOnce(rejection)
    return bridge.demo.echo({ text: 'x' }).catch((error: unknown) => error)
  }

  it("keeps the code and the detail, and drops Electron's wrapper around a remote error", async () => {
    // Recorded on Electron 45.5.0 (see tests/unit/ipc/core.test.ts): the rejection is a plain
    // Error, with `name: message` of what the handler threw behind a prefix.
    const failure = await failureOf(
      new Error(
        "Error invoking remote method 'demo.echo': IpcError: IPC_E_PAYLOAD: demo.echo: text: Invalid input: expected string, received number",
      ),
    )

    expect(failure).toBeInstanceOf(Error)
    expect(failure).toHaveProperty(
      'message',
      'IPC_E_PAYLOAD: demo.echo: text: Invalid input: expected string, received number',
    )
    expect(decodeIpcError(failure)).toEqual({
      code: 'IPC_E_PAYLOAD',
      message: 'demo.echo: text: Invalid input: expected string, received number',
    })
  })

  it('does the same for the domain codes that a handler throws', async () => {
    const failure = await failureOf(
      new Error(
        "Error invoking remote method 'demo.echo': KeyrecError: CAP_E_DISK: ENOSPC at chunk 42",
      ),
    )

    expect(failure).toHaveProperty('message', 'CAP_E_DISK: ENOSPC at chunk 42')
    expect(decodeIpcError(failure)).toEqual({ code: 'CAP_E_DISK', message: 'ENOSPC at chunk 42' })
  })

  it('rejects with an IpcError, which a context bridge then copies as an Error with a message', async () => {
    const failure = await failureOf(
      new Error("Error invoking remote method 'x.y': IpcError: IPC_E_SENDER: no"),
    )

    expect(failure).toBeInstanceOf(IpcError)
    expect(failure).toMatchObject({ code: 'IPC_E_SENDER', detail: 'no' })
  })

  it('keeps the message of an error that has no code, and does not invent one', async () => {
    const failure = await failureOf(new Error("No handler registered for 'demo.echo'"))

    expect(failure).toBeInstanceOf(Error)
    expect(failure).not.toBeInstanceOf(IpcError)
    // It names the channel already, so it is left as it is.
    expect(failure).toHaveProperty('message', "No handler registered for 'demo.echo'")
    expect(decodeIpcError(failure)).toBeUndefined()
  })

  it('names the channel in a failure that never left the preload', async () => {
    // What ipcRenderer.invoke rejects with for a payload that cannot be cloned (recorded on Electron
    // 45.5.0): a DataCloneError whose message says nothing about the call, and a bridged error has
    // no stack frames to say it instead.
    class DataCloneError extends Error {
      override readonly name = 'DataCloneError'
    }

    const failure = await failureOf(new DataCloneError('An object could not be cloned.'))

    expect(failure).toBeInstanceOf(Error)
    expect(failure).toHaveProperty('message', 'demo.echo: An object could not be cloned.')
    expect(decodeIpcError(failure)).toBeUndefined()
  })

  it('rejects with an Error whatever was thrown', async () => {
    expect(await failureOf('plain text')).toEqual(new Error('demo.echo: plain text'))
    expect(await failureOf(undefined)).toEqual(new Error('demo.echo: undefined'))
    expect(await failureOf({ code: 'CAP_E_DISK' })).toBeInstanceOf(Error)
    expect(decodeIpcError(await failureOf('TRX_E_BAD_OUTPUT: line 1'))).toEqual({
      code: 'TRX_E_BAD_OUTPUT',
      message: 'line 1',
    })
  })

  it('does not hand the original error on', async () => {
    const original = new Error("Error invoking remote method 'x': Error: boom")

    expect(await failureOf(original)).not.toBe(original)
  })
})

describe('events (ipcRenderer.on)', () => {
  it('subscribes to the channel, and calls the listener with the payload and nothing else', () => {
    const { ipc, bridge } = make()
    const listener = vi.fn<(n: number) => void>()

    bridge.demo.onTick(listener)
    ipc.deliver('demo.tick', 3)

    expect(ipc.listenerCount('demo.tick')).toBe(1)
    expect(listener).toHaveBeenCalledExactlyOnceWith(3)
    // One argument: not the IpcRendererEvent, whose `sender` would hand over ipcRenderer.
    expect(listener.mock.calls[0]).toHaveLength(1)
  })

  it('does not call a listener for an event it did not ask for', () => {
    const { ipc, bridge } = make()
    const tick = vi.fn()
    const progress = vi.fn()

    bridge.demo.onTick(tick)
    bridge.tools.onProgress(progress)
    ipc.deliver('tools.progress', 50)

    expect(tick).not.toHaveBeenCalled()
    expect(progress).toHaveBeenCalledExactlyOnceWith(50)
  })

  it('passes an event without a payload as an undefined payload', () => {
    const { ipc, bridge } = make()
    const listener = vi.fn<(payload: undefined) => void>()

    bridge.demo.onReset(listener)
    ipc.deliver('demo.reset', undefined)

    expect(listener).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it('ignores anything after the first argument that main sent', () => {
    const { ipc, bridge } = make()
    const listener = vi.fn()

    bridge.demo.onTick(listener)
    ipc.deliver('demo.tick', 1, 'second', { third: true })

    expect(listener.mock.calls[0]).toEqual([1])
  })

  it('returns a function that unsubscribes, and that is safe to call again', () => {
    const { ipc, bridge } = make()
    const listener = vi.fn()

    const unsubscribe = bridge.demo.onTick(listener)
    unsubscribe()
    unsubscribe()
    ipc.deliver('demo.tick', 1)

    expect(ipc.listenerCount('demo.tick')).toBe(0)
    expect(listener).not.toHaveBeenCalled()
  })

  it('lets two subscriptions, even of one listener, unsubscribe on their own', () => {
    const { ipc, bridge } = make()
    const listener = vi.fn<(n: number) => void>()

    const first = bridge.demo.onTick(listener)
    const second = bridge.demo.onTick(listener)
    ipc.deliver('demo.tick', 1)
    expect(listener).toHaveBeenCalledTimes(2)

    first()
    ipc.deliver('demo.tick', 2)
    expect(listener.mock.calls.map((call) => call[0])).toEqual([1, 1, 2])
    expect(ipc.listenerCount('demo.tick')).toBe(1)

    second()
    expect(ipc.listenerCount('demo.tick')).toBe(0)
  })

  it('keeps the other listeners working when one of them throws, and says so on the console', () => {
    const { ipc, bridge } = make()
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const boom = new Error('listener bug')
    const after = vi.fn()

    bridge.demo.onTick(() => {
      throw boom
    })
    bridge.demo.onTick(after)

    // A bare EventEmitter would throw here and skip `after`.
    expect(() => {
      ipc.deliver('demo.tick', 5)
    }).not.toThrow()
    expect(after).toHaveBeenCalledExactlyOnceWith(5)
    expect(log).toHaveBeenCalledExactlyOnceWith('[keyrec] a listener of demo.tick threw', boom)
  })

  it('refuses a listener that is not a function, and subscribes nothing', () => {
    const { ipc, bridge } = make()
    const subscribe = bridge.demo.onTick as unknown as (listener: unknown) => unknown

    for (const listener of [undefined, null, 'tick', {}, 42]) {
      expect(() => subscribe(listener)).toThrow(
        new TypeError('demo.tick: the listener must be a function'),
      )
    }
    expect(ipc.listenerCount('demo.tick')).toBe(0)
  })
})

describe('listeners and calls do not mix', () => {
  it('uses ipcRenderer.on for events only, and ipcRenderer.invoke for calls only', async () => {
    const { ipc, bridge } = make()
    const on = vi.spyOn(ipc, 'on')

    await bridge.tools.version()
    expect(on).not.toHaveBeenCalled()

    bridge.tools.onProgress(() => undefined)
    expect(on).toHaveBeenCalledExactlyOnceWith('tools.progress', expect.any(Function))
    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith('tools.version')
  })
})
