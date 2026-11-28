import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  buildRegistry,
  defineContract,
  expectedApiKeys,
  registry,
  type KeyrecApi,
} from '../../src/shared/ipc/index.ts'
import { createContractKeyrec, createFakeKeyrec, type KeyrecSeed } from './helpers/fakeKeyrec'

interface Settings {
  theme: 'light' | 'dark'
}

interface Bridge {
  platform: string
  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<void>
  }
  recording: {
    send(event: string): void
    onSnapshot(listener: (snapshot: string) => void): () => void
    progress: { onUpdate(listener: (percent: number) => void): () => void }
  }
}

function makeFake() {
  return createFakeKeyrec<Bridge>({
    platform: 'win32',
    settings: { get: () => Promise.resolve({ theme: 'dark' }), set: () => Promise.resolve() },
    recording: {
      send: () => undefined,
      onSnapshot: () => () => undefined,
      progress: { onUpdate: () => () => undefined },
    },
  })
}

describe('createFakeKeyrec: functions and values', () => {
  it('turns every seeded function into a mock that runs the seed, and copies the rest', async () => {
    const { keyrec } = makeFake()

    expect(keyrec.platform).toBe('win32')
    expect(vi.isMockFunction(keyrec.settings.get)).toBe(true)
    expect(await keyrec.settings.get()).toEqual({ theme: 'dark' })
    expect(keyrec.settings.get).toHaveBeenCalledOnce()
  })

  it('lets a test set return values and assert calls with typed arguments', async () => {
    const { keyrec } = makeFake()
    keyrec.settings.get.mockResolvedValueOnce({ theme: 'light' })

    expect(await keyrec.settings.get()).toEqual({ theme: 'light' })
    expect(await keyrec.settings.get()).toEqual({ theme: 'dark' })
    await keyrec.settings.set({ theme: 'dark' })
    expect(keyrec.settings.set).toHaveBeenCalledExactlyOnceWith({ theme: 'dark' })
  })

  it('has only what the seed names, the way the real bridge has only the contract', () => {
    const { keyrec } = createFakeKeyrec<Bridge>({ platform: 'linux' })

    expect(Object.keys(keyrec)).toEqual(['platform'])
    expect((keyrec as Partial<Bridge>).settings).toBeUndefined()
  })

  it('works without a seed', () => {
    const { keyrec } = createFakeKeyrec()

    expect(keyrec).toEqual({})
  })

  it('does not share mocks between two fakes', () => {
    const one = makeFake()
    const two = makeFake()

    one.keyrec.recording.send('start')

    expect(one.keyrec.recording.send).toHaveBeenCalledOnce()
    expect(two.keyrec.recording.send).not.toHaveBeenCalled()
  })
})

describe('createFakeKeyrec: events', () => {
  it('stores the listener of an on<Event> method and delivers payloads with emit', () => {
    const { keyrec, emit, listenerCount } = makeFake()
    const first = vi.fn<(snapshot: string) => void>()
    const second = vi.fn<(snapshot: string) => void>()

    keyrec.recording.onSnapshot(first)
    keyrec.recording.onSnapshot(second)
    emit('recording.onSnapshot', 'recording')

    expect(first).toHaveBeenCalledExactlyOnceWith('recording')
    expect(second).toHaveBeenCalledExactlyOnceWith('recording')
    expect(listenerCount('recording.onSnapshot')).toBe(2)
    expect(keyrec.recording.onSnapshot).toHaveBeenCalledTimes(2)
  })

  it('returns an unsubscribe mock that stops the delivery', () => {
    const { keyrec, emit, listenerCount } = makeFake()
    const listener = vi.fn<(snapshot: string) => void>()

    const unsubscribe = keyrec.recording.onSnapshot(listener)
    unsubscribe()
    emit('recording.onSnapshot', 'idle')

    expect(vi.isMockFunction(unsubscribe)).toBe(true)
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(listener).not.toHaveBeenCalled()
    expect(listenerCount('recording.onSnapshot')).toBe(0)
  })

  it('finds events in nested namespaces and keeps paths apart', () => {
    const { keyrec, emit } = makeFake()
    const onSnapshot = vi.fn()
    const onUpdate = vi.fn<(percent: number) => void>()
    keyrec.recording.onSnapshot(onSnapshot)
    keyrec.recording.progress.onUpdate(onUpdate)

    emit('recording.progress.onUpdate', 40)

    expect(onUpdate).toHaveBeenCalledExactlyOnceWith(40)
    expect(onSnapshot).not.toHaveBeenCalled()
  })

  it('ignores an emit nobody listens to, and a listener that unsubscribes while being called', () => {
    const { keyrec, emit } = makeFake()
    emit('recording.onSnapshot', 'nobody home')

    const calls: string[] = []
    const unsubscribeSelf = keyrec.recording.onSnapshot(() => {
      calls.push('self')
      unsubscribeSelf()
    })
    keyrec.recording.onSnapshot(() => calls.push('other'))
    emit('recording.onSnapshot', 'x')

    expect(calls).toEqual(['self', 'other'])
  })

  it('rejects a listener that is not a function', () => {
    const { keyrec } = makeFake()

    expect(() => (keyrec.recording.onSnapshot as (listener: unknown) => unknown)(42)).toThrow(
      /keyrec\.recording\.onSnapshot: expected a listener function/,
    )
  })

  it('takes the subscription methods from `isEvent` when it is given', () => {
    const fake = createFakeKeyrec<{ bus: { listen(listener: (n: number) => void): () => void } }>(
      { bus: { listen: () => () => undefined } },
      { isEvent: (path) => path === 'bus.listen' },
    )
    const listener = vi.fn()

    fake.keyrec.bus.listen(listener)
    fake.emit('bus.listen', 7)

    expect(listener).toHaveBeenCalledExactlyOnceWith(7)
  })
})

describe('createFakeKeyrec: reset', () => {
  it('forgets calls and listeners, and keeps the implementations', async () => {
    const { keyrec, emit, reset, listenerCount } = makeFake()
    const listener = vi.fn()
    keyrec.recording.onSnapshot(listener)
    keyrec.recording.send('start')
    await keyrec.settings.get()

    reset()
    emit('recording.onSnapshot', 'x')

    expect(keyrec.recording.send).not.toHaveBeenCalled()
    expect(keyrec.recording.onSnapshot).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
    expect(listenerCount('recording.onSnapshot')).toBe(0)
    expect(await keyrec.settings.get()).toEqual({ theme: 'dark' })
  })
})

// The app's contracts, read at run time: these tests name no domain, so they keep working as
// domains come and go.
const invokeChannels = [...registry.invoke.values()]
const firstInvoke = invokeChannels[0]

type Tree = Record<string, Record<string, unknown>>

describe('createContractKeyrec', () => {
  it('has exactly the keys of the contract, the tree the preload has to expose', () => {
    const { keyrec } = createContractKeyrec()

    const tree = Object.fromEntries(
      Object.entries(keyrec as unknown as Tree).map(([namespace, members]) => [
        namespace,
        Object.keys(members).sort(),
      ]),
    )

    expect(tree).toEqual(expectedApiKeys(registry))
    expect(invokeChannels.length).toBeGreaterThan(0)
  })

  it('answers every invoke method with a promise of nothing, from a mock', async () => {
    const tree = createContractKeyrec().keyrec as unknown as Tree

    for (const info of invokeChannels) {
      const method = tree[info.namespace]?.[info.method]
      expect(vi.isMockFunction(method), info.channel).toBe(true)
      await expect((method as () => Promise<unknown>)(), info.channel).resolves.toBeUndefined()
    }
  })

  it('lets a seed replace the stub of a key', async () => {
    if (firstInvoke === undefined) throw new Error('the contract has no invoke channel')
    const seed = {
      [firstInvoke.namespace]: { [firstInvoke.method]: () => Promise.resolve('seeded') },
    } as unknown as KeyrecSeed<KeyrecApi>

    const tree = createContractKeyrec(seed).keyrec as unknown as Tree
    const method = tree[firstInvoke.namespace]?.[firstInvoke.method] as () => Promise<unknown>

    await expect(method()).resolves.toBe('seeded')
    expect(method).toHaveBeenCalledOnce()
  })

  it('refuses a key that the contract does not have', () => {
    if (firstInvoke === undefined) throw new Error('the contract has no invoke channel')
    const unknownNamespace = { nowhere: {} } as unknown as KeyrecSeed<KeyrecApi>
    const unknownMethod = {
      [firstInvoke.namespace]: { notAMethod: () => undefined },
    } as unknown as KeyrecSeed<KeyrecApi>

    expect(() => createContractKeyrec(unknownNamespace)).toThrow(
      'keyrec.nowhere is not in the contract',
    )
    expect(() => createContractKeyrec(unknownMethod)).toThrow(
      `keyrec.${firstInvoke.namespace}.notAMethod is not in the contract`,
    )
  })

  describe('with a contract that has event channels', () => {
    const demo = defineContract({
      invoke: { 'demo.echo': { request: z.string(), response: z.string() } },
      events: {
        'demo.tick': { payload: z.number() },
        'demo.reset': { payload: z.void() },
      },
    })
    const options = { registry: buildRegistry({ './demo.ts': demo }) }
    interface DemoBridge {
      demo: {
        echo(text: string): Promise<string>
        onTick(listener: (n: number) => void): () => void
        onReset(listener: () => void): () => void
      }
    }
    const make = () => {
      const fake = createContractKeyrec({}, options)
      return { ...fake, demo: (fake.keyrec as unknown as DemoBridge).demo }
    }

    it('names the keys the way the preload does: on<Event> for an event', () => {
      const { demo: bridge } = make()

      expect(Object.keys(bridge).sort()).toEqual(['echo', 'onReset', 'onTick'])
    })

    it('subscribes listeners, delivers payloads and unsubscribes', () => {
      const { demo: bridge, emit, listenerCount } = make()
      const onTick = vi.fn<(n: number) => void>()
      const onReset = vi.fn<() => void>()

      const stopTick = bridge.onTick(onTick)
      bridge.onReset(onReset)
      emit('demo.onTick', 3)
      emit('demo.onReset')

      expect(onTick).toHaveBeenCalledExactlyOnceWith(3)
      expect(onReset).toHaveBeenCalledOnce()
      expect(listenerCount('demo.onTick')).toBe(1)

      stopTick()
      emit('demo.onTick', 4)
      expect(onTick).toHaveBeenCalledOnce()
      expect(listenerCount('demo.onTick')).toBe(0)
    })

    it('does not mistake an invoke method for an event, whatever its name', async () => {
      const { demo: bridge, listenerCount } = make()

      await expect(bridge.echo('hi')).resolves.toBeUndefined()
      expect(listenerCount('demo.echo')).toBe(0)
    })
  })
})
