import { beforeEach, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({
  send: vi.fn(),
  hide: vi.fn(),
  continueFromPermissions: vi.fn(),
  continueFromFirstModel: vi.fn(() => Promise.resolve()),
  toggle: vi.fn(() => Promise.resolve()),
  togglePause: vi.fn(() => Promise.resolve()),
  startRegion: vi.fn(() => Promise.resolve()),
  chooseSource: vi.fn(() => Promise.resolve()),
  setMicMuted: vi.fn(() => Promise.resolve()),
  setSystemMuted: vi.fn(() => Promise.resolve()),
  addMarker: vi.fn(() => Promise.resolve({ atMs: 1234 })),
  discard: vi.fn(() => Promise.resolve()),
  setPillSpace: vi.fn(),
  pillGrowth: 'down',
  senderId: 7,
}))
vi.mock('electron', () => ({}))
vi.mock('../../windows/popup', () => ({
  findPopup: () => ({
    hide: host.hide,
    setPillSpace: host.setPillSpace,
    get pillGrowth() {
      return host.pillGrowth
    },
    getWindow: () => ({ webContents: { id: host.senderId } }),
  }),
}))
vi.mock('../../modules/recording', () => ({
  getRecordingActor: () => ({ send: host.send }),
  continueFromPermissions: host.continueFromPermissions,
  continueFromFirstModel: host.continueFromFirstModel,
}))
vi.mock('../../modules/recording-commands', () => ({ getRecordingCommands: () => host }))

import handlers, { runRecordingCommand } from './recording'

beforeEach(() => {
  vi.clearAllMocks()
})

it('sends the navigation commands to the machine as they are', async () => {
  for (const command of ['selectSource', 'back', 'openSettings', 'newRecording'] as const) {
    await runRecordingCommand(command)
    expect(host.send).toHaveBeenLastCalledWith({ type: command })
  }
})

it('routes the capture commands, continue and hide', async () => {
  await runRecordingCommand('toggleRecording')
  await runRecordingCommand('togglePause')
  await runRecordingCommand('startRegion')
  await runRecordingCommand('continue')
  await runRecordingCommand('hide')
  expect(host.toggle).toHaveBeenCalledOnce()
  expect(host.togglePause).toHaveBeenCalledOnce()
  expect(host.startRegion).toHaveBeenCalledOnce()
  expect(host.continueFromPermissions).toHaveBeenCalledOnce()
  expect(host.continueFromFirstModel).toHaveBeenCalledOnce()
  expect(host.hide).toHaveBeenCalledOnce()
})

it('takes commands and source choices only from the pop-up', async () => {
  const choose = handlers.handlers['recording.chooseSource'] as unknown as (
    payload: unknown,
    context: { senderId: number },
  ) => unknown
  await choose({ kind: 'screen', id: null }, { senderId: 7 })
  expect(host.chooseSource).toHaveBeenCalledWith({ kind: 'screen', id: null })
  expect(() => choose({ kind: 'screen', id: null }, { senderId: 8 })).toThrow(
    expect.objectContaining({ code: 'IPC_E_SENDER' }),
  )
})

it('routes the ⋯ menu of the pill: mute, marker and discard, from the pop-up only', async () => {
  type Handler = (payload: unknown, context: { senderId: number }) => unknown
  const call = (name: string): Handler =>
    handlers.handlers[name as keyof typeof handlers.handlers] as unknown as Handler
  await call('recording.setMicMuted')({ muted: true }, { senderId: 7 })
  expect(host.setMicMuted).toHaveBeenCalledWith(true)
  // Mute system of the pill (DESIGN_SPEC 4.4), the same way.
  await call('recording.setSystemMuted')({ muted: true }, { senderId: 7 })
  expect(host.setSystemMuted).toHaveBeenCalledWith(true)
  expect(await call('recording.addMarker')(undefined, { senderId: 7 })).toEqual({ atMs: 1234 })
  await call('recording.discard')(undefined, { senderId: 7 })
  expect(host.discard).toHaveBeenCalledOnce()
  for (const [name, payload] of [
    ['recording.setMicMuted', { muted: false }],
    ['recording.setSystemMuted', { muted: false }],
    ['recording.addMarker', undefined],
    ['recording.discard', undefined],
  ] as const) {
    expect(() => call(name)(payload, { senderId: 8 })).toThrow(
      expect.objectContaining({ code: 'IPC_E_SENDER' }),
    )
  }
  expect(host.setMicMuted).toHaveBeenCalledOnce()
  expect(host.setSystemMuted).toHaveBeenCalledOnce()
  expect(host.discard).toHaveBeenCalledOnce()
})

it('passes the room the menu and the toasts need under the pill to the window, from the pop-up only', () => {
  type Handler = (payload: unknown, context: { senderId: number }) => unknown
  const set = handlers.handlers['recording.setPillSpace'] as unknown as Handler
  expect(set({ menu: 95, toasts: 72 }, { senderId: 7 })).toEqual({ growth: 'down' })
  expect(host.setPillSpace).toHaveBeenCalledWith({ menu: 95, toasts: 72 })
  expect(() => set({ menu: 0, toasts: 0 }, { senderId: 8 })).toThrow(
    expect.objectContaining({ code: 'IPC_E_SENDER' }),
  )
  expect(host.setPillSpace).toHaveBeenCalledOnce()
})

it('answers which way the pill grows, so that the page draws the menu and the toasts above it for up', () => {
  type Handler = (payload: unknown, context: { senderId: number }) => unknown
  const set = handlers.handlers['recording.setPillSpace'] as unknown as Handler
  host.pillGrowth = 'up'
  expect(set({ menu: 0, toasts: 0 }, { senderId: 7 })).toEqual({ growth: 'up' })
  host.pillGrowth = 'down'
})
