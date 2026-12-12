import { afterEach, expect, it } from 'vitest'
import { hasInstalledModel, needsFirstModel, setFirstModelOverride } from './firstRun'

// The first-run model screen (DESIGN_SPEC 4.9, Jornada 04): Windows and Linux, while no model is in.

const models = (...statuses: string[]) => ({
  list: () => Promise.resolve(statuses.map((status) => ({ status }))),
})
const unreadable = { list: () => Promise.reject(new Error('EACCES')) }

afterEach(() => {
  setFirstModelOverride(undefined)
})

it('asks on Windows and Linux while no model is installed, never on macOS', async () => {
  expect(await needsFirstModel('win32', models('not-downloaded', 'resumable', 'failed'))).toBe(true)
  expect(await needsFirstModel('linux', models())).toBe(true)
  expect(await needsFirstModel('win32', models('not-downloaded', 'installed'))).toBe(false)
  expect(await needsFirstModel('darwin', models('not-downloaded'))).toBe(false)
})

it('does not hold the launch when the models cannot be read or there is no downloader', async () => {
  expect(await needsFirstModel('win32', unreadable)).toBe(false)
  expect(await needsFirstModel('win32', undefined)).toBe(false)
  expect(await hasInstalledModel(unreadable)).toBe(false)
  expect(await hasInstalledModel(models('installed'))).toBe(true)
})

it('follows a test override off macOS', async () => {
  setFirstModelOverride(true)
  expect(await needsFirstModel('win32', models('installed'))).toBe(true)
  expect(await needsFirstModel('darwin', models())).toBe(false)
  setFirstModelOverride(false)
  expect(await needsFirstModel('linux', models())).toBe(false)
})
