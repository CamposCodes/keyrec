import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRegistry, IpcError } from '../../../shared/ipc/core'
import * as overlayDomain from '../../../shared/ipc/overlay'
import { RegionSelector, setRegionHost, setRegionSelector } from '../../capture/region'
import { FakeOverlayWindow, FakeRegionHost, LAPTOP } from '../../capture/region.testkit'
import { createMemoryLogger } from '../../log'
import { loadHandlers } from '../router'
import handlers from './overlay'

// The handlers of the `overlay` domain: each one only passes the call on with the id of the sender, and
// the selector decides whether that sender is one of the overlay windows that main opened.

vi.mock('electron', () => ({ BrowserWindow: vi.fn(), ipcMain: {} }))

const context = (senderId: number): { channel: string; senderId: number; senderUrl: string } => ({
  channel: 'overlay.test',
  senderId,
  senderUrl: 'app://keyrec/overlay.html',
})

function call(channel: string, payload: unknown, senderId: number): unknown {
  const handler = (
    handlers.handlers as Record<string, (payload: unknown, context: unknown) => unknown>
  )[channel]
  if (handler === undefined) throw new Error(`no handler for ${channel}`)
  return handler(payload, context(senderId))
}

function selecting(): { selector: RegionSelector; host: FakeRegionHost; result: Promise<unknown> } {
  FakeOverlayWindow.resetIds()
  const host = new FakeRegionHost([LAPTOP])
  const selector = new RegionSelector({ host, log: createMemoryLogger('capture.region').logger })
  setRegionSelector(selector)
  return { selector, host, result: selector.select() }
}

afterEach(() => {
  setRegionHost(undefined)
})

describe('the handlers of the overlay domain', () => {
  it('has a handler for every call of a page and no more, and loads under the router', async () => {
    const own = buildRegistry({ './overlay.ts': overlayDomain.contract })
    expect(Object.keys(handlers.handlers).sort()).toEqual([...own.invoke.keys()].sort())
    const loaded = await loadHandlers({ './handlers/overlay.ts': () => import('./overlay') }, own)
    expect([...loaded.keys()].sort()).toEqual(Object.keys(handlers.handlers).sort())
  })

  it('answers ready with the setup of the page of that window', () => {
    const { host } = selecting()
    expect(call('overlay.ready', undefined, host.windows[0]?.id ?? 0)).toEqual({
      mode: 'select',
      locale: 'en',
      scaleFactor: 1.25,
      initialBox: true,
    })
  })

  it('passes a confirm on with the sender, and the selection ends with the region', async () => {
    const { host, result } = selecting()
    const id = host.windows[0]?.id ?? 0
    call('overlay.ready', undefined, id)
    expect(
      call(
        'overlay.confirm',
        {
          rect: { x: 100, y: 100, width: 400, height: 300 },
          viewport: { width: 1536, height: 864 },
        },
        id,
      ),
    ).toBeUndefined()
    await expect(result).resolves.toMatchObject({
      status: 'confirmed',
      region: { displayId: 1, x: 126, y: 126, width: 500, height: 374 },
    })
  })

  it('passes a cancel on with its reason', async () => {
    const { host, result } = selecting()
    const id = host.windows[0]?.id ?? 0
    call('overlay.ready', undefined, id)
    call('overlay.cancel', { reason: 'pointer' }, id)
    await expect(result).resolves.toEqual({ status: 'cancelled', reason: 'pointer' })
  })

  it('passes a begin on, which clears the other displays', () => {
    FakeOverlayWindow.resetIds()
    const host = new FakeRegionHost([LAPTOP, { ...LAPTOP, id: 2 }])
    const selector = new RegionSelector({ host, log: createMemoryLogger('capture.region').logger })
    setRegionSelector(selector)
    void selector.select()
    for (const window of host.windows) call('overlay.ready', undefined, window.id)
    expect(call('overlay.begin', undefined, host.windows[0]?.id ?? 0)).toBeUndefined()
    expect(host.windows[1]?.sent).toEqual([{ type: 'clear' }])
  })

  it('gives IPC_E_SENDER to every call from a window that is not an overlay', () => {
    selecting()
    for (const [channel, payload] of [
      ['overlay.ready', undefined],
      ['overlay.begin', undefined],
      [
        'overlay.confirm',
        { rect: { x: 0, y: 0, width: 1, height: 1 }, viewport: { width: 1, height: 1 } },
      ],
      ['overlay.cancel', { reason: 'escape' }],
    ] as const) {
      expect(() => call(channel, payload, 4242), channel).toThrow(IpcError)
      expect(() => call(channel, payload, 4242), channel).toThrow(/IPC_E_SENDER/u)
    }
  })

  it('looks the selector up when it is called: loading the file touches nothing', () => {
    setRegionSelector(undefined)
    setRegionHost(undefined)
    expect(() => call('overlay.begin', undefined, 1)).toThrow(/no host yet/u)
  })
})
