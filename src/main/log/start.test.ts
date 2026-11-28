import { EventEmitter } from 'node:events'
import * as nodeFs from 'node:fs'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiagnosticsApp, DiagnosticsProcess } from './diagnostics'
import { LogHub } from './logger'
import { createRedactor } from './redact'
import { RendererErrorIntake } from './renderer-errors'
import type { RotatingFileSystem } from './rotating-file'
import { startLogging, type StartLoggingOptions } from './start'
import type { LogRecord } from './types'

let dir: string
let handle: { dispose(): void } | undefined

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'keyrec-start-'))
})

afterEach(() => {
  handle?.dispose()
  handle = undefined
  vi.restoreAllMocks()
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

function setup(overrides: Partial<StartLoggingOptions> = {}) {
  const hub = new LogHub({ redactor: createRedactor({ caseInsensitive: false }) })
  const app = new EventEmitter()
  const proc = new EventEmitter()
  const onError = vi.fn<(message: string, error: unknown) => void>()
  const started = startLogging({
    logsDir: join(dir, 'logs'),
    level: 'info',
    console: false,
    app: app as unknown as DiagnosticsApp,
    process: proc as unknown as DiagnosticsProcess,
    hub,
    intake: new RendererErrorIntake(hub.logger('renderer')),
    onError,
    ...overrides,
  })
  handle = started
  return { hub, app, proc, onError, started }
}

function readRecords(file: string): LogRecord[] {
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((text) => JSON.parse(text) as LogRecord)
}

describe('startLogging', () => {
  it('opens the log file and writes what was logged before it, then a session record', () => {
    const hub = new LogHub({ redactor: createRedactor({ caseInsensitive: false }) })
    hub.logger('boot').info('logged during init')
    const { started } = setup({
      hub,
      session: { app: '0.1.0', electron: '45.5.0', platform: 'win32' },
    })

    expect(started.file).toBe(join(dir, 'logs', 'keyrec.log'))
    const records = readRecords(join(dir, 'logs', 'keyrec.log'))
    expect(records.map((record) => record.msg)).toEqual(['logged during init', 'Logging started'])
    expect(records[1]).toMatchObject({
      scope: 'log',
      level: 'info',
      data: {
        app: '0.1.0',
        electron: '45.5.0',
        platform: 'win32',
        level: 'info',
        // Redacted like everything else: the log does not show where the home folder is.
        file: expect.stringMatching(/keyrec\.log$/) as string,
      },
    })
  })

  it('sets the level of the hub, and writes the session record whatever the level is', () => {
    const { hub } = setup({ level: 'warn' })
    expect(hub.getLevel()).toBe('warn')
    hub.logger('x').info('dropped')
    hub.logger('x').warn('kept')
    const records = readRecords(join(dir, 'logs', 'keyrec.log'))
    expect(records.map((record) => record.msg)).toEqual(['Logging started', 'kept'])
    expect(records[0]?.data).toMatchObject({ level: 'warn' })
  })

  it('shows the folders it is given by their label', () => {
    const userData = join(dir, 'user-data')
    const { hub } = setup({ roots: [{ path: userData, label: '<userData>' }] })
    hub.logger('x').info('wrote settings', { path: join(userData, 'config.json') })
    const record = readRecords(join(dir, 'logs', 'keyrec.log')).at(-1)
    expect(JSON.stringify(record?.data)).toContain('<userData>')
    expect(JSON.stringify(record?.data)).not.toContain('user-data')
  })

  it('prints to the console only when asked to', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const quiet = setup({ console: false })
    quiet.hub.logger('x').info('no console')
    expect(info).not.toHaveBeenCalled()
    quiet.started.dispose()

    const loud = setup({ console: true, logsDir: join(dir, 'logs2') })
    loud.hub.logger('x').info('on the console')
    expect(info).toHaveBeenCalledWith(expect.stringContaining('on the console'))
  })

  it('hooks crashes and renderer problems, and removes the hooks again', () => {
    const { proc, app, hub, started } = setup()
    expect(proc.listenerCount('uncaughtExceptionMonitor')).toBe(1)
    expect(proc.listenerCount('unhandledRejection')).toBe(1)
    expect(app.listenerCount('render-process-gone')).toBe(1)

    proc.emit('unhandledRejection', new Error('hooked'), Promise.resolve())
    expect(readRecords(join(dir, 'logs', 'keyrec.log')).at(-1)).toMatchObject({
      scope: 'main',
      msg: 'Unhandled promise rejection in the main process',
    })

    started.dispose()
    expect(proc.eventNames()).toEqual([])
    expect(app.eventNames()).toEqual([])

    // After dispose the file is closed: new records wait in memory instead of reaching it.
    const before = readFileSync(join(dir, 'logs', 'keyrec.log'), 'utf8')
    hub.logger('x').info('after dispose')
    expect(readFileSync(join(dir, 'logs', 'keyrec.log'), 'utf8')).toBe(before)
    started.dispose() // a second dispose is harmless
  })

  it('applies the rotation settings it is given', () => {
    const { hub } = setup({ file: { maxBytes: 300, keep: 1 } })
    for (let index = 0; index < 10; index += 1) hub.logger('x').info('filler line', { index })
    expect(existsSync(join(dir, 'logs', 'keyrec.1.log'))).toBe(true)
    expect(existsSync(join(dir, 'logs', 'keyrec.2.log'))).toBe(false)
  })
})

describe('startLogging never stops the app', () => {
  it('runs on, console only, when the log folder cannot be created', () => {
    const blocker = join(dir, 'a-file')
    writeFileSync(blocker, 'not a folder')
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    const { hub, started, onError } = setup({ logsDir: join(blocker, 'logs'), console: true })

    expect(started.file).toBeUndefined()
    expect(onError).toHaveBeenCalledWith(
      'Logging to a file is not possible; continuing without it',
      expect.any(Error),
    )
    hub.logger('x').info('still visible')
    expect(info).toHaveBeenCalledWith(expect.stringContaining('still visible'))
  })

  it('keeps the records in memory when there is neither a file nor a console', () => {
    const blocker = join(dir, 'a-file')
    writeFileSync(blocker, 'not a folder')
    const { hub, started } = setup({ logsDir: join(blocker, 'logs'), console: false })
    expect(started.file).toBeUndefined()
    hub.logger('x').warn('kept for later')
    // A sink that arrives later still gets it.
    const seen: string[] = []
    hub.addSink({ write: (record) => void seen.push(record.msg) })
    expect(seen).toContain('kept for later')
    expect(seen).toContain('Logging started')
  })

  it('runs on when there is no logs folder at all', () => {
    const { started, onError } = setup({ logsDir: undefined })
    expect(started.file).toBeUndefined()
    expect(onError).toHaveBeenCalledWith(
      'Logging to a file is not possible; continuing without it',
      'no logs folder',
    )
  })

  it('reports a log file that keeps failing at most once a minute', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-27T12:00:00Z'))
    const failingWrites = {
      ...nodeFs,
      writeSync: () => {
        throw Object.assign(new Error('ENOSPC: injected'), { code: 'ENOSPC' })
      },
    } as unknown as RotatingFileSystem
    const { hub, onError } = setup({ file: { fs: failingWrites } })
    const writeErrors = (): number =>
      onError.mock.calls.filter(([message]) => message === 'The log file could not be written')
        .length

    // The session record already failed twice (the write and its retry): one report.
    expect(writeErrors()).toBe(1)
    for (let index = 0; index < 20; index += 1) hub.logger('x').error('lost', { index })
    expect(writeErrors()).toBe(1)

    vi.setSystemTime(new Date('2026-11-27T12:01:01Z'))
    hub.logger('x').error('lost again')
    expect(writeErrors()).toBe(2)
  })

  it('reports to the console by default', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const hub = new LogHub()
    handle = startLogging({
      logsDir: undefined,
      level: 'info',
      console: false,
      app: new EventEmitter() as unknown as DiagnosticsApp,
      process: new EventEmitter() as unknown as DiagnosticsProcess,
      hub,
      intake: new RendererErrorIntake(hub.logger('renderer')),
    })
    expect(consoleError).toHaveBeenCalledWith(
      '[keyrec] Logging to a file is not possible; continuing without it:',
      'no logs folder',
    )
  })
})
