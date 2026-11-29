import { afterEach, describe, expect, it } from 'vitest'
import { publishBridge } from '../../../src/main/testing/bridge'
import { FaultRegistry, createFaultsHandle } from '../../../src/main/testing/seams/faults'
import { CallLog } from '../../../src/main/testing/log'
import type { KeyrecTestBridge } from '../../../src/main/testing/types'

function makeBridge(): KeyrecTestBridge {
  const log = new CallLog()
  return {
    seam: '__KEYREC_TEST_SEAM__',
    version: 1,
    userDataDir: '/profile',
    config: {},
    events: (filter) => log.list(filter),
    clearEvents: () => {
      log.clear()
    },
    faults: createFaultsHandle(new FaultRegistry(), log),
  }
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, '__keyrecTest')
})

describe('publishBridge', () => {
  it('puts the bridge on globalThis, where electronApp.evaluate finds it', () => {
    expect(globalThis.__keyrecTest).toBeUndefined()
    const bridge = makeBridge()
    publishBridge(bridge)
    expect(globalThis.__keyrecTest).toBe(bridge)
  })

  it('keeps it out of a for...in over the global, and read-only', () => {
    publishBridge(makeBridge())
    expect(Object.keys(globalThis)).not.toContain('__keyrecTest')
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, '__keyrecTest')
    expect(descriptor?.enumerable).toBe(false)
    expect(descriptor?.writable).toBe(false)
    expect(() => {
      Object.defineProperty(globalThis, '__keyrecTest', { value: 1 })
    }).not.toThrow() // configurable, so that the next run can replace it
  })

  it('returns the function that removes it', () => {
    const remove = publishBridge(makeBridge())
    remove()
    expect(globalThis.__keyrecTest).toBeUndefined()
    expect(() => {
      remove()
    }).not.toThrow()
  })

  it('can be published again after it was removed', () => {
    publishBridge(makeBridge())()
    const second = makeBridge()
    publishBridge(second)
    expect(globalThis.__keyrecTest).toBe(second)
  })
})
