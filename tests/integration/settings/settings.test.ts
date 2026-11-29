import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

// electron-store imports `electron`, and the npm package of Electron downloads the Electron binary
// when it is missing. A mock of `electron` does not reach an import made inside node_modules (Vitest
// loads those natively), but the package's own override does: with ELECTRON_OVERRIDE_DIST_PATH set it
// returns a path and downloads nothing. `vi.hoisted` runs before the imports below.
vi.hoisted(() => {
  process.env.ELECTRON_OVERRIDE_DIST_PATH ??= process.cwd()
})

import { readFixture } from '../../../scripts/test-fixtures/gen-media.mjs'
import { createMemoryLogger } from '../../../src/main/log'
import { createSettingsService, type SettingsService } from '../../../src/main/services/settings'
import { createElectronSettingsStore } from '../../../src/main/services/settings-store'
import { DEFAULT_SETTINGS, type ReadonlySettings } from '../../../src/shared/settingsSchema'
import { makeTmpDir } from '../helpers/tmpdir'

// STO-01 against a real file: the service over electron-store in a temporary folder, started on each
// fixture of tests/fixtures/settings the way the app starts on a file in userData. "Relaunch" here is
// a second service over a second store on the same folder, which is what a second start of the app
// does (the E2E scenario ST-01 of docs/plan/05 does it with the whole app; TEST-11 owns that spec).

const STAMP = '2026-11-28T12-00-00-000Z'
const NOW = (): Date => new Date('2026-11-28T12:00:00.000Z')

function fixture(name: string): Buffer {
  return readFixture(`settings/${name}.json`)
}

/** Starts the settings of the app on `directory`, as `app.getPath('userData')`. */
function startApp(directory: string): {
  service: SettingsService
  log: ReturnType<typeof createMemoryLogger>
} {
  const log = createMemoryLogger('settings')
  const store = createElectronSettingsStore({ directory })
  return { service: createSettingsService({ store, logger: log.logger, now: NOW }), log }
}

async function fileNames(directory: string): Promise<string[]> {
  return (await readdir(directory)).sort()
}

async function json(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8')) as unknown
}

/** The settings as the file holds them: the version, then the groups. */
function fileOf(settings: ReadonlySettings): unknown {
  return { schemaVersion: 1, ...settings }
}

describe('the store (electron-store)', () => {
  it('reads nothing from a folder with no file, or no folder', async () => {
    const dir = await makeTmpDir()

    expect(createElectronSettingsStore({ directory: dir.path }).read()).toBeUndefined()
    expect(
      createElectronSettingsStore({ directory: dir.join('not', 'there') }).read(),
    ).toBeUndefined()
  })

  it('reads the file as JSON, with a byte order mark or not', async () => {
    const dir = await makeTmpDir()
    const store = createElectronSettingsStore({ directory: dir.path })

    await dir.write('config.json', '{"schemaVersion":1}')
    expect(store.read()).toEqual({ schemaVersion: 1 })

    await dir.write('config.json', '\uFEFF{"schemaVersion":1,"a":[1,2]}')
    expect(store.read()).toEqual({ schemaVersion: 1, a: [1, 2] })
  })

  it('reads a JSON root that is not an object as what it is, which electron-store would hide', async () => {
    const dir = await makeTmpDir()
    const store = createElectronSettingsStore({ directory: dir.path })

    await dir.write('config.json', '[1,2]')
    expect(store.read()).toEqual([1, 2])
    await dir.write('config.json', '42')
    expect(store.read()).toBe(42)
  })

  it('throws the SyntaxError of a file that is not JSON, and the error of one it cannot read', async () => {
    const dir = await makeTmpDir()
    const store = createElectronSettingsStore({ directory: dir.path })

    await dir.write('config.json', fixture('corrupt'))
    expect(() => store.read()).toThrow(SyntaxError)

    await dir.write('config.json', '')
    expect(() => store.read()).toThrow(SyntaxError)

    // Something that is not a file at all is an error, not "no file".
    const folder = await makeTmpDir()
    await mkdir(folder.join('config.json'))
    let caught: unknown
    try {
      createElectronSettingsStore({ directory: folder.path }).read()
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    expect((caught as NodeJS.ErrnoException).code).not.toBe('ENOENT')
  })

  it('writes the file with the content it is given, in a folder it makes, and leaves nothing else', async () => {
    const dir = await makeTmpDir()
    const folder = dir.join('user', 'data')
    const store = createElectronSettingsStore({ directory: folder })

    store.write({ schemaVersion: 1, general: { theme: 'dark' } })

    expect(await fileNames(folder)).toEqual(['config.json'])
    expect(await json(join(folder, 'config.json'))).toEqual({
      schemaVersion: 1,
      general: { theme: 'dark' },
    })
    expect(store.path).toBe(join(folder, 'config.json'))
  })

  it('writes JSON indented with tabs, the version first, as electron-store does', async () => {
    const dir = await makeTmpDir()
    const store = createElectronSettingsStore({ directory: dir.path })

    store.write({ schemaVersion: 1, general: { theme: 'dark' } })

    expect(await readFile(store.path, 'utf8')).toBe(
      '{\n\t"schemaVersion": 1,\n\t"general": {\n\t\t"theme": "dark"\n\t}\n}',
    )
  })

  it('replaces the whole content on every write, and keeps keys with dots as plain keys', async () => {
    const dir = await makeTmpDir()
    const store = createElectronSettingsStore({ directory: dir.path })

    store.write({ schemaVersion: 1, a: 1, b: 2 })
    store.write({ schemaVersion: 1, window: { positions: { 'display.1': { x: 1, y: 2 } } } })

    expect(await json(store.path)).toEqual({
      schemaVersion: 1,
      window: { positions: { 'display.1': { x: 1, y: 2 } } },
    })
  })

  it('replaces a file that is damaged, which the service has copied by then', async () => {
    const dir = await makeTmpDir()
    const store = createElectronSettingsStore({ directory: dir.path })
    await dir.write('config.json', fixture('corrupt'))

    store.write({ schemaVersion: 1 })

    expect(await json(store.path)).toEqual({ schemaVersion: 1 })
  })

  it('writes frozen content without changing it', async () => {
    const dir = await makeTmpDir()
    const store = createElectronSettingsStore({ directory: dir.path })

    store.write({ schemaVersion: 1, ...DEFAULT_SETTINGS })

    expect(await json(store.path)).toEqual(fileOf(DEFAULT_SETTINGS))
    expect(Object.isFrozen(DEFAULT_SETTINGS.general)).toBe(true)
  })

  it('keeps a copy of the file byte for byte, next to it, and leaves the file alone', async () => {
    const dir = await makeTmpDir()
    const store = createElectronSettingsStore({ directory: dir.path })
    await dir.write('config.json', fixture('corrupt'))

    const copy = store.keepCopy('corrupt', STAMP)

    expect(copy).toBe(dir.join(`config.corrupt-${STAMP}.json`))
    expect(await readFile(copy)).toEqual(fixture('corrupt'))
    expect(await readFile(store.path)).toEqual(fixture('corrupt'))
  })

  it('throws when there is no file to copy', async () => {
    const dir = await makeTmpDir()

    expect(() =>
      createElectronSettingsStore({ directory: dir.path }).keepCopy('corrupt', STAMP),
    ).toThrow('ENOENT')
  })

  it('can name the file, for a second store of the app', async () => {
    const dir = await makeTmpDir()
    const store = createElectronSettingsStore({ directory: dir.path, name: 'other' })

    store.write({ a: 1 })
    store.keepCopy('x', STAMP)

    expect(await fileNames(dir.path)).toEqual(['other.json', `other.x-${STAMP}.json`])
    expect(store.path).toBe(dir.join('other.json'))
  })

  it('refuses a folder that is not an absolute path, which electron-store would take as relative to userData', () => {
    expect(() => createElectronSettingsStore({ directory: 'relative/dir' })).toThrow(TypeError)
    expect(() => createElectronSettingsStore({ directory: '' })).toThrow('absolute')
  })
})

describe('the service on a real folder', () => {
  it('starts with no file at all, writes nothing, and creates the file with the first change', async () => {
    const dir = await makeTmpDir()

    const { service } = startApp(dir.path)

    expect(service.get()).toBe(DEFAULT_SETTINGS)
    expect(service.loadReport).toEqual({ outcome: 'created' })
    expect(await fileNames(dir.path)).toEqual([])

    service.set({ general: { theme: 'dark' } })
    expect(await fileNames(dir.path)).toEqual(['config.json'])
    expect(await json(dir.join('config.json'))).toEqual(fileOf(service.get()))
  })

  it('keeps every change across a relaunch (ST-01): a second start finds what the first one set', async () => {
    const dir = await makeTmpDir()
    const first = startApp(dir.path).service
    first.set({ general: { theme: 'dark', language: 'pt-BR', countdownSec: 10 } })
    first.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })
    first.set({ transcription: { model: 'small', preferCpu: true, language: 'pt' } })
    first.set({ window: { positions: { 'display.1': { x: 120, y: 40 } } } })
    first.set({ storage: { outputDir: '/home/ana/Videos/KEYREC', retentionDays: 30 } })

    const second = startApp(dir.path).service

    expect(second.loadReport).toEqual({ outcome: 'loaded' })
    expect(second.get()).toEqual(first.get())
    expect(second.get()).not.toBe(first.get())
    expect(second.get().general).toEqual({
      language: 'pt-BR',
      theme: 'dark',
      launchAtLogin: false,
      countdownSec: 10,
    })
    expect(second.get().window.positions).toEqual({ 'display.1': { x: 120, y: 40 } })
    expect(await fileNames(dir.path)).toEqual(['config.json'])
  })

  it('loads the full file as it is written and touches nothing (fixture full.json)', async () => {
    const dir = await makeTmpDir()
    await dir.write('config.json', fixture('full'))
    const before = await stat(dir.join('config.json'))

    const { service } = startApp(dir.path)

    const { schemaVersion, ...expected } = JSON.parse(fixture('full').toString('utf8')) as Record<
      string,
      unknown
    >
    expect(schemaVersion).toBe(1)
    expect(service.get()).toEqual(expected)
    expect(service.loadReport).toEqual({ outcome: 'loaded' })
    expect(await fileNames(dir.path)).toEqual(['config.json'])
    expect(await readFile(dir.join('config.json'))).toEqual(fixture('full'))
    expect((await stat(dir.join('config.json'))).mtimeMs).toBe(before.mtimeMs)
  })

  it('migrates the file of version 0, keeps it, and is done with it for good (fixture v0.json)', async () => {
    const dir = await makeTmpDir()
    await dir.write('config.json', fixture('v0'))

    const { service } = startApp(dir.path)

    expect(service.loadReport).toEqual({
      outcome: 'migrated',
      fromVersion: 0,
      backup: dir.join(`config.v0-${STAMP}.json`),
    })
    expect(service.get()).toMatchObject({
      general: { language: 'system', theme: 'system', launchAtLogin: true, countdownSec: 5 },
      capture: { showPopupInRecording: true },
      transcription: { model: 'small', language: 'pt', translate: true },
      hotkeys: { startStop: 'CommandOrControl+Alt+R', showHide: 'CommandOrControl+Shift+K' },
      storage: { outputDir: 'C:\\Users\\ana\\Videos\\KEYREC' },
    })
    // The file is at version 1 now, and the old one is kept as it was.
    expect(await json(dir.join('config.json'))).toEqual(fileOf(service.get()))
    expect(await readFile(dir.join(`config.v0-${STAMP}.json`))).toEqual(fixture('v0'))
    expect(await fileNames(dir.path)).toEqual(['config.json', `config.v0-${STAMP}.json`])

    const again = startApp(dir.path).service
    expect(again.loadReport).toEqual({ outcome: 'loaded' })
    expect(again.get()).toEqual(service.get())
    expect(await fileNames(dir.path)).toEqual(['config.json', `config.v0-${STAMP}.json`])
  })

  it('backs up a corrupt file and starts again from the defaults (fixture corrupt.json, FR-07)', async () => {
    const dir = await makeTmpDir()
    await dir.write('config.json', fixture('corrupt'))

    const { service, log } = startApp(dir.path)

    expect(service.get()).toBe(DEFAULT_SETTINGS)
    expect(service.loadReport).toEqual({
      outcome: 'reset',
      backup: dir.join(`config.corrupt-${STAMP}.json`),
    })
    // The damaged file is kept byte for byte, and the settings file is a good one again.
    expect(await readFile(dir.join(`config.corrupt-${STAMP}.json`))).toEqual(fixture('corrupt'))
    expect(await json(dir.join('config.json'))).toEqual(fileOf(DEFAULT_SETTINGS))
    expect(log.records.filter((record) => record.code === 'STO_E_SETTINGS_CORRUPT')).toHaveLength(1)

    const again = startApp(dir.path).service
    expect(again.loadReport).toEqual({ outcome: 'loaded' })
    expect(await fileNames(dir.path)).toEqual([`config.corrupt-${STAMP}.json`, 'config.json'])
  })

  it('backs up an empty file too, which a crash can leave', async () => {
    const dir = await makeTmpDir()
    await dir.write('config.json', '')

    const { service } = startApp(dir.path)

    expect(service.loadReport.outcome).toBe('reset')
    expect(await readFile(dir.join(`config.corrupt-${STAMP}.json`), 'utf8')).toBe('')
    expect(await json(dir.join('config.json'))).toEqual(fileOf(DEFAULT_SETTINGS))
  })

  it('keeps the valid values of a file with bad ones, and a copy of the file (fixture invalid.json)', async () => {
    const dir = await makeTmpDir()
    await dir.write('config.json', fixture('invalid'))

    const { service } = startApp(dir.path)

    expect(service.loadReport.outcome).toBe('repaired')
    expect(service.get().general).toEqual({
      language: 'system',
      theme: 'dark',
      launchAtLogin: false,
      countdownSec: 3,
    })
    expect(service.get().hotkeys.startStop).toBe('CommandOrControl+Alt+R')
    expect(await readFile(dir.join(`config.invalid-${STAMP}.json`))).toEqual(fixture('invalid'))
    expect(await json(dir.join('config.json'))).toEqual(fileOf(service.get()))
    expect(startApp(dir.path).service.loadReport).toEqual({ outcome: 'loaded' })
  })

  it('keeps what it understands of a file from a newer KEYREC, and a copy of that file (fixture newer.json)', async () => {
    const dir = await makeTmpDir()
    await dir.write('config.json', fixture('newer'))

    const { service } = startApp(dir.path)

    expect(service.loadReport).toMatchObject({ outcome: 'downgraded', fromVersion: 2 })
    expect(service.get().general).toEqual({
      language: 'en',
      theme: 'light',
      launchAtLogin: false,
      countdownSec: 5,
    })
    expect(await readFile(dir.join(`config.v2-${STAMP}.json`))).toEqual(fixture('newer'))
    expect(await json(dir.join('config.json'))).toEqual(fileOf(service.get()))
  })

  it('starts when the folder does not exist, and makes it with the first write', async () => {
    const dir = await makeTmpDir()
    const folder = dir.join('Application Support', 'KEYREC')

    const { service } = startApp(folder)
    service.set({ updates: { channel: 'beta' } })

    expect(await json(join(folder, 'config.json'))).toMatchObject({ updates: { channel: 'beta' } })
  })

  it('does not write for a change that changes nothing, and does not touch the file for a refused one', async () => {
    const dir = await makeTmpDir()
    const { service } = startApp(dir.path)
    service.set({ general: { theme: 'dark' } })
    const written = await readFile(dir.join('config.json'))
    const before = await stat(dir.join('config.json'))

    service.set({ general: { theme: 'dark' } })
    expect(() => service.set({ general: { theme: 'neon' } } as never)).toThrow(
      'The settings were not changed',
    )

    expect(await readFile(dir.join('config.json'))).toEqual(written)
    expect((await stat(dir.join('config.json'))).mtimeMs).toBe(before.mtimeMs)
  })

  it('leaves a file that someone else wrote alone until a setting changes', async () => {
    const dir = await makeTmpDir()
    await writeFile(dir.join('config.json'), fixture('full'))

    const { service } = startApp(dir.path)

    expect(await readFile(dir.join('config.json'))).toEqual(fixture('full'))
    service.set({ general: { theme: 'light' } })
    expect(await json(dir.join('config.json'))).toMatchObject({
      schemaVersion: 1,
      general: { theme: 'light', language: 'pt-BR' },
    })
  })
})
