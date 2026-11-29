import { decodeIpcError, IpcError, type KeyrecApi } from '../shared/ipc/core'

/**
 * The preload bridge (ARCH-12): builds `window.keyrec` from the IPC contract. The contract is
 * src/shared/ipc/*.ts; its vocabulary and the naming rules are in src/shared/ipc/core.ts, and the
 * main-process half is src/main/ipc/router.ts. `src/preload/index.ts` hands this the registry and
 * Electron's `ipcRenderer` and exposes the result. Nothing in here is written per domain: a new
 * domain file gets its `window.keyrec.<namespace>` members the next time the preload is built.
 *
 *   keyrec.<namespace>.<method>(payload?)    one `ipcRenderer.invoke` per call, returns its promise
 *   keyrec.<namespace>.on<Name>(listener)    subscribes to a main -> renderer event and returns
 *                                            the function that unsubscribes
 *
 * `window.keyrec` has exactly these members and nothing else: no `ipcRenderer`, no `electron`, no
 * `platform`. The compiler checks the renderer's side of it (`KeyrecApi`, src/renderer/types/
 * keyrec.d.ts); `expectedApiKeys(registry)` lists the keys the contract suite compares it with.
 *
 * Rules the bridge keeps, each of them tested in bridge.test.ts and seen working in the real app:
 *
 * - **At most one argument.** The router refuses a call with more than one argument
 *   (`IPC_E_PAYLOAD`), and the typed API has one parameter. The bridge answers a call with more
 *   than one the same way, without a round trip. A channel without a payload takes none.
 * - **The payload only.** An event listener is called with the payload and nothing else. Electron's
 *   listener gets an `IpcRendererEvent` first, whose `sender` would hand the page `ipcRenderer`
 *   (https://www.electronjs.org/docs/latest/tutorial/ipc, pattern 3), so it stops here. A listener
 *   that throws is reported on the console and does not keep the next one from running.
 * - **No validation, and no zod in this file.** Main validates every request, every response and
 *   every event payload against the contract's schemas (router.ts). A second check here would only
 *   add code to the one process that holds `ipcRenderer`, so a wrong payload goes to main and is
 *   refused there with `IPC_E_PAYLOAD`. (What index.ts imports to learn the channel names is
 *   another matter: see the note there.)
 * - **Errors carry their code in the message.** A rejected `invoke` reaches the preload as
 *   `Error invoking remote method 'x.y': IpcError: IPC_E_PAYLOAD: x.y: ...`, and the context bridge
 *   copies an error with its message only (no `code`, no stack frames). The bridge rejects with
 *   `<CODE>: <detail>`, which `decodeIpcError(error)` reads in the renderer.
 * - **Only `electron` is required.** A sandboxed preload cannot load anything else (no Node
 *   modules, no Buffer), so this file imports `../shared/ipc/core`, which is bundled in, and
 *   nothing from Node.
 */

/** The part of Electron's `ipcRenderer` that the bridge uses. `ipcRenderer` itself stays in here. */
export interface BridgeIpc {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown
  removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown
}

/** An invoke channel as the bridge sees it: its names, and none of its schemas. */
export interface BridgeInvokeChannel {
  readonly channel: string
  readonly namespace: string
  readonly method: string
}

/** An event channel as the bridge sees it. */
export interface BridgeEventChannel {
  readonly channel: string
  readonly namespace: string
  /** The `window.keyrec` key that subscribes: `on` + the capitalized method. */
  readonly listener: string
}

/**
 * What the bridge is generated from. The contract registry (`registry` of src/shared/ipc, a
 * `Registry`) fits as it is; a test can pass plain maps.
 */
export interface BridgeChannels {
  readonly invoke: ReadonlyMap<string, BridgeInvokeChannel>
  readonly events: ReadonlyMap<string, BridgeEventChannel>
}

type Listener = (payload: unknown) => unknown

function isListener(value: unknown): value is Listener {
  return typeof value === 'function'
}

/**
 * What the page sees of a failed call. A coded failure becomes `<CODE>: <detail>`, without the
 * wrapper that Electron puts around a remote error (the channel and the error class). Anything else
 * keeps its message, and gets the channel in front of it when it does not name it already: a
 * failure that never left the preload, such as "An object could not be cloned.", would otherwise
 * not say which call it was, and an error that crosses the context bridge has no stack frames left.
 */
function failureOf(channel: string, error: unknown): Error {
  const decoded = decodeIpcError(error)
  if (decoded !== undefined) return new IpcError(decoded.code, decoded.message)
  const message = error instanceof Error ? error.message : String(error)
  return new Error(message.includes(channel) ? message : `${channel}: ${message}`)
}

function invokeMember(ipc: BridgeIpc, channel: string): (...args: unknown[]) => Promise<unknown> {
  return async (...args) => {
    if (args.length > 1) {
      throw new IpcError('IPC_E_PAYLOAD', `${channel}: expected at most one argument`)
    }
    try {
      // `args` is the payload or nothing: the router sees at most one argument.
      return await ipc.invoke(channel, ...args)
    } catch (error) {
      throw failureOf(channel, error)
    }
  }
}

function listenMember(ipc: BridgeIpc, channel: string): (listener: unknown) => () => void {
  return (listener) => {
    if (!isListener(listener)) {
      throw new TypeError(`${channel}: the listener must be a function`)
    }
    // A new function for every subscription, so that each unsubscribes on its own, also when the
    // page subscribes the same listener twice. `_event` is dropped here, on purpose.
    const forward = (_event: unknown, ...payload: unknown[]): void => {
      try {
        listener(payload[0])
      } catch (error) {
        // One listener's bug must not stop the others that `ipcRenderer` calls after it.
        console.error(`[keyrec] a listener of ${channel} threw`, error)
      }
    }
    ipc.on(channel, forward)
    return () => {
      ipc.removeListener(channel, forward)
    }
  }
}

/**
 * Builds the object that is exposed as `window.keyrec`: one frozen object per namespace of the
 * contract, holding a function per invoke channel and an `on<Name>` function per event channel.
 * Throws if two channels would share a key, which `buildRegistry` already refuses for the real
 * registry.
 */
export function createKeyrecBridge(channels: BridgeChannels, ipc: BridgeIpc): KeyrecApi {
  const namespaces = new Map<string, Map<string, unknown>>()
  const define = (namespace: string, key: string, channel: string, member: unknown): void => {
    let members = namespaces.get(namespace)
    if (members === undefined) {
      members = new Map()
      namespaces.set(namespace, members)
    }
    if (members.has(key)) {
      throw new Error(
        `window.keyrec.${namespace}.${key} would be defined twice (channel ${channel})`,
      )
    }
    members.set(key, member)
  }

  for (const info of channels.invoke.values()) {
    define(info.namespace, info.method, info.channel, invokeMember(ipc, info.channel))
  }
  for (const info of channels.events.values()) {
    define(info.namespace, info.listener, info.channel, listenMember(ipc, info.channel))
  }

  // `fromEntries` defines own properties, whatever the names are. The shape is the contract's, which
  // the type system cannot follow through a loop, hence the assertion: bridge.test.ts compares the
  // keys with `expectedApiKeys`.
  const api = Object.fromEntries(
    [...namespaces].map(([namespace, members]) => [
      namespace,
      Object.freeze(Object.fromEntries(members)),
    ]),
  )
  return Object.freeze(api) as unknown as KeyrecApi
}
