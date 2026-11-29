import { beforeEach, describe, expect, it, vi } from 'vitest'
import { expectedApiKeys, registry } from '../shared/ipc'

// ARCH-12: what the preload entry does with Electron. Always mock electron in unit tests: an
// unmocked import tries to download the Electron binary. The mock has exactly the two exports that
// a sandboxed preload may use here, so an `import { webFrame } from 'electron'` added to index.ts
// fails this file ("No export is defined on the mock").
const electron = vi.hoisted(() => ({
  contextBridge: { exposeInMainWorld: vi.fn<(key: string, api: unknown) => void>() },
  ipcRenderer: {
    invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(() =>
      Promise.resolve(undefined),
    ),
    on: vi.fn<(channel: string, listener: unknown) => void>(),
    removeListener: vi.fn<(channel: string, listener: unknown) => void>(),
    once: vi.fn(),
    send: vi.fn(),
    sendSync: vi.fn(),
    postMessage: vi.fn(),
  },
}))

vi.mock('electron', () => electron)

type Api = Record<string, Record<string, (...args: unknown[]) => unknown>>

const firstEvent = [...registry.events.values()][0]

/** Runs the preload entry, as Electron does for every page, and returns what it exposed. */
async function runPreload(): Promise<{ key: string; api: Api }> {
  vi.resetModules()
  await import('./index')
  expect(electron.contextBridge.exposeInMainWorld).toHaveBeenCalledTimes(1)
  const [key, api] = electron.contextBridge.exposeInMainWorld.mock.calls[0] ?? []
  return { key: key ?? '', api: api as Api }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('the preload entry', () => {
  it('exposes `window.keyrec`, once, and nothing else', async () => {
    const { key } = await runPreload()

    expect(key).toBe('keyrec')
    expect(electron.contextBridge.exposeInMainWorld).toHaveBeenCalledExactlyOnceWith(
      'keyrec',
      expect.any(Object),
    )
  })

  it('exposes exactly the keys that the contract gives window.keyrec', async () => {
    const { api } = await runPreload()

    const tree = Object.fromEntries(
      Object.entries(api).map(([namespace, members]) => [namespace, Object.keys(members).sort()]),
    )
    expect(tree).toEqual(expectedApiKeys(registry))
    // The ARCH-02 stub exposed the platform. The bridge is the contract and nothing besides it.
    expect(api).not.toHaveProperty('platform')
  })

  it('does not expose ipcRenderer, or any member of it, or the module that holds it', async () => {
    const { api } = await runPreload()
    const forbidden = new Set<unknown>([
      electron.ipcRenderer,
      electron.contextBridge,
      electron,
      ...Object.values(electron.ipcRenderer),
      ...Object.values(electron.contextBridge),
    ])

    const reachable: unknown[] = []
    const visit = (value: unknown): void => {
      reachable.push(value)
      if (typeof value === 'object' && value !== null) Object.values(value).forEach(visit)
    }
    visit(api)

    expect(reachable.some((value) => forbidden.has(value))).toBe(false)
    expect(api).not.toHaveProperty('ipcRenderer')
    expect(api).not.toHaveProperty('electron')
    expect(api).not.toHaveProperty('contextBridge')
  })

  it('answers a call with ipcRenderer.invoke(channel, payload): one argument at most', async () => {
    const { api } = await runPreload()
    const first = [...registry.invoke.values()][0]
    if (first === undefined) throw new Error('the contract has no invoke channel')
    const payload = { probe: true }

    await api[first.namespace]?.[first.method]?.(payload)

    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(first.channel, payload)
  })

  // The first event channel of the contract, whatever it is. A contract with none has nothing to
  // subscribe to (bridge.test.ts covers events with fixture contracts).
  it.skipIf(firstEvent === undefined)(
    'subscribes with ipcRenderer.on and hands the listener the payload only',
    async () => {
      const { api } = await runPreload()
      if (firstEvent === undefined) return
      const listener = vi.fn()

      const unsubscribe = api[firstEvent.namespace]?.[firstEvent.listener]?.(listener)

      expect(electron.ipcRenderer.on).toHaveBeenCalledExactlyOnceWith(
        firstEvent.channel,
        expect.any(Function),
      )
      const forward = electron.ipcRenderer.on.mock.calls[0]?.[1] as (...args: unknown[]) => void
      forward({ sender: 'the IpcRendererEvent' }, { n: 1 })
      expect(listener).toHaveBeenCalledExactlyOnceWith({ n: 1 })

      ;(unsubscribe as () => void)()
      expect(electron.ipcRenderer.removeListener).toHaveBeenCalledExactlyOnceWith(
        firstEvent.channel,
        forward,
      )
    },
  )
})
