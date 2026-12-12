import { expect, test } from '../fixtures/app'
import { fault } from '../fixtures/faults'
import { installModel } from '../transcription/helpers'
import { WIN, popupWindow } from './helpers'

// The first-run model screen of Windows and Linux (DESIGN_SPEC 4.9, Jornada 04, built 2026-12-11).
// The `firstRun` seam skips it in every other suite; here it is asked for (`model: 'ask'`) or
// switched off (`false`), which reads the models folder as a release does.

test.describe('first-run model, asked for', () => {
  test.use({ testConfig: { ...WIN, firstRun: { model: 'ask' } } })

  test('FM-01 boot opens the model screen at 360×368, on base, and leaves for Idle with the welcome', async ({
    app,
    popup,
    machine,
    userDataDir,
  }, testInfo) => {
    await machine.waitFor('firstModel')
    await expect
      .poll(async () => (await popupWindow(app, popup)).bounds)
      .toMatchObject({ width: 360, height: 368 })
    await expect(popup.getByRole('heading', { name: 'Pick a transcription model' })).toBeVisible()
    await testInfo.attach('first-model', {
      body: await popup.screenshot(),
      contentType: 'image/png',
    })
    const knob = popup.getByRole('slider', { name: 'Transcription model' })
    await expect(knob).toHaveAttribute('aria-valuetext', 'base')
    await expect(popup.getByText('Recommended')).toBeVisible()
    await expect(popup.getByText(/^Downloads \d+ MB once\.$/u)).toBeVisible()
    await expect(popup.getByRole('button', { name: 'Continue' })).toBeEnabled()

    // The knob turns to tiny, and the panel follows.
    await knob.focus()
    await popup.keyboard.press('Home')
    await expect(knob).toHaveAttribute('aria-valuetext', 'tiny')
    await expect(popup.getByText('Fastest. Good for clear speech.')).toBeVisible()

    // CONTINUE with no model installed stays; with one it goes to Idle, which welcomes.
    await popup.evaluate(() => window.keyrec.recording.command('continue'))
    await expect.poll(() => machine.state()).toBe('firstModel')
    await installModel(userDataDir)
    await popup.evaluate(() => window.keyrec.recording.command('continue'))
    await machine.waitFor('idle')
    await expect(popup.getByText("You're all set")).toBeVisible()
  })
})

test.describe('first-run model, small disk', () => {
  test.use({ testConfig: { ...WIN, firstRun: { model: 'ask' }, faults: [fault.lowDisk('50MB')] } })

  test('FM-02 a disk without room warns in the panel and CONTINUE waits', async ({
    popup,
    machine,
  }, testInfo) => {
    await machine.waitFor('firstModel')
    await expect(popup.getByRole('alert')).toContainText(/^Needs \d+ MB\. Only \d+ MB free/u)
    await testInfo.attach('no-space', { body: await popup.screenshot(), contentType: 'image/png' })
    await expect(popup.getByText(/^Free some space or turn to tiny \(\d+ MB\)\.$/u)).toBeVisible()
    await expect(popup.getByRole('button', { name: 'Continue' })).toBeDisabled()
  })
})

test.describe('first-run model, as in a release', () => {
  test.use({ testConfig: { ...WIN, firstRun: false } })

  test('FM-03 the screen shows while no model is installed, and never once one is', async ({
    machine,
    userDataDir,
    relaunch,
  }) => {
    await machine.waitFor('firstModel')
    await installModel(userDataDir)
    await relaunch()
    await machine.waitFor('idle')
  })
})
