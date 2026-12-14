import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { readFixture } from '../../../scripts/test-fixtures/gen-media.mjs'
import {
  DEFAULT_HOTKEYS,
  DEFAULT_SETTINGS,
  settingsSchema,
  type Settings,
} from '../../shared/settingsSchema'
import {
  isRecord,
  MIGRATIONS,
  migrateSettings,
  repairSettings,
  type MigrationStep,
  type RawRecord,
} from './settings-load'

// The pure half of loading a settings file (STO-01): migrating an old file and repairing a file whose
// values do not pass the schema. The files are the fixtures of tests/fixtures/settings.

function fixture(name: string): RawRecord {
  const parsed: unknown = JSON.parse(readFixture(`settings/${name}.json`).toString('utf8'))
  if (!isRecord(parsed)) throw new Error(`${name}.json is not an object`)
  return parsed
}

/** A file's content without `schemaVersion`, which is what `repairSettings` takes. */
function withoutVersion(content: RawRecord): RawRecord {
  const rest = { ...content }
  Reflect.deleteProperty(rest, 'schemaVersion')
  return rest
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('isRecord', () => {
  it('is true for an object, also one without a prototype, and false for everything else', () => {
    expect(isRecord({})).toBe(true)
    expect(isRecord(Object.create(null))).toBe(true)
    for (const value of [null, undefined, [], 'x', 1, true, () => undefined]) {
      expect(isRecord(value), String(value)).toBe(false)
    }
  })
})

describe('migrateSettings: version 0 to 1 (fixture v0.json)', () => {
  it('moves each key of the flat prototype file into its group', () => {
    const result = migrateSettings(fixture('v0'))

    expect(result).toEqual({
      ok: true,
      from: 0,
      data: {
        transcription: { model: 'small', language: 'pt', translate: true },
        hotkeys: {
          startStop: 'CommandOrControl+Alt+R',
          pause: 'CommandOrControl+Alt+P',
          marker: 'CommandOrControl+Alt+M',
        },
        storage: { outputDir: 'C:\\Users\\ana\\Videos\\KEYREC' },
        general: { launchAtLogin: true, countdownSec: 5, theme: 'system' },
        capture: { showPopupInRecording: true },
      },
    })
  })

  it('gives settings that pass the schema as they are, with the defaults for what version 0 never had', () => {
    const result = migrateSettings(fixture('v0'))
    if (!result.ok) throw new Error(result.reason)

    const settings = settingsSchema.parse(result.data)

    expect(settings).toEqual({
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
        // Mute mic (DESIGN_SPEC 4.4) came after version 0: its default.
        micMute: 'CommandOrControl+Shift+U',
        showHide: 'CommandOrControl+Shift+K',
      },
      storage: { ...DEFAULT_SETTINGS.storage, outputDir: 'C:\\Users\\ana\\Videos\\KEYREC' },
    })
  })

  it('drops a key that version 1 has no use for', () => {
    const result = migrateSettings({ lastSeenVersion: '0.0.3', model: 'tiny', somethingElse: 1 })

    expect(result).toEqual({ ok: true, from: 0, data: { transcription: { model: 'tiny' } } })
  })

  it('turns the "Hide pop-up in capture" switch into its opposite, "show pop-up in recording"', () => {
    for (const [hidden, shown] of [
      [true, false],
      [false, true],
    ] as const) {
      expect(migrateSettings({ hidePopupInCapture: hidden })).toMatchObject({
        data: { capture: { showPopupInRecording: shown } },
      })
    }
  })

  it('renames the Auto theme to system and leaves every other value of the theme as it is', () => {
    expect(migrateSettings({ theme: 'auto' })).toMatchObject({
      data: { general: { theme: 'system' } },
    })
    expect(migrateSettings({ theme: 'dark' })).toMatchObject({
      data: { general: { theme: 'dark' } },
    })
    expect(migrateSettings({ theme: 'neon' })).toMatchObject({
      data: { general: { theme: 'neon' } },
    })
  })

  it('passes a value of the wrong kind on, for the schema to refuse and repairSettings to reset', () => {
    const result = migrateSettings({ hidePopupInCapture: 'yes', countdown: '5', model: 7 })
    if (!result.ok) throw new Error(result.reason)

    expect(result.data).toEqual({
      capture: { showPopupInRecording: 'yes' },
      general: { countdownSec: '5' },
      transcription: { model: 7 },
    })
    expect(settingsSchema.safeParse(result.data).success).toBe(false)
    expect(repairSettings(result.data)?.repaired).toEqual([
      'capture.showPopupInRecording',
      'general.countdownSec',
      'transcription.model',
    ])
  })

  it('invents nothing: an empty file stays empty, and a file with the version 0 spelled out is the same', () => {
    expect(migrateSettings({})).toEqual({ ok: true, from: 0, data: {} })
    expect(migrateSettings({ schemaVersion: 0, model: 'tiny' })).toEqual({
      ok: true,
      from: 0,
      data: { transcription: { model: 'tiny' } },
    })
  })

  it('does not change the content it was given', () => {
    const content = fixture('v0')
    const before = structuredClone(content)

    migrateSettings(content)

    expect(content).toEqual(before)
  })

  it('has a step for every version before the current one, and none for a later one', () => {
    expect(Object.keys(MIGRATIONS)).toEqual(['0'])
  })
})

describe('migrateSettings: the other versions', () => {
  const full = fixture('full')

  it('leaves a file of the current version as it is, apart from the version number', () => {
    expect(migrateSettings(full)).toEqual({ ok: true, from: 1, data: withoutVersion(full) })
  })

  it('does not migrate a file from a newer version, and says which version it was', () => {
    const newer = fixture('newer')

    expect(migrateSettings(newer)).toEqual({ ok: true, from: 2, data: withoutVersion(newer) })
  })

  it.each([
    ['a string', '1'],
    ['a fraction', 1.5],
    ['a negative number', -1],
    ['null', null],
    ['an object', {}],
    ['a boolean', true],
  ])('fails, without throwing, when the schema version is %s', (_kind, version) => {
    const result = migrateSettings({ schemaVersion: version, general: {} })

    expect(result).toEqual({
      ok: false,
      reason: 'The schema version of the settings file is not a whole number',
    })
  })

  it('runs the steps from the version of the file up to the current one, one after the other', () => {
    const calls: string[] = []
    const steps: Record<number, MigrationStep> = {
      0: () => {
        throw new Error('a file of version 1 is never migrated from 0')
      },
      1: (content) => {
        calls.push('1->2')
        return { ...content, two: true }
      },
      2: (content) => {
        calls.push('2->3')
        return { ...content, three: true }
      },
    }

    const result = migrateSettings({ schemaVersion: 1, keep: 'me' }, { current: 3, steps })

    expect(calls).toEqual(['1->2', '2->3'])
    expect(result).toEqual({ ok: true, from: 1, data: { keep: 'me', two: true, three: true } })
  })

  it('fails when a step is missing, naming no value of the file', () => {
    expect(migrateSettings({ schemaVersion: 1 }, { current: 3, steps: { 2: (c) => c } })).toEqual({
      ok: false,
      reason: 'The settings file is of a version that has no migration',
    })
  })

  it('fails when a step throws, and keeps what it threw', () => {
    const boom = new Error('boom')
    const result = migrateSettings(
      { model: 'tiny' },
      {
        current: 1,
        steps: {
          0: () => {
            throw boom
          },
        },
      },
    )

    expect(result).toEqual({
      ok: false,
      reason: 'A migration of the settings file failed',
      cause: boom,
    })
  })
})

describe('repairSettings', () => {
  it('returns valid content as it is, with nothing reset', () => {
    const full = withoutVersion(fixture('full'))

    const repair = repairSettings(full)

    expect(repair?.repaired).toEqual([])
    expect(repair?.settings).toEqual(full)
  })

  it('fills the defaults in for what is missing, which is not a repair', () => {
    expect(repairSettings({})).toEqual({ settings: DEFAULT_SETTINGS, repaired: [] })
  })

  it('keeps every value that passes and resets every one that does not (fixture invalid.json)', () => {
    const repair = repairSettings(withoutVersion(fixture('invalid')))

    expect(repair?.settings).toEqual({
      general: { language: 'system', theme: 'dark', launchAtLogin: false, countdownSec: 3 },
      capture: { ...DEFAULT_SETTINGS.capture, micEnabled: false },
      transcription: { ...DEFAULT_SETTINGS.transcription, translate: true },
      hotkeys: {
        startStop: 'CommandOrControl+Alt+R',
        pause: 'CommandOrControl+Shift+P',
        // It was the same combination as startStop, and the later of the two is the one that goes.
        marker: 'CommandOrControl+Shift+M',
        micMute: 'CommandOrControl+Shift+U',
        showHide: 'CommandOrControl+Shift+K',
      },
      storage: { outputDir: '/home/ana/KEYREC', retentionDays: null, maxLibraryGB: null },
      window: { positions: { '1': { x: 10, y: 20 } }, pillEdge: 'top' },
      pill: { controls: 'expanded' },
      updates: { channel: 'beta', autoDownload: true },
    })
  })

  it('says which settings it reset or dropped, by path and never by value (fixture invalid.json)', () => {
    const repair = repairSettings(withoutVersion(fixture('invalid')))

    expect(repair?.repaired).toEqual([
      'futureGroup',
      'general.countdownSec',
      'general.language',
      'general.launchAtLogin',
      'general.volume',
      'hotkeys.marker',
      'hotkeys.pause',
      'storage.retentionDays',
      'transcription.language',
      'transcription.model',
      'transcription.modelsDir',
      'window.positions.2',
      'window.positions.2.x',
      'window.positions.3',
    ])
  })

  it('keeps what a newer version wrote and this one still understands (fixture newer.json)', () => {
    const repair = repairSettings(withoutVersion(fixture('newer')))

    expect(repair?.settings).toEqual({
      ...DEFAULT_SETTINGS,
      general: { language: 'en', theme: 'light', launchAtLogin: false, countdownSec: 5 },
    })
    expect(repair?.repaired).toEqual(['capture.camera', 'general.accent', 'sync'])
  })

  it('resets a group that is not an object as a whole', () => {
    const repair = repairSettings({ general: 'dark', updates: { channel: 'beta' } })

    expect(repair?.settings.general).toEqual(DEFAULT_SETTINGS.general)
    expect(repair?.settings.updates.channel).toBe('beta')
    expect(repair?.repaired).toEqual(['general'])
  })

  it('drops a position that has a field missing, along with the object that holds it', () => {
    const repair = repairSettings({ window: { positions: { a: { x: 1, y: 1 }, b: { y: 2 } } } })

    expect(repair?.settings.window.positions).toEqual({ a: { x: 1, y: 1 } })
    expect(repair?.repaired).toEqual(['window.positions.b'])
  })

  it('drops a display whose id is not an id', () => {
    const repair = repairSettings({
      window: { positions: { 'not an id': { x: 1, y: 1 }, a: { x: 2, y: 2 } } },
    })

    expect(repair?.settings.window.positions).toEqual({ a: { x: 2, y: 2 } })
    expect(repair?.repaired).toEqual(['window.positions.not an id'])
  })

  it('resets the positions when there are more than a person can have', () => {
    const positions = Object.fromEntries(
      Array.from({ length: 40 }, (_, id) => [`d${id}`, { x: id, y: id }]),
    )

    const repair = repairSettings({ window: { positions }, general: { theme: 'light' } })

    expect(repair?.settings.window.positions).toEqual({})
    expect(repair?.settings.general.theme).toBe('light')
    expect(repair?.repaired).toEqual(['window.positions'])
  })

  it('resets only the later hotkey of two that clash, and keeps the earlier one', () => {
    const repair = repairSettings({
      hotkeys: { startStop: 'Ctrl+Alt+1', pause: 'ctrl+alt+1', marker: 'Ctrl+Alt+3' },
    })

    expect(repair?.settings.hotkeys).toEqual({
      startStop: 'Ctrl+Alt+1',
      pause: DEFAULT_HOTKEYS.pause,
      marker: 'Ctrl+Alt+3',
      micMute: DEFAULT_HOTKEYS.micMute,
      showHide: DEFAULT_HOTKEYS.showHide,
    })
    expect(repair?.repaired).toEqual(['hotkeys.pause'])
  })

  it('resets the whole group when the default of a hotkey it has just reset clashes with another one', () => {
    // pause is reset to its default, which is the combination startStop was given: neither can be
    // blamed, so the group starts again, and the result is valid.
    const repair = repairSettings({
      hotkeys: { startStop: DEFAULT_HOTKEYS.pause, pause: 'nonsense', marker: 'Ctrl+Alt+3' },
    })

    expect(repair?.settings.hotkeys).toEqual(DEFAULT_HOTKEYS)
    expect(repair?.repaired).toEqual(['hotkeys', 'hotkeys.pause'])
  })

  it('settles hotkeys that all clash, however many, and ends with ones that do not', () => {
    const repair = repairSettings({
      hotkeys: {
        startStop: 'CommandOrControl+Shift+P',
        pause: 'CommandOrControl+Shift+P',
        marker: 'CommandOrControl+Shift+P',
        micMute: 'CommandOrControl+Shift+P',
        showHide: 'CommandOrControl+Shift+P',
      },
    })

    expect(repair?.settings.hotkeys).toEqual(DEFAULT_HOTKEYS)
    // Five actions since Mute mic (DESIGN_SPEC 4.4), five different combinations.
    expect(new Set(Object.values(repair?.settings.hotkeys ?? {})).size).toBe(5)
  })

  it('does not change the content it was given', () => {
    const content = withoutVersion(fixture('invalid'))
    const before = structuredClone(content)

    repairSettings(content)

    expect(content).toEqual(before)
  })

  it('copes with an object that has no prototype, as electron-store hands out', () => {
    const content: RawRecord = Object.assign(Object.create(null) as RawRecord, {
      general: Object.assign(Object.create(null) as RawRecord, { theme: 'neon' }),
    })

    expect(repairSettings(content)?.repaired).toEqual(['general.theme'])
  })

  it('gives up, rather than loop, when nothing it can remove is the problem', () => {
    // An issue about the whole object, which there is nothing to remove for.
    vi.spyOn(settingsSchema, 'safeParse').mockReturnValue(
      z
        .object({})
        .superRefine((_value, ctx) => {
          ctx.addIssue({ code: 'custom', message: 'the whole thing' })
        })
        .safeParse({}) as never,
    )

    expect(repairSettings({ general: {} })).toBeUndefined()
  })

  describe('with issues that point somewhere unusual', () => {
    /** A failed parse with an issue at each of `paths`, which is what the schema would report. */
    function failing(...paths: string[][]): never {
      return z
        .object({})
        .superRefine((_value, ctx) => {
          for (const path of paths) ctx.addIssue({ code: 'custom', message: 'refused', path })
        })
        .safeParse({}) as never
    }

    it('skips an issue under something that an earlier issue of the same round has removed', () => {
      vi.spyOn(settingsSchema, 'safeParse')
        .mockReturnValueOnce(failing(['a'], ['a', 'b']))
        .mockReturnValueOnce({ success: true, data: DEFAULT_SETTINGS } as never)

      const repair = repairSettings({ a: { b: 1 } })

      expect(repair).toEqual({ settings: DEFAULT_SETTINGS, repaired: ['a'] })
    })

    it('gives up on an issue under a value that is not an object', () => {
      vi.spyOn(settingsSchema, 'safeParse').mockReturnValue(failing(['a', 'b']))

      expect(repairSettings({ a: 5 })).toBeUndefined()
    })

    it('gives up on a missing field that has nothing above it to take away', () => {
      vi.spyOn(settingsSchema, 'safeParse').mockReturnValue(failing(['missing']))

      expect(repairSettings({})).toBeUndefined()
    })

    it('gives up on a field that is missing further down, which only an earlier removal can cause', () => {
      vi.spyOn(settingsSchema, 'safeParse').mockReturnValue(failing(['a', 'b', 'c']))

      expect(repairSettings({ a: {} })).toBeUndefined()
    })
  })

  it('gives up when it is still removing after 100 rounds, which only a file of thousands of keys needs', () => {
    vi.spyOn(settingsSchema, 'safeParse').mockImplementation(((data: Record<string, unknown>) => {
      const [first] = Object.keys(data)
      if (first === undefined) return { success: true, data: {} }
      return z
        .object({})
        .superRefine((_value, ctx) => {
          ctx.addIssue({ code: 'custom', message: 'one at a time', path: [first] })
        })
        .safeParse({})
    }) as never)
    const many = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`k${i}`, i]))

    expect(repairSettings(many)).toBeUndefined()
    const few = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`k${i}`, i]))
    expect(repairSettings(few)?.repaired).toEqual(['k0', 'k1', 'k2', 'k3', 'k4'])
  })
})

describe('repairSettings and migrateSettings together', () => {
  it('turn every fixture into settings that pass the schema', () => {
    for (const name of ['v0', 'full', 'invalid', 'newer']) {
      const migrated = migrateSettings(fixture(name))
      if (!migrated.ok) throw new Error(`${name}: ${migrated.reason}`)

      const repair = repairSettings(migrated.data)

      expect(repair, name).toBeDefined()
      expect(settingsSchema.safeParse(repair?.settings).success, name).toBe(true)
    }
  })

  it('leave the settings of a full file exactly as they were written', () => {
    const migrated = migrateSettings(fixture('full'))
    if (!migrated.ok) throw new Error(migrated.reason)

    const repair = repairSettings(migrated.data)

    expect(repair?.repaired).toEqual([])
    expect(repair?.settings satisfies Settings | undefined).toEqual(withoutVersion(fixture('full')))
  })
})
