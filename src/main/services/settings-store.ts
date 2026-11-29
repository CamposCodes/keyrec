import { copyFileSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import ElectronStore from 'electron-store'
import type { SettingsStore } from './settings'
import type { RawRecord } from './settings-load'

// The file behind the settings service (STO-01): `<directory>/config.json`, written by electron-store.
// What goes in it, and what to do with a file that is damaged, is the service's business
// (./settings.ts); this is only the disk.
//
// electron-store is the writer: it writes the whole file atomically (to a temporary file, then a
// rename, so a crash cannot leave half a file) and gives it the format the plan names, JSON indented
// with tabs. It is not used to read. Its own read hands back an empty store for a file that is an array
// or a number, and with `clearInvalidConfig` it would throw away a damaged file on the spot, before the
// service could keep a copy. So `read` is a `readFileSync` and a `JSON.parse`, which throw the real
// error, and the store is opened only when the first write comes. It is opened with
// `clearInvalidConfig: true` on purpose: by then the service has kept its copy of a file that was
// damaged, and the file is about to be replaced anyway.
//
// electron-store v12 is ESM-only. Electron's main process loads it from the CommonJS bundle with
// `require()`, which Node 24 and Electron 45 can do for an ES module (verified, docs/plan/deps-audit.md).
// It imports `electron` itself, and only to find `userData` when no `cwd` is given; this file always
// gives one, which is also why a test can run it outside Electron.

export interface ElectronSettingsStoreOptions {
  /** The folder of the file, as an absolute path: `app.getPath('userData')`. */
  readonly directory: string
  /** The file name without its extension. Default: `config`, which electron-store also defaults to. */
  readonly name?: string
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT'
}

export function createElectronSettingsStore(options: ElectronSettingsStoreOptions): SettingsStore {
  const { directory, name = 'config' } = options
  if (!isAbsolute(directory)) {
    // electron-store would read a relative one as relative to userData, which is not what a caller
    // that passes a path means.
    throw new TypeError(`The settings folder must be an absolute path, got "${directory}"`)
  }
  const path = join(directory, `${name}.json`)
  let store: ElectronStore<RawRecord> | undefined

  return {
    path,

    read() {
      let text: string
      try {
        text = readFileSync(path, 'utf8')
      } catch (error) {
        if (isNotFound(error)) return undefined
        throw error
      }
      // JSON.parse refuses a byte order mark, which an editor on Windows may have added.
      return JSON.parse(text.startsWith('﻿') ? text.slice(1) : text) as unknown
    },

    write(content) {
      store ??= new ElectronStore<RawRecord>({
        cwd: directory,
        name,
        clearInvalidConfig: true,
        // Keys such as a display id with a dot in it are plain keys here, and the whole object is
        // written at once.
        accessPropertiesByDotNotation: false,
      })
      store.store = content
    },

    keepCopy(label, stamp) {
      const copy = join(directory, `${name}.${label}-${stamp}.json`)
      copyFileSync(path, copy)
      return copy
    },
  }
}
