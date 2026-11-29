import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => {
  const calls: string[] = []
  const state = { themeSource: 'system' as string, languages: ['en-US'] as string[] }
  const nativeTheme = {
    get themeSource(): string {
      return state.themeSource
    },
    set themeSource(value: string) {
      state.themeSource = value
      calls.push(`theme:${value}`)
    },
  }
  return {
    calls,
    state,
    nativeTheme,
    app: {
      getPath: vi.fn<(name: string) => string>(() => '/user/data'),
      getPreferredSystemLanguages: vi.fn(() => state.languages),
    },
  }
})
vi.mock('electron', () => ({ app: electron.app, nativeTheme: electron.nativeTheme }))

// The windows are told through `emit`, which is the router's and has its own tests.
const router = vi.hoisted(() => ({ emit: vi.fn<(channel: string, payload: unknown) => number>() }))
vi.mock('../ipc/router', () => ({ emit: router.emit }))

// The store is the memory one: the file behind it is tested in tests/integration/settings.
const stores = vi.hoisted((): { next: unknown; directories: string[] } => ({
  next: undefined,
  directories: [],
}))
vi.mock('../services/settings-store', () => ({
  createElectronSettingsStore: (options: { directory: string }) => {
    stores.directories.push(options.directory)
    return stores.next
  },
}))

import { readFixture } from '../../../scripts/test-fixtures/gen-media.mjs'
import { i18n } from '../../shared/i18n/instance'
import { DEFAULT_SETTINGS } from '../../shared/settingsSchema'
import { collectModules, DEFAULT_ORDER } from '../lifecycle'
import { getSettingsService } from '../services/settings'
import { MemorySettingsStore } from '../services/settings.testkit'
import settingsModule from './settings'

beforeEach(() => {
  electron.calls.length = 0
  electron.state.themeSource = 'system'
  electron.state.languages = ['en-US']
  electron.app.getPath.mockClear()
  router.emit.mockReset().mockImplementation(() => {
    electron.calls.push('emit')
    return 1
  })
  stores.directories.length = 0
  stores.next = new MemorySettingsStore()
  i18n.setLocale('en')
})

afterEach(async () => {
  await settingsModule.dispose?.()
})

function memory(): MemorySettingsStore {
  return stores.next as MemorySettingsStore
}

describe('settings module (STO-01)', () => {
  it('is a main module that runs after the log and before every module of the default order', () => {
    expect(settingsModule.name).toBe('settings')
    expect(settingsModule.order).toBeGreaterThan(-1000)
    expect(settingsModule.order).toBeLessThan(DEFAULT_ORDER)
    expect(collectModules({ './modules/settings.ts': { default: settingsModule } })).toEqual([
      settingsModule,
    ])
  })

  it('does its work in `ready`, which is after the app is ready and before any window', () => {
    expect(settingsModule.ready).toBeTypeOf('function')
    expect(settingsModule.dispose).toBeTypeOf('function')
    expect(settingsModule.init).toBeUndefined()
    expect(settingsModule.start).toBeUndefined()
  })
})

describe('starting', () => {
  it('opens the settings file in userData, and has no service before that', async () => {
    expect(() => getSettingsService()).toThrow('not available')

    await settingsModule.ready?.()

    expect(electron.app.getPath).toHaveBeenCalledWith('userData')
    expect(stores.directories).toEqual(['/user/data'])
    expect(getSettingsService().get()).toBe(DEFAULT_SETTINGS)
  })

  it('applies the theme and the language that were saved', async () => {
    stores.next = new MemorySettingsStore({
      schemaVersion: 1,
      general: { theme: 'dark', language: 'pt-BR' },
    })
    electron.state.languages = ['en-US']

    await settingsModule.ready?.()

    expect(electron.state.themeSource).toBe('dark')
    expect(i18n.locale).toBe('pt-BR')
  })

  it('follows the language of the OS when the setting is `system`', async () => {
    electron.state.languages = ['pt-BR', 'en-US']

    await settingsModule.ready?.()

    expect(i18n.locale).toBe('pt-BR')
    expect(electron.state.themeSource).toBe('system')
  })

  it('falls back to English when the OS speaks a language KEYREC does not have', async () => {
    electron.state.languages = ['ja-JP', 'de-DE']

    await settingsModule.ready?.()

    expect(i18n.locale).toBe('en')
  })

  it('starts, from the defaults, with a settings file that is corrupt (FR-07)', async () => {
    stores.next = MemorySettingsStore.fromText(
      readFixture('settings/corrupt.json').toString('utf8'),
    )
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    await expect(Promise.resolve(settingsModule.ready?.())).resolves.toBeUndefined()

    expect(getSettingsService().get()).toBe(DEFAULT_SETTINGS)
    expect(getSettingsService().loadReport.outcome).toBe('reset')
    expect(memory().copies).toMatchObject([{ label: 'corrupt' }])
  })

  it('starts from the file of version 0 of the prototype, migrated (fixture v0.json)', async () => {
    stores.next = MemorySettingsStore.fromText(readFixture('settings/v0.json').toString('utf8'))

    await settingsModule.ready?.()

    expect(getSettingsService().loadReport.outcome).toBe('migrated')
    // The `theme` of that file was "auto", which is `system` now.
    expect(electron.state.themeSource).toBe('system')
    expect(getSettingsService().get().general.countdownSec).toBe(5)
  })
})

describe('a change', () => {
  it('applies the new theme to the native theme, then tells the windows', async () => {
    await settingsModule.ready?.()
    electron.calls.length = 0

    const next = getSettingsService().set({ general: { theme: 'light' } })

    expect(electron.state.themeSource).toBe('light')
    expect(electron.calls).toEqual(['theme:light', 'emit'])
    expect(router.emit).toHaveBeenCalledExactlyOnceWith('settings.changed', next)
  })

  it('applies the new language to the main-process translator', async () => {
    await settingsModule.ready?.()
    expect(i18n.locale).toBe('en')

    getSettingsService().set({ general: { language: 'pt-BR' } })
    expect(i18n.locale).toBe('pt-BR')

    // Back to following the system, which speaks English here.
    getSettingsService().set({ general: { language: 'system' } })
    expect(i18n.locale).toBe('en')

    // A language chosen by the person wins over the one of the OS.
    electron.state.languages = ['pt-BR']
    getSettingsService().set({ general: { language: 'en' } })
    expect(i18n.locale).toBe('en')
  })

  it('tells the windows about every change, and applies neither theme nor language for one that is not theirs', async () => {
    await settingsModule.ready?.()
    electron.calls.length = 0
    const locale = vi.fn()
    const stop = i18n.onLocaleChange(locale)

    const next = getSettingsService().set({ updates: { channel: 'beta' } })

    expect(electron.calls).toEqual(['emit'])
    expect(router.emit).toHaveBeenCalledExactlyOnceWith('settings.changed', next)
    expect(locale).not.toHaveBeenCalled()
    stop()
  })

  it('tells nobody about a change that changes nothing', async () => {
    await settingsModule.ready?.()

    getSettingsService().set({ general: { theme: 'system' } })

    expect(router.emit).not.toHaveBeenCalled()
  })

  it('sends the whole settings, not the patch', async () => {
    await settingsModule.ready?.()

    getSettingsService().set({ capture: { micEnabled: false } })

    expect(router.emit).toHaveBeenCalledWith('settings.changed', {
      ...DEFAULT_SETTINGS,
      capture: { ...DEFAULT_SETTINGS.capture, micEnabled: false },
    })
  })

  it('writes the file before it tells anyone', async () => {
    await settingsModule.ready?.()
    router.emit.mockImplementation(() => {
      expect(memory().writes).toHaveLength(1)
      return 1
    })

    getSettingsService().set({ general: { launchAtLogin: true } })

    expect(router.emit).toHaveBeenCalledTimes(1)
  })
})

describe('starting twice, and stopping', () => {
  it('replaces the first service instead of telling the windows twice', async () => {
    await settingsModule.ready?.()
    stores.next = new MemorySettingsStore()
    await settingsModule.ready?.()

    getSettingsService().set({ general: { countdownSec: 0 } })

    expect(router.emit).toHaveBeenCalledTimes(1)
  })

  it('stops telling the windows on quit, and takes the service away', async () => {
    await settingsModule.ready?.()
    const service = getSettingsService()

    await settingsModule.dispose?.()

    expect(() => getSettingsService()).toThrow('not available')
    service.set({ general: { theme: 'dark' } })
    expect(router.emit).not.toHaveBeenCalled()
    expect(electron.state.themeSource).toBe('system')
  })

  it('has nothing to stop when it never started, and can be stopped twice', async () => {
    await expect(Promise.resolve(settingsModule.dispose?.())).resolves.toBeUndefined()
    await settingsModule.ready?.()
    await settingsModule.dispose?.()
    await expect(Promise.resolve(settingsModule.dispose?.())).resolves.toBeUndefined()
  })
})
