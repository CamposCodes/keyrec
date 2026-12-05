import type { ElectronApplication } from '@playwright/test'
import type { EventFilter, TestEvent } from '../../../src/main/testing/log'
import type { KeyrecTestBridge } from '../../../src/main/testing/types'

// Typed access to the test seams of the main process (TEST-02, src/main/testing, docs/plan/05 section
// 5.2) from a Playwright test. The seams live on `globalThis.__keyrecTest` inside the app, and
// `electronApp.evaluate` is the only way in, so every call is a round trip: the arguments go over
// as data, the function runs in main, and the answer comes back as data. All seam methods take and
// return plain JSON for that reason.
//
//   await seams.shell.calls('openExternal')        // [{ seq, method, args, at }, ...]
//   await seams.hotkeys.trigger('pause')           // runs the callback that the app registered
//   await seams.tray.snapshot()                    // tooltip, title, icon and menu of each tray
//   await seams.dialogs.next('showSaveDialog', { canceled: true })
//
// A method of a seam is a method here, with the same arguments, and returns a Promise of the same
// answer. The fixtures `stubs`, `osPermissions` and `faults` are small layers over `binaries`,
// `permissions` and `faults` of this object, with names that read well in a scenario.
//
// Which seams exist. All of them, with their defaults, unless `testConfig` says `false` for one
// (src/main/testing/config.ts); `faults` is always there; `clock` and `capabilities` only when
// `testConfig` has a section for them. Asking for a seam that is off fails with that sentence.

export type SeamName =
  | 'binaries'
  | 'permissions'
  | 'sources'
  | 'capabilities'
  | 'clock'
  | 'dialogs'
  | 'shell'
  | 'hotkeys'
  | 'tray'
  | 'network'
  | 'faults'
  | 'library'

type Handle<K extends SeamName> = NonNullable<KeyrecTestBridge[K]>

/** The methods of a handle, each answering with a Promise. Plain properties (a folder, a tag) stay out. */
export type RemoteSeam<T> = {
  [P in keyof T as T[P] extends (...args: never[]) => unknown ? P : never]: T[P] extends (
    ...args: infer A
  ) => infer R
    ? (...args: A) => Promise<Awaited<R>>
    : never
}

export type Seams = {
  readonly [K in SeamName]: RemoteSeam<Handle<K>>
} & {
  /** What the seams did, in order. `seam` and `name` narrow it. */
  events(filter?: EventFilter): Promise<TestEvent[]>
  clearEvents(): Promise<void>
  /** The configuration the app was started with, after the checks and with the defaults of the seams. */
  config(): Promise<NonNullable<KeyrecTestBridge['config']>>
}

interface SeamCall {
  readonly seam: string
  readonly method: string
  readonly args: readonly unknown[]
}

/**
 * Runs in the main process. It must not use anything from this file: Playwright sends the source of
 * the function, not its closure. Exported for the unit test, which runs it against a fake bridge.
 */
export function callSeam(_electron: unknown, call: SeamCall): unknown {
  const bridge = globalThis.__keyrecTest
  if (bridge === undefined) {
    throw new Error(
      'The app has no test seams: it was not started with KEYREC_TEST_CONFIG, or it is a production build.',
    )
  }
  const handle: unknown = Reflect.get(bridge, call.seam)
  if (typeof handle !== 'object' || handle === null) {
    throw new Error(
      `The ${call.seam} seam is off in this run: the test config has "${call.seam}": false, or no section for it.`,
    )
  }
  const method: unknown = Reflect.get(handle, call.method)
  if (typeof method !== 'function') {
    throw new TypeError(`The ${call.seam} seam has no method called ${call.method}.`)
  }
  return Reflect.apply(method, handle, [...call.args])
}

/** Runs in the main process, like `callSeam`. The top-level members of the bridge. */
export function callBridge(_electron: unknown, call: SeamCall): unknown {
  const bridge = globalThis.__keyrecTest
  if (bridge === undefined) {
    throw new Error(
      'The app has no test seams: it was not started with KEYREC_TEST_CONFIG, or it is a production build.',
    )
  }
  if (call.method === 'config') return bridge.config
  const method: unknown = Reflect.get(bridge, call.method)
  if (typeof method !== 'function') {
    throw new TypeError(`The test bridge has no method called ${call.method}.`)
  }
  return Reflect.apply(method, bridge, [...call.args])
}

function remoteSeam(getApp: () => Promise<ElectronApplication>, seam: SeamName): unknown {
  return new Proxy(
    {},
    {
      get(_target, property) {
        // A Promise looks for `then`: a seam is not one.
        if (typeof property !== 'string' || property === 'then') return undefined
        return async (...args: unknown[]) =>
          (await getApp()).evaluate(callSeam, { seam, method: property, args })
      },
    },
  )
}

const SEAM_NAMES: readonly SeamName[] = [
  'binaries',
  'permissions',
  'sources',
  'capabilities',
  'clock',
  'dialogs',
  'shell',
  'hotkeys',
  'tray',
  'network',
  'faults',
  'library',
]

/**
 * The seams of whichever app `getApp` resolves with now, so that a `relaunch` is followed without the
 * test fetching the object again.
 */
export function createSeams(getApp: () => Promise<ElectronApplication>): Seams {
  const bridgeCall =
    (method: string) =>
    async (...args: unknown[]) =>
      (await getApp()).evaluate(callBridge, { seam: '', method, args })
  const members: Record<string, unknown> = {
    events: bridgeCall('events'),
    clearEvents: bridgeCall('clearEvents'),
    config: bridgeCall('config'),
  }
  for (const name of SEAM_NAMES) members[name] = remoteSeam(getApp, name)
  return members as Seams
}
