import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { updateStatusSchema, type UpdateStatus } from '../../shared/ipc/updates'
import { createMemoryLogger } from '../log'
import {
  createUpdateService,
  errorKindOf,
  getUpdateService,
  installModeFor,
  releaseUrlOf,
  setUpdateService,
  type UpdaterLike,
  type UpdateServiceOptions,
} from './updater'

// PKG-06: the update service with electron-updater faked. The fake is an EventEmitter with the
// fields and methods of AppUpdater that the service touches; each test emits what electron-updater
// would emit.

class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = true
  autoInstallOnAppQuit = true
  allowPrerelease = false
  allowDowngrade = true
  checkForUpdates = vi.fn(() => Promise.resolve(null as unknown))
  downloadUpdate = vi.fn(() => Promise.resolve([] as unknown))
  quitAndInstall = vi.fn()
}

function setup(overrides: Partial<UpdateServiceOptions> = {}) {
  const updater = new FakeUpdater()
  let session = false
  const memory = createMemoryLogger('updater')
  const service = createUpdateService({
    updater,
    currentVersion: '0.1.0',
    channel: 'stable',
    autoDownload: false,
    isSessionActive: () => session,
    logger: memory.logger,
    platform: 'win32',
    now: () => 1_000,
    ...overrides,
  })
  const seen: UpdateStatus[] = []
  service.subscribe((status) => seen.push(status))
  return {
    updater,
    service,
    seen,
    memory,
    setSession: (value: boolean) => {
      session = value
    },
  }
}

/** Puts the fake through a check that finds `version` and a finished download. */
function downloaded(t: ReturnType<typeof setup>, version = '0.2.0'): void {
  t.updater.emit('update-available', { version })
  t.updater.emit('update-downloaded', { version })
}

describe('createUpdateService: what electron-updater may do by itself', () => {
  it('turns off the automatic download and the install on quit', () => {
    const { updater } = setup({ autoDownload: true })
    expect(updater.autoDownload).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(false)
  })

  it('reads pre-releases on the beta channel only, and never allows a downgrade', () => {
    const t = setup({ channel: 'beta' })
    expect(t.updater.allowPrerelease).toBe(true)
    expect(t.updater.allowDowngrade).toBe(false)
    t.service.setChannel('stable')
    expect(t.updater.allowPrerelease).toBe(false)
    expect(t.updater.allowDowngrade).toBe(false)
    expect(t.service.status().channel).toBe('stable')
    t.service.setChannel('beta')
    expect(t.updater.allowPrerelease).toBe(true)
    expect(t.seen.at(-1)?.channel).toBe('beta')
  })
})

describe('createUpdateService: check and download', () => {
  it('reports a found update with its release page, and downloads only when asked', async () => {
    const t = setup()
    t.updater.checkForUpdates.mockImplementation(() => {
      t.updater.emit('checking-for-update')
      t.updater.emit('update-available', { version: '0.2.0' })
      return Promise.resolve(null)
    })
    const status = await t.service.check()
    expect(status).toMatchObject({
      phase: 'available',
      version: '0.2.0',
      checkedAt: 1_000,
      releaseUrl: 'https://github.com/CamposCodes/keyrec/releases/tag/v0.2.0',
    })
    expect(t.seen.map((s) => s.phase)).toEqual(['checking', 'available'])
    expect(t.updater.downloadUpdate).not.toHaveBeenCalled()
    await t.service.download()
    expect(t.updater.downloadUpdate).toHaveBeenCalledTimes(1)
    t.updater.emit('download-progress', { percent: 55.5 })
    expect(t.service.status()).toMatchObject({ phase: 'downloading', percent: 55.5 })
    t.updater.emit('update-downloaded', { version: '0.2.0' })
    expect(t.service.status()).toMatchObject({ phase: 'downloaded', percent: 100 })
    for (const s of t.seen) expect(updateStatusSchema.safeParse(s).success).toBe(true)
  })

  it('downloads by itself when the autoDownload setting is on, and follows a change of it', () => {
    const t = setup({ autoDownload: true })
    t.updater.emit('update-available', { version: '0.2.0' })
    expect(t.updater.downloadUpdate).toHaveBeenCalledTimes(1)
    const off = setup({ autoDownload: false })
    off.service.setAutoDownload(true)
    off.updater.emit('update-available', { version: '0.2.0' })
    expect(off.updater.downloadUpdate).toHaveBeenCalledTimes(1)
  })

  it('says when there is nothing new', async () => {
    const t = setup()
    t.updater.checkForUpdates.mockImplementation(() => {
      t.updater.emit('update-not-available', { version: '0.1.0' })
      return Promise.resolve(null)
    })
    expect((await t.service.check()).phase).toBe('not-available')
  })

  it('never throws: a failed check (ERR_FAILED, as in a test build) becomes a network error', async () => {
    const t = setup()
    t.updater.checkForUpdates.mockRejectedValue(new Error('net::ERR_FAILED'))
    const status = await t.service.check()
    expect(status).toMatchObject({ phase: 'error', error: 'network' })
    expect(t.memory.records.some((r) => r.msg === 'The update check failed')).toBe(true)
    t.updater.emit('error', new Error('Cannot find latest.yml in the latest release artifacts'))
    expect(t.service.status().error).toBe('failed')
  })

  it('turns a failed download into an error, and lets the person try again', async () => {
    const t = setup()
    t.updater.emit('update-available', { version: '0.2.0' })
    t.updater.downloadUpdate.mockRejectedValueOnce(new Error('sha512 checksum mismatch'))
    expect((await t.service.download()).phase).toBe('error')
    await t.service.download()
    expect(t.updater.downloadUpdate).toHaveBeenCalledTimes(2)
  })

  it('does not start a second check while one runs, nor check over a downloaded update', async () => {
    const t = setup()
    t.updater.emit('checking-for-update')
    await t.service.check()
    expect(t.updater.checkForUpdates).not.toHaveBeenCalled()
    downloaded(t)
    await t.service.check()
    expect(t.updater.checkForUpdates).not.toHaveBeenCalled()
  })
})

describe('createUpdateService: THE GUARD (no install during a recording session)', () => {
  it('refuses to install while a session is active, and installs once it is over', () => {
    const t = setup()
    downloaded(t)
    t.setSession(true)
    expect(t.service.install()).toEqual({ ok: false, reason: 'busy' })
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled()
    expect(t.service.status().blocked).toBe(true)
    t.setSession(false)
    t.service.refreshGuard()
    expect(t.service.status().blocked).toBe(false)
    expect(t.service.install()).toEqual({ ok: true })
    expect(t.updater.quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('reads the machine at the moment of the install, not from the last status', () => {
    const t = setup()
    downloaded(t)
    expect(t.service.status().blocked).toBe(false)
    t.setSession(true) // no refreshGuard: the status is stale
    expect(t.service.install()).toEqual({ ok: false, reason: 'busy' })
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('stays blocked when the machine cannot be read', () => {
    const t = setup({
      isSessionActive: () => {
        throw new Error('Recording actor has not started')
      },
    })
    downloaded(t)
    expect(t.service.install()).toEqual({ ok: false, reason: 'busy' })
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('publishes a change of the guard once', () => {
    const t = setup()
    downloaded(t)
    const before = t.seen.length
    t.setSession(true)
    t.service.refreshGuard()
    t.service.refreshGuard()
    expect(t.seen.length).toBe(before + 1)
    expect(t.seen.at(-1)?.blocked).toBe(true)
  })

  it('installs nothing that was not downloaded', () => {
    const t = setup()
    expect(t.service.install()).toEqual({ ok: false, reason: 'not-downloaded' })
    t.updater.emit('update-available', { version: '0.2.0' })
    expect(t.service.install()).toEqual({ ok: false, reason: 'not-downloaded' })
    expect(t.updater.quitAndInstall).not.toHaveBeenCalled()
  })
})

describe('createUpdateService: macOS without code signing', () => {
  it('only reports: no download and no install, and a link to the release page', async () => {
    const t = setup({ platform: 'darwin', autoDownload: true })
    expect(t.service.status().installMode).toBe('manual')
    t.updater.emit('update-available', { version: '0.2.0' })
    expect(t.updater.downloadUpdate).not.toHaveBeenCalled()
    await t.service.download()
    expect(t.updater.downloadUpdate).not.toHaveBeenCalled()
    expect(t.service.install()).toEqual({ ok: false, reason: 'manual' })
    expect(t.service.status().releaseUrl).toBe(releaseUrlOf('0.2.0'))
    expect(installModeFor('linux')).toBe('in-app')
    expect(installModeFor('win32')).toBe('in-app')
  })
})

describe('createUpdateService: disabled (test build, not packaged)', () => {
  it('answers with a disabled status and does nothing', async () => {
    const service = createUpdateService({
      updater: undefined,
      currentVersion: '0.1.0',
      channel: 'stable',
      autoDownload: true,
      isSessionActive: () => true,
      logger: createMemoryLogger('updater').logger,
    })
    expect(service.status()).toMatchObject({ phase: 'disabled', blocked: false })
    expect((await service.check()).phase).toBe('disabled')
    expect((await service.download()).phase).toBe('disabled')
    expect(service.install()).toEqual({ ok: false, reason: 'disabled' })
    expect(updateStatusSchema.safeParse(service.status()).success).toBe(true)
  })

  it('is what getUpdateService answers when no service was set', () => {
    setUpdateService(undefined)
    expect(getUpdateService().status().phase).toBe('disabled')
    const t = setup()
    setUpdateService(t.service)
    expect(getUpdateService()).toBe(t.service)
    setUpdateService(undefined)
  })

  it('stops listening once disposed', () => {
    const t = setup()
    t.service.dispose()
    expect(t.updater.listenerCount('update-available')).toBe(0)
    expect(t.service.install()).toEqual({ ok: false, reason: 'disabled' })
  })
})

describe('errorKindOf', () => {
  it('tells a missing connection from anything else', () => {
    expect(errorKindOf(new Error('net::ERR_INTERNET_DISCONNECTED'))).toBe('network')
    expect(errorKindOf(Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }))).toBe(
      'network',
    )
    expect(errorKindOf(new Error('No published versions on GitHub'))).toBe('failed')
    expect(errorKindOf('weird')).toBe('failed')
  })
})
