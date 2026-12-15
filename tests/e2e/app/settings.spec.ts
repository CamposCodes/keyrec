import type {} from '../../../src/renderer/types/keyrec'
import { join } from 'node:path'
import { expect, test } from '../fixtures/app'

/** Where the screenshots go: KEYREC_SHOTS_DIR when set, else the test's output folder. */
const shot = (testInfo: { outputPath(name: string): string }, name: string): string =>
  process.env['KEYREC_SHOTS_DIR']
    ? join(process.env['KEYREC_SHOTS_DIR'], name)
    : testInfo.outputPath(name)

// UI-10 / TEST-11: settings persistence (ST), the Settings view, and the tray (TR) through the
// `tray` seam. Screenshots of the Settings view in both themes go to the test's output folder.

test('ST-01: settings written by the Settings view survive a relaunch', async ({
  popup,
  machine,
  relaunch,
}, testInfo) => {
  await machine.waitFor('idle')
  await popup.evaluate(() => window.keyrec.recording.command('openSettings'))
  await machine.waitFor('settings')
  const view = popup.getByTestId('settings-view')
  await expect(view).toBeVisible()
  // Let the view transition and the window resize finish before the screenshot.
  await popup.waitForFunction(
    () => document.getAnimations().length === 0 && window.innerHeight >= 500,
  )
  await popup.screenshot({ path: shot(testInfo, 'settings-top-light.png') })
  const scroller = view.locator('.kr-settings__scroll')
  await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  await popup.screenshot({ path: shot(testInfo, 'settings-bottom-light.png') })

  // A pin, the inverted pop-up switch and a knob, as a person uses them.
  await view.locator('[data-setting="hidePopup"]').click()
  await view.getByRole('slider', { name: 'Countdown' }).focus()
  await popup.keyboard.press('End')
  await view.getByRole('slider', { name: 'Theme' }).focus()
  await popup.keyboard.press('End')
  await expect
    .poll(() => popup.evaluate(() => window.keyrec.settings.get()))
    .toMatchObject({
      general: { countdownSec: 10, theme: 'dark' },
      capture: { showPopupInRecording: true },
    })
  await popup.screenshot({ path: shot(testInfo, 'settings-top-dark.png') })
  await view.locator('.kr-settings__scroll').evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  await popup.screenshot({ path: shot(testInfo, 'settings-bottom-dark.png') })
  await popup.evaluate(() =>
    window.keyrec.settings.set({ hotkeys: { marker: 'CommandOrControl+Alt+M' } }),
  )

  const second = await relaunch()
  const settings = await second.popup.evaluate(() => window.keyrec.settings.get())
  expect(settings.general).toMatchObject({ countdownSec: 10, theme: 'dark' })
  expect(settings.capture.showPopupInRecording).toBe(true)
  expect(settings.hotkeys.marker).toBe('CommandOrControl+Alt+M')
})

test('ST-02: a clashing hotkey is refused and the old one stays', async ({ popup, machine }) => {
  await machine.waitFor('idle')
  const error = await popup.evaluate(() =>
    window.keyrec.settings
      .set({ hotkeys: { pause: 'CommandOrControl+Shift+R' } })
      .then(() => '')
      .catch((err: unknown) => String(err)),
  )
  expect(error).toContain('STO_E_SETTINGS_INVALID')
  const settings = await popup.evaluate(() => window.keyrec.settings.get())
  expect(settings.hotkeys.pause).toBe('CommandOrControl+Shift+P')
})

test('TR-01..03: the tray shows the idle icon and menu, and rebuilds it in Portuguese', async ({
  popup,
  machine,
  seams,
}) => {
  await machine.waitFor('idle')
  const [tray] = await seams.tray.snapshot()
  expect(tray?.image?.kind).toBe('image')
  expect(tray?.menu?.map((item) => item.id ?? item.type)).toEqual([
    'start-stop',
    'pause',
    'separator',
    'recent',
    'open-last',
    'import-video',
    'settings',
    'reset-position',
    'separator',
    'quit',
  ])
  expect(tray?.menu?.[1]?.enabled).toBe(false)

  await popup.evaluate(() => window.keyrec.settings.set({ general: { language: 'en' } }))
  await expect
    .poll(async () => (await seams.tray.snapshot())[0]?.menu?.[0]?.label)
    .toBe('Start recording')

  await popup.evaluate(() => window.keyrec.settings.set({ general: { language: 'pt-BR' } }))
  await expect
    .poll(async () => (await seams.tray.snapshot())[0]?.menu?.[0]?.label)
    .toBe('Iniciar gravação')

  await seams.tray.click('settings')
  await machine.waitFor('settings')
})
