import { afterEach, describe, expect, it, vi } from 'vitest'
import type { KeyrecApi } from '../../shared/ipc/core'
import { BRIDGE_MISSING_MESSAGE, createMissingBridge, ensureBridge } from './missing'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the stand-in for a missing bridge', () => {
  it('rejects every call and listens to nothing', async () => {
    const bridge = createMissingBridge()
    await expect(bridge.recording.getSnapshot()).rejects.toThrow(BRIDGE_MISSING_MESSAGE)
    await expect(bridge.settings.get()).rejects.toThrow(BRIDGE_MISSING_MESSAGE)
    const stop = bridge.settings.onChanged(() => undefined)
    expect(stop).not.toThrow()
    expect(bridge.settings).toBe(bridge.settings)
  })

  it('is not mistaken for a promise', () => {
    const bridge = createMissingBridge() as unknown as Record<string, unknown>
    expect(bridge['then']).toBeUndefined()
    expect((bridge['library'] as Record<string, unknown>)['then']).toBeUndefined()
  })
})

describe('ensureBridge', () => {
  it('keeps the bridge of the preload', () => {
    const keyrec = {} as KeyrecApi
    expect(ensureBridge({ keyrec })).toBe(keyrec)
  })

  it('installs the stand-in once, and says why in the console', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const target: { keyrec?: KeyrecApi } = {}
    const bridge = ensureBridge(target)
    expect(target.keyrec).toBe(bridge)
    expect(ensureBridge(target)).toBe(bridge)
    expect(error).toHaveBeenCalledTimes(1)
    expect(error.mock.calls[0]?.[0]).toContain('window.keyrec is missing')
  })
})
