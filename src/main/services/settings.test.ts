import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { readFixture } from '../../../scripts/test-fixtures/gen-media.mjs'
import { isKeyrecError } from '../../shared/errors'
import {
  DEFAULT_HOTKEYS,
  DEFAULT_SETTINGS,
  settingsSchema,
  type ReadonlySettings,
  type SettingsPatch,
} from '../../shared/settingsSchema'
import type { LogRecord } from '../log'
import {
  createSettingsService,
  getSettingsService,
  setSettingsService,
  type SettingsListener,
} from './settings'
import {
  createMemorySettingsService,
  MemorySettingsStore,
  type MemorySettings,
} from './settings.testkit'

// SettingsService (STO-01) over the memory store: loading each kind of file, `set`, the events, and the
// one service of the app. The files are the fixtures of tests/fixtures/settings; ./settings-store.test.ts
// and tests/integration/settings run the same cases over a real file.

const STAMP = '2026-11-28T12-00-00-000Z'

function text(fixture: string): string {
  return readFixture(`settings/${fixture}.json`).toString('utf8')
}

function parsed(fixture: string): unknown {
  return JSON.parse(text(fixture)) as unknown
}

function start(store: MemorySettingsStore): MemorySettings {
  return createMemorySettingsService({ store })
}

/** The records with this message, whatever their level. */
function logged(log: MemorySettings['log'], message: string): LogRecord[] {
  return log.records.filter((record) => record.msg === message)
}

const WRITE_FAILED = 'The settings file could not be written'
const COPY_FAILED = 'A copy of the settings file could not be kept'
const RESET = 'The settings file could not be used, so the settings were reset to the defaults'

afterEach(() => {
  setSettingsService(undefined)
  vi.restoreAllMocks()
})

/** What the file looks like for settings: the version first, then the groups. */
function fileOf(settings: ReadonlySettings): Record<string, unknown> {
  return { schemaVersion: 1, ...settings }
}

describe('starting with no file', () => {
  it('has the defaults, which are the shared frozen object, and writes nothing yet', () => {
    const { service, store, log } = start(new MemorySettingsStore())

    expect(service.get()).toBe(DEFAULT_SETTINGS)
    expect(service.loadReport).toEqual({ outcome: 'created' })
    expect(store.writes).toEqual([])
    expect(store.copies).toEqual([])
    expect(log.records.map((record) => record.level)).toEqual(['debug'])
  })

  it('knows the path of the file', () => {
    const { service, store } = start(new MemorySettingsStore())

    expect(service.path).toBe(store.path)
  })

  it('creates the file with the first change', () => {
    const { service, store } = start(new MemorySettingsStore())

    service.set({ general: { theme: 'dark' } })

    expect(store.writes).toHaveLength(1)
    expect(store.content).toEqual(fileOf(service.get()))
  })
})

describe('starting with a valid file of the current version (fixture full.json)', () => {
  it('loads every setting as it was written, and writes nothing', () => {
    const store = MemorySettingsStore.fromText(text('full'))
    const { schemaVersion, ...expected } = parsed('full') as Record<string, unknown>
    expect(schemaVersion).toBe(1)

    const { service, log } = start(store)

    expect(service.get()).toEqual(expected)
    expect(service.loadReport).toEqual({ outcome: 'loaded' })
    expect(store.writes).toEqual([])
    expect(store.copies).toEqual([])
    expect(log.records.map((record) => record.level)).toEqual(['debug'])
  })

  it('fills in what the file leaves out, and takes a file that has only its version', () => {
    const { service } = start(new MemorySettingsStore({ schemaVersion: 1 }))

    expect(service.get()).toEqual(DEFAULT_SETTINGS)
    expect(service.loadReport).toEqual({ outcome: 'loaded' })
  })

  it('hands out settings that are frozen, and the very same object until something changes', () => {
    const { service } = start(MemorySettingsStore.fromText(text('full')))

    const first = service.get()

    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.window.positions)).toBe(true)
    expect(service.get()).toBe(first)
  })
})

describe('starting with the file of version 0 (fixture v0.json)', () => {
  const expected: ReadonlySettings = {
    ...DEFAULT_SETTINGS,
    general: { language: 'system', theme: 'system', launchAtLogin: true, countdownSec: 5 },
    capture: { ...DEFAULT_SETTINGS.capture, showPopupInRecording: true },
    transcription: {
      ...DEFAULT_SETTINGS.transcription,
      model: 'small',
      language: 'pt',
      translate: true,
    },
    hotkeys: {
      startStop: 'CommandOrControl+Alt+R',
      pause: 'CommandOrControl+Alt+P',
      marker: 'CommandOrControl+Alt+M',
      // Mute mic (DESIGN_SPEC 4.4) came after version 0: a file without it gets the default.
      micMute: DEFAULT_HOTKEYS.micMute,
      showHide: DEFAULT_HOTKEYS.showHide,
    },
    storage: { ...DEFAULT_SETTINGS.storage, outputDir: 'C:\\Users\\ana\\Videos\\KEYREC' },
  }

  it('migrates it to version 1', () => {
    const { service } = start(MemorySettingsStore.fromText(text('v0')))

    expect(service.get()).toEqual(expected)
  })

  it('writes the migrated file, with its version, and keeps a copy of the old one', () => {
    const store = MemorySettingsStore.fromText(text('v0'))

    const { service } = start(store)

    expect(store.writes).toEqual([fileOf(expected)])
    expect(store.copies).toEqual([
      {
        path: `memory://userData/config.v0-${STAMP}.json`,
        label: 'v0',
        stamp: STAMP,
        content: parsed('v0'),
      },
    ])
    expect(service.loadReport).toEqual({
      outcome: 'migrated',
      fromVersion: 0,
      backup: `memory://userData/config.v0-${STAMP}.json`,
    })
  })

  it('says so in the log, as information', () => {
    const { log } = start(MemorySettingsStore.fromText(text('v0')))

    expect(logged(log, 'The settings file was migrated to the current version')).toMatchObject([
      { level: 'info', data: { from: 0, to: 1 } },
    ])
  })

  it('is not migrated a second time: the next start finds a file that is current', () => {
    const store = MemorySettingsStore.fromText(text('v0'))
    start(store)

    const again = start(store)

    expect(again.service.loadReport).toEqual({ outcome: 'loaded' })
    expect(again.service.get()).toEqual(expected)
    expect(store.writes).toHaveLength(1)
    expect(store.copies).toHaveLength(1)
  })

  it('also resets the values of the old file that are not valid, and says which', () => {
    const store = new MemorySettingsStore({ countdown: 7, model: 'tiny', theme: 'dark' })

    const { service, log } = start(store)

    expect(service.get().general).toEqual({
      ...DEFAULT_SETTINGS.general,
      theme: 'dark',
    })
    expect(service.get().transcription.model).toBe('tiny')
    expect(service.loadReport).toMatchObject({
      outcome: 'migrated',
      fromVersion: 0,
      repaired: ['general.countdownSec'],
    })
    expect(store.copies).toHaveLength(1)
    expect(
      logged(log, 'Some settings were not valid and were reset to their defaults'),
    ).toMatchObject([
      { level: 'warn', code: 'STO_E_SETTINGS_INVALID', data: { keys: ['general.countdownSec'] } },
    ])
  })
})

describe('starting with a file from a newer KEYREC (fixture newer.json)', () => {
  it('keeps what this version understands and drops the rest', () => {
    const { service } = start(MemorySettingsStore.fromText(text('newer')))

    expect(service.get()).toEqual({
      ...DEFAULT_SETTINGS,
      general: { language: 'en', theme: 'light', launchAtLogin: false, countdownSec: 5 },
    })
  })

  it('writes the file at this version and keeps a copy of the newer one, once', () => {
    const store = MemorySettingsStore.fromText(text('newer'))

    const { service, log } = start(store)

    expect(store.writes).toEqual([fileOf(service.get())])
    expect(store.copies).toMatchObject([{ label: 'v2', content: parsed('newer') }])
    expect(service.loadReport).toEqual({
      outcome: 'downgraded',
      fromVersion: 2,
      repaired: ['capture.camera', 'general.accent', 'sync'],
      backup: `memory://userData/config.v2-${STAMP}.json`,
    })
    expect(
      logged(
        log,
        'The settings file is from a newer KEYREC, so only the settings this version knows were kept',
      ),
    ).toMatchObject([{ level: 'warn', data: { from: 2, version: 1 } }])

    const again = start(store)
    expect(again.service.loadReport).toEqual({ outcome: 'loaded' })
    expect(store.copies).toHaveLength(1)
  })

  it('takes a newer file whose settings are all valid, and still writes it at this version', () => {
    const store = new MemorySettingsStore({ schemaVersion: 7, general: { theme: 'dark' } })

    const { service } = start(store)

    expect(service.get().general.theme).toBe('dark')
    expect(service.loadReport).toEqual({
      outcome: 'downgraded',
      fromVersion: 7,
      backup: `memory://userData/config.v7-${STAMP}.json`,
    })
    expect(store.writes).toHaveLength(1)
  })
})

describe('starting with a file that has bad values (fixture invalid.json)', () => {
  it('keeps the values that pass and resets the others', () => {
    const { service } = start(MemorySettingsStore.fromText(text('invalid')))

    expect(service.get()).toEqual({
      general: { language: 'system', theme: 'dark', launchAtLogin: false, countdownSec: 3 },
      capture: { ...DEFAULT_SETTINGS.capture, micEnabled: false },
      transcription: { ...DEFAULT_SETTINGS.transcription, translate: true },
      hotkeys: { ...DEFAULT_HOTKEYS, startStop: 'CommandOrControl+Alt+R' },
      storage: { outputDir: '/home/ana/KEYREC', retentionDays: null, maxLibraryGB: null },
      window: { positions: { '1': { x: 10, y: 20 } }, pillEdge: 'top' },
      pill: { controls: 'expanded' },
      updates: { channel: 'beta', autoDownload: true },
    })
  })

  it('writes the repaired file, keeps a copy of the file as it was, and reports what it reset', () => {
    const store = MemorySettingsStore.fromText(text('invalid'))

    const { service, log } = start(store)

    expect(store.writes).toEqual([fileOf(service.get())])
    expect(store.copies).toMatchObject([
      { label: 'invalid', path: `memory://userData/config.invalid-${STAMP}.json` },
    ])
    expect(service.loadReport).toMatchObject({
      outcome: 'repaired',
      backup: `memory://userData/config.invalid-${STAMP}.json`,
    })
    expect(service.loadReport.fromVersion).toBeUndefined()
    expect(service.loadReport.repaired).toContain('general.language')
    expect(service.loadReport.repaired).toContain('futureGroup')
    const [record] = logged(log, 'Some settings were not valid and were reset to their defaults')
    expect(record).toMatchObject({ level: 'warn', code: 'STO_E_SETTINGS_INVALID' })
    expect(record?.data?.keys).toEqual(service.loadReport.repaired)
  })

  it('never puts a value of the file in the log, only the paths of the settings', () => {
    const { log } = start(MemorySettingsStore.fromText(text('invalid')))

    const everything = JSON.stringify(log.records)

    for (const value of ['"fr"', '"Tiny"', '"nonsense"', '"left"', '"models"']) {
      expect(everything).not.toContain(value)
    }
  })

  it('does not repair twice: the next start finds a file that is valid', () => {
    const store = MemorySettingsStore.fromText(text('invalid'))
    start(store)

    const again = start(store)

    expect(again.service.loadReport).toEqual({ outcome: 'loaded' })
    expect(store.copies).toHaveLength(1)
  })

  it('resets everything when what the schema refuses cannot be taken out of the file', () => {
    vi.spyOn(settingsSchema, 'safeParse').mockReturnValue(
      z
        .object({})
        .superRefine((_value, ctx) => {
          ctx.addIssue({ code: 'custom', message: 'the whole thing' })
        })
        .safeParse({}) as never,
    )
    const store = new MemorySettingsStore({ schemaVersion: 1, general: { theme: 'dark' } })

    const { service, log } = start(store)

    expect(service.loadReport).toMatchObject({ outcome: 'reset' })
    expect(service.get()).toBe(DEFAULT_SETTINGS)
    expect(logged(log, RESET)).toMatchObject([
      { data: { reason: 'The settings in the file could not be repaired' } },
    ])
  })
})

describe('starting with a file that cannot be used (fixture corrupt.json)', () => {
  it('starts from the defaults', () => {
    const { service } = start(MemorySettingsStore.fromText(text('corrupt')))

    expect(service.get()).toBe(DEFAULT_SETTINGS)
  })

  it('keeps a copy of the file, writes the defaults over it, and reports a reset', () => {
    const store = MemorySettingsStore.fromText(text('corrupt'))

    const { service } = start(store)

    expect(store.copies).toMatchObject([{ label: 'corrupt', stamp: STAMP }])
    expect(store.writes).toEqual([fileOf(DEFAULT_SETTINGS)])
    expect(service.loadReport).toEqual({
      outcome: 'reset',
      backup: `memory://userData/config.corrupt-${STAMP}.json`,
    })
  })

  it('names the copy after the time it was made, from the clock it is given', () => {
    const store = MemorySettingsStore.fromText(text('corrupt'))

    const { service } = createMemorySettingsService({
      store,
      now: () => new Date('2027-01-02T03:04:05.006Z'),
    })

    expect(service.loadReport.backup).toBe(
      'memory://userData/config.corrupt-2027-01-02T03-04-05-006Z.json',
    )
  })

  it('logs a warning with the code of a corrupt file, the reason and the error, and no content', () => {
    const { log } = start(MemorySettingsStore.fromText(text('corrupt')))

    const [record] = logged(log, RESET)

    expect(record).toMatchObject({
      level: 'warn',
      code: 'STO_E_SETTINGS_CORRUPT',
      data: { reason: 'The file could not be read or is not JSON' },
    })
    expect(record?.err).toBeDefined()
    expect(JSON.stringify(record)).not.toContain('pt-BR')
  })

  it('is over after one start: the next one finds the defaults, as a valid file', () => {
    const store = MemorySettingsStore.fromText(text('corrupt'))
    start(store)

    const again = start(store)

    expect(again.service.loadReport).toEqual({ outcome: 'loaded' })
    expect(store.copies).toHaveLength(1)
  })

  it.each([
    ['an array', []],
    ['a string', 'settings'],
    ['a number', 42],
    ['null', null],
  ])('also resets a file that holds %s and not an object', (_kind, content) => {
    const store = new MemorySettingsStore(content)

    const { service, log } = start(store)

    expect(service.loadReport.outcome).toBe('reset')
    expect(store.copies).toMatchObject([{ label: 'corrupt' }])
    expect(logged(log, RESET)).toMatchObject([
      { code: 'STO_E_SETTINGS_CORRUPT', data: { reason: 'The file does not hold an object' } },
    ])
    expect(logged(log, RESET)[0]?.err).toBeUndefined()
  })

  it.each([
    ['a string', '1'],
    ['a fraction', 1.5],
    ['negative', -2],
  ])('resets a file whose version is %s', (_kind, version) => {
    const { service, log } = start(new MemorySettingsStore({ schemaVersion: version }))

    expect(service.loadReport.outcome).toBe('reset')
    expect(logged(log, RESET)).toMatchObject([
      { data: { reason: 'The schema version of the settings file is not a whole number' } },
    ])
  })

  it('resets a file that cannot be read at all, as the disk can make happen', () => {
    const store = new MemorySettingsStore({ schemaVersion: 1 })
    store.readError = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })

    const { service, log } = start(store)

    expect(service.get()).toBe(DEFAULT_SETTINGS)
    expect(logged(log, RESET)[0]?.err).toMatchObject({ code: 'EACCES' })
  })

  it('still starts, from the defaults, when the copy cannot be made, and says so', () => {
    const store = MemorySettingsStore.fromText(text('corrupt'))
    store.copyError = new Error('EACCES')

    const { service, log } = start(store)

    expect(service.loadReport).toEqual({ outcome: 'reset' })
    expect(service.get()).toBe(DEFAULT_SETTINGS)
    expect(logged(log, COPY_FAILED)).toMatchObject([{ level: 'warn', data: { label: 'corrupt' } }])
    expect(store.writes).toHaveLength(1)
  })

  it('still migrates, and reports it without a copy, when the copy cannot be made', () => {
    const store = MemorySettingsStore.fromText(text('v0'))
    store.copyError = new Error('EACCES')

    const { service, log } = start(store)

    expect(service.loadReport).toEqual({ outcome: 'migrated', fromVersion: 0 })
    expect(service.get().general.countdownSec).toBe(5)
    expect(logged(log, COPY_FAILED)).toHaveLength(1)
    expect(store.writes).toHaveLength(1)
  })

  it('still repairs, and reports it without a copy, when the copy cannot be made', () => {
    const store = MemorySettingsStore.fromText(text('invalid'))
    store.copyError = new Error('EACCES')

    const { service } = start(store)

    expect(service.loadReport.outcome).toBe('repaired')
    expect(service.loadReport.backup).toBeUndefined()
    expect(service.loadReport.repaired).toContain('general.language')
  })

  it('still starts, from memory, when the file cannot be written, and says so', () => {
    const store = MemorySettingsStore.fromText(text('v0'))
    store.writeError = new Error('ENOSPC')

    const { service, log } = start(store)

    expect(service.loadReport.outcome).toBe('migrated')
    expect(service.get().general.countdownSec).toBe(5)
    expect(logged(log, WRITE_FAILED)).toMatchObject([{ level: 'error' }])
  })
})

describe('set', () => {
  it('changes the fields of the patch, answers the new settings and writes the file', () => {
    const { service, store } = createMemorySettingsService()

    const next = service.set({ general: { theme: 'dark', countdownSec: 10 } })

    expect(next).toEqual({
      ...DEFAULT_SETTINGS,
      general: { ...DEFAULT_SETTINGS.general, theme: 'dark', countdownSec: 10 },
    })
    expect(service.get()).toBe(next)
    expect(store.writes).toEqual([fileOf(next)])
  })

  it('writes the version first and the groups in their order, as the file is read by people too', () => {
    const { service, store } = createMemorySettingsService()

    service.set({ updates: { channel: 'beta' } })

    expect(Object.keys(store.content as object)).toEqual([
      'schemaVersion',
      'general',
      'capture',
      'transcription',
      'hotkeys',
      'storage',
      'window',
      'pill',
      'updates',
    ])
  })

  it('freezes what it hands out, and leaves the settings it replaced as they were', () => {
    const { service } = createMemorySettingsService()
    const before = service.get()

    const next = service.set({ capture: { micEnabled: false } })

    expect(Object.isFrozen(next)).toBe(true)
    expect(before.capture.micEnabled).toBe(true)
    expect(next.capture.micEnabled).toBe(false)
  })

  it('keeps the object of every group the patch did not change, so that identity says what changed', () => {
    const { service } = createMemorySettingsService()
    const before = service.get()

    const next = service.set({ general: { theme: 'dark' } })

    expect(next.general).not.toBe(before.general)
    expect(next.hotkeys).toBe(before.hotkeys)
    expect(next.window).toBe(before.window)
    expect(next.capture).toBe(before.capture)
  })

  it('takes what only main writes, which is why the service takes a patch that a page cannot send', () => {
    const { service } = createMemorySettingsService()

    const next = service.set({
      storage: { outputDir: '/home/ana/Videos/KEYREC' },
      transcription: { modelsDir: '/home/ana/models' },
      window: { positions: { '1': { x: 10, y: 20 } } },
    })

    expect(next.storage.outputDir).toBe('/home/ana/Videos/KEYREC')
    expect(next.transcription.modelsDir).toBe('/home/ana/models')
    expect(next.window.positions).toEqual({ '1': { x: 10, y: 20 } })
  })

  it('replaces the positions as a whole, so that a writer can prune them', () => {
    const { service } = createMemorySettingsService({
      settings: { window: { positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } } } },
    })

    expect(service.set({ window: { positions: { b: { x: 3, y: 3 } } } }).window.positions).toEqual({
      b: { x: 3, y: 3 },
    })
  })

  it('does nothing for a patch that changes nothing: no write, same object, nobody told', () => {
    const { service, store } = createMemorySettingsService({
      settings: { general: { theme: 'dark' } },
    })
    const listener = vi.fn()
    service.onDidChange(listener)
    const before = service.get()

    const patches: SettingsPatch[] = [
      {},
      { general: {} },
      { general: { theme: 'dark' } },
      { general: { theme: undefined } },
      { hotkeys: { ...DEFAULT_HOTKEYS } },
    ]
    for (const patch of patches) expect(service.set(patch)).toBe(before)

    expect(store.writes).toEqual([])
    expect(listener).not.toHaveBeenCalled()
  })

  it('leaves a field alone that the patch sets to undefined', () => {
    const { service } = createMemorySettingsService({ settings: { general: { theme: 'dark' } } })

    const next = service.set({ general: { theme: undefined, countdownSec: 0 } })

    expect(next.general).toEqual({ ...DEFAULT_SETTINGS.general, theme: 'dark', countdownSec: 0 })
  })

  it('swaps two hotkeys in one patch, which neither would be valid as alone', () => {
    const { service } = createMemorySettingsService()

    const next = service.set({
      hotkeys: { startStop: DEFAULT_HOTKEYS.pause, pause: DEFAULT_HOTKEYS.startStop },
    })

    expect(next.hotkeys.startStop).toBe(DEFAULT_HOTKEYS.pause)
    expect(next.hotkeys.pause).toBe(DEFAULT_HOTKEYS.startStop)
  })
})

describe('set refuses', () => {
  /** The error `set` threw, or a failure of the test. */
  function refusal(run: () => unknown): { code: string; message: string; details: unknown } {
    try {
      run()
    } catch (error) {
      if (!isKeyrecError(error)) throw error
      return { code: error.code, message: error.message, details: error.details }
    }
    throw new Error('set did not throw')
  }

  it.each([
    ['a value that is not one of the options', { general: { theme: 'neon' } }, 'general.theme'],
    [
      'a number between the stops of the knob',
      { general: { countdownSec: 7 } },
      'general.countdownSec',
    ],
    ['a field that does not exist', { general: { nope: 1 } }, 'general'],
    ['a group that does not exist', { nope: {} }, '(settings)'],
    ['a hotkey that is not an accelerator', { hotkeys: { pause: 'P' } }, 'hotkeys.pause'],
    [
      'a language whisper does not have',
      { transcription: { language: 'pt-BR' } },
      'transcription.language',
    ],
    ['a relative folder', { storage: { outputDir: 'videos' } }, 'storage.outputDir'],
    ['a group that is null', { general: null }, 'general'],
  ])('%s, with STO_E_SETTINGS_INVALID, naming where', (_kind, patch, where) => {
    const { service, store } = createMemorySettingsService()
    const listener = vi.fn()
    service.onDidChange(listener)
    const before = service.get()

    const error = refusal(() => service.set(patch as never))

    expect(error.code).toBe('STO_E_SETTINGS_INVALID')
    expect(error.message).toContain('The settings were not changed.')
    expect(error.message).toContain(where)
    expect(service.get()).toBe(before)
    expect(store.writes).toEqual([])
    expect(listener).not.toHaveBeenCalled()
  })

  it('a patch whose result is not valid: two actions on one hotkey', () => {
    const { service, store } = createMemorySettingsService()

    const error = refusal(() => service.set({ hotkeys: { pause: 'cmdorctrl+shift+r' } }))

    expect(error.code).toBe('STO_E_SETTINGS_INVALID')
    expect(error.message).toContain('hotkeys.pause')
    expect(error.message).toContain('is already the hotkey of startStop')
    expect(service.get()).toBe(DEFAULT_SETTINGS)
    expect(store.writes).toEqual([])
  })

  it('says where in the error details too, by path and code, for the log', () => {
    const { service } = createMemorySettingsService()

    const error = refusal(() =>
      service.set({ general: { theme: 'neon', countdownSec: 7 } } as never),
    )

    expect(error.details).toEqual({
      issues: [
        { path: 'general.theme', code: 'invalid_value' },
        { path: 'general.countdownSec', code: 'invalid_value' },
      ],
    })
  })

  it('and keeps the message short, whatever the schema says (the language list is long)', () => {
    const { service } = createMemorySettingsService()

    const error = refusal(() =>
      service.set({ transcription: { language: 'xx', model: 'Base', modelsDir: 'x' } as never }),
    )

    expect(error.message.length).toBeLessThan(500)
    expect(error.message).toContain('transcription.language')
    expect(error.message).toContain('…')
  })

  it('and never says what the value was', () => {
    const { service } = createMemorySettingsService()

    const error = refusal(() =>
      service.set({ capture: { micDeviceId: '' }, general: { theme: 'SECRET-VALUE' } } as never),
    )

    expect(error.message).not.toContain('SECRET-VALUE')
  })

  it('changes nothing when the file cannot be written, and throws what the disk threw', () => {
    const { service, store } = createMemorySettingsService()
    const listener = vi.fn()
    service.onDidChange(listener)
    const before = service.get()
    store.writeError = new Error('ENOSPC: no space left on device')

    expect(() => service.set({ general: { theme: 'dark' } })).toThrow('ENOSPC')

    expect(service.get()).toBe(before)
    expect(listener).not.toHaveBeenCalled()

    // The disk has room again: the same change goes through.
    store.writeError = undefined
    expect(service.set({ general: { theme: 'dark' } }).general.theme).toBe('dark')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('onDidChange', () => {
  it('tells the listener the settings after the change and the settings before it, once', () => {
    const { service } = createMemorySettingsService()
    const calls: [ReadonlySettings, ReadonlySettings][] = []
    service.onDidChange((next, previous) => {
      // The state has changed by the time a listener runs.
      expect(service.get()).toBe(next)
      calls.push([next, previous])
    })
    const before = service.get()

    const next = service.set({ general: { language: 'pt-BR' } })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.[0]).toBe(next)
    expect(calls[0]?.[1]).toBe(before)
  })

  it('tells every listener, in the order they subscribed', () => {
    const { service } = createMemorySettingsService()
    const order: string[] = []
    service.onDidChange(() => order.push('a'))
    service.onDidChange(() => order.push('b'))
    service.onDidChange(() => order.push('c'))

    service.set({ general: { theme: 'light' } })

    expect(order).toEqual(['a', 'b', 'c'])
  })

  it('stops telling a listener once it has unsubscribed, and does not mind being asked twice', () => {
    const { service } = createMemorySettingsService()
    const listener = vi.fn()
    const stop = service.onDidChange(listener)

    service.set({ general: { theme: 'light' } })
    stop()
    stop()
    service.set({ general: { theme: 'dark' } })

    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not tell a listener that an earlier listener of the same round has stopped', () => {
    const { service } = createMemorySettingsService()
    const second = vi.fn()
    let stopSecond: () => void = () => undefined
    service.onDidChange(() => {
      stopSecond()
    })
    stopSecond = service.onDidChange(second)

    service.set({ general: { theme: 'light' } })

    expect(second).not.toHaveBeenCalled()
  })

  it('logs a listener that throws, and still tells the others and answers the caller', () => {
    const { service, log } = createMemorySettingsService()
    const after = vi.fn()
    service.onDidChange(() => {
      throw new Error('listener bug')
    })
    service.onDidChange(after)

    const next = service.set({ general: { theme: 'light' } })

    expect(next.general.theme).toBe('light')
    expect(after).toHaveBeenCalledTimes(1)
    expect(logged(log, 'A settings listener failed')).toMatchObject([{ level: 'error' }])
  })

  it('delivers a change that a listener makes after the one it is told about, so that order holds', () => {
    const { service } = createMemorySettingsService()
    const seen: string[] = []
    const first: SettingsListener = (next) => {
      seen.push(`first:${next.general.theme}/${next.general.language}`)
      if (next.general.theme === 'dark' && next.general.language === 'system') {
        // Say, a hotkey that turned out to be taken is put back.
        service.set({ general: { language: 'en' } })
      }
    }
    const second: SettingsListener = (next, previous) => {
      seen.push(
        `second:${previous.general.theme}/${previous.general.language}->${next.general.theme}/${next.general.language}`,
      )
    }
    service.onDidChange(first)
    service.onDidChange(second)

    service.set({ general: { theme: 'dark' } })

    expect(seen).toEqual([
      'first:dark/system',
      'second:system/system->dark/system',
      'first:dark/en',
      'second:dark/system->dark/en',
    ])
    expect(service.get().general).toMatchObject({ theme: 'dark', language: 'en' })
  })

  it('lets a listener subscribe or unsubscribe another while it runs', () => {
    const { service } = createMemorySettingsService()
    const late = vi.fn()
    service.onDidChange(() => {
      service.onDidChange(late)
    })

    service.set({ general: { theme: 'light' } })
    expect(late).not.toHaveBeenCalled()
    service.set({ general: { theme: 'dark' } })
    expect(late).toHaveBeenCalledTimes(1)
  })
})

describe('getSettingsService', () => {
  it('throws, saying where the service starts, until one is registered', () => {
    expect(() => getSettingsService()).toThrow('src/main/modules/settings.ts')
  })

  it('finds the registered service, and throws again once it is unregistered', () => {
    const { service } = createMemorySettingsService()

    setSettingsService(service)
    expect(getSettingsService()).toBe(service)

    setSettingsService(undefined)
    expect(() => getSettingsService()).toThrow('not available')
  })
})

describe('createSettingsService without options other than the store', () => {
  it('uses the app logger and the real clock', () => {
    const store = MemorySettingsStore.fromText(text('corrupt'))

    const service = createSettingsService({ store })

    expect(service.loadReport.outcome).toBe('reset')
    expect(service.loadReport.backup).toMatch(
      /^memory:\/\/userData\/config\.corrupt-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/,
    )
    expect(service.loadReport.backup).not.toContain(STAMP)
  })
})
