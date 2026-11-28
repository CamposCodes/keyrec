import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { installDiagnostics, type DiagnosticsApp, type DiagnosticsProcess } from './diagnostics'
import { createMemoryLogger } from './logger'
import { createRedactor } from './redact'
import { RendererErrorIntake } from './renderer-errors'

/** What the hooks read of a webContents. `destroyed` and `url` can be changed by a test. */
class FakeWebContents extends EventEmitter {
  destroyed = false
  url = 'app://keyrec/index.html'
  constructor(readonly id: number) {
    super()
  }
  isDestroyed(): boolean {
    return this.destroyed
  }
  getURL(): string {
    if (this.destroyed) throw new Error('Object has been destroyed')
    return this.url
  }
}

function setup(options?: { burst?: number }) {
  const memory = createMemoryLogger('main', {
    redactor: createRedactor({ caseInsensitive: false }),
  })
  const intakeMemory = createMemoryLogger('renderer', {
    redactor: createRedactor({ caseInsensitive: false }),
  })
  const intake = new RendererErrorIntake(intakeMemory.logger, { burst: options?.burst ?? 30 })
  const proc = new EventEmitter()
  const app = new EventEmitter()
  const uninstall = installDiagnostics({
    logger: memory.logger,
    intake,
    app: app as unknown as DiagnosticsApp,
    process: proc as unknown as DiagnosticsProcess,
  })
  const created = (webContents: FakeWebContents): void => {
    app.emit('web-contents-created', {}, webContents)
  }
  return {
    records: memory.records,
    rendererRecords: intakeMemory.records,
    proc,
    app,
    uninstall,
    created,
    memory,
  }
}

describe('process-level hooks', () => {
  it('logs an uncaught exception with its origin', () => {
    const { records, proc } = setup()
    const error = new RangeError('too far')
    proc.emit('uncaughtExceptionMonitor', error, 'uncaughtException')
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      level: 'error',
      scope: 'main',
      msg: 'Uncaught exception in the main process',
      err: { name: 'RangeError', message: 'too far' },
      data: { origin: 'uncaughtException' },
    })
  })

  it('logs an unhandled rejection, whether the reason is an Error or not', () => {
    const { records, proc } = setup()
    proc.emit('unhandledRejection', new Error('nobody caught this'), Promise.resolve())
    proc.emit('unhandledRejection', 'a string reason', Promise.resolve())
    expect(records.map((record) => record.msg)).toEqual([
      'Unhandled promise rejection in the main process',
      'Unhandled promise rejection in the main process',
    ])
    expect(records[0]?.err).toMatchObject({ message: 'nobody caught this' })
    expect(records[1]?.err).toBe('a string reason')
  })

  it('observes with the monitor event, so Electron still shows its own error box', () => {
    // A second `uncaughtException` listener would suppress Electron's dialog. Verified against
    // Electron 45.5.0: with only the monitor, the dialog still appears.
    const { proc } = setup()
    expect(proc.listenerCount('uncaughtException')).toBe(0)
    expect(proc.listenerCount('uncaughtExceptionMonitor')).toBe(1)
    expect(proc.listenerCount('unhandledRejection')).toBe(1)
  })
})

describe('Electron process events', () => {
  it('logs a renderer process that is gone, with the page it showed', () => {
    const { records, app } = setup()
    const webContents = new FakeWebContents(7)
    app.emit('render-process-gone', {}, webContents, { reason: 'crashed', exitCode: 2 })
    expect(records[0]).toMatchObject({
      level: 'error',
      msg: 'A renderer process is gone',
      data: { reason: 'crashed', exitCode: 2, webContentsId: 7, url: 'app://keyrec/index.html' },
    })
  })

  it('still logs it when the window is already destroyed', () => {
    const { records, app } = setup()
    const webContents = new FakeWebContents(8)
    webContents.destroyed = true
    app.emit('render-process-gone', {}, webContents, { reason: 'killed', exitCode: 1 })
    expect(records[0]?.data).toEqual({ reason: 'killed', exitCode: 1, webContentsId: 8 })
  })

  it('logs a child process that crashed as an error and one that exited cleanly as info', () => {
    const { records, app } = setup()
    app.emit(
      'child-process-gone',
      {},
      {
        type: 'GPU',
        reason: 'crashed',
        exitCode: 139,
        name: 'GPU Process',
        serviceName: 'gpu',
      },
    )
    app.emit('child-process-gone', {}, { type: 'Utility', reason: 'clean-exit', exitCode: 0 })
    expect(records.map((record) => [record.level, record.msg])).toEqual([
      ['error', 'A child process is gone'],
      ['info', 'A child process exited'],
    ])
    expect(records[0]?.data).toEqual({
      type: 'GPU',
      reason: 'crashed',
      exitCode: 139,
      name: 'GPU Process',
      serviceName: 'gpu',
    })
  })
})

describe('per-window hooks', () => {
  it('hands console errors to the intake, and ignores warnings and info', () => {
    const { rendererRecords, created } = setup()
    const webContents = new FakeWebContents(3)
    created(webContents)
    const message = (level: string, text: string): void => {
      webContents.emit('console-message', {
        level,
        message: text,
        sourceId: 'app://keyrec/a.js',
        lineNumber: 9,
      })
    }
    message('info', 'hello')
    message('warning', 'Electron Security Warning')
    message('debug', 'noise')
    message('error', 'Refused to load the script because it violates the Content Security Policy')
    expect(rendererRecords).toHaveLength(1)
    expect(rendererRecords[0]).toMatchObject({
      level: 'error',
      msg: 'Console error in the renderer',
      data: {
        message: 'Refused to load the script because it violates the Content Security Policy',
        source: 'app://keyrec/a.js',
        line: 9,
        webContentsId: 3,
        url: 'app://keyrec/index.html',
      },
    })
  })

  it('logs a preload script that threw', () => {
    const { records, created } = setup()
    const webContents = new FakeWebContents(4)
    created(webContents)
    webContents.emit('preload-error', {}, '/app/out/preload/index.js', new Error('require failed'))
    expect(records[0]).toMatchObject({
      level: 'error',
      msg: 'A preload script failed',
      err: { message: 'require failed' },
      data: { preloadPath: '/app/out/preload/index.js', webContentsId: 4 },
    })
  })

  it('logs a page that failed to load, except an aborted navigation', () => {
    const { records, created } = setup()
    const webContents = new FakeWebContents(5)
    created(webContents)
    webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'app://keyrec/a', true)
    webContents.emit(
      'did-fail-load',
      {},
      -6,
      'ERR_FILE_NOT_FOUND',
      'app://keyrec/missing.html',
      true,
    )
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      msg: 'A page failed to load',
      data: {
        errorCode: -6,
        errorDescription: 'ERR_FILE_NOT_FOUND',
        url: 'app://keyrec/missing.html',
        isMainFrame: true,
        webContentsId: 5,
      },
    })
  })

  it('logs when a renderer stops and resumes responding', () => {
    const { records, created } = setup()
    const webContents = new FakeWebContents(6)
    created(webContents)
    webContents.emit('unresponsive')
    webContents.emit('responsive')
    expect(records.map((record) => [record.level, record.msg])).toEqual([
      ['warn', 'A renderer stopped responding'],
      ['info', 'A renderer responds again'],
    ])
  })

  it('attaches once per window, even if told about it twice', () => {
    const { records, created } = setup()
    const webContents = new FakeWebContents(9)
    created(webContents)
    created(webContents)
    webContents.emit('unresponsive')
    expect(records).toHaveLength(1)
    expect(webContents.listenerCount('unresponsive')).toBe(1)
  })

  it('shares the rate limit across windows', () => {
    const { rendererRecords, created } = setup({ burst: 2 })
    const a = new FakeWebContents(1)
    const b = new FakeWebContents(2)
    created(a)
    created(b)
    for (const [index, wc] of [a, b, a, b].entries()) {
      // Different messages: an identical one would be counted as a repeat, not use the budget.
      const message = `error ${String(index)}`
      wc.emit('console-message', { level: 'error', message, sourceId: 's', lineNumber: 1 })
    }
    expect(rendererRecords.filter((record) => record.level === 'error')).toHaveLength(2)
  })

  it('counts the same console error from every window as one repeating error', () => {
    const { rendererRecords, created } = setup()
    const a = new FakeWebContents(1)
    const b = new FakeWebContents(2)
    created(a)
    created(b)
    for (const wc of [a, b, a, b]) {
      wc.emit('console-message', { level: 'error', message: 'x', sourceId: 's', lineNumber: 1 })
    }
    expect(rendererRecords.filter((record) => record.level === 'error')).toHaveLength(1)
  })
})

describe('cleanup', () => {
  it('removes every listener it added, from the process, the app and each window', () => {
    const { proc, app, created, uninstall } = setup()
    const webContents = new FakeWebContents(1)
    created(webContents)
    expect(app.listenerCount('web-contents-created')).toBe(1)
    expect(webContents.eventNames().length).toBeGreaterThan(0)

    uninstall()

    expect(proc.eventNames()).toEqual([])
    expect(app.eventNames()).toEqual([])
    expect(webContents.eventNames()).toEqual([])
  })

  it('does not touch a window that was destroyed meanwhile', () => {
    const { created, uninstall } = setup()
    const webContents = new FakeWebContents(1)
    created(webContents)
    webContents.destroyed = true
    const off = vi.spyOn(webContents, 'off')
    expect(() => {
      uninstall()
    }).not.toThrow()
    expect(off).not.toHaveBeenCalled()
  })

  it('forgets a window when it is destroyed', () => {
    const { created, uninstall } = setup()
    const webContents = new FakeWebContents(1)
    created(webContents)
    webContents.emit('destroyed')
    webContents.destroyed = true
    const off = vi.spyOn(webContents, 'off')
    uninstall()
    expect(off).not.toHaveBeenCalled()
  })
})

describe('a hook never throws into Electron', () => {
  it('survives a logger that throws, a destroyed window and a failing intake', () => {
    const intake = new RendererErrorIntake(createMemoryLogger().logger)
    vi.spyOn(intake, 'consoleError').mockImplementation(() => {
      throw new Error('intake broke')
    })
    const throwing = {
      scope: 'main',
      debug: vi.fn(),
      info: vi.fn(),
      child: vi.fn(),
      warn: () => {
        throw new Error('logger broke')
      },
      error: () => {
        throw new Error('logger broke')
      },
    }
    const proc = new EventEmitter()
    const app = new EventEmitter()
    installDiagnostics({
      logger: throwing,
      intake,
      app: app as unknown as DiagnosticsApp,
      process: proc as unknown as DiagnosticsProcess,
    })
    const webContents = new FakeWebContents(1)
    app.emit('web-contents-created', {}, webContents)

    expect(() => {
      proc.emit('uncaughtExceptionMonitor', new Error('x'), 'uncaughtException')
      proc.emit('unhandledRejection', new Error('x'), Promise.resolve())
      app.emit('render-process-gone', {}, webContents, { reason: 'crashed', exitCode: 1 })
      app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 1 })
      webContents.emit('console-message', {
        level: 'error',
        message: 'x',
        sourceId: '',
        lineNumber: 0,
      })
      webContents.emit('preload-error', {}, 'p', new Error('x'))
      webContents.emit('did-fail-load', {}, -2, 'ERR', 'u', true)
      webContents.emit('unresponsive')
      webContents.destroyed = true
      app.emit('render-process-gone', {}, webContents, { reason: 'crashed', exitCode: 1 })
    }).not.toThrow()
  })
})
