import type { ElectronApplication } from '@playwright/test'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { callBridge, callSeam, createSeams } from '../../e2e/fixtures/seams'

// TEST-03: the typed access to the seams of the app. `electronApp.evaluate` sends the source of a
// function to the main process, which a test cannot show here, so the two functions that run there
// (`callSeam`, `callBridge`) are called against a fake `globalThis.__keyrecTest`, and the proxy that
// sends them is tried with an `evaluate` that runs them in this process.

interface FakeBridge {
  seam: string
  config: unknown
  events: (filter?: unknown) => unknown[]
  clearEvents: () => void
  shell?: unknown
  faults?: unknown
  clock?: unknown
}

function installBridge(bridge: Partial<FakeBridge> | undefined): void {
  Object.defineProperty(globalThis, '__keyrecTest', {
    value: bridge,
    configurable: true,
    writable: true,
  })
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, '__keyrecTest')
})

const electron = undefined

describe('callSeam, in the main process', () => {
  it('calls a method of a seam with the handle as `this`, and brings the answer back', () => {
    const handle = {
      name: 'shell',
      calls(this: { name: string }, method: string) {
        return [`${this.name}:${method}`]
      },
    }
    installBridge({ shell: handle })

    expect(callSeam(electron, { seam: 'shell', method: 'calls', args: ['openExternal'] })).toEqual([
      'shell:openExternal',
    ])
  })

  it('says that there are no seams in a production build or a run without a config', () => {
    expect(() => callSeam(electron, { seam: 'shell', method: 'calls', args: [] })).toThrow(
      /no test seams.*KEYREC_TEST_CONFIG/su,
    )
  })

  it('says that a seam is off, naming it, when the config switched it off or has no section for it', () => {
    installBridge({ shell: {} })

    expect(() => callSeam(electron, { seam: 'clock', method: 'speed', args: [] })).toThrow(
      /clock seam is off/u,
    )
  })

  it('says that a method is not there instead of calling something else', () => {
    installBridge({ shell: { calls: 'not a function' } })

    expect(() => callSeam(electron, { seam: 'shell', method: 'calls', args: [] })).toThrow(
      /shell seam has no method called calls/u,
    )
    expect(() => callSeam(electron, { seam: 'shell', method: 'nope', args: [] })).toThrow(
      /no method called nope/u,
    )
  })
})

describe('callBridge, in the main process', () => {
  it('reaches the events of the bridge and its config', () => {
    const clear = vi.fn()
    installBridge({
      config: { permissions: { screen: 'denied' } },
      events: (filter) => [{ filter }],
      clearEvents: clear,
    })

    expect(callBridge(electron, { seam: '', method: 'config', args: [] })).toEqual({
      permissions: { screen: 'denied' },
    })
    expect(callBridge(electron, { seam: '', method: 'events', args: [{ seam: 'shell' }] })).toEqual(
      [{ filter: { seam: 'shell' } }],
    )
    callBridge(electron, { seam: '', method: 'clearEvents', args: [] })
    expect(clear).toHaveBeenCalledOnce()
  })

  it('refuses what is not a method, and says so without a bridge', () => {
    installBridge({ seam: 'x' })
    expect(() => callBridge(electron, { seam: '', method: 'seam', args: [] })).toThrow(
      /no method called seam/u,
    )

    installBridge(undefined)
    expect(() => callBridge(electron, { seam: '', method: 'events', args: [] })).toThrow(
      /no test seams/u,
    )
  })
})

/** An app whose `evaluate` runs the function here, as the main process would, with `arg`. */
function fakeApp(label: string): ElectronApplication {
  return {
    evaluate: (fn: (electron: unknown, arg: unknown) => unknown, arg: unknown) =>
      Promise.resolve().then(() => {
        installBridge({
          shell: { calls: (method: string) => [`${label}:${method}`] },
          faults: { list: () => [label], add: (text: string) => `${label}+${text}` },
          config: { label },
          events: () => [{ label }],
          clearEvents: () => undefined,
        })
        return fn(undefined, arg)
      }),
  } as unknown as ElectronApplication
}

describe('createSeams', () => {
  it('makes every method of every seam a call into the app, with its arguments', async () => {
    const seams = createSeams(() => Promise.resolve(fakeApp('first')))

    expect(await seams.shell.calls('openExternal')).toEqual(['first:openExternal'])
    expect(await seams.faults.add('stopTimeout')).toBe('first+stopTimeout')
    expect(await seams.faults.list()).toEqual(['first'])
    expect(await seams.config()).toEqual({ label: 'first' })
    expect(await seams.events()).toEqual([{ label: 'first' }])
  })

  it('asks for the app at every call, so a relaunch is followed', async () => {
    let current = fakeApp('before')
    const seams = createSeams(() => Promise.resolve(current))

    expect(await seams.faults.list()).toEqual(['before'])
    current = fakeApp('after')
    expect(await seams.faults.list()).toEqual(['after'])
  })

  it('is not a thenable, so that awaiting a seam does not wait for ever', async () => {
    const seams = createSeams(() => Promise.resolve(fakeApp('x')))

    expect(Reflect.get(seams.shell, 'then')).toBeUndefined()
    expect(await Promise.resolve(seams.shell)).toBe(seams.shell)
  })

  it('fails with the sentence of the main process when a seam is off', async () => {
    const seams = createSeams(() => Promise.resolve(fakeApp('x')))

    await expect(seams.clock.speed()).rejects.toThrow(/clock seam is off/u)
  })
})
