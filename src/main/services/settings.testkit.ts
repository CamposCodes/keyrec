import {
  DEFAULT_SETTINGS,
  mergeSettingsPatch,
  SETTINGS_SCHEMA_VERSION,
  type SettingsPatch,
} from '../../shared/settingsSchema'
import { createMemoryLogger, type MemoryLogger } from '../log'
import { createSettingsService, type SettingsService, type SettingsStore } from './settings'
import type { RawRecord } from './settings-load'

// Support code for tests that need settings (STO-01). Not part of the app: `*.testkit.ts` files are
// left out of the coverage measure and of every bundle, because only tests import them.
//
// A test of code that reads settings does not need a file or Electron:
//
//   const { service } = createMemorySettingsService({ settings: { general: { countdownSec: 0 } } })
//   setSettingsService(service)            // so that getSettingsService() finds it
//   afterEach(() => { setSettingsService(undefined) })
//
// `service` is the real SettingsService over a `MemorySettingsStore`, so validation, events and
// frozen snapshots behave as in the app. The store records what was written and what was copied,
// and can be told to fail, for the tests of the service itself.

/** A copy of the file that the service asked the store to keep. */
export interface MemoryCopy {
  readonly path: string
  readonly label: string
  readonly stamp: string
  /** What the file held when the copy was made. */
  readonly content: unknown
}

export class MemorySettingsStore implements SettingsStore {
  readonly path = 'memory://userData/config.json'

  /** What the file holds. `undefined` is no file. Give it a value before the service starts. */
  content: unknown

  /** Every content the service wrote, oldest first. */
  readonly writes: RawRecord[] = []

  /** Every copy the service kept, oldest first. */
  readonly copies: MemoryCopy[] = []

  /** When set, `read` throws it, as a file that is not JSON or cannot be read does. A write clears it. */
  readError: Error | undefined

  /** When set, `write` throws it, as a full disk does. */
  writeError: Error | undefined

  /** When set, `keepCopy` throws it. */
  copyError: Error | undefined

  constructor(content?: unknown) {
    this.content = content
  }

  /**
   * A store whose file holds `text`, which is what a fixture of tests/fixtures/settings is. Text that
   * is not JSON makes `read` throw the `SyntaxError` that `JSON.parse` gave, as the real store does.
   */
  static fromText(text: string): MemorySettingsStore {
    const store = new MemorySettingsStore()
    try {
      store.content = JSON.parse(text)
    } catch (error) {
      store.readError = error instanceof Error ? error : new Error(String(error))
    }
    return store
  }

  read(): unknown {
    if (this.readError !== undefined) throw this.readError
    return structuredClone(this.content)
  }

  write(content: RawRecord): void {
    if (this.writeError !== undefined) throw this.writeError
    const copy = structuredClone(content)
    this.content = copy
    this.readError = undefined
    this.writes.push(structuredClone(content))
  }

  keepCopy(label: string, stamp: string): string {
    if (this.copyError !== undefined) throw this.copyError
    const path = `memory://userData/config.${label}-${stamp}.json`
    this.copies.push({ path, label, stamp, content: structuredClone(this.content) })
    return path
  }
}

export interface MemorySettingsOptions {
  /** The store to use. Default: a new one, holding a valid file when `settings` is given, else none. */
  readonly store?: MemorySettingsStore
  /** Settings that differ from the defaults. The store then holds a valid file with them. */
  readonly settings?: SettingsPatch
  /** The clock. Default: a fixed one, so that the name of a copy is the same on every run. */
  readonly now?: () => Date
}

export interface MemorySettings {
  readonly service: SettingsService
  readonly store: MemorySettingsStore
  /** What the service logged. */
  readonly log: MemoryLogger
}

/** The time of every copy unless a test says otherwise: `2026-11-28T12-00-00-000Z` as a stamp. */
export const FIXED_NOW = new Date('2026-11-28T12:00:00.000Z')

/** The real service over a store in memory. */
export function createMemorySettingsService(options: MemorySettingsOptions = {}): MemorySettings {
  const store =
    options.store ??
    new MemorySettingsStore(
      options.settings === undefined
        ? undefined
        : {
            schemaVersion: SETTINGS_SCHEMA_VERSION,
            ...mergeSettingsPatch(DEFAULT_SETTINGS, options.settings),
          },
    )
  const log = createMemoryLogger('settings')
  const service = createSettingsService({
    store,
    logger: log.logger,
    now: options.now ?? ((): Date => FIXED_NOW),
  })
  return { service, store, log }
}
