import { describe, expect, expectTypeOf, it } from 'vitest'
import { THEME_PREFERENCES } from '../renderer/composables/useTheme'
import { canonicalAccelerator, isAccelerator } from './accelerator'
import { DEFAULT_LANGUAGE_SETTING, LANGUAGE_SETTINGS, type LanguageSetting } from './i18n/locales'
import {
  COUNTDOWN_SECONDS,
  DEFAULT_HOTKEYS,
  DEFAULT_SETTINGS,
  deepFreeze,
  GLOBAL_HOTKEY_ACTIONS,
  HOTKEY_ACTIONS,
  MAIN_ONLY_SETTINGS,
  MAX_DISPLAY_POSITIONS,
  mergeSettingsPatch,
  PILL_EDGES,
  rendererSettingsPatchSchema,
  SETTINGS_GROUPS,
  SETTINGS_SCHEMA_VERSION,
  settingsPatchSchema,
  settingsSchema,
  THEME_SETTINGS,
  UPDATE_CHANNELS,
  type CountdownSeconds,
  type ReadonlySettings,
  type Settings,
  type SettingsPatch,
  type ThemeSetting,
} from './settingsSchema'
import { WHISPER_LANGUAGES } from './transcription/types'

// The settings schema (STO-01): defaults, every field's limits, the patch schemas and the merge.

/** What a new installation has. Spelled out here so that a change to a default is a change to a test. */
const EXPECTED_DEFAULTS = {
  general: { language: 'system', theme: 'system', launchAtLogin: false, countdownSec: 3 },
  capture: {
    showPopupInRecording: false,
    micEnabled: true,
    systemAudioEnabled: true,
    micDeviceId: null,
    format: 'webm',
    quality: 'high',
  },
  transcription: {
    enabled: true,
    model: 'base',
    language: 'auto',
    translate: false,
    preferCpu: false,
    modelsDir: null,
  },
  hotkeys: {
    startStop: 'CommandOrControl+Shift+R',
    pause: 'CommandOrControl+Shift+P',
    marker: 'CommandOrControl+Shift+M',
    // Mute mic (DESIGN_SPEC 4.4, 2026-12-06): U for "mute".
    micMute: 'CommandOrControl+Shift+U',
    showHide: 'CommandOrControl+Shift+K',
  },
  storage: { outputDir: null, retentionDays: null, maxLibraryGB: null },
  window: { positions: {}, pillEdge: 'top' },
  // The pill's controls (DESIGN_SPEC 4.4, point 18): open until "Keep controls open" is unchecked.
  pill: { controls: 'expanded' },
  updates: { channel: 'stable', autoDownload: true },
}

/** `{ a: { b: value } }` for the path `a.b`. */
function nest(path: string, value: unknown): Record<string, unknown> {
  const [group = '', field = ''] = path.split('.')
  return { [group]: { [field]: value } }
}

function accepts(path: string, value: unknown): boolean {
  return settingsSchema.safeParse(nest(path, value)).success
}

describe('the defaults', () => {
  it('are the settings of a new installation, from an empty object', () => {
    expect(settingsSchema.parse({})).toEqual(EXPECTED_DEFAULTS)
    expect(DEFAULT_SETTINGS).toEqual(EXPECTED_DEFAULTS)
  })

  it('fill in what a file leaves out, a group at a time and a field at a time', () => {
    const parsed = settingsSchema.parse({
      general: { theme: 'dark' },
      transcription: { model: 'small', preferCpu: true },
    })

    expect(parsed.general).toEqual({ ...EXPECTED_DEFAULTS.general, theme: 'dark' })
    expect(parsed.transcription).toEqual({
      ...EXPECTED_DEFAULTS.transcription,
      model: 'small',
      preferCpu: true,
    })
    expect(parsed.hotkeys).toEqual(EXPECTED_DEFAULTS.hotkeys)
    expect(parsed.window).toEqual({ positions: {}, pillEdge: 'top' })
  })

  it('are frozen all the way down, so nobody can change what everyone shares', () => {
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true)
    for (const group of SETTINGS_GROUPS) expect(Object.isFrozen(DEFAULT_SETTINGS[group])).toBe(true)
    expect(Object.isFrozen(DEFAULT_SETTINGS.window.positions)).toBe(true)
    // A write is refused, not made.
    expect(Reflect.set(DEFAULT_SETTINGS.general, 'theme', 'dark')).toBe(false)
    expect(DEFAULT_SETTINGS.general.theme).toBe('system')
  })

  it('come out of every parse as a new object, so that parsing never hands out shared state', () => {
    const first = settingsSchema.parse({})
    const second = settingsSchema.parse({})
    expect(first).not.toBe(second)
    expect(first.window).not.toBe(second.window)
    expect(first.window.positions).not.toBe(second.window.positions)
  })

  it('have a valid, distinct hotkey for every action', () => {
    for (const action of HOTKEY_ACTIONS) expect(isAccelerator(DEFAULT_HOTKEYS[action])).toBe(true)
    const combinations = HOTKEY_ACTIONS.map((action) =>
      canonicalAccelerator(DEFAULT_HOTKEYS[action]),
    )
    expect(new Set(combinations).size).toBe(HOTKEY_ACTIONS.length)
    expect(DEFAULT_SETTINGS.hotkeys).toEqual(DEFAULT_HOTKEYS)
  })

  it('name the same groups as SETTINGS_GROUPS, in order, and the same hotkeys as HOTKEY_ACTIONS', () => {
    expect(Object.keys(DEFAULT_SETTINGS)).toEqual([...SETTINGS_GROUPS])
    expect(Object.keys(DEFAULT_SETTINGS.hotkeys)).toEqual([...HOTKEY_ACTIONS])
  })

  it('stamp the version of the file format as 1', () => {
    expect(SETTINGS_SCHEMA_VERSION).toBe(1)
  })
})

describe('what the schema takes', () => {
  it('is an object and nothing else', () => {
    for (const value of [undefined, null, [], 'settings', 7, true]) {
      expect(settingsSchema.safeParse(value).success).toBe(false)
    }
  })

  it('is strict: a group or a field it does not know is an error, and a group that is not an object too', () => {
    expect(settingsSchema.safeParse({ nope: {} }).success).toBe(false)
    for (const group of SETTINGS_GROUPS) {
      expect(settingsSchema.safeParse({ [group]: { nope: 1 } }).success, group).toBe(false)
      for (const value of [null, [], 'x', 3]) {
        expect(settingsSchema.safeParse({ [group]: value }).success, group).toBe(false)
      }
    }
  })

  it('reports the path of what is wrong and, for a key it does not know, which keys', () => {
    const wrong = settingsSchema.safeParse({ general: { theme: 'neon', nope: 1 } })
    expect(wrong.error?.issues.map((issue) => issue.path)).toEqual([
      ['general', 'theme'],
      ['general'],
    ])
    const unknown = wrong.error?.issues.find((issue) => issue.code === 'unrecognized_keys')
    expect(unknown).toMatchObject({ keys: ['nope'] })
  })
})

describe('general', () => {
  it('has the languages of the language picker (PKG-03), and defaults to following the system', () => {
    for (const language of LANGUAGE_SETTINGS)
      expect(accepts('general.language', language)).toBe(true)
    for (const language of ['fr', 'pt', 'EN', 'pt-br', '', 'en-US', null, 3]) {
      expect(accepts('general.language', language), String(language)).toBe(false)
    }
    expect(DEFAULT_SETTINGS.general.language).toBe(DEFAULT_LANGUAGE_SETTING)
    expect(DEFAULT_LANGUAGE_SETTING).toBe('system')
  })

  it('has the theme words of UI-01 (system, light, dark), so that the renderer can pass them on', () => {
    expect([...THEME_SETTINGS]).toEqual([...THEME_PREFERENCES])
    for (const theme of THEME_SETTINGS) expect(accepts('general.theme', theme)).toBe(true)
    for (const theme of ['auto', 'neon', 'Dark', '', null, 0]) {
      expect(accepts('general.theme', theme), String(theme)).toBe(false)
    }
  })

  it('takes the four stops of the countdown knob and nothing between them', () => {
    expect([...COUNTDOWN_SECONDS]).toEqual([0, 3, 5, 10])
    for (const seconds of COUNTDOWN_SECONDS)
      expect(accepts('general.countdownSec', seconds)).toBe(true)
    for (const seconds of [1, 2, 4, 7, 11, -1, 3.5, '3', null, Number.NaN]) {
      expect(accepts('general.countdownSec', seconds), String(seconds)).toBe(false)
    }
  })

  it('takes true or false for launch at login', () => {
    expect(accepts('general.launchAtLogin', true)).toBe(true)
    expect(accepts('general.launchAtLogin', false)).toBe(true)
    for (const value of ['true', 1, 0, null])
      expect(accepts('general.launchAtLogin', value)).toBe(false)
  })
})

describe('capture', () => {
  it('keeps the pop-up out of the recording by default, records both audio sources, as WebM at high quality', () => {
    expect(DEFAULT_SETTINGS.capture).toEqual({
      showPopupInRecording: false,
      micEnabled: true,
      systemAudioEnabled: true,
      micDeviceId: null,
      format: 'webm',
      quality: 'high',
    })
  })

  it('takes webm or mp4 for the format, and high, medium or low for the quality', () => {
    for (const format of ['webm', 'mp4']) expect(accepts('capture.format', format)).toBe(true)
    for (const format of ['mkv', 'MP4', '', null]) {
      expect(accepts('capture.format', format), String(format)).toBe(false)
    }
    for (const quality of ['high', 'medium', 'low']) {
      expect(accepts('capture.quality', quality)).toBe(true)
    }
    for (const quality of ['max', 'High', 1, null]) {
      expect(accepts('capture.quality', quality), String(quality)).toBe(false)
    }
  })

  it.each(['capture.showPopupInRecording', 'capture.micEnabled', 'capture.systemAudioEnabled'])(
    'takes a boolean for %s and nothing else',
    (path) => {
      expect(accepts(path, true)).toBe(true)
      expect(accepts(path, false)).toBe(true)
      for (const value of ['yes', 1, null]) expect(accepts(path, value)).toBe(false)
    },
  )

  it('takes a device id or null for the microphone, and refuses an empty or a huge one', () => {
    for (const id of [null, 'default', 'a'.repeat(256)])
      expect(accepts('capture.micDeviceId', id)).toBe(true)
    for (const id of ['', 'a'.repeat(257), 3, false]) {
      expect(accepts('capture.micDeviceId', id), String(id)).toBe(false)
    }
  })
})

describe('transcription', () => {
  it('uses the model and language vocabulary of TRX-03', () => {
    for (const model of ['tiny', 'base.en', 'large-v3-turbo-q5_0', 'small-q8_0']) {
      expect(accepts('transcription.model', model), model).toBe(true)
    }
    for (const model of ['Base', '../base', 'a/b', '', '-x', '.hidden', 'a'.repeat(65), 1, null]) {
      expect(accepts('transcription.model', model), String(model)).toBe(false)
    }
    for (const language of ['auto', ...WHISPER_LANGUAGES]) {
      expect(accepts('transcription.language', language), language).toBe(true)
    }
    for (const language of ['pt-BR', 'xx', 'PT', 'portuguese', '', null]) {
      expect(accepts('transcription.language', language), String(language)).toBe(false)
    }
  })

  it('starts on the base model, detecting the language, with the GPU allowed and nothing translated', () => {
    expect(DEFAULT_SETTINGS.transcription).toEqual({
      enabled: true,
      model: 'base',
      language: 'auto',
      translate: false,
      preferCpu: false,
      modelsDir: null,
    })
  })

  it.each(['transcription.enabled', 'transcription.translate', 'transcription.preferCpu'])(
    'takes a boolean for %s and nothing else',
    (path) => {
      expect(accepts(path, true)).toBe(true)
      expect(accepts(path, false)).toBe(true)
      for (const value of ['yes', 1, null]) expect(accepts(path, value)).toBe(false)
    },
  )
})

const FOLDER_FIELDS = ['transcription.modelsDir', 'storage.outputDir'] as const

describe.each(FOLDER_FIELDS)('the folder %s', (path) => {
  it('is null, which means the default folder, or an absolute path', () => {
    for (const folder of [
      null,
      'C:\\Users\\ana\\Videos\\KEYREC',
      'D:/captures',
      '\\\\nas\\share\\keyrec',
      '/home/ana/Videos/KEYREC',
      '/',
    ]) {
      expect(accepts(path, folder), String(folder)).toBe(true)
    }
  })

  it('is not a relative path, a path that climbs out of its folder, or anything that is not a path', () => {
    for (const folder of [
      '',
      'videos',
      './videos',
      '~/Videos',
      'C:videos',
      'C:\\captures\\..\\secrets',
      '/home/ana/../root',
      '..\\x',
      'C:\\a\0b',
      `/${'a'.repeat(4_096)}`,
      3,
      false,
    ]) {
      expect(accepts(path, folder), String(folder).slice(0, 30)).toBe(false)
    }
  })
})

describe('hotkeys', () => {
  it('take an accelerator each, as it is written', () => {
    for (const action of HOTKEY_ACTIONS) {
      expect(accepts(`hotkeys.${action}`, 'Ctrl+Alt+Z')).toBe(true)
      expect(accepts(`hotkeys.${action}`, 'F13')).toBe(true)
      for (const value of ['Z', 'Ctrl+', 'nonsense', '', null, 5]) {
        expect(accepts(`hotkeys.${action}`, value), `${action}: ${String(value)}`).toBe(false)
      }
    }
    expect(settingsSchema.parse({ hotkeys: { pause: 'cmdorctrl+alt+p' } }).hotkeys.pause).toBe(
      'cmdorctrl+alt+p',
    )
  })

  it('may not be the same combination twice, however it is written', () => {
    for (const duplicate of [
      'CommandOrControl+Shift+R',
      'commandorcontrol+shift+r',
      'Shift+CmdOrCtrl+R',
    ]) {
      const result = settingsSchema.safeParse({ hotkeys: { pause: duplicate } })
      expect(result.success, duplicate).toBe(false)
      expect(result.error?.issues).toHaveLength(1)
      expect(result.error?.issues[0]).toMatchObject({
        path: ['hotkeys', 'pause'],
        message: 'is already the hotkey of startStop',
      })
    }
  })

  it('name the later action of a pair that clashes, which is the one that just changed', () => {
    const result = settingsSchema.safeParse({
      hotkeys: { startStop: 'Ctrl+1', pause: 'Ctrl+2', marker: 'ctrl+1', showHide: 'Ctrl+2' },
    })

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['hotkeys', 'marker'],
      ['hotkeys', 'showHide'],
    ])
  })

  it('may swap two actions in one go, since neither is the same as the other after it', () => {
    const swapped = settingsSchema.parse({
      hotkeys: { startStop: DEFAULT_HOTKEYS.pause, pause: DEFAULT_HOTKEYS.startStop },
    })

    expect(swapped.hotkeys.startStop).toBe(DEFAULT_HOTKEYS.pause)
    expect(swapped.hotkeys.pause).toBe(DEFAULT_HOTKEYS.startStop)
  })

  it('count combinations that differ only in a modifier as different', () => {
    expect(
      settingsSchema.safeParse({ hotkeys: { pause: 'CommandOrControl+Shift+Alt+R' } }).success,
    ).toBe(true)
  })
})

describe('storage', () => {
  it('keeps recordings for ever and has no size limit unless told otherwise', () => {
    expect(DEFAULT_SETTINGS.storage).toEqual({
      outputDir: null,
      retentionDays: null,
      maxLibraryGB: null,
    })
  })

  it('takes a number of days from 1 to 3650, or null', () => {
    for (const days of [null, 1, 30, 3_650])
      expect(accepts('storage.retentionDays', days)).toBe(true)
    for (const days of [0, -1, 3_651, 1.5, '30', Number.NaN, false]) {
      expect(accepts('storage.retentionDays', days), String(days)).toBe(false)
    }
  })

  it('takes a size in whole GB from 1 to 100000, or null', () => {
    for (const size of [null, 1, 50, 100_000])
      expect(accepts('storage.maxLibraryGB', size)).toBe(true)
    for (const size of [0, -5, 100_001, 0.5, '50', false]) {
      expect(accepts('storage.maxLibraryGB', size), String(size)).toBe(false)
    }
  })
})

describe('window positions', () => {
  const positions = (value: unknown): boolean => accepts('window.positions', value)

  it('start empty and take a position per display', () => {
    expect(positions({})).toBe(true)
    expect(positions({ '2528732444': { x: 120, y: 40 } })).toBe(true)
    expect(positions({ DISPLAY1: { x: -1920, y: -30 }, '7': { x: 0, y: 0 } })).toBe(true)
  })

  it('refuse a display id that is not a short id, and a position that is not two whole numbers', () => {
    expect(positions({ '': { x: 1, y: 1 } })).toBe(false)
    expect(positions({ 'a b': { x: 1, y: 1 } })).toBe(false)
    expect(positions({ ['1'.repeat(65)]: { x: 1, y: 1 } })).toBe(false)
    expect(positions({ '1': { x: 1.5, y: 1 } })).toBe(false)
    expect(positions({ '1': { x: '1', y: 1 } })).toBe(false)
    expect(positions({ '1': { x: 1 } })).toBe(false)
    expect(positions({ '1': { x: 1, y: 1, z: 1 } })).toBe(false)
    expect(positions({ '1': { x: 100_001, y: 0 } })).toBe(false)
    expect(positions({ '1': { x: 0, y: -100_001 } })).toBe(false)
    expect(positions({ '1': null })).toBe(false)
    expect(positions([])).toBe(false)
    expect(positions(null)).toBe(false)
  })

  it('still read an entry of an older file, with only x and y, as it was', () => {
    const parsed = settingsSchema.parse({ window: { positions: { '1': { x: 120, y: 40 } } } })
    expect(parsed.window.positions['1']).toEqual({ x: 120, y: 40 })
  })

  it('take the size of the work area and the scale of the display the place was saved on', () => {
    const saved = { x: 960, y: 12, areaWidth: 1920, areaHeight: 1040, scale: 1.25 }
    expect(positions({ '1': saved })).toBe(true)
    const parsed = settingsSchema.parse({ window: { positions: { '1': saved } } })
    expect(parsed.window.positions['1']).toEqual(saved)
    expect(positions({ '1': { x: 1, y: 1, scale: 2 } })).toBe(true)
  })

  it('refuse a work area size or a scale that no display has', () => {
    const at = { x: 1, y: 1 }
    for (const areaWidth of [0, -1, 1.5, 100_001, '1920', null]) {
      expect(positions({ '1': { ...at, areaWidth } }), `areaWidth ${String(areaWidth)}`).toBe(false)
    }
    for (const areaHeight of [0, 2.5, 100_001]) {
      expect(positions({ '1': { ...at, areaHeight } }), `areaHeight ${String(areaHeight)}`).toBe(
        false,
      )
    }
    for (const scale of [0, 0.1, -1, 11, Number.NaN, Number.POSITIVE_INFINITY, '1']) {
      expect(positions({ '1': { ...at, scale } }), `scale ${String(scale)}`).toBe(false)
    }
  })

  it(`remember at most ${MAX_DISPLAY_POSITIONS} displays`, () => {
    const displays = (count: number): Record<string, { x: number; y: number }> =>
      Object.fromEntries(Array.from({ length: count }, (_, id) => [`d${id}`, { x: id, y: id }]))

    expect(positions(displays(MAX_DISPLAY_POSITIONS))).toBe(true)
    const over = settingsSchema.safeParse(
      nest('window.positions', displays(MAX_DISPLAY_POSITIONS + 1)),
    )
    expect(over.success).toBe(false)
    expect(over.error?.issues[0]).toMatchObject({ path: ['window', 'positions'] })
  })
})

describe('window pillEdge', () => {
  const pillEdge = (value: unknown): boolean => accepts('window.pillEdge', value)

  it('is the top by default, also for a file written before it existed', () => {
    expect(settingsSchema.parse({}).window.pillEdge).toBe('top')
    const older = settingsSchema.parse({ window: { positions: { '1': { x: 120, y: 40 } } } })
    expect(older.window).toEqual({ positions: { '1': { x: 120, y: 40 } }, pillEdge: 'top' })
  })

  it('takes the top or the bottom, and nothing else', () => {
    expect([...PILL_EDGES]).toEqual(['top', 'bottom'])
    for (const edge of PILL_EDGES) expect(pillEdge(edge), edge).toBe(true)
    for (const bad of ['left', 'Bottom', '', 0, null, true]) {
      expect(pillEdge(bad), String(bad)).toBe(false)
    }
  })

  it('is written by main, like the rest of the group, and a page cannot send it', () => {
    expect(settingsPatchSchema.safeParse({ window: { pillEdge: 'bottom' } }).success).toBe(true)
    expect(rendererSettingsPatchSchema.safeParse({ window: { pillEdge: 'bottom' } }).success).toBe(
      false,
    )
  })
})

describe('pill controls (DESIGN_SPEC 4.4, "Keep controls open")', () => {
  it('is expanded by default (point 18), or compact, and nothing else', () => {
    expect(DEFAULT_SETTINGS.pill.controls).toBe('expanded')
    expect(accepts('pill.controls', 'expanded')).toBe(true)
    expect(accepts('pill.controls', 'compact')).toBe(true)
    expect(accepts('pill.controls', 'open')).toBe(false)
    expect(accepts('pill.controls', true)).toBe(false)
  })

  it('keeps the choice of a file that collapsed the pill: only the default changed (point 18)', () => {
    expect(settingsSchema.parse({ pill: { controls: 'compact' } }).pill.controls).toBe('compact')
    expect(settingsSchema.parse({ pill: {} }).pill.controls).toBe('expanded')
    expect(settingsSchema.parse({}).pill.controls).toBe('expanded')
  })

  it('is a choice the pop-up saves itself, unlike the window group', () => {
    expect(rendererSettingsPatchSchema.safeParse({ pill: { controls: 'expanded' } }).success).toBe(
      true,
    )
    expect(rendererSettingsPatchSchema.safeParse({ pill: { controls: 'wide' } }).success).toBe(
      false,
    )
  })
})

describe('the Mute mic hotkey (DESIGN_SPEC 4.4 and 4.8)', () => {
  it('is CommandOrControl+Shift+U by default, a global hotkey listed after Marker', () => {
    expect(DEFAULT_SETTINGS.hotkeys.micMute).toBe('CommandOrControl+Shift+U')
    expect(HOTKEY_ACTIONS).toEqual(['startStop', 'pause', 'marker', 'micMute', 'showHide'])
    expect(GLOBAL_HOTKEY_ACTIONS).toEqual(HOTKEY_ACTIONS)
  })

  it('may not take the combination of another hotkey', () => {
    expect(
      settingsSchema.safeParse({ hotkeys: { micMute: 'CommandOrControl+Shift+M' } }).success,
    ).toBe(false)
  })
})

describe('updates', () => {
  it('follow the stable channel and download in the background', () => {
    expect(DEFAULT_SETTINGS.updates).toEqual({ channel: 'stable', autoDownload: true })
  })

  it('take the two channels, and a boolean for the download', () => {
    expect([...UPDATE_CHANNELS]).toEqual(['stable', 'beta'])
    for (const channel of UPDATE_CHANNELS) expect(accepts('updates.channel', channel)).toBe(true)
    for (const channel of ['nightly', 'Stable', '', null]) {
      expect(accepts('updates.channel', channel), String(channel)).toBe(false)
    }
    expect(accepts('updates.autoDownload', false)).toBe(true)
    expect(accepts('updates.autoDownload', 'no')).toBe(false)
  })
})

describe('the patch schema (settingsPatchSchema)', () => {
  it('takes the empty patch, a group with no fields, and a change to a single field', () => {
    expect(settingsPatchSchema.safeParse({}).success).toBe(true)
    expect(settingsPatchSchema.safeParse({ general: {} }).success).toBe(true)
    expect(settingsPatchSchema.parse({ general: { theme: 'dark' } })).toEqual({
      general: { theme: 'dark' },
    })
  })

  it('does not put a default where the patch says nothing, which would reset the other fields', () => {
    const parsed = settingsPatchSchema.parse({ transcription: { model: 'tiny' } })

    expect(parsed).toEqual({ transcription: { model: 'tiny' } })
    expect(Object.keys(parsed)).toEqual(['transcription'])
    expect(Object.keys(parsed.transcription ?? {})).toEqual(['model'])
  })

  it('takes every setting there is, so that main can write all of them', () => {
    expect(settingsPatchSchema.safeParse(structuredClone(EXPECTED_DEFAULTS)).success).toBe(true)
    for (const path of [
      'general.theme',
      'capture.micDeviceId',
      'transcription.modelsDir',
      'storage.outputDir',
      'storage.retentionDays',
      'window.positions',
      'updates.channel',
    ]) {
      const [group = '', field = ''] = path.split('.')
      const current = (EXPECTED_DEFAULTS as Record<string, Record<string, unknown>>)[group]?.[field]
      expect(settingsPatchSchema.safeParse(nest(path, current)).success, path).toBe(true)
    }
  })

  it('checks every value with the rules of the schema, and is strict about what it does not know', () => {
    expect(settingsPatchSchema.safeParse({ general: { theme: 'neon' } }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ general: { nope: 1 } }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ nope: {} }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ general: null }).success).toBe(false)
    expect(settingsPatchSchema.safeParse({ hotkeys: { pause: 'P' } }).success).toBe(false)
    expect(settingsPatchSchema.safeParse(undefined).success).toBe(false)
    expect(settingsPatchSchema.safeParse([]).success).toBe(false)
  })

  it('leaves the cross-field rules to the schema of the whole, which sees the result', () => {
    // A hotkey that is another action's is fine as a patch: only the merged settings are checked.
    expect(
      settingsPatchSchema.safeParse({ hotkeys: { pause: DEFAULT_HOTKEYS.startStop } }).success,
    ).toBe(true)
  })

  it('has a field for every field of the settings, and no other', () => {
    for (const group of SETTINGS_GROUPS) {
      const fields = Object.keys(DEFAULT_SETTINGS[group])
      const patch = Object.fromEntries(fields.map((field) => [field, undefined]))
      expect(settingsPatchSchema.safeParse({ [group]: patch }).success, group).toBe(true)
      expect(
        settingsPatchSchema.safeParse({ [group]: { ...patch, extra: 1 } }).success,
        group,
      ).toBe(false)
    }
  })
})

describe('the patch schema of the renderer (rendererSettingsPatchSchema)', () => {
  /** The settings without what only main writes, as a patch. */
  function patchWithoutMainOnly(): Record<string, Record<string, unknown>> {
    const patch = structuredClone(EXPECTED_DEFAULTS) as Record<string, Record<string, unknown>>
    for (const entry of MAIN_ONLY_SETTINGS) {
      const [group = '', field] = entry.split('.')
      if (field === undefined) Reflect.deleteProperty(patch, group)
      else Reflect.deleteProperty(patch[group] ?? {}, field)
    }
    return patch
  }

  it('takes every setting a page may change', () => {
    expect(rendererSettingsPatchSchema.safeParse(patchWithoutMainOnly()).success).toBe(true)
    expect(rendererSettingsPatchSchema.safeParse({}).success).toBe(true)
    expect(
      rendererSettingsPatchSchema.parse({
        general: { theme: 'light' },
        updates: { channel: 'beta' },
      }),
    ).toEqual({ general: { theme: 'light' }, updates: { channel: 'beta' } })
  })

  it('refuses what only main may write: the folders, which a page never sends, and the positions', () => {
    expect([...MAIN_ONLY_SETTINGS]).toEqual([
      'storage.outputDir',
      'transcription.modelsDir',
      'window',
    ])
    const attempts: Record<string, unknown> = {
      'storage.outputDir': { storage: { outputDir: '/home/ana/Videos' } },
      'transcription.modelsDir': { transcription: { modelsDir: '/home/ana/models' } },
      window: { window: { positions: { '1': { x: 0, y: 0 } } } },
    }
    for (const entry of MAIN_ONLY_SETTINGS) {
      const attempt = attempts[entry]
      expect(settingsPatchSchema.safeParse(attempt).success, `main takes ${entry}`).toBe(true)
      expect(
        rendererSettingsPatchSchema.safeParse(attempt).success,
        `a page may not: ${entry}`,
      ).toBe(false)
    }
    // `null` is a value too: a page cannot even reset a folder to its default.
    expect(rendererSettingsPatchSchema.safeParse({ storage: { outputDir: null } }).success).toBe(
      false,
    )
  })

  it('is as strict as the schema of main about everything else', () => {
    expect(rendererSettingsPatchSchema.safeParse({ general: { theme: 'neon' } }).success).toBe(
      false,
    )
    expect(rendererSettingsPatchSchema.safeParse({ nope: {} }).success).toBe(false)
    expect(
      rendererSettingsPatchSchema.safeParse({ transcription: { model: 'tiny', extra: 1 } }).success,
    ).toBe(false)
    expect(rendererSettingsPatchSchema.safeParse({ storage: { retentionDays: 0 } }).success).toBe(
      false,
    )
  })
})

describe('mergeSettingsPatch', () => {
  it('changes the fields the patch names and keeps every other field', () => {
    const merged = mergeSettingsPatch(DEFAULT_SETTINGS, {
      general: { theme: 'dark', countdownSec: 10 },
      transcription: { model: 'small' },
    })

    expect(merged).toEqual({
      ...EXPECTED_DEFAULTS,
      general: { ...EXPECTED_DEFAULTS.general, theme: 'dark', countdownSec: 10 },
      transcription: { ...EXPECTED_DEFAULTS.transcription, model: 'small' },
    })
  })

  it('hands back the very objects of the groups that the patch does not name', () => {
    const merged = mergeSettingsPatch(DEFAULT_SETTINGS, { general: { theme: 'light' } }) as Settings

    expect(merged.capture).toBe(DEFAULT_SETTINGS.capture)
    expect(merged.hotkeys).toBe(DEFAULT_SETTINGS.hotkeys)
    expect(merged.general).not.toBe(DEFAULT_SETTINGS.general)
  })

  it('changes neither the settings nor the patch', () => {
    const patch = deepFreeze({
      general: { theme: 'dark' },
      hotkeys: { pause: 'Ctrl+Alt+P' },
    }) as SettingsPatch

    // DEFAULT_SETTINGS and the patch are frozen: a write to either would throw.
    expect(() => mergeSettingsPatch(DEFAULT_SETTINGS, patch)).not.toThrow()
    expect(DEFAULT_SETTINGS.general.theme).toBe('system')
    expect(patch).toEqual({ general: { theme: 'dark' }, hotkeys: { pause: 'Ctrl+Alt+P' } })
  })

  it('leaves a field alone that the patch sets to undefined, as a patch from a page can', () => {
    const merged = mergeSettingsPatch(DEFAULT_SETTINGS, {
      general: { theme: undefined, language: 'pt-BR' },
    }) as Settings

    expect(merged.general).toEqual({ ...EXPECTED_DEFAULTS.general, language: 'pt-BR' })
  })

  it('replaces a record as a whole instead of merging into it', () => {
    const current = settingsSchema.parse({
      window: { positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } } },
    })

    const merged = mergeSettingsPatch(current, {
      window: { positions: { c: { x: 3, y: 3 } } },
    }) as Settings

    expect(merged.window.positions).toEqual({ c: { x: 3, y: 3 } })
  })

  it('changes nothing for the empty patch', () => {
    expect(mergeSettingsPatch(DEFAULT_SETTINGS, {})).toEqual(EXPECTED_DEFAULTS)
    expect(mergeSettingsPatch(DEFAULT_SETTINGS, { general: {} })).toEqual(EXPECTED_DEFAULTS)
  })

  it('makes a result that still has to pass the schema: it does not check anything itself', () => {
    const merged = mergeSettingsPatch(DEFAULT_SETTINGS, {
      hotkeys: { pause: DEFAULT_HOTKEYS.startStop },
    })

    expect(settingsSchema.safeParse(merged).success).toBe(false)
    expect(
      settingsSchema.safeParse(
        mergeSettingsPatch(DEFAULT_SETTINGS, {
          hotkeys: { pause: DEFAULT_HOTKEYS.startStop, startStop: DEFAULT_HOTKEYS.pause },
        }),
      ).success,
    ).toBe(true)
  })
})

describe('deepFreeze', () => {
  it('freezes an object and everything in it, and gives the object back', () => {
    const value = { a: { b: [{ c: 1 }] }, d: 2 }

    expect(deepFreeze(value)).toBe(value)
    expect(Object.isFrozen(value)).toBe(true)
    expect(Object.isFrozen(value.a)).toBe(true)
    expect(Object.isFrozen(value.a.b)).toBe(true)
    expect(Object.isFrozen(value.a.b[0])).toBe(true)
  })

  it('passes a value that is not an object through, and an object that is frozen already', () => {
    expect(deepFreeze(3)).toBe(3)
    expect(deepFreeze(null)).toBeNull()
    expect(deepFreeze('x')).toBe('x')
    const inner = { z: 1 }
    const outer = Object.freeze({ inner })
    expect(deepFreeze(outer)).toBe(outer)
    // A frozen object is taken to be done, so what hangs below it is left as it is.
    expect(Object.isFrozen(inner)).toBe(false)
  })
})

describe('the types', () => {
  it('are the ones a caller needs', () => {
    expectTypeOf<Settings['general']['countdownSec']>().toEqualTypeOf<CountdownSeconds>()
    expectTypeOf<Settings['general']['countdownSec']>().toEqualTypeOf<0 | 3 | 5 | 10>()
    expectTypeOf<Settings['general']['language']>().toEqualTypeOf<LanguageSetting>()
    expectTypeOf<Settings['general']['theme']>().toEqualTypeOf<ThemeSetting>()
    expectTypeOf<Settings['storage']['outputDir']>().toEqualTypeOf<string | null>()
    expectTypeOf<Settings['window']['pillEdge']>().toEqualTypeOf<'top' | 'bottom'>()
    expectTypeOf<Settings['window']['positions']>().toEqualTypeOf<
      Record<
        string,
        { x: number; y: number; areaWidth?: number; areaHeight?: number; scale?: number }
      >
    >()
    expectTypeOf<SettingsPatch>().toExtend<{ general?: { theme?: ThemeSetting } }>()
    expectTypeOf<ReadonlySettings['general']>().toEqualTypeOf<{
      readonly language: LanguageSetting
      readonly theme: ThemeSetting
      readonly launchAtLogin: boolean
      readonly countdownSec: CountdownSeconds
    }>()
  })

  it('make the settings read-only for whoever gets them from the service', () => {
    const settings: ReadonlySettings = DEFAULT_SETTINGS
    expect(() => {
      // @ts-expect-error a field of the settings is read-only
      settings.general.theme = 'dark'
    }).toThrow(TypeError)
    expect(settings.general.theme).toBe('system')
  })
})
