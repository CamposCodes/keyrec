import { beforeEach, expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({
  send: vi.fn(),
  hide: vi.fn(),
  continueFromPermissions: vi.fn(),
  toggle: vi.fn(() => Promise.resolve()),
  togglePause: vi.fn(() => Promise.resolve()),
  startRegion: vi.fn(() => Promise.resolve()),
  chooseSource: vi.fn(() => Promise.resolve()),
  senderId: 7,
}))
vi.mock('electron', () => ({}))
vi.mock('../../windows/popup', () => ({
  findPopup: () => ({ hide: host.hide, getWindow: () => ({ webContents: { id: host.senderId } }) }),
}))
vi.mock('../../modules/recording', () => ({
  getRecordingActor: () => ({ send: host.send }),
  continueFromPermissions: host.continueFromPermissions,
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
