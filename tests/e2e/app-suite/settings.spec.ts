import { copyFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type {} from '../../../src/renderer/types/keyrec'
import { expect, test } from '../fixtures/app'
import { windowsConfig } from '../transcription/helpers'

// TEST-11: settings persistence, ST-01 to ST-05 of docs/plan/05 section 4.4. The settings file is
// `<userData>/config.json` (src/main/services/settings.ts).

const FIXTURES = join(__dirname, '..', '..', 'fixtures', 'settings')

test.use({ testConfig: windowsConfig('ok') })

test('ST-01: every group of settings survives a relaunch', async ({ popup, machine, relaunch }) => {
  await machine.waitFor('idle')
  await popup.evaluate(() =>
    window.keyrec.settings.set({
      general: { countdownSec: 10, theme: 'dark', language: 'pt-BR' },
      capture: { showPopupInRecording: true },
      transcription: {
        enabled: false,
        model: 'small',
        language: 'pt',
        translate: true,
        preferCpu: true,
      },
      hotkeys: { marker: 'CommandOrControl+Alt+M' },
      updates: { autoDownload: false },
    }),
  )
  const before = await popup.evaluate(() => window.keyrec.settings.get())
  const second = await relaunch()
  const after = await second.popup.evaluate(() => window.keyrec.settings.get())
  expect(after).toEqual(before)
})

test('ST-02: an invalid value is refused by the IPC and nothing changes', async ({
  popup,
  machine,
}) => {
  await machine.waitFor('idle')
  const before = await popup.evaluate(() => window.keyrec.settings.get())
  const error = await popup.evaluate(() =>
    window.keyrec.settings
      .set({ general: { countdownSec: 7 } } as never)
      .then(() => '')
      .catch((err: unknown) => String(err)),
  )
  expect(error).not.toBe('')
  expect(await popup.evaluate(() => window.keyrec.settings.get())).toEqual(before)
})

test('ST-03: a v0 settings file is migrated to v1 on start', async ({
  app,
  machine,
  relaunch,
  userDataDir,
}) => {
  await machine.waitFor('idle')
  await app.close()
  await copyFile(join(FIXTURES, 'v0.json'), join(userDataDir, 'config.json'))
  const { popup } = await relaunch()
  const settings = await popup.evaluate(() => window.keyrec.settings.get())
  expect(settings.transcription).toMatchObject({ model: 'small', language: 'pt', translate: true })
  expect(settings.hotkeys.startStop).toBe('CommandOrControl+Alt+R')
  expect(settings.general.countdownSec).toBe(5)
})

test('FR-07: a corrupt settings file is kept as a backup and the defaults load', async ({
  app,
  machine,
  relaunch,
  userDataDir,
}) => {
  await machine.waitFor('idle')
  await app.close()
  await copyFile(join(FIXTURES, 'corrupt.json'), join(userDataDir, 'config.json'))
  const { popup } = await relaunch()
  const settings = await popup.evaluate(() => window.keyrec.settings.get())
  expect(settings.general.countdownSec).toBe(3)
  const files = await readdir(userDataDir)
  expect(files.some((name) => name.startsWith('config.corrupt-'))).toBe(true)
})

test('ST-04: choosing another output folder changes where recordings go', async ({
  popup,
  machine,
}) => {
  await machine.waitFor('idle')
  const before = await popup.evaluate(() => window.keyrec.paths.outputDir())
  // The dialogs seam answers the folder picker with its test folder.
  const result = await popup.evaluate(() => window.keyrec.paths.chooseOutputDir())
  expect(result.changed).toBe(true)
  expect(result.outputDir.path).not.toBe(before.path)
  expect(result.outputDir.isDefault).toBe(false)
  expect((await popup.evaluate(() => window.keyrec.settings.get())).storage.outputDir).toBe(
    result.outputDir.path,
  )
})

test('ST-05: the theme override wins over the system theme', async ({ popup, machine }) => {
  await machine.waitFor('idle')
  const html = popup.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'light')
  await popup.evaluate(() => window.keyrec.settings.set({ general: { theme: 'dark' } }))
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await popup.evaluate(() => window.keyrec.settings.set({ general: { theme: 'system' } }))
  await expect(html).toHaveAttribute('data-theme', 'light')
})
