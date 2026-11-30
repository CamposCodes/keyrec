import { describe, expect, it, vi, type Mock } from 'vitest'
import { z } from 'zod'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  ipcMain: {
    handle: vi.fn<(channel: string, listener: unknown) => void>(),
    removeHandler: vi.fn<(channel: string) => void>(),
  },
  BrowserWindow: { getAllWindows: vi.fn<() => unknown[]>(() => []) },
}))

vi.mock('electron', () => electron)

import {
  createOriginCheck,
  startIpcRouter,
  type InvokeEventLike,
  type IpcLogger,
  type IpcMainLike,
  type WebContentsLike,
} from '../../../src/main/ipc/router'
import { APP_ORIGIN } from '../../../src/main/security/protocol'
import { createKeyrecBridge, type BridgeIpc } from '../../../src/preload/bridge'
import {
  buildRegistry,
  defineContract,
  expectedApiKeys,
  IpcError,
  registry,
} from '../../../src/shared/ipc'

// ARCH-18, items 16 and 19 of the Electron security checklist (docs/plan/01-architecture-security.md,
// section 4): main answers only frames that show an app page, and the page gets window.keyrec and
// never ipcRenderer.
//
// The router and the bridge are built from the real registry of src/shared/ipc, so a domain that is
// added later is checked without anyone adding it here. The handlers are left out (`handlerFiles:
// {}`): what is tested is everything that happens before one is reached, which is what keeps a
// foreign frame away from it. That every IPC call goes through the router, and that ipcRenderer
// reaches no file but the preload, is source-policy.test.ts.

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

function fakeIpc(): { ipc: IpcMainLike; listeners: Map<string, Listener> } {
  const listeners = new Map<string, Listener>()
  return {
    listeners,
    ipc: {
      handle: (channel, listener) => {
        if (listeners.has(channel)) throw new Error(`a second handler for ${channel}`)
        listeners.set(channel, listener)
      },
      removeHandler: (channel) => {
        listeners.delete(channel)
      },
    },
  }
}

function recordingLogger(): {
  warn: Mock<IpcLogger['warn']>
  error: Mock<IpcLogger['error']>
} {
  return { warn: vi.fn<IpcLogger['warn']>(), error: vi.fn<IpcLogger['error']>() }
}

const APP_PAGE = `${APP_ORIGIN}/index.html`

/** The frames that a call can come from, apart from an app page. */
const FOREIGN_FRAMES: [string, InvokeEventLike['senderFrame']][] = [
  ['another host', { url: 'https://evil.example/' }],
  ['a host that starts with the app host', { url: 'app://keyrec.evil.example/index.html' }],
  ['the app host as a user name', { url: 'app://keyrec@evil.example/' }],
  ['credentials on the app host', { url: 'app://user:pw@keyrec/index.html' }],
  ['another port', { url: 'app://keyrec:8080/index.html' }],
  ['the app host over https', { url: 'https://keyrec/index.html' }],
  ['the dev server of a build that has none', { url: 'http://localhost:5173/' }],
  ['a file', { url: 'file:///C:/Users/someone/page.html' }],
  ['a child window, which reports no URL', { url: '' }],
  ['about:blank', { url: 'about:blank' }],
  ['a data URL', { url: 'data:text/html,<script>1</script>' }],
  ['a frame that is gone', null],
]

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error('the call was answered, and it should have been refused')
}

async function started() {
  const fake = fakeIpc()
  const logger = recordingLogger()
  const router = await startIpcRouter({
    registry,
    handlerFiles: {},
    ipc: fake.ipc,
    logger,
    trustedOrigins: [APP_ORIGIN],
    windows: () => [],
  })
  logger.warn.mockClear()
  logger.error.mockClear()
  return { router, fake, logger }
}

function from(frame: InvokeEventLike['senderFrame'], id = 7): InvokeEventLike {
  return { sender: { id }, senderFrame: frame }
}

describe('SEC-16 main answers only frames that show an app page', () => {
  it('registers a listener for every channel of the contract, and for nothing else', async () => {
    const { fake, router } = await started()
    expect(registry.invoke.size).toBeGreaterThan(10)
    expect([...fake.listeners.keys()].sort()).toEqual([...registry.invoke.keys()].sort())
    expect([...router.channels].sort()).toEqual([...registry.invoke.keys()].sort())
  })

  it.each(FOREIGN_FRAMES)(
    'refuses %s on every channel, with IPC_E_SENDER',
    async (_label, frame) => {
      const { fake, logger } = await started()
      const messages = new Set<string>()
      for (const [channel, listener] of fake.listeners) {
        const error = await rejection(listener(from(frame), undefined))
        expect(error, channel).toBeInstanceOf(IpcError)
        expect(error, channel).toMatchObject({ code: 'IPC_E_SENDER' })
        messages.add((error as Error).message)
      }
      // One message for every channel: a foreign frame learns nothing about what a channel takes.
      expect(messages.size).toBe(1)
      expect(logger.warn).toHaveBeenCalledTimes(fake.listeners.size)
      for (const [, fields] of logger.warn.mock.calls) {
        expect(fields).toMatchObject({ code: 'IPC_E_SENDER' })
      }
    },
  )

  it('looks at the sender first: a foreign frame that also sends a bad payload is refused as a foreign frame', async () => {
    const { fake } = await started()
    for (const [channel, listener] of fake.listeners) {
      const error = await rejection(listener(from({ url: 'https://evil.example/' }), 1, 2, 3))
      expect(error, channel).toMatchObject({ code: 'IPC_E_SENDER' })
    }
  })

  it('refuses a frame whose URL cannot be read, instead of trusting it', async () => {
    const { fake } = await started()
    const frame = {
      get url(): string {
        throw new Error('the frame is being destroyed')
      },
    }
    for (const [channel, listener] of fake.listeners) {
      const error = await rejection(listener(from(frame), undefined))
      expect(error, channel).toMatchObject({ code: 'IPC_E_SENDER' })
    }
  })

  it('does let an app page through to the next check, on every channel', async () => {
    // Two arguments is wrong for every channel, so the refusal now is IPC_E_PAYLOAD: the sender passed
    // and the payload check ran. (Without this, the refusals above could be a router that refuses all.)
    const { fake } = await started()
    for (const [channel, listener] of fake.listeners) {
      const error = await rejection(listener(from({ url: APP_PAGE }), 1, 2))
      expect(error, channel).toMatchObject({ code: 'IPC_E_PAYLOAD' })
    }
  })

  describe('which origins count as the app', () => {
    const trusted = createOriginCheck([APP_ORIGIN])

    it.each([
      APP_PAGE,
      `${APP_ORIGIN}/`,
      `${APP_ORIGIN}/capture.html`,
      `${APP_ORIGIN}/assets/x.js?v=1#h`,
    ])('trusts %s', (url) => {
      expect(trusted(url)).toBe(true)
    })

    it.each([
      ...FOREIGN_FRAMES.flatMap(([, frame]) => (frame === null ? [] : [frame.url])),
      '//keyrec/index.html',
      'keyrec',
      'not a url',
    ])('does not trust %j', (url) => {
      expect(trusted(url)).toBe(false)
    })

    it('does not trust a frame that has no URL', () => {
      expect(trusted(undefined)).toBe(false)
      expect(trusted(null)).toBe(false)
    })

    it('trusts the dev server only when it is named, and cannot be given anything that is not an origin', () => {
      expect(
        createOriginCheck([APP_ORIGIN, 'http://localhost:5173'])(
          'http://localhost:5173/index.html',
        ),
      ).toBe(true)
      expect(trusted('http://localhost:5173/index.html')).toBe(false)
      for (const bad of [
        'http://localhost:5173/path',
        'file:///x',
        'app://',
        'keyrec',
        'http://user@localhost:5173',
      ]) {
        expect(() => createOriginCheck([bad]), bad).toThrow()
      }
    })
  })

  describe('events (main to the page) go to app pages only', () => {
    const demo = defineContract({
      invoke: {},
      events: { 'demo.tick': { payload: z.number() } },
    })
    const fixture = buildRegistry({ './demo.ts': demo })

    function window(
      url: string,
      destroyed = false,
    ): WebContentsLike & { send: Mock<WebContentsLike['send']> } {
      return {
        id: 1,
        isDestroyed: () => destroyed,
        getURL: () => url,
        send: vi.fn<WebContentsLike['send']>(),
      }
    }

    it('sends an event to a window that shows an app page, and to no other', async () => {
      const app = window(APP_PAGE)
      const evil = window('https://evil.example/')
      const blank = window('about:blank')
      const gone = window(APP_PAGE, true)
      const router = await startIpcRouter({
        registry: fixture,
        handlerFiles: {},
        ipc: fakeIpc().ipc,
        logger: recordingLogger(),
        trustedOrigins: [APP_ORIGIN],
        windows: () => [app, evil, blank, gone],
      })
      expect(router.broadcast('demo.tick', 1)).toBe(1)
      expect(app.send).toHaveBeenCalledExactlyOnceWith('demo.tick', 1)
      for (const other of [evil, blank, gone]) expect(other.send).not.toHaveBeenCalled()
      router.dispose()
    })

    it('does not send an event that no contract declares, or a payload that does not match', async () => {
      const app = window(APP_PAGE)
      const router = await startIpcRouter({
        registry: fixture,
        handlerFiles: {},
        ipc: fakeIpc().ipc,
        logger: recordingLogger(),
        trustedOrigins: [APP_ORIGIN],
        windows: () => [app],
      })
      expect(router.broadcast('demo.other', 1)).toBe(0)
      expect(router.broadcast('demo.tick', 'not a number')).toBe(0)
      expect(app.send).not.toHaveBeenCalled()
      router.dispose()
    })
  })
})

// ---------------------------------------------------------------------------------------------------

/** The `ipcRenderer` that Electron has in the preload, as far as the bridge can use it. */
function fakeRenderer() {
  const registered: { channel: string; listener: (event: unknown, ...args: unknown[]) => void }[] =
    []
  const ipc = {
    invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(() =>
      Promise.resolve(undefined),
    ),
    on: vi.fn((channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
      registered.push({ channel, listener })
    }),
    removeListener: vi.fn(),
  } satisfies BridgeIpc
  return { ipc, registered }
}

/** Every key of an object and of what it holds, to any depth, including the ones that do not show up in a loop. */
function allKeys(value: unknown, seen = new Set<unknown>()): string[] {
  if (
    (typeof value !== 'object' && typeof value !== 'function') ||
    value === null ||
    seen.has(value)
  )
    return []
  seen.add(value)
  return Reflect.ownKeys(value).flatMap((key) => [
    String(key),
    ...allKeys(Reflect.get(value, key), seen),
  ])
}

describe('SEC-19 the page gets window.keyrec and never ipcRenderer', () => {
  const { ipc } = fakeRenderer()
  const api = createKeyrecBridge(registry, ipc)

  it('has exactly the namespaces and keys of the contract', () => {
    const tree = Object.fromEntries(
      Object.entries(api).map(([namespace, members]) => [
        namespace,
        Object.keys(members as object).sort(),
      ]),
    )
    expect(tree).toEqual(expectedApiKeys(registry))
  })

  it('has no key that could be, or lead to, ipcRenderer, Electron or Node', () => {
    const forbidden = new Set([
      'ipcRenderer',
      'ipc',
      'electron',
      'require',
      'process',
      'global',
      'globalThis',
      'window',
      'contextBridge',
      'shell',
      'remote',
      'webFrame',
      'sendSync',
      'sendTo',
      'sendToHost',
      'postMessage',
      'invoke',
      'send',
      'on',
      'once',
      'removeListener',
      'removeAllListeners',
    ])
    expect(allKeys(api).filter((key) => forbidden.has(key))).toEqual([])
  })

  it('has no function at the top: every function sits in a namespace, so there is no call that takes a channel name', () => {
    for (const [namespace, members] of Object.entries(api)) {
      expect(typeof members, namespace).toBe('object')
      for (const [key, member] of Object.entries(members as Record<string, unknown>)) {
        expect(typeof member, `${namespace}.${key}`).toBe('function')
      }
    }
  })

  it('is frozen, and so is every namespace: the page cannot replace a method', () => {
    expect(Object.isFrozen(api)).toBe(true)
    for (const members of Object.values(api)) expect(Object.isFrozen(members)).toBe(true)
  })

  it('calls main with a channel of the contract and at most one argument, and refuses a second argument itself', async () => {
    const { ipc: renderer } = fakeRenderer()
    const bridge = createKeyrecBridge(registry, renderer)
    const first = [...registry.invoke.values()][0]
    if (first === undefined) throw new Error('the registry has no channel')
    const method = (
      bridge as unknown as Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>
    )[first.namespace]?.[first.method]
    expect(method).toBeTypeOf('function')

    await method?.({ a: 1 })
    expect(renderer.invoke).toHaveBeenCalledExactlyOnceWith(first.channel, { a: 1 })

    renderer.invoke.mockClear()
    await expect(method?.(1, 2) ?? Promise.resolve()).rejects.toMatchObject({
      code: 'IPC_E_PAYLOAD',
    })
    expect(renderer.invoke).not.toHaveBeenCalled()
  })

  it('gives a listener the payload and not the event, whose sender would be ipcRenderer', () => {
    const { ipc: renderer, registered } = fakeRenderer()
    const bridge = createKeyrecBridge(registry, renderer)
    const info = [...registry.events.values()][0]
    if (info === undefined) throw new Error('the registry has no event')
    const subscribe = (
      bridge as unknown as Record<string, Record<string, (listener: unknown) => () => void>>
    )[info.namespace]?.[info.listener]
    const received: unknown[][] = []
    const unsubscribe = subscribe?.((...args: unknown[]) => {
      received.push(args)
    })
    expect(registered).toHaveLength(1)
    expect(registered[0]?.channel).toBe(info.channel)

    const event = { sender: { secret: 'ipcRenderer' }, senderId: 1 }
    registered[0]?.listener(event, { n: 1 })
    expect(received).toEqual([[{ n: 1 }]])
    expect(received.flat()).not.toContain(event)
    expect(JSON.stringify(received)).not.toContain('ipcRenderer')

    unsubscribe?.()
    expect(renderer.removeListener).toHaveBeenCalledExactlyOnceWith(
      info.channel,
      registered[0]?.listener,
    )
  })

  it('does not let a page subscribe with something that is not a function', () => {
    const { ipc: renderer } = fakeRenderer()
    const bridge = createKeyrecBridge(registry, renderer)
    const info = [...registry.events.values()][0]
    const subscribe = (
      bridge as unknown as Record<string, Record<string, (listener: unknown) => unknown>>
    )[info?.namespace ?? '']?.[info?.listener ?? '']
    const notFunctions: [string, unknown][] = [
      ['a string of code', 'alert(1)'],
      ['a number', 1],
      ['an object', {}],
      ['null', null],
      ['undefined', undefined],
    ]
    for (const [label, bad] of notFunctions) {
      expect(() => subscribe?.(bad), label).toThrow(TypeError)
    }
    expect(renderer.on).not.toHaveBeenCalled()
  })

  it('does not hand ipcRenderer to a failing call either: an error reaches the page as a message with a code', async () => {
    const { ipc: renderer } = fakeRenderer()
    renderer.invoke.mockRejectedValueOnce(
      Object.assign(
        new Error(
          "Error invoking remote method 'x.y': IpcError: IPC_E_SENDER: the caller is not an app page",
        ),
        {
          sender: { secret: 'ipcRenderer' },
        },
      ),
    )
    const bridge = createKeyrecBridge(registry, renderer)
    const first = [...registry.invoke.values()][0]
    const method = (
      bridge as unknown as Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>
    )[first?.namespace ?? '']?.[first?.method ?? '']
    const error = await rejection(method?.() ?? Promise.resolve())
    expect(error).toBeInstanceOf(Error)
    expect(allKeys(error)).not.toContain('sender')
    expect((error as Error).message).toBe('IPC_E_SENDER: the caller is not an app page')
  })
})
