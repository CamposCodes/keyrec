import { describe, expect, it, vi } from 'vitest'

// The spawner imports Electron, and what it does is tested in ../utility/spawn.test.ts. Here only
// the wiring matters: the module stops the live processes when the app is disposed.
const disposeAllUtilityProcesses = vi.hoisted(() => vi.fn<() => Promise<void>>())
vi.mock('../utility/spawn', () => ({ disposeAllUtilityProcesses }))

import { collectModules, DEFAULT_ORDER } from '../lifecycle'
import utility from './utility'

describe('utility module (ARCH-13)', () => {
  it('is a main module that the lifecycle accepts, with a dispose hook and nothing else', () => {
    const [loaded] = collectModules({ './modules/utility.ts': { default: utility } })
    expect(loaded?.name).toBe('utility')
    expect(utility.dispose).toBeTypeOf('function')
    expect(utility.init).toBeUndefined()
    expect(utility.ready).toBeUndefined()
    expect(utility.start).toBeUndefined()
  })

  it('is disposed after the feature modules and before the log, which closes last', () => {
    // dispose runs in reverse order: a low order is disposed late. The log module has order -1000.
    expect(utility.order).toBeLessThan(DEFAULT_ORDER)
    expect(utility.order).toBeGreaterThan(-1_000)
  })

  it('stops every live utility process on dispose, and waits for them', async () => {
    let stopped = false
    disposeAllUtilityProcesses.mockImplementation(async () => {
      await Promise.resolve()
      stopped = true
    })
    await utility.dispose?.()
    expect(disposeAllUtilityProcesses).toHaveBeenCalledTimes(1)
    expect(stopped).toBe(true)
  })
})
