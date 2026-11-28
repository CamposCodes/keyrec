import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

type Listener = (...args: unknown[]) => void

const electron = vi.hoisted(() => {
  const listeners = new Map<string, Set<Listener>>()
  const paths = new Map<string, string | Error>()
  const app = {
    isPackaged: true,
    getVersion: vi.fn(() => '0.1.0'),
    getAppPath: vi.fn(() => '/does/not/matter'),
    getPath: vi.fn((name: string): string => {
      const value = paths.get(name)
      if (value === undefined) throw new Error(`no path for ${name}`)
      if (value instanceof Error) throw value
      return value
    }),
    on: vi.fn((event: string, listener: Listener) => {
      const set = listeners.get(event) ?? new Set<Listener>()
      set.add(listener)
      listeners.set(event, set)
    }),
    off: vi.fn((event: string, listener: Listener) => {
      listeners.get(event)?.delete(listener)
    }),
  }
  return {
    app,
    paths,
    listenerCount: (event: string): number => listeners.get(event)?.size ?? 0,
    reset: (): void => {
      listeners.clear()
      paths.clear()
      app.isPackaged = true
    },
  }
})

vi.mock('electron', () => ({ app: electron.app }))

import { collectModules, DEFAULT_ORDER } from '../lifecycle'
import { createLogger, defaultHub } from '../log'
import logModule from './log'

let dir: string
let consoleInfo: MockInstance<typeof console.info>
let consoleError: MockInstance<typeof console.error>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'keyrec-module-'))
  electron.reset()
  electron.paths.set('logs', join(dir, 'logs'))
  electron.paths.set('userData', join(dir, 'user-data'))
  electron.paths.set('appData', join(dir, 'app-data'))
  consoleInfo = vi.spyOn(console, 'info').mockImplementation(() => undefined)
  vi.spyOn(console, 'debug').mockImplementation(() => undefined)
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  await logModule.dispose?.()
  defaultHub.setLevel('info')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const logFile = (): string => join(dir, 'logs', 'keyrec.log')

function records(): {
  msg: string
  level: string
  scope: string
  data?: Record<string, unknown>
}[] {
  return readFileSync(logFile(), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { msg: string; level: string; scope: string })
}

describe('log module', () => {
  it('is a main module that runs before every other and is disposed after them', () => {
    expect(logModule.name).toBe('log')
    expect(logModule.order).toBeLessThan(DEFAULT_ORDER)
    // The lifecycle accepts it as a module file.
    expect(collectModules({ './modules/log.ts': { default: logModule } })).toEqual([logModule])
  })

  it('opens keyrec.log in the logs folder and writes the session record', async () => {
    await logModule.ready?.()

    expect(existsSync(logFile())).toBe(true)
    expect(records()[0]).toMatchObject({
      level: 'info',
      scope: 'log',
      msg: 'Logging started',
      data: {
        app: '0.1.0',
        node: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        packaged: true,
        level: 'info',
        // Shown by label, like every path in the log.
        file: `<logs>${sep}keyrec.log`,
      },
    })
  })

  it('logs at info and without a console when packaged, and debug with a console otherwise', async () => {
    await logModule.ready?.()
    createLogger('x').debug('packaged debug')
    createLogger('x').info('packaged info')
    expect(consoleInfo).not.toHaveBeenCalled()
    expect(records().map((record) => record.msg)).not.toContain('packaged debug')
    await logModule.dispose?.()

    electron.app.isPackaged = false
    electron.paths.set('logs', join(dir, 'logs-dev'))
    await logModule.ready?.()
    createLogger('x').debug('development debug')
    const devRecords = readFileSync(join(dir, 'logs-dev', 'keyrec.log'), 'utf8')
    expect(devRecords).toContain('development debug')
    expect(consoleInfo).toHaveBeenCalled()
  })

  it('takes the level from KEYREC_LOG_LEVEL, and ignores a value it does not know', async () => {
    vi.stubEnv('KEYREC_LOG_LEVEL', 'error')
    await logModule.ready?.()
    createLogger('x').warn('hidden by the level')
    createLogger('x').error('shown')
    expect(records().map((record) => record.msg)).toEqual(['Logging started', 'shown'])
    await logModule.dispose?.()

    vi.stubEnv('KEYREC_LOG_LEVEL', 'loud')
    electron.paths.set('logs', join(dir, 'logs-2'))
    await logModule.ready?.()
    expect(defaultHub.getLevel()).toBe('info') // packaged default
  })

  it('shows Electron’s folders by label', async () => {
    await logModule.ready?.()
    createLogger('settings').info('saved', { file: join(dir, 'user-data', 'config.json') })
    const saved = records().find((record) => record.msg === 'saved')
    expect(saved?.data).toEqual({ file: `<userData>${sep}config.json` })
  })

  it('hooks the process, and removes its hooks on dispose', async () => {
    const before = {
      rejection: process.listenerCount('unhandledRejection'),
      monitor: process.listenerCount('uncaughtExceptionMonitor'),
    }
    await logModule.ready?.()
    expect(process.listenerCount('unhandledRejection')).toBe(before.rejection + 1)
    expect(process.listenerCount('uncaughtExceptionMonitor')).toBe(before.monitor + 1)
    expect(electron.listenerCount('render-process-gone')).toBe(1)
    expect(electron.listenerCount('web-contents-created')).toBe(1)

    await logModule.dispose?.()
    expect(process.listenerCount('unhandledRejection')).toBe(before.rejection)
    expect(process.listenerCount('uncaughtExceptionMonitor')).toBe(before.monitor)
    expect(electron.listenerCount('render-process-gone')).toBe(0)
    expect(electron.listenerCount('web-contents-created')).toBe(0)
  })

  it('does not stop the app when Electron cannot give a logs folder', async () => {
    electron.paths.set('logs', new Error('no such path'))
    await expect(Promise.resolve(logModule.ready?.())).resolves.toBeUndefined()
    expect(consoleError).toHaveBeenCalledWith(
      '[keyrec] Logging to a file is not possible; continuing without it:',
      'no logs folder',
    )
    expect(existsSync(join(dir, 'logs'))).toBe(false)
  })

  it('can be disposed without having started, and twice', async () => {
    await expect(Promise.resolve(logModule.dispose?.())).resolves.toBeUndefined()
    await logModule.ready?.()
    await logModule.dispose?.()
    await expect(Promise.resolve(logModule.dispose?.())).resolves.toBeUndefined()
  })
})
