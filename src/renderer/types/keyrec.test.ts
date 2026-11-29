import { describe, expect, expectTypeOf, it } from 'vitest'
import type { RendererErrorReport } from '../../shared/errors'
import type { KeyrecApi } from '../../shared/ipc/core'
import { createTestApp } from '../../../tests/component/helpers/mountWithApp'

// ARCH-12: `window.keyrec` is typed from the IPC contracts (./keyrec.d.ts). The assertions on types
// are checked by `npm run typecheck` (vue-tsc over tsconfig.web.json, where the renderer's types
// live); at run time they do nothing. The `src/renderer/` tests run under jsdom, where the page has
// no preload, so the one call below goes to the contract fake of TEST-01 (`createTestApp`).

type RendererError = Window['keyrec']['log']['rendererError']

describe('window.keyrec as the renderer sees it', () => {
  it('is the bridge that the contracts define, and nothing else', () => {
    expectTypeOf<Window['keyrec']>().toEqualTypeOf<KeyrecApi>()
    expectTypeOf<Window>().toHaveProperty('keyrec')

    // The ARCH-02 stub exposed `platform`. The bridge is the contract and nothing besides it.
    expectTypeOf<Window['keyrec']>().not.toHaveProperty('platform')
    expectTypeOf<Window['keyrec']>().not.toHaveProperty('ipcRenderer')
    // A wrong namespace or method is a compile error, not an undefined at run time.
    expectTypeOf<Window['keyrec']>().not.toHaveProperty('nowhere')
    expectTypeOf<Window['keyrec']['log']>().not.toHaveProperty('nothing')
  })

  it('is read-only', () => {
    // Never called: the assignment has to fail to compile, which `@ts-expect-error` asserts.
    const refused = (): void => {
      // @ts-expect-error window.keyrec is read-only
      window.keyrec = {} as KeyrecApi
    }

    expect(refused).toBeTypeOf('function')
  })

  it('types a call from its contract: one payload in, the response out', () => {
    // src/shared/ipc/log.ts (ARCH-20), the first domain. Another domain does not change this.
    const report = { kind: 'error', name: 'TypeError', message: 'x is not a function' } as const

    expectTypeOf<RendererError>().parameters.toEqualTypeOf<[payload: RendererErrorReport]>()
    expectTypeOf<RendererError>().returns.resolves.toBeVoid()
    expectTypeOf<RendererError>().toBeCallableWith(report)
    // `toBeCallableWith` has no `.not`: a call that must not compile says so with @ts-expect-error.
    // @ts-expect-error the payload is a report, not a string
    expectTypeOf<RendererError>().toBeCallableWith('boom')
    // @ts-expect-error a call takes at most one argument
    expectTypeOf<RendererError>().toBeCallableWith(report, 'a second argument')
    // @ts-expect-error this channel has a payload, so it is not optional
    expectTypeOf<RendererError>().toBeCallableWith()
  })

  it('can be called as window.keyrec.<namespace>.<method>(payload)', async () => {
    const { keyrec } = createTestApp()
    const report = { kind: 'error', name: 'TypeError', message: 'x is not a function' } as const

    await window.keyrec.log.rendererError(report)

    expect(keyrec.keyrec.log.rendererError).toHaveBeenCalledExactlyOnceWith(report)
  })
})
