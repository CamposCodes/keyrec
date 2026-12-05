import type { Page } from '@playwright/test'
import type { MenuItemSnapshot } from '../../../src/main/testing/seams/tray'
import type {} from '../../../src/renderer/types/keyrec'
import { expect, test, type Seams } from '../fixtures/app'
import { recordClip, windowsConfig } from '../transcription/helpers'

// TEST-11: the tray, TR-01 to TR-05 of docs/plan/05 section 4.4, through the `tray` seam (a test
// cannot look into the system tray). The menu ids are those of UI-08.

test.use({ testConfig: windowsConfig('ok') })

async function tray(seams: Seams) {
  const [first] = await seams.tray.snapshot()
  return first
}

function item(menu: readonly MenuItemSnapshot[] | null | undefined, id: string) {
  return menu?.find((entry) => entry.id === id)
}

async function startRecording(popup: Page): Promise<void> {
  await popup.evaluate(() => window.keyrec.settings.set({ general: { countdownSec: 3 } }))
  await popup.getByRole('button', { name: 'Start recording' }).click()
}

test('TR-01: the tray icon changes with the state of the machine', async ({
  app,
  popup,
  machine,
  workDir,
  seams,
}) => {
  await machine.waitFor('idle')
  const idle = (await tray(seams))?.image?.hash
  expect(idle).toBeTruthy()
  // Same setup as recordClip, so the outcome does not depend on the default model or Videos folder.
  await app.evaluate(({ app }, dir) => {
    app.setPath('videos', dir)
  }, workDir)
  await popup.evaluate(() =>
    window.keyrec.settings.set({ transcription: { enabled: false, model: 'tiny-q5_1' } }),
  )
  await startRecording(popup)
  await machine.waitFor('recording', { timeout: 20_000 })
  await expect.poll(async () => (await tray(seams))?.image?.hash).not.toBe(idle)
  await popup.getByRole('button', { name: 'Stop', exact: true }).click()
  await machine.waitFor('done', { timeout: 30_000 })
})

test('TR-02: the menu items are enabled per state', async ({ popup, machine, seams }) => {
  await machine.waitFor('idle')
  expect(item((await tray(seams))?.menu, 'start-stop')?.enabled).toBe(true)
  expect(item((await tray(seams))?.menu, 'pause')?.enabled).toBe(false)
  await startRecording(popup)
  await machine.waitFor('recording', { timeout: 20_000 })
  await expect.poll(async () => item((await tray(seams))?.menu, 'pause')?.enabled).toBe(true)
  await popup.getByRole('button', { name: 'Stop', exact: true }).click()
  await machine.waitFor('done', { timeout: 30_000 })
})

test('TR-03: a click in the menu sends its event to the machine', async ({ machine, seams }) => {
  await machine.waitFor('idle')
  await seams.tray.click('settings')
  await machine.waitFor('settings')
})

test('TR-04: the recent submenu lists the recordings of the library', async ({
  app,
  popup,
  machine,
  workDir,
  seams,
}) => {
  await recordClip(app, popup, machine, workDir, { enabled: false })
  await machine.waitFor('done', { timeout: 30_000 })
  await expect
    .poll(async () => item((await tray(seams))?.menu, 'recent')?.submenu?.length ?? 0)
    .toBeGreaterThan(0)
  expect(item((await tray(seams))?.menu, 'recent')?.submenu?.length).toBeLessThanOrEqual(5)
})

test('TR-05: the menu is rebuilt when the language changes', async ({ popup, machine, seams }) => {
  await machine.waitFor('idle')
  await popup.evaluate(() => window.keyrec.settings.set({ general: { language: 'pt-BR' } }))
  await expect.poll(async () => (await tray(seams))?.menu?.[0]?.label).toBe('Iniciar gravação')
  await popup.evaluate(() => window.keyrec.settings.set({ general: { language: 'en' } }))
  await expect.poll(async () => (await tray(seams))?.menu?.[0]?.label).toBe('Start recording')
})
