import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActor, type Actor } from 'xstate'
import { recordingMachine } from '../../shared/machine/recordingMachine'
import type { Settings } from '../../shared/settingsSchema'

// PKG-06: the updater module, with electron, electron-updater, the settings and the router faked,
// and the REAL recording machine as the fixture of the install guard.

const h = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  class FakeUpdater extends EventEmitter {
    autoDownload = true
    autoInstallOnAppQuit = true
    allowPrerelease = false
    allowDowngrade = true
    logger: unknown = null
    checkForUpdates = vi.fn(() => Promise.resolve(null))
    downloadUpdate = vi.fn(() => Promise.resolve([]))
    quitAndInstall = vi.fn()
  }
  return {
    updater: new FakeUpdater(),
    app: { isPackaged: true, getVersion: () => '0.1.0' },
    emit: vi.fn(),
    actor: undefined as Actor<typeof recordingMachine> | undefined,
    settings: {
      updates: { channel: 'stable', autoDownload: false },
    } as unknown as Settings,
    listeners: new Set<(next: Settings, previous: Settings) => void>(),
  }
})

vi.mock('electron', () => ({ app: h.app }))
vi.mock('electron-updater', () => ({ autoUpdater: h.updater }))
vi.mock('../ipc/router', () => ({ emit: h.emit }))
vi.mock('../services/settings', () => ({
  getSettingsService: () => ({
    get: () => h.settings,
    onDidChange: (listener: (next: Settings, previous: Settings) => void) => {
      h.listeners.add(listener)
      return () => h.listeners.delete(listener)
    },
  }),
}))
vi.mock('./recording', () => ({
  getRecordingActor: () => {
    if (h.actor === undefined) throw new Error('Recording actor has not started')
    return h.actor
  },
}))

const {
  default: updaterModule,
  INSTALL_SAFE_STATES,
  isRecordingSessionActive,
  updatesEnabled,
} = await import('./updater')
const { getUpdateService } = await import('../services/updater')

function startMachine(): Actor<typeof recordingMachine> {
  const actor = createActor(recordingMachine)
  actor.start()
  actor.send({ type: 'ready' })
  h.actor = actor
  return actor
}

/** Drives the real machine from idle into a recording. */
function record(actor: Actor<typeof recordingMachine>): void {
  actor.send({ type: 'selectSource' })
  actor.send({ type: 'prepared' })
  actor.send({ type: 'started', at: 1 })
}

function changeSettings(updates: Partial<Settings['updates']>): void {
  const previous = h.settings
  h.settings = { ...previous, updates: { ...previous.updates, ...updates } }
  for (const listener of h.listeners) listener(h.settings, previous)
}

afterEach(async () => {
  await updaterModule.dispose?.()
  h.actor?.stop()
  h.actor = undefined
  h.listeners.clear()
  h.updater.removeAllListeners()
  h.updater.autoDownload = true
  h.updater.logger = null
  h.emit.mockClear()
  h.updater.quitAndInstall.mockClear()
  h.updater.checkForUpdates.mockClear()
  h.settings = { updates: { channel: 'stable', autoDownload: false } } as unknown as Settings
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('isRecordingSessionActive (the guard, on the real machine)', () => {
  it('is false in the states where an install is safe, true from source select to transcribing', () => {
    const actor = startMachine()
    expect(actor.getSnapshot().value).toBe('idle')
    expect(isRecordingSessionActive()).toBe(false)
    actor.send({ type: 'selectSource' })
    expect(isRecordingSessionActive()).toBe(true)
    actor.send({ type: 'prepared' })
    expect(actor.getSnapshot().value).toBe('countdown')
    expect(isRecordingSessionActive()).toBe(true)
    actor.send({ type: 'started', at: 1 })
    expect(actor.getSnapshot().value).toBe('recording')
    expect(isRecordingSessionActive()).toBe(true)
    actor.send({ type: 'paused', at: 2 })
    expect(actor.getSnapshot().value).toBe('paused')
    expect(isRecordingSessionActive()).toBe(true)
    actor.send({ type: 'stop', at: 3 })
    expect(isRecordingSessionActive()).toBe(true)
    actor.send({ type: 'flushed', complete: true })
    expect(actor.getSnapshot().value).toBe('finalizing')
    expect(isRecordingSessionActive()).toBe(true)
    actor.send({
      type: 'finalized',
      recordingId: 'r1',
      videoPath: 'v.webm',
      wavPath: 'a.wav',
      transcribe: true,
    } as never)
    expect(actor.getSnapshot().value).toBe('transcribing')
    expect(isRecordingSessionActive()).toBe(true)
    actor.send({ type: 'transcribed' })
    expect(actor.getSnapshot().value).toBe('done')
    expect(isRecordingSessionActive()).toBe(false)
    actor.send({ type: 'openSettings' })
    expect(actor.getSnapshot().value).toBe('settings')
    expect(isRecordingSessionActive()).toBe(false)
  })

  it('names only states that the machine has', () => {
    const states = Object.keys(recordingMachine.config.states ?? {})
    for (const state of INSTALL_SAFE_STATES) expect(states).toContain(state)
  })
})

describe('updatesEnabled', () => {
  it('is off without the build flag, which no build sets today (manual updates, 2026-12-04)', () => {
    expect(updatesEnabled('production', true, false)).toBe(false)
    expect(updatesEnabled('production', true)).toBe(false)
  })

  it('with the flag, is still off in a test build and in an app that is not packaged', () => {
    expect(updatesEnabled('production', true, true)).toBe(true)
    expect(updatesEnabled('test', true, true)).toBe(false)
    expect(updatesEnabled('production', false, true)).toBe(false)
  })
})

describe('the updater module', () => {
  it('is disabled in a packaged production build without the flag: autoUpdater is never touched', async () => {
    vi.stubEnv('MODE', 'production')
    vi.useFakeTimers()
    startMachine()
    await updaterModule.start?.()
    expect(getUpdateService().status().phase).toBe('disabled')
    expect(h.updater.autoDownload).toBe(true)
    expect(h.updater.logger).toBeNull()
    expect(h.updater.listenerCount('update-available')).toBe(0)
    changeSettings({ channel: 'beta' })
    await vi.advanceTimersByTimeAsync(7 * 60 * 60 * 1000)
    expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
    expect(getUpdateService().install()).toEqual({ ok: false, reason: 'disabled' })
  })

  it('is disabled in a test build: no check, no install, and the handlers still answer', async () => {
    startMachine()
    vi.useFakeTimers()
    await updaterModule.start?.()
    expect(getUpdateService().status().phase).toBe('disabled')
    await vi.advanceTimersByTimeAsync(7 * 60 * 60 * 1000)
    expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
    expect(getUpdateService().install()).toEqual({ ok: false, reason: 'disabled' })
  })

  it('when packaged: checks after start-up and every 6 hours, follows the settings, broadcasts', async () => {
    vi.stubEnv('MODE', 'production')
    vi.stubEnv('MAIN_VITE_KEYREC_AUTO_UPDATE', '1')
    vi.useFakeTimers()
    startMachine()
    await updaterModule.start?.()
    const service = getUpdateService()
    expect(service.status().phase).toBe('idle')
    expect(h.updater.autoDownload).toBe(false)
    expect(h.updater.autoInstallOnAppQuit).toBe(false)
    expect(h.updater.logger).not.toBeNull()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000)
    expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(2)

    changeSettings({ channel: 'beta' })
    expect(h.updater.allowPrerelease).toBe(true)
    expect(service.status().channel).toBe('beta')
    expect(h.updater.checkForUpdates).toHaveBeenCalledTimes(3)
    expect(h.emit).toHaveBeenLastCalledWith(
      'updates.changed',
      expect.objectContaining({ channel: 'beta' }),
    )

    changeSettings({ autoDownload: true })
    h.updater.emit('update-available', { version: '0.2.0-beta.1' })
    expect(h.updater.downloadUpdate).toHaveBeenCalled()
  })

  it('refuses to install while the machine records or is paused, and installs from idle', async () => {
    vi.stubEnv('MODE', 'production')
    vi.stubEnv('MAIN_VITE_KEYREC_AUTO_UPDATE', '1')
    const actor = startMachine()
    await updaterModule.start?.()
    const service = getUpdateService()
    h.updater.emit('update-available', { version: '0.2.0' })
    h.updater.emit('update-downloaded', { version: '0.2.0' })

    record(actor)
    expect(service.status().blocked).toBe(true)
    expect(service.install()).toEqual({ ok: false, reason: 'busy' })
    actor.send({ type: 'paused', at: 5 })
    expect(service.install()).toEqual({ ok: false, reason: 'busy' })
    expect(h.updater.quitAndInstall).not.toHaveBeenCalled()

    actor.send({ type: 'stop', at: 6 })
    actor.send({ type: 'flushed', complete: true })
    actor.send({
      type: 'finalized',
      recordingId: 'r1',
      videoPath: 'v.webm',
      wavPath: null,
      transcribe: false,
    } as never)
    expect(actor.getSnapshot().value).toBe('done')
    expect(service.status().blocked).toBe(false)
    expect(h.emit).toHaveBeenLastCalledWith(
      'updates.changed',
      expect.objectContaining({ blocked: false, phase: 'downloaded' }),
    )
    expect(service.install()).toEqual({ ok: true })
    expect(h.updater.quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('keeps installs blocked when the recording machine is not running', async () => {
    vi.stubEnv('MODE', 'production')
    vi.stubEnv('MAIN_VITE_KEYREC_AUTO_UPDATE', '1')
    await updaterModule.start?.()
    h.updater.emit('update-available', { version: '0.2.0' })
    h.updater.emit('update-downloaded', { version: '0.2.0' })
    expect(getUpdateService().install()).toEqual({ ok: false, reason: 'busy' })
  })

  it('stops its timers and listeners on dispose', async () => {
    vi.stubEnv('MODE', 'production')
    vi.stubEnv('MAIN_VITE_KEYREC_AUTO_UPDATE', '1')
    vi.useFakeTimers()
    startMachine()
    await updaterModule.start?.()
    await updaterModule.dispose?.()
    await vi.advanceTimersByTimeAsync(7 * 60 * 60 * 1000)
    expect(h.updater.checkForUpdates).not.toHaveBeenCalled()
    expect(h.listeners.size).toBe(0)
    expect(getUpdateService().status().phase).toBe('disabled')
  })
})
