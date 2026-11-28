import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => {
  type QuitEvent = { preventDefault: () => void }
  const listeners = new Map<string, (event: QuitEvent) => void>()
  return {
    listeners,
    app: {
      isPackaged: false,
      whenReady: vi.fn<() => Promise<void>>(),
      on: vi.fn((name: string, listener: (event: QuitEvent) => void) => {
        listeners.set(name, listener)
      }),
      exit: vi.fn<(code: number) => void>(),
    },
    dialog: { showErrorBox: vi.fn<(title: string, content: string) => void>() },
  }
})

vi.mock('electron', () => ({ app: electron.app, dialog: electron.dialog }))

import {
  collectModules,
  defineModule,
  DISPOSE_TIMEOUT_MS,
  runLifecycle,
  type MainModule,
} from './lifecycle'

function files(...modules: MainModule[]): Record<string, { default: MainModule }> {
  return Object.fromEntries(
    modules.map((module) => [`./modules/${module.name}.ts`, { default: module }]),
  )
}

/** Fires `will-quit` the way Electron does and reports whether a listener cancelled the quit. */
function emitWillQuit(): { prevented: boolean } {
  const listener = electron.listeners.get('will-quit')
  if (listener === undefined) throw new Error('no will-quit listener registered')
  const event = { prevented: false }
  listener({
    preventDefault: () => {
      event.prevented = true
    },
  })
  return event
}

beforeEach(() => {
  electron.listeners.clear()
  electron.app.isPackaged = false
  electron.app.whenReady.mockReset().mockResolvedValue(undefined)
  electron.app.on.mockClear()
  electron.app.exit.mockReset()
  electron.dialog.showErrorBox.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('collectModules', () => {
  it('orders modules by `order` (default 100), then by name', () => {
    const modules = collectModules(
      files(
        defineModule({ name: 'late', order: 900 }),
        defineModule({ name: 'b' }),
        defineModule({ name: 'first', order: 0 }),
        defineModule({ name: 'a' }),
      ),
    )
    expect(modules.map((module) => module.name)).toEqual(['first', 'a', 'b', 'late'])
  })

  it('rejects a file that does not default-export a module, naming the file', () => {
    expect(() => collectModules({ './modules/oops.ts': {} })).toThrow(/\.\/modules\/oops\.ts/)
    expect(() => collectModules({ './modules/oops.ts': { default: 42 } })).toThrow(/defineModule/)
    expect(() => collectModules({ './modules/oops.ts': { default: { name: '' } } })).toThrow(
      /default export/,
    )
  })

  it('rejects two modules with the same name', () => {
    expect(() =>
      collectModules({
        './modules/one.ts': { default: defineModule({ name: 'same' }) },
        './modules/two.ts': { default: defineModule({ name: 'same' }) },
      }),
    ).toThrow(/"same"/)
  })

  it('accepts no files at all', () => {
    expect(collectModules({})).toEqual([])
  })
})

describe('runLifecycle', () => {
  it('runs every init, then every ready, then every start, each in module order', async () => {
    const calls: string[] = []
    const record = (name: string): MainModule =>
      defineModule({
        name,
        order: name === 'z-first' ? 1 : undefined,
        init: () => void calls.push(`${name}:init`),
        ready: () => void calls.push(`${name}:ready`),
        start: () => void calls.push(`${name}:start`),
      })

    await runLifecycle(files(record('b'), record('z-first'), record('a')))

    expect(calls).toEqual([
      'z-first:init',
      'a:init',
      'b:init',
      'z-first:ready',
      'a:ready',
      'b:ready',
      'z-first:start',
      'a:start',
      'b:start',
    ])
    expect(electron.app.exit).not.toHaveBeenCalled()
  })

  it('runs init before the app is ready and ready hooks only once it is', async () => {
    let becomeReady: () => void = () => undefined
    electron.app.whenReady.mockReturnValue(
      new Promise<void>((resolve) => {
        becomeReady = resolve
      }),
    )
    const calls: string[] = []
    const done = runLifecycle(
      files(
        defineModule({
          name: 'm',
          init: () => void calls.push('init'),
          ready: () => void calls.push('ready'),
        }),
      ),
    )

    expect(calls).toEqual(['init'])
    becomeReady()
    await done
    expect(calls).toEqual(['init', 'ready'])
  })

  it('waits for an async ready before the next module', async () => {
    const calls: string[] = []
    await runLifecycle(
      files(
        defineModule({
          name: 'a',
          async ready() {
            calls.push('a:start')
            await Promise.resolve()
            await Promise.resolve()
            calls.push('a:end')
          },
        }),
        defineModule({ name: 'b', ready: () => void calls.push('b') }),
      ),
    )
    expect(calls).toEqual(['a:start', 'a:end', 'b'])
  })

  it('stops the app with exit code 1 when a hook throws, and skips what comes after', async () => {
    const later = vi.fn()
    await runLifecycle(
      files(
        defineModule({
          name: 'a',
          ready() {
            throw new Error('boom')
          },
        }),
        defineModule({ name: 'b', ready: later, start: later }),
      ),
    )
    expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(later).not.toHaveBeenCalled()
    expect(electron.dialog.showErrorBox).not.toHaveBeenCalled()
  })

  it('stops the app when init throws, before waiting for ready', async () => {
    await runLifecycle(
      files(
        defineModule({
          name: 'a',
          init() {
            throw new Error('too early')
          },
        }),
      ),
    )
    expect(electron.app.whenReady).not.toHaveBeenCalled()
    expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('stops the app when a module file is invalid', async () => {
    await runLifecycle({ './modules/oops.ts': {} })
    expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('tells end users about a failed start, and only them', async () => {
    electron.app.isPackaged = true
    await runLifecycle(
      files(
        defineModule({
          name: 'a',
          start() {
            throw new Error('no window')
          },
        }),
      ),
    )
    expect(electron.dialog.showErrorBox).toHaveBeenCalledOnce()
    expect(electron.dialog.showErrorBox.mock.calls[0]?.[1]).toContain('module "a" failed in start')
  })
})

describe('dispose', () => {
  it('registers no will-quit listener when no module has a dispose hook', async () => {
    await runLifecycle(files(defineModule({ name: 'a' })))
    expect(electron.listeners.has('will-quit')).toBe(false)
  })

  it('holds the quit, runs dispose hooks in reverse order, then exits with code 0', async () => {
    const calls: string[] = []
    await runLifecycle(
      files(
        defineModule({ name: 'a', dispose: () => void calls.push('a') }),
        defineModule({
          name: 'b',
          async dispose() {
            await Promise.resolve()
            calls.push('b')
          },
        }),
        defineModule({ name: 'c', dispose: () => void calls.push('c') }),
      ),
    )

    expect(emitWillQuit().prevented).toBe(true)
    expect(electron.app.exit).not.toHaveBeenCalled()
    await vi.waitFor(() => {
      expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(0)
    })
    expect(calls).toEqual(['c', 'b', 'a'])
  })

  it('does not start a second round when will-quit fires again, and lets the final quit through', async () => {
    const dispose = vi.fn()
    await runLifecycle(files(defineModule({ name: 'a', dispose })))

    expect(emitWillQuit().prevented).toBe(true)
    expect(emitWillQuit().prevented).toBe(true)
    await vi.waitFor(() => {
      expect(electron.app.exit).toHaveBeenCalledOnce()
    })
    expect(dispose).toHaveBeenCalledOnce()
    expect(emitWillQuit().prevented).toBe(false)
  })

  it('keeps going when one dispose hook fails', async () => {
    const survivor = vi.fn()
    await runLifecycle(
      files(
        defineModule({ name: 'a', dispose: survivor }),
        defineModule({
          name: 'b',
          dispose() {
            throw new Error('cannot close')
          },
        }),
      ),
    )
    emitWillQuit()
    await vi.waitFor(() => {
      expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(0)
    })
    expect(survivor).toHaveBeenCalledOnce()
  })

  it('quits anyway when a dispose hook never finishes', async () => {
    vi.useFakeTimers()
    await runLifecycle(
      files(
        defineModule({
          name: 'stuck',
          dispose: () => new Promise<void>(() => undefined),
        }),
      ),
    )
    emitWillQuit()

    await vi.advanceTimersByTimeAsync(DISPOSE_TIMEOUT_MS - 1)
    expect(electron.app.exit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(0)
  })
})
