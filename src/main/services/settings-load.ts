import { SETTINGS_SCHEMA_VERSION, settingsSchema, type Settings } from '../../shared/settingsSchema'

// What the settings service (./settings.ts) does with the content of a settings file before it trusts
// it: bring an old file up to the current version (`migrateSettings`), and, when some values do not
// pass the schema, keep the ones that do (`repairSettings`). Both are pure functions of plain data: no
// file, no Electron, no clock, which is what makes them easy to test with the fixtures of
// tests/fixtures/settings.
//
// ## The file
//
// `<userData>/config.json` holds the settings (src/shared/settingsSchema.ts) plus one more key,
// `schemaVersion`, the version of the format. The service adds it when it writes and takes it off when
// it reads, so it is not part of `Settings`. A file without it is version 0.
//
// ## Migrations
//
// `MIGRATIONS[n]` turns the content of a version-`n` file into that of version `n + 1` (without
// `schemaVersion`; the runner keeps track of it). To change what a field means, rename it or remove
// it: bump SETTINGS_SCHEMA_VERSION, add `MIGRATIONS[old]`, and add a fixture of the old format to
// tests/fixtures/settings. A migration may assume nothing about the values (a person can edit the
// file): it moves and renames, and leaves a value that looks wrong for the schema to refuse, because
// `repairSettings` then resets just that field.
//
// A file from a newer version of KEYREC (a downgrade) is not migrated. The caller keeps what this
// version understands, through `repairSettings`.

export type RawRecord = Record<string, unknown>

/** Whether `value` is something with keys: not null, not an array. Files come from `JSON.parse`. */
export function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type MigrationStep = (content: RawRecord) => RawRecord

// ---------------------------------------------------------------------------------------------
// Version 0 to 1
// ---------------------------------------------------------------------------------------------

// Version 0 is the file of the prototype builds, before the file had a version and before it had
// groups: one flat object whose keys are the controls of the first settings screen (docs/design,
// section 4.8 of the design spec). Each row is [key in version 0, group, field in version 1, how the
// value changed]. A key that is not in this table is dropped.
type LegacyKey = readonly [
  legacy: string,
  group: string,
  field: string,
  convert?: (value: unknown) => unknown,
]

const LEGACY_V0_KEYS: readonly LegacyKey[] = [
  ['model', 'transcription', 'model'],
  // The LANGUAGE select of the first screen chose the language to transcribe. The language of the
  // interface is new in version 1 (`general.language`) and has no old value.
  ['language', 'transcription', 'language'],
  ['translate', 'transcription', 'translate'],
  ['hotkeyStartStop', 'hotkeys', 'startStop'],
  ['hotkeyPause', 'hotkeys', 'pause'],
  ['hotkeyMarker', 'hotkeys', 'marker'],
  ['outputFolder', 'storage', 'outputDir'],
  ['launchAtLogin', 'general', 'launchAtLogin'],
  ['countdown', 'general', 'countdownSec'],
  // The theme knob said "Auto"; version 1 says `system`, as every other setting that follows the OS.
  ['theme', 'general', 'theme', (value) => (value === 'auto' ? 'system' : value)],
  // The switch was "Hide pop-up in capture"; version 1 stores the opposite, `showPopupInRecording`.
  // A value that is not a boolean is passed on, for the schema to refuse.
  [
    'hidePopupInCapture',
    'capture',
    'showPopupInRecording',
    (value) => (typeof value === 'boolean' ? !value : value),
  ],
]

function migrateV0ToV1(content: RawRecord): RawRecord {
  const groups: Record<string, RawRecord> = {}
  for (const [legacy, group, field, convert] of LEGACY_V0_KEYS) {
    if (!Object.hasOwn(content, legacy)) continue
    const value = content[legacy]
    const fields = groups[group] ?? {}
    fields[field] = convert === undefined ? value : convert(value)
    groups[group] = fields
  }
  return groups
}

/** One step for every version before the current one. */
export const MIGRATIONS: Readonly<Record<number, MigrationStep>> = { 0: migrateV0ToV1 }

// ---------------------------------------------------------------------------------------------
// Migrating
// ---------------------------------------------------------------------------------------------

export type MigrationResult =
  | {
      readonly ok: true
      /** The content at the current version, without `schemaVersion`. A newer file is left as it is. */
      readonly data: RawRecord
      /** The version the file was in. Greater than the current one for a file of a newer KEYREC. */
      readonly from: number
    }
  | {
      readonly ok: false
      /** A constant sentence: what was wrong with the file. It has no value from the file in it. */
      readonly reason: string
      /** What a migration threw, when one did. */
      readonly cause?: unknown
    }

export interface MigrateOptions {
  /** Default: `SETTINGS_SCHEMA_VERSION`. Tests pass a later one together with `steps`. */
  readonly current?: number
  /** Default: `MIGRATIONS`. */
  readonly steps?: Readonly<Record<number, MigrationStep>>
}

/**
 * Brings the content of a settings file up to the current version. Fails, without throwing, when the
 * `schemaVersion` is not a whole number from 0, when a step is missing, or when a step throws: the
 * file is then of no use, and the service starts again from the defaults.
 */
export function migrateSettings(file: RawRecord, options: MigrateOptions = {}): MigrationResult {
  const current = options.current ?? SETTINGS_SCHEMA_VERSION
  const steps = options.steps ?? MIGRATIONS
  const { schemaVersion, ...content } = file
  const from = schemaVersion === undefined ? 0 : schemaVersion
  if (typeof from !== 'number' || !Number.isInteger(from) || from < 0) {
    return { ok: false, reason: 'The schema version of the settings file is not a whole number' }
  }
  let data: RawRecord = content
  for (let version = from; version < current; version += 1) {
    const step = steps[version]
    if (step === undefined) {
      return { ok: false, reason: 'The settings file is of a version that has no migration' }
    }
    try {
      data = step(data)
    } catch (cause) {
      return { ok: false, reason: 'A migration of the settings file failed', cause }
    }
  }
  return { ok: true, data, from }
}

// ---------------------------------------------------------------------------------------------
// Repairing
// ---------------------------------------------------------------------------------------------

export interface Repair {
  /** The settings that come out: every value that passed is kept, every other one is its default. */
  readonly settings: Settings
  /** The `group.field` paths that were reset, or dropped when the schema does not know them. Sorted. */
  readonly repaired: readonly string[]
}

const MAX_REPAIR_ROUNDS = 100

/**
 * Removes what a schema issue points at, and returns its path, or `undefined` when there is nothing
 * to remove. A value that is there goes. A field that is missing although it is required (a position
 * without `y`) takes the object that holds it with it, since that object is what is wrong. A path
 * under something that an earlier issue of the same round removed is gone already and is skipped.
 */
function removeTarget(root: unknown, path: readonly PropertyKey[]): string[] | undefined {
  const names = path.map(String)
  const last = names.length - 1
  let above: RawRecord | undefined // holds `holder`, under the key `previous`
  let holder: RawRecord | undefined // should hold names[index]
  let previous: string | undefined
  let value: unknown = root
  for (const [index, name] of names.entries()) {
    if (!isRecord(value)) return undefined
    above = holder
    holder = value
    if (!Object.hasOwn(holder, name)) {
      // The last field is missing: its holder is what is wrong. Nothing else can be missing, and the
      // root cannot be removed.
      if (index < last || above === undefined || previous === undefined) return undefined
      Reflect.deleteProperty(above, previous)
      return names.slice(0, last)
    }
    value = holder[name]
    previous = name
  }
  if (holder === undefined || previous === undefined) return undefined
  Reflect.deleteProperty(holder, previous)
  return names
}

/**
 * Parses `content` with the settings schema; for every value the schema refuses, or key it does not
 * know, removes it and tries again, so that the schema's defaults take its place. Returns the settings
 * and what was reset, or `undefined` when nothing can be removed to make it pass (an issue about the
 * whole object). Does not change `content`.
 */
export function repairSettings(content: RawRecord): Repair | undefined {
  const working: RawRecord = structuredClone(content)
  const repaired = new Set<string>()
  for (let round = 0; round < MAX_REPAIR_ROUNDS; round += 1) {
    const result = settingsSchema.safeParse(working)
    if (result.success) return { settings: result.data, repaired: [...repaired].sort() }
    let removed = false
    for (const issue of result.error.issues) {
      const targets =
        issue.code === 'unrecognized_keys'
          ? issue.keys.map((key) => [...issue.path, key])
          : [issue.path]
      for (const target of targets) {
        const gone = removeTarget(working, target)
        if (gone !== undefined) {
          repaired.add(gone.join('.'))
          removed = true
        }
      }
    }
    if (!removed) return undefined
  }
  return undefined
}
