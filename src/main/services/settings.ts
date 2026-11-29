import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import { KeyrecError } from '../../shared/errors'
import {
  DEFAULT_SETTINGS,
  deepFreeze,
  mergeSettingsPatch,
  SETTINGS_GROUPS,
  SETTINGS_SCHEMA_VERSION,
  settingsPatchSchema,
  settingsSchema,
  type ReadonlySettings,
  type Settings,
  type SettingsPatch,
} from '../../shared/settingsSchema'
import { createLogger, type Logger } from '../log'
import { isRecord, migrateSettings, repairSettings, type RawRecord } from './settings-load'

// SettingsService (STO-01): keeps the settings of KEYREC, in memory and in `<userData>/config.json`.
// What the settings are (the groups, the fields, the defaults, the limits) is src/shared/settingsSchema.ts.
// How a page reaches them is the `settings` IPC domain (src/shared/ipc/settings.ts, handled in
// src/main/ipc/handlers/settings.ts). The module that starts the service and applies the theme and the
// language is src/main/modules/settings.ts.
//
// Main-process code reads and changes settings through the service:
//
//   import { getSettingsService } from '../services/settings'
//
//   const { general } = getSettingsService().get()          // read-only, frozen, never undefined
//   getSettingsService().set({ window: { positions } })     // a patch: groups, then fields
//   const stop = getSettingsService().onDidChange((next, previous) => {
//     if (next.hotkeys !== previous.hotkeys) registerHotkeys(next.hotkeys)
//   })
//
// Things to know:
//
// - `get()` hands out one frozen object. A change makes a new one, and a group that did not change
//   keeps its identity (`next.hotkeys === previous.hotkeys`), so a listener can tell what changed with
//   `!==`. Never keep a settings object past the moment you read it if you need the current value.
// - `set(patch)` validates the patch, merges it (a field is replaced as a whole), validates the result
//   (two hotkeys cannot be the same), writes the file, and only then changes the state and tells the
//   listeners. A refused patch throws a `KeyrecError` with STO_E_SETTINGS_INVALID and changes nothing.
//   A write that fails (a full disk) throws what the disk threw and changes nothing. A patch that
//   changes nothing writes nothing and tells nobody.
// - Every `set` writes the whole file, synchronously. Settle first what changes often: save a window
//   position when the move ends, not on every `move` event.
// - Listeners run synchronously, in the order they subscribed, after the state has changed. One that
//   throws is logged and does not stop the others. One that calls `set` (a hotkey that turns out to
//   be taken, put back) changes the state at once, and its own change reaches the listeners after the
//   one being delivered, so every listener sees the changes in the order they happened.
//
// ## Loading
//
// The service never fails to start because of the file. What it does with each kind of file:
//
//   no file            `created`    the defaults; the file is written by the first `set`
//   valid, current     `loaded`     as it is; nothing is written
//   an older version   `migrated`   migrated (./settings-load.ts), written, a copy of the old file kept
//   a newer version    `downgraded` what this version understands is kept, the rest dropped; written,
//                                   and a copy of the newer file kept
//   some bad values    `repaired`   the values that pass are kept, the others reset to their defaults
//                                   (and unknown keys dropped); written, and a copy kept
//   unreadable         `reset`      not JSON, not an object, or a migration failed: the defaults,
//                                   written, and a copy of the file kept
//
// A copy goes next to the file as `config.corrupt-<time>.json` (unreadable), `config.invalid-<time>.json`
// (repaired) or `config.v<N>-<time>.json` (a file of version N that was migrated or came from a newer
// KEYREC). The time is ISO 8601 with `:` and `.` replaced by `-`, so it sorts and is a legal file name
// everywhere. At most one copy is made per start, and none is ever deleted. `loadReport` says what happened.
//
// Nothing in the settings is a secret, so the file is plain JSON.

// ---------------------------------------------------------------------------------------------
// The store: where the file is
// ---------------------------------------------------------------------------------------------

/**
 * The file behind the service. The real one (./settings-store.ts) uses electron-store; a test passes
 * the memory store of ./settings.testkit.ts.
 */
export interface SettingsStore {
  /** The file, for the log. */
  readonly path: string
  /**
   * What the file holds, as `JSON.parse` made it, or `undefined` when there is no file. Throws when
   * the file cannot be read or is not JSON.
   */
  read(): unknown
  /** Replaces the whole content, whatever the file held (also a file that cannot be read), atomically. */
  write(content: RawRecord): void
  /** Keeps a copy of the file next to it, named after `label` and `stamp`, and returns its path. */
  keepCopy(label: string, stamp: string): string
}

// ---------------------------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------------------------

export type SettingsLoadOutcome =
  'created' | 'loaded' | 'migrated' | 'downgraded' | 'repaired' | 'reset'

/** What happened when the service read the file. */
export interface SettingsLoadReport {
  readonly outcome: SettingsLoadOutcome
  /** The version of the file, for `migrated` and `downgraded`. */
  readonly fromVersion?: number
  /** The `group.field` paths that were reset or dropped. Only when there were some. */
  readonly repaired?: readonly string[]
  /** The copy of the file that was kept. Only when one was. */
  readonly backup?: string
}

export type SettingsListener = (next: ReadonlySettings, previous: ReadonlySettings) => void

export interface SettingsService {
  /** The settings file. */
  readonly path: string
  readonly loadReport: SettingsLoadReport
  /** The settings now: frozen, complete, and the same object until a change. */
  get(): ReadonlySettings
  /**
   * Changes settings. Throws `KeyrecError` STO_E_SETTINGS_INVALID when the patch is not valid or
   * would leave the settings invalid; throws what the disk threw when the file cannot be written. In
   * both cases nothing has changed. Returns the settings after the change.
   */
  set(patch: SettingsPatch): ReadonlySettings
  /** Calls `listener` after every change, and returns the function that stops it. */
  onDidChange(listener: SettingsListener): () => void
}

export interface SettingsServiceOptions {
  readonly store: SettingsStore
  /** Default: `createLogger('settings')`. */
  readonly logger?: Logger
  /** The clock, for the name of a copy of the file. Default: the real one. */
  readonly now?: () => Date
}

/** `2026-11-28T14:05:09.123Z` as `2026-11-28T14-05-09-123Z`: sorts by time and is legal in a file name. */
function stampOf(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-')
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/** The first issues of a failed parse as one line, by path and with zod's message (never a value). */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map(
      (issue) => `${issue.path.map(String).join('.') || '(settings)'}: ${clip(issue.message, 120)}`,
    )
    .join('; ')
}

function invalid(error: z.ZodError): KeyrecError {
  return new KeyrecError(
    'STO_E_SETTINGS_INVALID',
    `The settings were not changed. ${describeIssues(error)}`,
    {
      details: {
        issues: error.issues.slice(0, 20).map((issue) => ({
          path: issue.path.map(String).join('.'),
          code: issue.code,
        })),
      },
    },
  )
}

/** What goes into the file: the settings and the version of the format. */
function toFile(settings: ReadonlySettings): RawRecord {
  return { schemaVersion: SETTINGS_SCHEMA_VERSION, ...settings }
}

interface Loaded {
  readonly settings: ReadonlySettings
  readonly report: SettingsLoadReport
}

/** Everything `load` needs from the service, so that it stays a function of its own. */
interface LoadContext {
  readonly store: SettingsStore
  readonly log: Logger
  readonly now: () => Date
}

/** Keeps a copy of the file, if it can. A copy that cannot be made is logged and not fatal. */
function keepCopy({ store, log, now }: LoadContext, label: string): string | undefined {
  try {
    return store.keepCopy(label, stampOf(now()))
  } catch (error) {
    log.warn('A copy of the settings file could not be kept', { err: error, label })
    return undefined
  }
}

/** Writes the settings at start-up. A failure is logged: the service still works from memory. */
function persist({ store, log }: LoadContext, settings: ReadonlySettings): void {
  try {
    store.write(toFile(settings))
  } catch (error) {
    log.error('The settings file could not be written', { err: error })
  }
}

function reset(context: LoadContext, reason: string, cause?: unknown): Loaded {
  const backup = keepCopy(context, 'corrupt')
  context.log.warn(
    'The settings file could not be used, so the settings were reset to the defaults',
    {
      code: 'STO_E_SETTINGS_CORRUPT',
      reason,
      backup,
      file: context.store.path,
      ...(cause === undefined ? {} : { err: cause }),
    },
  )
  persist(context, DEFAULT_SETTINGS)
  return {
    settings: DEFAULT_SETTINGS,
    report: backup === undefined ? { outcome: 'reset' } : { outcome: 'reset', backup },
  }
}

function load(context: LoadContext): Loaded {
  const { store, log } = context
  let raw: unknown
  try {
    raw = store.read()
  } catch (error) {
    return reset(context, 'The file could not be read or is not JSON', error)
  }
  if (raw === undefined) {
    log.debug('There is no settings file yet, so the settings are the defaults', {
      file: store.path,
    })
    return { settings: DEFAULT_SETTINGS, report: { outcome: 'created' } }
  }
  if (!isRecord(raw)) return reset(context, 'The file does not hold an object')

  const migrated = migrateSettings(raw)
  if (!migrated.ok) return reset(context, migrated.reason, migrated.cause)

  // Parse as it is; only when that fails, keep what passes.
  let settings: Settings
  let repaired: readonly string[] = []
  const parsed = settingsSchema.safeParse(migrated.data)
  if (parsed.success) {
    settings = parsed.data
  } else {
    const repair = repairSettings(migrated.data)
    if (repair === undefined)
      return reset(context, 'The settings in the file could not be repaired')
    settings = repair.settings
    repaired = repair.repaired
  }

  const from = migrated.from
  if (from === SETTINGS_SCHEMA_VERSION && repaired.length === 0) {
    log.debug('The settings were loaded', { file: store.path })
    return { settings: deepFreeze(settings), report: { outcome: 'loaded' } }
  }

  const outcome: SettingsLoadOutcome =
    from < SETTINGS_SCHEMA_VERSION
      ? 'migrated'
      : from > SETTINGS_SCHEMA_VERSION
        ? 'downgraded'
        : 'repaired'
  const backup = keepCopy(context, from === SETTINGS_SCHEMA_VERSION ? 'invalid' : `v${from}`)
  if (outcome === 'migrated') {
    log.info('The settings file was migrated to the current version', {
      from,
      to: SETTINGS_SCHEMA_VERSION,
      backup,
    })
  } else if (outcome === 'downgraded') {
    log.warn(
      'The settings file is from a newer KEYREC, so only the settings this version knows were kept',
      {
        from,
        version: SETTINGS_SCHEMA_VERSION,
        backup,
      },
    )
  }
  if (repaired.length > 0) {
    log.warn('Some settings were not valid and were reset to their defaults', {
      code: 'STO_E_SETTINGS_INVALID',
      keys: repaired,
      backup,
    })
  }
  const frozen = deepFreeze(settings)
  persist(context, frozen)
  return {
    settings: frozen,
    report: {
      outcome,
      ...(outcome === 'repaired' ? {} : { fromVersion: from }),
      ...(repaired.length === 0 ? {} : { repaired }),
      ...(backup === undefined ? {} : { backup }),
    },
  }
}

/**
 * Gives every group that did not change the object it had, so that identity tells what changed.
 * `next` is a fresh parse, in which every group is a new object.
 */
function shareUnchanged(previous: ReadonlySettings, next: Settings): Settings {
  const shared: Record<string, unknown> = {}
  for (const group of SETTINGS_GROUPS) {
    shared[group] = isDeepStrictEqual(previous[group], next[group]) ? previous[group] : next[group]
  }
  return shared as Settings
}

/**
 * Starts the service: reads the file (and migrates, repairs or resets it, see the top of this file),
 * and returns the service. It does not throw because of what the file holds.
 */
export function createSettingsService(options: SettingsServiceOptions): SettingsService {
  const { store } = options
  const log = options.logger ?? createLogger('settings')
  const now = options.now ?? ((): Date => new Date())
  const listeners = new Set<SettingsListener>()

  const { settings: loaded, report } = load({ store, log, now })
  let current: ReadonlySettings = loaded

  // Changes waiting for their turn to be told, oldest first. See "Listeners" at the top.
  const queue: [next: ReadonlySettings, previous: ReadonlySettings][] = []
  let delivering = false

  function deliver(): void {
    if (delivering) return
    delivering = true
    try {
      for (let change = queue.shift(); change !== undefined; change = queue.shift()) {
        for (const listener of [...listeners]) {
          // One that was stopped by an earlier listener of this round does not hear the change.
          if (!listeners.has(listener)) continue
          try {
            listener(change[0], change[1])
          } catch (error) {
            log.error('A settings listener failed', { err: error })
          }
        }
      }
    } finally {
      delivering = false
    }
  }

  return {
    path: store.path,
    loadReport: report,

    get: () => current,

    set(patch) {
      const checked = settingsPatchSchema.safeParse(patch)
      if (!checked.success) throw invalid(checked.error)
      const merged = settingsSchema.safeParse(mergeSettingsPatch(current, checked.data))
      if (!merged.success) throw invalid(merged.error)

      const next = shareUnchanged(current, merged.data)
      if (SETTINGS_GROUPS.every((group) => next[group] === current[group])) return current

      const frozen = deepFreeze(next)
      store.write(toFile(frozen))
      const previous = current
      current = frozen
      queue.push([frozen, previous])
      deliver()
      return frozen
    },

    onDidChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

// ---------------------------------------------------------------------------------------------
// The one service of the app
// ---------------------------------------------------------------------------------------------

let active: SettingsService | undefined

/**
 * Registers the service the rest of main finds with `getSettingsService`. The settings module does
 * this at start-up and with `undefined` on quit. A test that needs settings registers a service over
 * the memory store of ./settings.testkit.ts, and unregisters it afterwards.
 */
export function setSettingsService(service: SettingsService | undefined): void {
  active = service
}

/**
 * The service. It exists from the `ready` phase of the settings module, which runs before every module
 * of the default order, so any `ready`, `start` or handler can use it. It throws before that.
 * Look it up when you need it, not when your file loads.
 */
export function getSettingsService(): SettingsService {
  if (active === undefined) {
    throw new Error(
      'The settings service is not available: it starts in the ready phase of src/main/modules/settings.ts',
    )
  }
  return active
}
