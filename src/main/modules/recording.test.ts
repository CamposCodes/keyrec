import { afterEach, expect, it, vi } from 'vitest'
import type { PermissionsSnapshot } from '../../shared/ipc/permissions'
import { setFirstModelOverride } from '../services/firstRun'
import recordingModule, {
  continueFromFirstModel,
  continueFromPermissions,
  getRecordingActor,
} from './recording'

const host = vi.hoisted(() => ({
  status: vi.fn<() => PermissionsSnapshot>(),
  subscribe: vi.fn<(listener: (snapshot: PermissionsSnapshot) => void) => () => void>(),
  startPolling: vi.fn(),
  unsubscribe: vi.fn(),
  setState: vi.fn(),
  models: undefined as { list: () => Promise<{ status: string }[]> } | undefined,
}))
vi.mock('electron', () => ({}))
vi.mock('../ipc/router', () => ({ emit: vi.fn() }))
vi.mock('../services/permissions', () => ({ getPermissionsService: () => host }))
vi.mock('../windows/popup', () => ({ getPopup: () => host }))
vi.mock('../models/downloader', () => ({
  getModelDownloader: () => {
    if (host.models === undefined) throw new Error('The model downloader is not available')
    return host.models
  },
}))

function snapshot(
  platform: PermissionsSnapshot['platform'],
  granted: boolean,
): PermissionsSnapshot {
  const entry = { status: granted ? 'granted' : 'denied', action: 'none' } as const
  return { platform, screen: entry, microphone: entry, relaunchRequired: false, notes: [] }
}

afterEach(async () => {
  await recordingModule.dispose?.()
  vi.resetAllMocks()
  host.models = undefined
  setFirstModelOverride(undefined)
})

function installed(...statuses: string[]): void {
  host.models = { list: () => Promise.resolve(statuses.map((status) => ({ status }))) }
}

// The first-run model screen (DESIGN_SPEC 4.9, Jornada 04): Windows and Linux with no model.
it.each(['win32', 'linux'] as const)(
  'opens the first-run model screen on %s while no model is installed',
  async (platform) => {
    installed('not-downloaded', 'resumable', 'failed')
    host.status.mockReturnValue(snapshot(platform, true))
    host.subscribe.mockReturnValue(host.unsubscribe)
    await recordingModule.start?.()
    expect(getRecordingActor().getSnapshot().value).toBe('firstModel')
    expect(host.setState).toHaveBeenLastCalledWith('firstModel')
    // CONTINUE does nothing until a model is there.
    await continueFromFirstModel()
    expect(getRecordingActor().getSnapshot().value).toBe('firstModel')
    continueFromPermissions()
    expect(getRecordingActor().getSnapshot().value).toBe('firstModel')
    installed('not-downloaded', 'installed')
    await continueFromFirstModel()
    expect(getRecordingActor().getSnapshot().value).toBe('idle')
    expect(host.setState).toHaveBeenLastCalledWith('idle')
  },
)

it('goes straight to Idle on Windows when a model is installed, and on macOS whatever is there', async () => {
  installed('installed')
  host.status.mockReturnValue(snapshot('win32', true))
  host.subscribe.mockReturnValue(host.unsubscribe)
  await recordingModule.start?.()
  expect(getRecordingActor().getSnapshot().value).toBe('idle')
  await recordingModule.dispose?.()
  installed('not-downloaded')
  host.status.mockReturnValue(snapshot('darwin', true))
  await recordingModule.start?.()
  expect(getRecordingActor().getSnapshot().value).toBe('idle')
})

it('does not hold the launch on the screen when the models cannot be read', async () => {
  host.models = { list: () => Promise.reject(new Error('EACCES')) }
  host.status.mockReturnValue(snapshot('win32', true))
  host.subscribe.mockReturnValue(host.unsubscribe)
  await recordingModule.start?.()
  expect(getRecordingActor().getSnapshot().value).toBe('idle')
})

it('follows the test seam: ask shows the screen with a model installed, skip never does', async () => {
  installed('installed')
  setFirstModelOverride(true)
  host.status.mockReturnValue(snapshot('linux', true))
  host.subscribe.mockReturnValue(host.unsubscribe)
  await recordingModule.start?.()
  expect(getRecordingActor().getSnapshot().value).toBe('firstModel')
  await recordingModule.dispose?.()
  installed('not-downloaded')
  setFirstModelOverride(false)
  await recordingModule.start?.()
  expect(getRecordingActor().getSnapshot().value).toBe('idle')
})

it.each(['win32', 'linux'] as const)('starts idle on %s even without a grant', async (platform) => {
  host.status.mockReturnValue(snapshot(platform, false))
  host.subscribe.mockReturnValue(host.unsubscribe)
  await recordingModule.start?.()
  expect(getRecordingActor().getSnapshot().value).toBe('idle')
  expect(host.setState).toHaveBeenLastCalledWith('idle')
  expect(host.startPolling).not.toHaveBeenCalled()
})

it('waits for the macOS grants, observes relaunch and disconnects on quit', async () => {
  host.status.mockReturnValue(snapshot('darwin', false))
  host.subscribe.mockReturnValue(host.unsubscribe)
  await recordingModule.start?.()
  expect(host.setState).toHaveBeenLastCalledWith('permissions')
  expect(host.startPolling).toHaveBeenCalledOnce()
  const listener = host.subscribe.mock.calls[0]?.[0]
  if (!listener) throw new Error('Expected a permission subscription')
  listener({ ...snapshot('darwin', true), relaunchRequired: true })
  expect(getRecordingActor().getSnapshot().value).toBe('permissions')
  continueFromPermissions()
  expect(getRecordingActor().getSnapshot().value).toBe('permissions')
  listener(snapshot('darwin', true))
  // The permissions view waits for CONTINUE (DESIGN_SPEC 4.9) instead of leaving by itself.
  expect(getRecordingActor().getSnapshot().value).toBe('permissions')
  continueFromPermissions()
  expect(host.setState).toHaveBeenLastCalledWith('idle')
  await recordingModule.dispose?.()
  expect(host.unsubscribe).toHaveBeenCalledOnce()
  expect(getRecordingActor).toThrow('has not started')
})

it('publishes the timer fields and the recording id, never a path', async () => {
  const { getRecordingSnapshot } = await import('../capture/recording-snapshot')
  host.status.mockReturnValue(snapshot('win32', true))
  host.subscribe.mockReturnValue(host.unsubscribe)
  await recordingModule.start?.()
  const actor = getRecordingActor()
  actor.send({ type: 'prepared' })
  actor.send({ type: 'started', at: 1000 })
  actor.send({ type: 'paused', at: 3000 })
  actor.send({ type: 'resumed', at: 4000 })
  actor.send({ type: 'paused', at: 6000 })
  expect(getRecordingSnapshot()).toMatchObject({
    state: 'paused',
    startedAt: 1000,
    pausedMs: 1000,
    pausedAt: 6000,
  })
  actor.send({ type: 'stop', at: 7000 })
  actor.send({ type: 'flushed', complete: true })
  actor.send({
    type: 'finalized',
    recordingId: 'rec-1',
    videoPath: 'v',
    wavPath: null,
    transcribe: false,
  })
  expect(getRecordingSnapshot()).toMatchObject({ state: 'done', recordingId: 'rec-1' })
  expect(JSON.stringify(getRecordingSnapshot())).not.toContain('"v"')
})

it('publishes the confirmed region as its rectangle, kept in Idle, and null once forgotten', async () => {
  const { getRecordingSnapshot } = await import('../capture/recording-snapshot')
  host.status.mockReturnValue(snapshot('win32', true))
  host.subscribe.mockReturnValue(host.unsubscribe)
  await recordingModule.start?.()
  const actor = getRecordingActor()
  expect(getRecordingSnapshot().region).toBeNull()
  actor.send({ type: 'selectSource' })
  actor.send({ type: 'selectRegion' })
  actor.send({
    type: 'regionConfirmed',
    region: {
      displayId: 9,
      x: 40,
      y: 20,
      width: 640,
      height: 360,
      displayWidth: 1920,
      displayHeight: 1080,
      scaleFactor: 1.5,
    },
  })
  expect(getRecordingSnapshot().region).toEqual({
    x: 40,
    y: 20,
    width: 640,
    height: 360,
    displayId: 9,
    displayWidth: 1920,
    displayHeight: 1080,
  })
  actor.send({ type: 'back' })
  expect(getRecordingSnapshot()).toMatchObject({
    state: 'idle',
    region: { x: 40, y: 20, width: 640, height: 360 },
  })
  actor.send({ type: 'forgetRegion' })
  expect(getRecordingSnapshot().region).toBeNull()
  await recordingModule.dispose?.()
})
