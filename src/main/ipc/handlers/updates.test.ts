import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  contract,
  samples,
  updateInstallResultSchema,
  updateStatusSchema,
} from '../../../shared/ipc/updates'
import { createMemoryLogger } from '../../log'
import { createUpdateService, setUpdateService, type UpdaterLike } from '../../services/updater'
import handlers from './updates'

// PKG-06: the `updates` handlers go to the active update service, or to the disabled one, and the
// install guard answers through them.

type Handler = (payload: undefined, context: never) => unknown
const call = (channel: keyof typeof contract.invoke): unknown =>
  (handlers.handlers[channel] as unknown as Handler)(undefined, undefined as never)

afterEach(() => {
  setUpdateService(undefined)
})

describe('updates handlers', () => {
  it('answer with a disabled status when updates are off (test build), and refuse to install', async () => {
    const status = await call('updates.getStatus')
    expect(updateStatusSchema.parse(status).phase).toBe('disabled')
    expect(updateStatusSchema.parse(await call('updates.check')).phase).toBe('disabled')
    expect(updateStatusSchema.parse(await call('updates.download')).phase).toBe('disabled')
    expect(updateInstallResultSchema.parse(await call('updates.install'))).toEqual({
      ok: false,
      reason: 'disabled',
    })
  })

  it('pass the refusal of the guard on: no install during a recording session', async () => {
    const listeners = new Map<string, (info: unknown) => void>()
    const updater: UpdaterLike = {
      autoDownload: true,
      autoInstallOnAppQuit: true,
      allowPrerelease: false,
      allowDowngrade: false,
      on: (event: string, listener: (info: unknown) => void) => listeners.set(event, listener),
      removeAllListeners: () => undefined,
      checkForUpdates: () => Promise.resolve(null),
      downloadUpdate: () => Promise.resolve([]),
      quitAndInstall: vi.fn(),
    }
    let recording = true
    setUpdateService(
      createUpdateService({
        updater,
        currentVersion: '0.1.0',
        channel: 'stable',
        autoDownload: false,
        isSessionActive: () => recording,
        logger: createMemoryLogger('updater').logger,
        platform: 'linux',
      }),
    )
    listeners.get('update-available')?.({ version: '0.2.0' })
    listeners.get('update-downloaded')?.({ version: '0.2.0' })
    expect(await call('updates.install')).toEqual({ ok: false, reason: 'busy' })
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    recording = false
    expect(await call('updates.install')).toEqual({ ok: true })
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('has samples that the contract accepts and refuses', () => {
    for (const channel of Object.keys(contract.invoke) as (keyof typeof contract.invoke)[]) {
      const request = contract.invoke[channel].request
      for (const ok of samples[channel].valid) expect(request.safeParse(ok).success).toBe(true)
      for (const bad of samples[channel].invalid) expect(request.safeParse(bad).success).toBe(false)
    }
    const payload = contract.events['updates.changed'].payload
    for (const ok of samples['updates.changed'].valid)
      expect(payload.safeParse(ok).success).toBe(true)
    for (const bad of samples['updates.changed'].invalid)
      expect(payload.safeParse(bad).success).toBe(false)
  })
})
