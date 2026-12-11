import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import type { CaptureRegion } from '../../shared/capture/region'
import { recordingMachine } from '../../shared/machine/recordingMachine'
import {
  getRecordingSnapshot,
  resetRecordingSnapshot,
  setRecordingSource,
} from './recording-snapshot'

// The source and the region of the recording commands (Jornada 08): the area confirmed in the overlay
// holds through Idle and Sources until another source is chosen, Esc with no area kept puts the
// source chosen before back, and a start from Idle records the kept area. The capture itself is
// stood in for: the start stops at the capture window's `prepare`, whose request says what would be
// recorded.

const host = vi.hoisted(() => ({
  select: vi.fn<() => Promise<unknown>>(),
  prepare: vi.fn<(spec: unknown) => Promise<never>>(),
  space: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  show: vi.fn(),
}))

vi.mock('electron', () => ({ screen: { getPrimaryDisplay: () => ({ id: 1 }) } }))
vi.mock('../windows/popup', () => ({ findPopup: () => ({ show: host.show }) }))
vi.mock('./region', () => ({
  getRegionSelector: () => ({
    select: host.select,
    cancel: vi.fn(),
    showFrame: vi.fn(() => Promise.resolve()),
    hideFrame: vi.fn(),
  }),
}))
vi.mock('../services/settings', () => ({
  getSettingsService: () => ({
    get: () => ({
      capture: {
        micEnabled: false,
        systemAudioEnabled: false,
        micDeviceId: null,
        quality: 'high',
        format: 'webm',
      },
      general: { countdownSec: 0 },
    }),
  }),
}))
vi.mock('../services/permissions', () => ({
  getPermissionsService: () => ({ request: vi.fn(), assertGranted: vi.fn() }),
}))
vi.mock('../services/paths', () => ({
  getPathsService: () => ({ ensureOutputDir: () => Promise.resolve('out') }),
}))
vi.mock('./disk-guard', () => ({
  checkRecordingSpace: () => host.space(),
  monitorRecordingSpace: vi.fn(),
}))
vi.mock('./capabilities', () => ({
  getCaptureCapabilities: () => ({
    systemAudio: { available: false },
    systemPicker: false,
    displayServer: 'windows',
  }),
}))
vi.mock('./sources', () => ({
  getSourceLister: () => ({
    list: () =>
      Promise.resolve({ sources: [{ id: 'screen:1:0', name: 'Screen 1', displayId: '1' }] }),
  }),
}))
vi.mock('./capture-window', () => ({
  getCaptureWindow: () => ({
    warmUp: () => Promise.resolve(),
    webContentsId: 5,
    prepare: host.prepare,
    cancel: () => Promise.resolve(),
  }),
  // The stand-in refusal ends the start quietly, as a person who says no to the capture does.
  isScreenRefusal: (cause: unknown) => !(cause instanceof Error && 'code' in cause),
}))
vi.mock('./display-media', () => ({ armDisplayMedia: () => ({ cancel: vi.fn() }) }))
vi.mock('./chunk-writer', () => ({ ChunkWriter: { open: vi.fn() } }))
vi.mock('./service', () => ({ CaptureService: vi.fn() }))
vi.mock('./test-faults', () => ({ captureFaults: () => undefined, faultyChunkFs: vi.fn() }))
vi.mock('./recording-warnings', () => ({ emitRecordingWarning: vi.fn() }))

const { RecordingCommands } = await import('./commands')

const area: CaptureRegion = {
  displayId: 1,
  x: 40,
  y: 20,
  width: 640,
  height: 360,
  displayWidth: 1920,
  displayHeight: 1080,
  scaleFactor: 1,
}

function setup() {
  const actor = createActor(recordingMachine).start()
  actor.send({ type: 'ready' })
  return { actor, commands: new RecordingCommands(actor) }
}

beforeEach(() => {
  resetRecordingSnapshot()
  host.prepare.mockRejectedValue(new Error('refused'))
})

afterEach(() => {
  vi.clearAllMocks()
})

it('Esc in the overlay with no area kept puts back the source chosen before REGION', async () => {
  const { actor, commands } = setup()
  actor.send({ type: 'selectSource' })
  setRecordingSource({ kind: 'window', id: 'window:7:0' })
  host.select.mockResolvedValue({ status: 'cancelled' })

  await commands.chooseSource({ kind: 'region', id: null })

  expect(actor.getSnapshot().value).toBe('sourceSelect')
  expect(getRecordingSnapshot().source).toEqual({ kind: 'window', id: 'window:7:0' })
  expect(actor.getSnapshot().context.region).toBeNull()
  expect(host.show).toHaveBeenCalledOnce()
})

it('Esc with an area kept from before keeps it, and REGION with it', async () => {
  const { actor, commands } = setup()
  actor.send({ type: 'selectSource' })
  host.select.mockResolvedValueOnce({ status: 'confirmed', region: area })
  await commands.chooseSource({ kind: 'region', id: null })
  expect(actor.getSnapshot().context.region).toEqual(area)

  host.select.mockResolvedValueOnce({ status: 'cancelled' })
  await commands.chooseSource({ kind: 'region', id: null })

  expect(actor.getSnapshot().value).toBe('sourceSelect')
  expect(getRecordingSnapshot().source.kind).toBe('region')
  expect(actor.getSnapshot().context.region).toEqual(area)
})

it('keeps the area through Back, starts from Idle with it, and forgets it for another source', async () => {
  const { actor, commands } = setup()
  actor.send({ type: 'selectSource' })
  host.select.mockResolvedValueOnce({ status: 'confirmed', region: area })
  await commands.chooseSource({ kind: 'region', id: null })
  actor.send({ type: 'back' })
  expect(actor.getSnapshot().value).toBe('idle')

  // The start from Idle records the kept area, not the whole screen.
  await commands.toggle()
  expect(host.prepare).toHaveBeenCalledOnce()
  expect(host.prepare.mock.calls[0]?.[0]).toMatchObject({
    video: {
      region: { x: 40, y: 20, width: 640, height: 360, displayWidth: 1920, displayHeight: 1080 },
    },
  })
  expect(actor.getSnapshot().value).toBe('idle')
  expect(actor.getSnapshot().context.region).toEqual(area)

  // Another source: the area is forgotten, and the next start is the whole screen.
  await commands.chooseSource({ kind: 'screen', id: null })
  expect(actor.getSnapshot().context.region).toBeNull()
  await commands.toggle()
  expect(host.prepare.mock.calls[1]?.[0]).toMatchObject({ video: { quality: 'high' } })
  expect(host.prepare.mock.calls[1]?.[0]).not.toHaveProperty('video.region')
})

it('records the whole screen from Idle while the source is not REGION, even with an area kept', async () => {
  const { actor, commands } = setup()
  actor.send({ type: 'selectSource' })
  actor.send({ type: 'selectRegion' })
  actor.send({ type: 'regionConfirmed', region: area })
  actor.send({ type: 'back' })

  await commands.toggle()

  expect(host.prepare.mock.calls[0]?.[0]).toMatchObject({ video: { quality: 'high' } })
  expect(host.prepare.mock.calls[0]?.[0]).not.toHaveProperty('video.region')
})

it('blocks Idle for too little disk to start, without failing the command (FR-04, DESIGN_SPEC 3.7)', async () => {
  const { KeyrecError } = await import('../../shared/errors')
  vi.useFakeTimers()
  try {
    const { actor, commands } = setup()
    host.space.mockRejectedValueOnce(new KeyrecError('CAP_E_DISK_LOW'))

    await expect(commands.toggle()).resolves.toBeUndefined()

    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.error).toBe('CAP_E_DISK_LOW')
    expect(host.prepare).not.toHaveBeenCalled()

    // Still too little: Idle stays blocked. Then the disk has room, and Idle unlocks by itself.
    host.space.mockRejectedValueOnce(new KeyrecError('CAP_E_DISK_LOW'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(actor.getSnapshot().context.error).toBe('CAP_E_DISK_LOW')
    await vi.advanceTimersByTimeAsync(2000)
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.error).toBeNull()
    await commands.dispose()
  } finally {
    vi.useRealTimers()
  }
})

it('keeps watching the disk while the person is away from a blocked Idle (DESIGN_SPEC 3.7)', async () => {
  const { KeyrecError } = await import('../../shared/errors')
  vi.useFakeTimers()
  try {
    const { actor, commands } = setup()
    host.space.mockRejectedValueOnce(new KeyrecError('CAP_E_DISK_LOW'))
    await commands.toggle()
    expect(actor.getSnapshot().context.error).toBe('CAP_E_DISK_LOW')

    // Away to Sources and back while the disk is still full: Idle is blocked again.
    host.space.mockRejectedValueOnce(new KeyrecError('CAP_E_DISK_LOW'))
    actor.send({ type: 'selectSource' })
    await vi.advanceTimersByTimeAsync(2000)
    actor.send({ type: 'back' })
    expect(actor.getSnapshot().context.error).toBe('CAP_E_DISK_LOW')

    // In Sources again when the disk has room: the watch still unlocks it.
    actor.send({ type: 'selectSource' })
    await vi.advanceTimersByTimeAsync(2000)
    expect(actor.getSnapshot().context.diskBlocked).toBe(false)
    actor.send({ type: 'back' })
    expect(actor.getSnapshot().context.error).toBeNull()
    await commands.dispose()
  } finally {
    vi.useRealTimers()
  }
})
