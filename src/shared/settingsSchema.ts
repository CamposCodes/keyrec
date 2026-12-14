import { z } from 'zod'
import { acceleratorSchema, canonicalAccelerator } from './accelerator'
import { OUTPUT_FORMATS, VIDEO_QUALITIES } from './capture/vocabulary'
import { DEFAULT_LANGUAGE_SETTING, LANGUAGE_SETTINGS } from './i18n/locales'
import { LANGUAGE_AUTO, modelNameSchema, transcriptionLanguageSchema } from './transcription/types'
import {
  COUNTDOWN_SECONDS,
  HOTKEY_ACTIONS,
  PILL_CONTROLS,
  THEME_SETTINGS,
  UPDATE_CHANNELS,
  type HotkeyAction,
} from './settingsVocabulary'

export * from './settingsVocabulary'

// The settings of KEYREC (STO-01): the one description of what a person can configure, shared by main
// (which stores and validates it), the preload and the renderers (which read and change it over the
// `settings` IPC domain, src/shared/ipc/settings.ts). The service that keeps it is
// src/main/services/settings.ts, which has the rules for loading, migrating and writing the file.
//
// This file imports zod and other files of src/shared only. The preload bundles it, so it must load in
// a plain browser context, and it uses erasable TypeScript only (no enums, no parameter properties).
//
// ## Shape
//
// Eight groups, each an object of its own (docs/plan/04 section 4.1, adjusted by the later plans):
//
//   general        language, theme, launchAtLogin, countdownSec
//   capture        showPopupInRecording, micEnabled, systemAudioEnabled, micDeviceId
//   transcription  enabled, model, language, translate, preferCpu, modelsDir
//   hotkeys        startStop, pause, marker, micMute, showHide
//   storage        outputDir, retentionDays, maxLibraryGB
//   window         positions (per display), pillEdge
//   pill           controls (expanded by default, or compact: "Keep controls open" of the pill, DESIGN_SPEC 4.4)
//   updates        channel, autoDownload
//
// Every field has a default, written next to it. A file that lacks a field, or a whole group, loads
// with the defaults, so adding a field needs no migration. Changing what a field means, renaming it or
// removing it does: bump `SETTINGS_SCHEMA_VERSION` and add a step to src/main/services/settings-load.ts.
// Objects are strict, so a field the schema does not know is an error (the service drops it when it
// loads a file, keeping a copy of the file, and a patch that names one is refused).
//
// ## Who applies what
//
// Storing a setting is not applying it. Today main applies two of them (src/main/modules/settings.ts):
// `general.theme` (to `nativeTheme.themeSource`) and `general.language` (to the main-process
// translator). The renderer has to apply the same two (`useTheme().setPreference` and the vue-i18n
// locale) from `settings.get` at boot and from every `settings.changed`; that wiring belongs to its boot
// plugins (src/renderer/plugins, UI-01 and UI-02) and is not there yet. The rest is for the task that
// owns the behaviour: countdown and the pop-up in the recording (CAP-09, UI-05, UI-06), hotkeys
// (UI-09), models and preferCpu (TRX-05, TRX-10), the output folder (STO-03), retention (STO-04), the
// update channel (PKG-06). `general.launchAtLogin` has no owner yet: whoever takes it calls
// `app.setLoginItemSettings` (macOS and Windows) when it changes, and not in development or test runs,
// which would write the machine's own login items.
//
// ## What a page may change
//
// A page changes settings with `settings.set` and a patch. The patch schema for pages
// (`rendererSettingsPatchSchema`) leaves out what only main may write, because the renderer never
// sends file paths (src/shared/ipc/core.ts): the folders (`storage.outputDir`,
// `transcription.modelsDir`) are chosen in a dialog that main shows and validates, and
// `window.positions` is written by the window manager. A page can read them all.

/** Version of the settings file. See the note on migrations above. */
export const SETTINGS_SCHEMA_VERSION = 1

// ---------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------

/** The hotkeys of docs/design/DESIGN_SPEC.md section 5. */
export const DEFAULT_HOTKEYS: Readonly<Record<HotkeyAction, string>> = {
  startStop: 'CommandOrControl+Shift+R',
  pause: 'CommandOrControl+Shift+P',
  marker: 'CommandOrControl+Shift+M',
  // DESIGN_SPEC 4.4 (2026-12-06): U for "mute". On Linux (phase 2) IBus owns Ctrl+Shift+U.
  micMute: 'CommandOrControl+Shift+U',
  showHide: 'CommandOrControl+Shift+K',
}

/** The model a new installation starts with: the "balanced" one of the settings screen. */
export const DEFAULT_TRANSCRIPTION_MODEL = 'base'

/** Most displays `window.positions` holds. A writer that has more to keep prunes before it writes. */
export const MAX_DISPLAY_POSITIONS = 32

/** The edges of the work area that the recording pill can sit at by default (`window.pillEdge`). */
export const PILL_EDGES = ['top', 'bottom'] as const
export type PillEdge = (typeof PILL_EDGES)[number]

// ---------------------------------------------------------------------------------------------
// Field schemas
// ---------------------------------------------------------------------------------------------

/**
 * A folder on disk, as an absolute path: a drive (`C:\Users\...`), a UNC share (`\\server\share`) or a
 * POSIX path (`/home/...`). No `..` segment and no NUL. Whether the folder exists and can be written
 * is for the paths service (STO-03).
 */
function isAbsolutePath(value: string): boolean {
  if (value.includes('\0')) return false
  if (!/^(?:[A-Za-z]:[\\/]|\\\\[^\\/]|\/)/.test(value)) return false
  return !value.split(/[\\/]+/).includes('..')
}

const folderSchema = z
  .string()
  .min(1)
  .max(4_096)
  .refine(isAbsolutePath, 'must be an absolute path without ".." segments')

// Display ids are numbers in Electron (`display.id`); as object keys they are strings. The pattern is
// deliberately loose so that no platform's ids fall outside it, and short.
const displayIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{1,64}$/, 'must be a display id: letters, digits, ".", "_", ":" or "-"')

// What the window manager (UI-05) means by x and y is its own business: the schema only keeps two
// whole numbers that no real desktop leaves. The other three say the size of the work area and the
// scale of the display when the place was saved; the reader uses a place only while they still hold.
// They are optional, so a file written before them still loads, and its entries are just not used.
const positionSchema = z.strictObject({
  x: z.int().min(-100_000).max(100_000),
  y: z.int().min(-100_000).max(100_000),
  areaWidth: z.int().min(1).max(100_000).optional(),
  areaHeight: z.int().min(1).max(100_000).optional(),
  scale: z.number().min(0.25).max(10).optional(),
})

// ---------------------------------------------------------------------------------------------
// The groups. `.default()` on a field is the default of the field; a group is `.prefault({})` below,
// so that a missing group is parsed as an empty one and gets the defaults of its fields.
// ---------------------------------------------------------------------------------------------

const generalShape = {
  /** `system` follows the OS language list; otherwise a language KEYREC ships. */
  language: z.enum(LANGUAGE_SETTINGS).default(DEFAULT_LANGUAGE_SETTING),
  theme: z.enum(THEME_SETTINGS).default('system'),
  launchAtLogin: z.boolean().default(false),
  /** Seconds before a recording starts; 0 starts at once. */
  countdownSec: z.literal(COUNTDOWN_SECONDS).default(3),
}

const captureShape = {
  /**
   * `false` keeps the pop-up out of the recording: content protection is on while recording, and the
   * pop-up hides for the last 200 ms of the countdown. `true` shows it, and the recording shows it
   * too. The settings screen words it the other way round ("Hide pop-up in capture"), so a switch
   * shows `!showPopupInRecording`.
   */
  showPopupInRecording: z.boolean().default(false),
  micEnabled: z.boolean().default(true),
  systemAudioEnabled: z.boolean().default(true),
  /** A `deviceId` of `enumerateDevices()`; `null` is the system default. */
  micDeviceId: z.string().min(1).max(256).nullable().default(null),
  /**
   * The file a recording ends as: `webm`, the remux of what was recorded (docs/plan/02 section 1), or
   * `mp4`, that remux exported to H.264 and AAC when the recording is finalized.
   */
  format: z.enum(OUTPUT_FORMATS).default('webm'),
  /** The video bit rate while recording, and the one of the MP4 export: `high`, `medium` or `low`. */
  quality: z.enum(VIDEO_QUALITIES).default('high'),
}

const transcriptionShape = {
  /** Off: a recording ends at `done` without a transcript (the `transcriptionEnabled` guard of CAP-09). */
  enabled: z.boolean().default(true),
  /** A name of resources/models/models.json. Whether it is there, and downloaded, is for TRX-05 to say. */
  model: modelNameSchema.default(DEFAULT_TRANSCRIPTION_MODEL),
  /** `auto` lets whisper detect the language; otherwise a whisper language code (`pt`). */
  language: transcriptionLanguageSchema.default(LANGUAGE_AUTO),
  /** Translate to English (`-tr`). */
  translate: z.boolean().default(false),
  /** Compute on the CPU even where a GPU works: the `preferCpu` of the whisper binary resolver (TRX-07). */
  preferCpu: z.boolean().default(false),
  /** Where the model files live; `null` is `<userData>/models`. Only main writes it. */
  modelsDir: folderSchema.nullable().default(null),
}

const hotkeysShape = {
  startStop: acceleratorSchema.default(DEFAULT_HOTKEYS.startStop),
  pause: acceleratorSchema.default(DEFAULT_HOTKEYS.pause),
  marker: acceleratorSchema.default(DEFAULT_HOTKEYS.marker),
  micMute: acceleratorSchema.default(DEFAULT_HOTKEYS.micMute),
  showHide: acceleratorSchema.default(DEFAULT_HOTKEYS.showHide),
}

const storageShape = {
  /** Where recordings go; `null` is the default folder (STO-03). Only main writes it. */
  outputDir: folderSchema.nullable().default(null),
  /** Recordings older than this many days go to the trash (STO-04); `null` keeps them for ever. */
  retentionDays: z.int().min(1).max(3_650).nullable().default(null),
  /** The library may grow to this many GB before the oldest go to the trash (STO-04); `null` is no limit. */
  maxLibraryGB: z.int().min(1).max(100_000).nullable().default(null),
}

const windowShape = {
  /**
   * Where the pop-up was last put, by display id. Replaced as a whole when written (a patch does not
   * merge into it), so the writer prunes it: keep the entries of the displays that are connected. Only
   * main writes it.
   */
  positions: z
    .record(displayIdSchema, positionSchema)
    .refine(
      (positions) => Object.keys(positions).length <= MAX_DISPLAY_POSITIONS,
      `can remember at most ${MAX_DISPLAY_POSITIONS} displays`,
    )
    .default({}),
  /**
   * Where the pill goes when nobody dragged it (DESIGN_SPEC 5): `top`, 12px under the top of the work
   * area, or `bottom`, 12px above its bottom (the top of the taskbar). A place a person dragged the
   * pill to wins over it. Only main writes it for now, like the rest of the group.
   */
  pillEdge: z.enum(PILL_EDGES).default('top'),
}

const pillShape = {
  /**
   * "Keep controls open" of the pill's ⋯ (DESIGN_SPEC 4.4): `expanded` puts Mute system, Add marker
   * and Discard… in the pill's row and widens it to 392. The pill starts expanded (point 18,
   * 2026-12-14); the next recording starts the way the last one ended, so collapsing it is
   * remembered. "Reset window position" does not change it. Settings has no control for it. Only the
   * default changed, with no migration: a file that already says `compact` keeps it.
   */
  controls: z.enum(PILL_CONTROLS).default('expanded'),
}

const updatesShape = {
  channel: z.enum(UPDATE_CHANNELS).default('stable'),
  /** Download an update in the background as soon as it is found. */
  autoDownload: z.boolean().default(true),
}

/** The groups of the settings, in the order of the file. */
export const SETTINGS_GROUPS = [
  'general',
  'capture',
  'transcription',
  'hotkeys',
  'storage',
  'window',
  'pill',
  'updates',
] as const
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number]

// Two hotkeys may not be the same combination, however it is written. The issue goes on the later of
// the two, which is the one a person just changed.
function rejectDuplicateHotkeys(
  hotkeys: Readonly<Record<HotkeyAction, string>>,
  ctx: z.core.$RefinementCtx,
): void {
  const owners = new Map<string, HotkeyAction>()
  for (const action of HOTKEY_ACTIONS) {
    const combination = canonicalAccelerator(hotkeys[action])
    if (combination === undefined) continue
    const owner = owners.get(combination)
    if (owner === undefined) {
      owners.set(combination, action)
    } else {
      ctx.addIssue({ code: 'custom', path: [action], message: `is already the hotkey of ${owner}` })
    }
  }
}

/**
 * The settings: what `settings.get` answers and `settings.changed` carries. Every field has a default,
 * so `settingsSchema.parse({})` is the settings of a new installation (`DEFAULT_SETTINGS`).
 */
export const settingsSchema = z.strictObject({
  general: z.strictObject(generalShape).prefault({}),
  capture: z.strictObject(captureShape).prefault({}),
  transcription: z.strictObject(transcriptionShape).prefault({}),
  hotkeys: z.strictObject(hotkeysShape).superRefine(rejectDuplicateHotkeys).prefault({}),
  storage: z.strictObject(storageShape).prefault({}),
  window: z.strictObject(windowShape).prefault({}),
  pill: z.strictObject(pillShape).prefault({}),
  updates: z.strictObject(updatesShape).prefault({}),
})

export type Settings = z.output<typeof settingsSchema>
/** What `settingsSchema` accepts: everything optional. */
export type SettingsInput = z.input<typeof settingsSchema>

// ---------------------------------------------------------------------------------------------
// Patches
// ---------------------------------------------------------------------------------------------

type WithoutDefault<Field> = Field extends z.ZodDefault<infer Inner> ? Inner : Field

type PatchShape<Shape extends Record<string, z.ZodDefault<z.ZodType>>> = {
  [Key in keyof Shape]: z.ZodOptional<WithoutDefault<Shape[Key]>>
}

// The fields of a patch must not have defaults: `.partial()` alone would keep them, and zod 4 applies
// the default of an optional field, so a patch of one field would come back with all the others reset.
// The type says that every field of a group has a default, which is the rule of this file, so a field
// added without one does not compile.
function patchShape<Shape extends Record<string, z.ZodDefault<z.ZodType>>>(
  shape: Shape,
): PatchShape<Shape> {
  const fields = Object.entries(shape).map(([key, field]) => [key, field.unwrap().optional()])
  return Object.fromEntries(fields) as PatchShape<Shape>
}

const generalPatch = z.strictObject(patchShape(generalShape))
const capturePatch = z.strictObject(patchShape(captureShape))
const transcriptionPatch = z.strictObject(patchShape(transcriptionShape))
const hotkeysPatch = z.strictObject(patchShape(hotkeysShape))
const storagePatch = z.strictObject(patchShape(storageShape))
const windowPatch = z.strictObject(patchShape(windowShape))
const pillPatch = z.strictObject(patchShape(pillShape))
const updatesPatch = z.strictObject(patchShape(updatesShape))

/**
 * A change to the settings: the groups to change, and in each the fields. What is not named stays as
 * it is, and nothing is defaulted. A field is replaced as a whole (a patch of `window.positions`
 * is the new record). This is what main-process code passes to `SettingsService.set`.
 */
export const settingsPatchSchema = z.strictObject({
  general: generalPatch.optional(),
  capture: capturePatch.optional(),
  transcription: transcriptionPatch.optional(),
  hotkeys: hotkeysPatch.optional(),
  storage: storagePatch.optional(),
  window: windowPatch.optional(),
  pill: pillPatch.optional(),
  updates: updatesPatch.optional(),
})

export type SettingsPatch = z.input<typeof settingsPatchSchema>

/**
 * The settings a page cannot write, as `<group>.<field>` (a whole group when there is no field). The
 * renderer never sends file paths, so the folders are chosen in dialogs that main shows, and the
 * window manager writes its own positions. A page still reads them in `settings.get`.
 */
export const MAIN_ONLY_SETTINGS = [
  'storage.outputDir',
  'transcription.modelsDir',
  'window',
] as const

/** `settingsPatchSchema` without `MAIN_ONLY_SETTINGS`: the request of `settings.set`. */
export const rendererSettingsPatchSchema = z.strictObject({
  general: generalPatch.optional(),
  capture: capturePatch.optional(),
  transcription: transcriptionPatch.omit({ modelsDir: true }).optional(),
  hotkeys: hotkeysPatch.optional(),
  storage: storagePatch.omit({ outputDir: true }).optional(),
  pill: pillPatch.optional(),
  updates: updatesPatch.optional(),
})

export type RendererSettingsPatch = z.input<typeof rendererSettingsPatchSchema>

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

/** `T` and everything in it read-only. The service hands out settings in this form, frozen. */
export type DeepReadonly<T> = T extends object
  ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
  : T

export type ReadonlySettings = DeepReadonly<Settings>

/** Freezes `value` and every object in it, and returns it. Settings are plain JSON, so there are no cycles. */
export function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value as DeepReadonly<T>
}

/** The settings of a new installation. Frozen. */
export const DEFAULT_SETTINGS: ReadonlySettings = deepFreeze(settingsSchema.parse({}))

/**
 * `current` with `patch` applied, group by group and field by field. A field named in the patch is
 * replaced as a whole, a field set to `undefined` is left alone, and neither argument is changed. The
 * result has not been validated: parse it with `settingsSchema` (it still has to hold, for instance,
 * that no two hotkeys are the same).
 */
export function mergeSettingsPatch(current: ReadonlySettings, patch: SettingsPatch): SettingsInput {
  const merged: Record<string, unknown> = { ...current }
  for (const group of SETTINGS_GROUPS) {
    const changes = patch[group]
    if (changes === undefined) continue
    const named = Object.entries(changes).filter(([, value]) => value !== undefined)
    merged[group] = { ...current[group], ...Object.fromEntries(named) }
  }
  return merged
}
