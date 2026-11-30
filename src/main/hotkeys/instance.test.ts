import { describe, expect, it, vi } from 'vitest'
import { createMemoryLogger } from '../log'
import { claimSingleInstance, type InstanceApp } from './instance'

// The single-instance lock (UI-09), over a fake `app`. The real thing, with two Electron processes on
// one user-data folder, is in tests/e2e/hotkeys.spec.ts.

interface FakeApp extends InstanceApp {
  readonly lock: ReturnType<typeof vi.fn<() => boolean>>
  readonly exit: ReturnType<typeof vi.fn<(exitCode?: number) => void>>
  /** What the first copy does when a second one is started. */
  startSecondCopy(): void
  readonly listeners: Set<() => void>
}

function fakeApp(grants: boolean): FakeApp {
  const listeners = new Set<() => void>()
  return {
    lock: vi.fn<() => boolean>(() => grants),
    requestSingleInstanceLock() {
      return this.lock()
    },
    on: vi.fn((event: 'second-instance', listener: () => void) => {
      listeners.add(listener)
    }),
    off: vi.fn((event: 'second-instance', listener: () => void) => {
      listeners.delete(listener)
    }),
    exit: vi.fn<(exitCode?: number) => void>(),
    startSecondCopy() {
      for (const listener of [...listeners]) listener()
    },
    listeners,
  }
}

describe('the first copy', () => {
  it('takes the lock, stays, and shows the pop-up when a second copy is started', () => {
    const app = fakeApp(true)
    const onSecondInstance = vi.fn()
    const { logger } = createMemoryLogger('hotkeys')

    const instance = claimSingleInstance({ app, onSecondInstance, log: logger })

    expect(instance.primary).toBe(true)
    expect(app.lock).toHaveBeenCalledTimes(1)
    expect(app.exit).not.toHaveBeenCalled()
    expect(onSecondInstance).not.toHaveBeenCalled()

    app.startSecondCopy()
    app.startSecondCopy()

    expect(onSecondInstance).toHaveBeenCalledTimes(2)
  })

  it('listens from the moment it takes the lock, which is before the app is ready: nothing is missed', () => {
    const app = fakeApp(true)

    claimSingleInstance({ app, onSecondInstance: vi.fn(), log: createMemoryLogger().logger })

    expect(app.on).toHaveBeenCalledExactlyOnceWith('second-instance', expect.any(Function))
  })

  it('logs the second copy, and survives a pop-up that cannot be shown: an error of an `app` listener would be uncaught', () => {
    const app = fakeApp(true)
    const memory = createMemoryLogger('hotkeys')
    claimSingleInstance({
      app,
      onSecondInstance: () => {
        throw new Error('there is no window')
      },
      log: memory.logger,
    })

    expect(() => {
      app.startSecondCopy()
    }).not.toThrow()

    expect(memory.records.map((record) => `${record.level}:${record.msg}`)).toEqual([
      'info:A second copy was started, so the pop-up is shown',
      'error:The pop-up could not be shown for a second copy',
    ])
  })

  it('stops listening when it is disposed', () => {
    const app = fakeApp(true)
    const onSecondInstance = vi.fn()
    const instance = claimSingleInstance({
      app,
      onSecondInstance,
      log: createMemoryLogger().logger,
    })

    instance.dispose()
    app.startSecondCopy()

    expect(onSecondInstance).not.toHaveBeenCalled()
    expect(app.listeners.size).toBe(0)
  })
})

describe('a second copy', () => {
  it('exits at once with code 0 when the lock is taken: app.quit() would still let the app become ready', () => {
    const app = fakeApp(false)
    const onSecondInstance = vi.fn()

    const instance = claimSingleInstance({
      app,
      onSecondInstance,
      log: createMemoryLogger().logger,
    })

    expect(instance.primary).toBe(false)
    expect(app.exit).toHaveBeenCalledExactlyOnceWith(0)
    // It listens for nobody, and shows nothing: the first copy is the one that answers.
    expect(app.on).not.toHaveBeenCalled()
    expect(() => {
      instance.dispose()
    }).not.toThrow()
  })
})

describe('development', () => {
  it('asks for no lock, because electron-vite restarts the app without waiting for the last one to end', () => {
    const app = fakeApp(false)
    const onSecondInstance = vi.fn()

    const instance = claimSingleInstance({
      app,
      skip: true,
      onSecondInstance,
      log: createMemoryLogger().logger,
    })

    expect(instance.primary).toBe(true)
    expect(app.lock).not.toHaveBeenCalled()
    expect(app.exit).not.toHaveBeenCalled()
    expect(app.on).not.toHaveBeenCalled()
    expect(() => {
      instance.dispose()
    }).not.toThrow()
  })

  it('takes the lock as usual when `skip` is false', () => {
    const app = fakeApp(true)

    const instance = claimSingleInstance({
      app,
      skip: false,
      onSecondInstance: vi.fn(),
      log: createMemoryLogger().logger,
    })

    expect(instance.primary).toBe(true)
    expect(app.lock).toHaveBeenCalledTimes(1)
  })
})
