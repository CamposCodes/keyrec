import { afterEach, describe, expect, it } from 'vitest'
import { createHarness } from './windows.testkit'
import { exposePopupForTests, POPUP_TEST_HANDLE } from './test-handle'

describe('the handle for E2E tests', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, POPUP_TEST_HANDLE)
  })

  it('is called __keyrecTestPopup, which starts with the name that TEST-02 refuses in production', () => {
    expect(POPUP_TEST_HANDLE).toBe('__keyrecTestPopup')
    expect(POPUP_TEST_HANDLE.startsWith('__keyrecTest')).toBe(true)
  })

  it('puts the manager on globalThis, out of sight of for...in, and read-only', () => {
    const { manager } = createHarness()
    const remove = exposePopupForTests(manager)

    expect(Reflect.get(globalThis, POPUP_TEST_HANDLE)).toBe(manager)
    expect(Object.keys(globalThis)).not.toContain(POPUP_TEST_HANDLE)
    expect(Reflect.set(globalThis, POPUP_TEST_HANDLE, 1)).toBe(false)
    expect(Reflect.get(globalThis, POPUP_TEST_HANDLE)).toBe(manager)
    remove()
  })

  it('takes it off again, and is safe to call twice', () => {
    const { manager } = createHarness()
    const remove = exposePopupForTests(manager)
    remove()
    remove()
    expect(Reflect.get(globalThis, POPUP_TEST_HANDLE)).toBeUndefined()
  })

  it('can be exposed again after it was removed', () => {
    const first = createHarness().manager
    const second = createHarness().manager
    exposePopupForTests(first)()
    exposePopupForTests(second)
    expect(Reflect.get(globalThis, POPUP_TEST_HANDLE)).toBe(second)
  })
})
