import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ProtocolModule from '../security/protocol'

const electron = vi.hoisted(() => ({
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  session: {
    defaultSession: {
      protocol: { handle: vi.fn() },
      webRequest: { onHeadersReceived: vi.fn() },
    },
  },
}))
vi.mock('electron', () => electron)

// The handler itself is tested in ../security/protocol.test.ts. Here only the wiring matters.
const installAppProtocol = vi.hoisted(() => vi.fn())
vi.mock('../security/protocol', async (importOriginal) => ({
  ...(await importOriginal<typeof ProtocolModule>()),
  installAppProtocol,
}))

import { collectModules } from '../lifecycle'
import securityProtocol from './security-protocol'

beforeEach(() => {
  electron.protocol.registerSchemesAsPrivileged.mockClear()
  electron.session.defaultSession.webRequest.onHeadersReceived.mockClear()
  installAppProtocol.mockClear()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('security-protocol module (ARCH-08)', () => {
  it('is a main module that the lifecycle accepts, with an init and a ready hook', () => {
    const [loaded] = collectModules({
      './modules/security-protocol.ts': { default: securityProtocol },
    })
    expect(loaded?.name).toBe('security-protocol')
    expect(securityProtocol.init).toBeTypeOf('function')
    expect(securityProtocol.ready).toBeTypeOf('function')
    expect(securityProtocol.start).toBeUndefined()
    expect(securityProtocol.dispose).toBeUndefined()
  })

  it('registers the app scheme as privileged in init, before the app is ready', () => {
    securityProtocol.init?.()
    expect(electron.protocol.registerSchemesAsPrivileged).toHaveBeenCalledExactlyOnceWith([
      { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
    ])
    expect(installAppProtocol).not.toHaveBeenCalled()
  })

  it('serves out/renderer through the default session in ready (next to out/main)', async () => {
    await securityProtocol.ready?.()
    expect(installAppProtocol).toHaveBeenCalledExactlyOnceWith(electron.session.defaultSession, {
      root: join(__dirname, '../renderer'),
      // Refusals go to the log (ARCH-20), not to the console default of protocol.ts.
      onDenied: expect.any(Function) as unknown,
    })
    expect(electron.protocol.registerSchemesAsPrivileged).not.toHaveBeenCalled()
  })

  it('adds no response hook in a production run', async () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    await securityProtocol.ready?.()
    expect(electron.session.defaultSession.webRequest.onHeadersReceived).not.toHaveBeenCalled()
  })

  it('adds no response hook in development when there is no dev server', async () => {
    vi.stubEnv('DEV', true)
    vi.stubEnv('ELECTRON_RENDERER_URL', '')
    await securityProtocol.ready?.()
    expect(electron.session.defaultSession.webRequest.onHeadersReceived).not.toHaveBeenCalled()
  })

  it('puts the policy on the dev server responses in development', async () => {
    vi.stubEnv('DEV', true)
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    await securityProtocol.ready?.()
    expect(
      electron.session.defaultSession.webRequest.onHeadersReceived,
    ).toHaveBeenCalledExactlyOnceWith({ urls: ['http://localhost:5173/*'] }, expect.any(Function))
  })

  it('stops the app when the dev server address is not an http(s) URL', async () => {
    vi.stubEnv('DEV', true)
    vi.stubEnv('ELECTRON_RENDERER_URL', 'file:///tmp/x')
    await expect(Promise.resolve().then(() => securityProtocol.ready?.())).rejects.toThrow(
      /http or https/u,
    )
  })
})
