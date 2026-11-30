import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => {
  const makeSession = () => ({
    protocol: { handle: vi.fn<(scheme: string, handler: unknown) => void>() },
    webRequest: { onHeadersReceived: vi.fn() },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(),
  })
  return {
    makeSession,
    protocol: { registerSchemesAsPrivileged: vi.fn<(schemes: unknown[]) => void>() },
    session: { defaultSession: makeSession() },
    app: { on: vi.fn<(event: string, listener: (...args: unknown[]) => void) => void>() },
    webContents: { getAllWebContents: vi.fn<() => unknown[]>(() => []) },
    shell: { openExternal: vi.fn<(url: string) => Promise<void>>() },
  }
})

vi.mock('electron', () => ({
  protocol: electron.protocol,
  session: electron.session,
  app: electron.app,
  webContents: electron.webContents,
  shell: electron.shell,
}))

import { collectModules, DEFAULT_ORDER } from '../../../src/main/lifecycle'
import securityNav from '../../../src/main/modules/security-nav'
import securityPermissions from '../../../src/main/modules/security-permissions'
import securityProtocol from '../../../src/main/modules/security-protocol'

// ARCH-18: the policies of ARCH-08, ARCH-09 and ARCH-10 do nothing until the three modules that wire
// them into Electron run. A module that is deleted, renamed, or that stops doing its work in `init` or
// `ready` leaves the app running with Electron's defaults: every permission granted, every navigation
// followed, no Content-Security-Policy. The policies are tested on their own (content.test.ts,
// permissions.test.ts, navigation.test.ts); this file is that they are put in place, and in time.
//
// (src/main/lifecycle.ts stops the app with exit code 1 when a hook throws, so that a security module
// that fails to load is not skipped. A module that is not there is not a hook that throws.)

beforeEach(() => {
  electron.protocol.registerSchemesAsPrivileged.mockReset()
  electron.session.defaultSession = electron.makeSession()
  electron.app.on.mockReset()
  electron.webContents.getAllWebContents.mockReset().mockReturnValue([])
  vi.stubEnv('ELECTRON_RENDERER_URL', '')
})

/** The listener that the code registered on `app` for an event. */
function listenerOn(event: string): (...args: unknown[]) => void {
  const call = electron.app.on.mock.calls.find(([name]) => name === event)
  if (call === undefined) throw new Error(`nothing listens to ${event} on app`)
  return call[1]
}

describe('the security modules are there, and the lifecycle loads them', () => {
  it('has the three modules in src/main/modules, which index.ts loads by glob', () => {
    // The same pattern as src/main/index.ts, narrowed to the names that start with security-.
    const files = Object.keys(
      import.meta.glob([
        '../../../src/main/modules/security-*.ts',
        '!../../../src/main/modules/*.{test,spec}.ts',
        '!../../../src/main/modules/*.d.ts',
      ]),
    )
    // These three, and any other that a task adds later.
    expect(files.map((file) => file.split('/').at(-1))).toEqual(
      expect.arrayContaining([
        'security-nav.ts',
        'security-permissions.ts',
        'security-protocol.ts',
      ]),
    )
  })

  it('is accepted by the lifecycle under the names that the plan gives them', () => {
    const loaded = collectModules({
      './modules/security-nav.ts': { default: securityNav },
      './modules/security-permissions.ts': { default: securityPermissions },
      './modules/security-protocol.ts': { default: securityProtocol },
    })
    expect(loaded.map((module) => module.name).sort()).toEqual([
      'security-nav',
      'security-permissions',
      'security-protocol',
    ])
  })

  it('does its work in init and ready, which run before any window exists, and never in start', () => {
    // Windows open in `start`, after every module's `ready` (src/main/lifecycle.ts).
    for (const module of [securityNav, securityPermissions, securityProtocol]) {
      expect(module.start, module.name).toBeUndefined()
      expect(module.init ?? module.ready, module.name).toBeTypeOf('function')
    }
    expect(securityNav.init).toBeTypeOf('function')
    expect(securityPermissions.init).toBeTypeOf('function')
    expect(securityPermissions.ready).toBeTypeOf('function')
    expect(securityProtocol.init).toBeTypeOf('function')
    expect(securityProtocol.ready).toBeTypeOf('function')
  })

  it('has the permission policy ahead of the modules that touch a session in their own ready hook', () => {
    expect(securityPermissions.order).toBeDefined()
    expect(securityPermissions.order ?? DEFAULT_ORDER).toBeLessThan(DEFAULT_ORDER)
  })
})

describe('SEC-01 SEC-17 the app protocol is registered, and the renderer is served through it', () => {
  it('registers the app scheme as privileged in init, before the app is ready', () => {
    securityProtocol.init?.()
    expect(electron.protocol.registerSchemesAsPrivileged).toHaveBeenCalledOnce()
    const [schemes] = electron.protocol.registerSchemesAsPrivileged.mock.calls[0] ?? []
    expect(schemes).toEqual([
      { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
    ])
  })

  it('puts the handler of app:// on the default session in ready, which every window uses', async () => {
    await securityProtocol.ready?.()
    const { handle } = electron.session.defaultSession.protocol
    expect(handle).toHaveBeenCalledOnce()
    expect(handle.mock.calls[0]?.[0]).toBe('app')
    expect(handle.mock.calls[0]?.[1]).toBeTypeOf('function')
  })

  it('puts the development policy on the dev server only when there is a dev server, and only in a development run', async () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    await securityProtocol.ready?.()
    expect(electron.session.defaultSession.webRequest.onHeadersReceived).not.toHaveBeenCalled()

    vi.stubEnv('DEV', true)
    vi.stubEnv('ELECTRON_RENDERER_URL', '')
    await securityProtocol.ready?.()
    expect(electron.session.defaultSession.webRequest.onHeadersReceived).not.toHaveBeenCalled()
  })
})

describe('SEC-05 the permission policy is on every session', () => {
  it('listens for the sessions that Electron makes, in init, when none exists yet', () => {
    securityPermissions.init?.()
    expect(electron.app.on).toHaveBeenCalledWith('session-created', expect.any(Function))
  })

  it('puts the request, check and device handlers on the default session in ready', async () => {
    securityPermissions.init?.()
    await securityPermissions.ready?.()
    const session = electron.session.defaultSession
    expect(session.setPermissionRequestHandler).toHaveBeenCalledOnce()
    expect(session.setPermissionCheckHandler).toHaveBeenCalledOnce()
    expect(session.setDevicePermissionHandler).toHaveBeenCalledOnce()
  })

  it('puts them on a session that is made later too (a partition, say), and once however it is found', async () => {
    securityPermissions.init?.()
    const created = listenerOn('session-created')
    const later = electron.makeSession()
    created(later)
    created(later)
    expect(later.setPermissionRequestHandler).toHaveBeenCalledOnce()
    expect(later.setPermissionCheckHandler).toHaveBeenCalledOnce()
    expect(later.setDevicePermissionHandler).toHaveBeenCalledOnce()

    // The default session is found twice, by the event and by name, and set up once.
    const session = electron.session.defaultSession
    created(session)
    await securityPermissions.ready?.()
    expect(session.setPermissionRequestHandler).toHaveBeenCalledOnce()
  })

  it('stops the app, rather than running without the policy, when ready runs before init', async () => {
    // A fresh copy of the module has not run init, which is how the lifecycle never calls it.
    vi.resetModules()
    const { default: fresh } = await import('../../../src/main/modules/security-permissions')
    expect(() => fresh.ready?.()).toThrow(/before init/u)
  })
})

describe('SEC-11 SEC-12 SEC-13 the navigation guards are on every window', () => {
  class FakeContents extends EventEmitter {
    readonly setWindowOpenHandler = vi.fn()
  }

  it('listens for every window that is made, in init, before any window exists', () => {
    securityNav.init?.()
    expect(electron.app.on).toHaveBeenCalledWith('web-contents-created', expect.any(Function))
  })

  it('guards the windows that exist already, and each one that comes later', () => {
    const existing = new FakeContents()
    electron.webContents.getAllWebContents.mockReturnValue([existing])
    securityNav.init?.()
    expect(existing.setWindowOpenHandler).toHaveBeenCalledOnce()
    expect(existing.listenerCount('will-navigate')).toBe(1)

    const later = new FakeContents()
    listenerOn('web-contents-created')({}, later)
    expect(later.setWindowOpenHandler).toHaveBeenCalledOnce()
    for (const eventName of [
      'will-navigate',
      'will-frame-navigate',
      'will-redirect',
      'will-attach-webview',
    ]) {
      expect(later.listenerCount(eventName), eventName).toBe(1)
    }
  })

  it('denies the window that it was installed on, not only a stand-in', () => {
    securityNav.init?.()
    const contents = new FakeContents()
    listenerOn('web-contents-created')({}, contents)

    const event = {
      url: 'https://example.com/',
      defaultPrevented: false,
      preventDefault: () => {
        event.defaultPrevented = true
      },
    }
    contents.emit('will-navigate', event)
    expect(event.defaultPrevented).toBe(true)

    const handler = contents.setWindowOpenHandler.mock.calls[0]?.[0] as (details: {
      url: string
    }) => unknown
    expect(handler({ url: 'https://example.com/' })).toEqual({ action: 'deny' })
  })
})
