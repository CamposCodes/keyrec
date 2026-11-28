import { vi, type Mock } from 'vitest'
import {
  expectedApiKeys,
  registry as appRegistry,
  type KeyrecApi,
  type Registry,
} from '../../../src/shared/ipc/index.ts'

// A fake of `window.keyrec`, the bridge the preload exposes (ARCH-12). Component and composable
// tests install it with `mountWithApp({ keyrec })`, or by hand with
// `vi.stubGlobal('keyrec', fake.keyrec)`.
//
// `createContractKeyrec()` is the one to use. It is generated from the IPC contract registry
// (ARCH-06, src/shared/ipc/*.ts) and typed as `KeyrecApi`: it has every key of the real bridge and
// nothing else, so a new domain shows up in it without an edit here, a test that names a channel
// that does not exist fails to compile, and the key tree is the one the contract suite expects of
// the preload. Every invoke method is a mock that resolves with `undefined`; every `on<Event>`
// method is a mock that subscribes a listener and returns an unsubscribe mock. A test replaces
// what it needs:
//
//   const fake = createContractKeyrec({
//     settings: { get: () => Promise.resolve({ theme: 'dark' }) },
//   })
//   fake.keyrec.settings.get.mockResolvedValueOnce({ theme: 'light' })    // typed from the contract
//   fake.emit('recording.onSnapshot', snapshot)                           // calls the listeners
//
// `createFakeKeyrec<B>(seed)` is the same fake over a shape the test describes itself, for a test
// of the fake or of code that takes some other bridge. Every function in the seed becomes a mock,
// objects nest, and anything else is copied as is. A method named `on<Event>` subscribes a listener
// (the contract's `eventListenerKey`); pass `isEvent` to change what counts as one.

/** The fake bridge: every function of `B` is a mock, every object a fake of its own. */
export type FakeBridge<B> = {
  [K in keyof B]: B[K] extends (...args: infer A) => infer R
    ? Mock<(...args: A) => R>
    : B[K] extends object
      ? FakeBridge<B[K]>
      : B[K]
}

/** What a test provides: implementations for the functions and values for the rest, all optional. */
export type KeyrecSeed<B> = {
  [K in keyof B]?: B[K] extends (...args: infer A) => infer R
    ? (...args: A) => R
    : B[K] extends object
      ? KeyrecSeed<B[K]>
      : B[K]
}

export interface FakeKeyrecOptions {
  /** Which dotted paths subscribe to events. Default: a last segment such as `onSnapshot`. */
  isEvent?: (path: string) => boolean
}

export interface FakeKeyrec<B extends object> {
  /** The fake `window.keyrec`. */
  readonly keyrec: FakeBridge<B>
  /** Delivers `payload` to every listener subscribed at `path`, such as `recording.onSnapshot`. */
  emit(path: string, ...payload: unknown[]): void
  /** How many listeners are subscribed at `path` right now. */
  listenerCount(path: string): number
  /** Clears the recorded calls of every mock and drops every listener. */
  reset(): void
}

const DEFAULT_IS_EVENT = /(?:^|\.)on[A-Z][^.]*$/

type Listener = (...payload: unknown[]) => unknown

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function createFakeKeyrec<B extends object>(
  seed: KeyrecSeed<B> = {},
  options: FakeKeyrecOptions = {},
): FakeKeyrec<B> {
  const isEvent = options.isEvent ?? ((path: string) => DEFAULT_IS_EVENT.test(path))
  const listeners = new Map<string, Set<Listener>>()
  const mocks: Mock[] = []

  function subscribe(path: string, listener: unknown): Mock {
    if (typeof listener !== 'function') {
      throw new TypeError(`keyrec.${path}: expected a listener function`)
    }
    const stored = listener as Listener
    const set = listeners.get(path) ?? new Set<Listener>()
    set.add(stored)
    listeners.set(path, set)
    const unsubscribe = vi.fn(() => {
      set.delete(stored)
    })
    mocks.push(unsubscribe)
    return unsubscribe
  }

  function build(node: Record<string, unknown>, prefix: string): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(node)) {
      const path = prefix === '' ? key : `${prefix}.${key}`
      if (typeof value === 'function' && isEvent(path)) {
        const mock = vi.fn((listener: unknown) => subscribe(path, listener))
        mocks.push(mock)
        out[key] = mock
      } else if (typeof value === 'function') {
        const mock = vi.fn(value as (...args: unknown[]) => unknown)
        mocks.push(mock)
        out[key] = mock
      } else if (isPlainObject(value)) {
        out[key] = build(value, path)
      } else {
        out[key] = value
      }
    }
    return out
  }

  return {
    keyrec: build(seed, '') as unknown as FakeBridge<B>,
    emit(path, ...payload) {
      for (const listener of [...(listeners.get(path) ?? [])]) listener(...payload)
    },
    listenerCount(path) {
      return listeners.get(path)?.size ?? 0
    },
    reset() {
      for (const mock of mocks) mock.mockClear()
      listeners.clear()
    },
  }
}

export interface ContractKeyrecOptions {
  /** The contract registry to build from. Default: the app's, every domain file of src/shared/ipc. */
  registry?: Registry
}

/**
 * The fake of the real `window.keyrec`: every key of the contract registry, nothing else. `seed`
 * replaces the stub of a key; naming a key that is not in the contract throws, and does not
 * compile.
 */
export function createContractKeyrec(
  seed: KeyrecSeed<KeyrecApi> = {},
  options: ContractKeyrecOptions = {},
): FakeKeyrec<KeyrecApi> {
  const registry = options.registry ?? appRegistry
  const listenerPaths = new Set<string>()
  for (const info of registry.events.values()) {
    listenerPaths.add(`${info.namespace}.${info.listener}`)
  }

  // A stub for every key of the contract: an invoke answers with nothing, a listener subscribes.
  const stubs: Record<string, Record<string, unknown>> = {}
  for (const [namespace, names] of Object.entries(expectedApiKeys(registry))) {
    stubs[namespace] = Object.fromEntries(
      names.map((name) => [
        name,
        listenerPaths.has(`${namespace}.${name}`)
          ? () => () => undefined
          : () => Promise.resolve(undefined),
      ]),
    )
  }

  for (const [namespace, members] of Object.entries<unknown>(seed)) {
    const known = stubs[namespace]
    if (known === undefined || !isPlainObject(members)) {
      throw new Error(`keyrec.${namespace} is not in the contract`)
    }
    for (const [name, implementation] of Object.entries(members)) {
      if (!(name in known)) throw new Error(`keyrec.${namespace}.${name} is not in the contract`)
      known[name] = implementation
    }
  }

  return createFakeKeyrec<KeyrecApi>(stubs, {
    isEvent: (path) => listenerPaths.has(path),
  })
}
