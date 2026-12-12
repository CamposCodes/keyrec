import type { ElectronApplication, Page } from '@playwright/test'
import { join } from 'node:path'
import type {} from '../../src/renderer/types/keyrec'
import { expect, test } from '../e2e/fixtures/app'
import { installModel, windowsConfig } from '../e2e/transcription/helpers'

// UI-11: the views of the real app, as pixels. Each view is a toHaveScreenshot baseline (stable run
// to run: animations off, reduced motion, the moving parts masked), and is measured against the
// prototype reference of the same name (tests/visual/reference/win32, TEST-07): the window size
// must be the size of the spec frame, and the share of pixels that differ is attached to the test
// as a note. The pixel share is reported, not asserted: the list of differences is in the UI-11
// report.
//
// v1 ships on Windows only and the baselines are recorded there. The `visual` project of
// playwright.config.ts exists on Linux only, so run this file with a config of your own:
// testDir tests/visual, testMatch app-views.spec.ts, globalSetup tests/e2e/fixtures/global-setup.ts.

test.skip(process.platform !== 'win32', 'baselines recorded on Windows only (v1)')
test.describe.configure({ mode: 'serial' })

const REFERENCE = join(__dirname, 'reference', 'win32')
// The clip length varies by a frame or two run to run: Done's summary caption is masked too.
// The no-space note of the first-run model screen names the drive of the profile (C:, E:...), which
// is the machine's temp folder in a test run: its words are masked, its light is not.
const MASK = [
  '[role="timer"]',
  '[role="meter"]',
  '.kr-done__head .kr-view__caption',
  'time',
  '.kr-first-model__note > span',
]

type Shot = 'idle' | 'sources' | 'settings' | 'countdown' | 'recording' | 'paused' | 'done'

/** Window content size, and the share of pixels that differ from the prototype reference. */
async function compare(app: ElectronApplication, popup: Page, name: string) {
  return app.evaluate(
    async ({ BrowserWindow, nativeImage }, { url, ref }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === url)
      if (!win) throw new Error('pop-up window not found')
      const [width, height] = win.getContentSize()
      const reference = nativeImage.createFromPath(ref)
      const refSize = reference.getSize()
      if (reference.isEmpty() || width !== refSize.width || height !== refSize.height)
        return { width, height, ref: refSize, differ: null }
      // The capture is in device pixels (a scaled display): bring it to the reference's CSS pixels.
      const shot = (await win.webContents.capturePage()).resize(refSize)
      const a = shot.toBitmap()
      const b = reference.toBitmap()
      let off = 0
      for (let i = 0; i < a.length; i += 4) {
        const d =
          Math.abs(a.readUInt8(i) - b.readUInt8(i)) +
          Math.abs(a.readUInt8(i + 1) - b.readUInt8(i + 1)) +
          Math.abs(a.readUInt8(i + 2) - b.readUInt8(i + 2))
        if (d > 48) off += 1
      }
      return { width, height, ref: refSize, differ: off / (a.length / 4) }
    },
    { url: popup.url(), ref: join(REFERENCE, `${name}.png`) },
  )
}

async function check(app: ElectronApplication, popup: Page, shot: string, theme: string) {
  await popup.evaluate(() => document.fonts.ready)
  // The window morphs to the size of the view: wait until it has stopped.
  let last = ''
  await expect
    .poll(
      async () => {
        const now = await popup.evaluate(() => `${innerWidth}x${innerHeight}`)
        const still = now === last
        last = now
        return still
      },
      { intervals: [250] },
    )
    .toBe(true)
  await expect(popup).toHaveScreenshot([process.platform, `${shot}-${theme}.png`], {
    animations: 'disabled',
    caret: 'hide',
    mask: MASK.map((selector) => popup.locator(selector)),
    maxDiffPixelRatio: 0,
  })
  // The first-run model screen, in both states, is measured against the prototype's frame 09b.
  const ref = shot.startsWith('first-model') ? 'firstmodel' : shot
  const result = await compare(app, popup, `${ref}-${theme}`)
  test.info().annotations.push({
    type: `parity ${shot}-${theme}`,
    description: JSON.stringify(result),
  })
  expect
    .soft({ width: result.width, height: result.height }, `${shot} window size (spec frame)`)
    .toEqual(result.ref)
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ colorScheme: theme, testConfig: windowsConfig('ok') })

    test(`every view, ${theme}`, async ({ app, popup, machine, userDataDir, workDir }) => {
      test.setTimeout(180_000)
      await installModel(userDataDir)
      await app.evaluate(({ app }, dir) => {
        app.setPath('videos', dir)
      }, workDir)
      await machine.waitFor('idle')
      await popup.evaluate(() =>
        window.keyrec.settings.set({
          general: { countdownSec: 3 },
          transcription: { enabled: true, model: 'tiny-q5_1' },
        }),
      )
      const at = async (shot: Shot) => {
        await check(app, popup, shot, theme)
      }
      await at('idle')
      await popup.evaluate(() => window.keyrec.recording.command('selectSource'))
      await machine.waitFor('sourceSelect')
      await at('sources')
      await popup.evaluate(() => window.keyrec.recording.command('back'))
      await machine.waitFor('idle')
      await popup.evaluate(() => window.keyrec.recording.command('openSettings'))
      await machine.waitFor('settings')
      await at('settings')
      await popup.evaluate(() => window.keyrec.recording.command('back'))
      await machine.waitFor('idle')
      await popup.getByRole('button', { name: 'Start recording' }).click()
      await machine.waitFor('countdown')
      await at('countdown')
      await machine.waitFor('recording', { timeout: 20_000 })
      await at('recording')
      await popup.evaluate(() => window.keyrec.recording.command('togglePause'))
      await machine.waitFor('paused')
      await at('paused')
      await popup.evaluate(() => window.keyrec.recording.command('toggleRecording'))
      await machine.waitFor('done', { timeout: 30_000 })
      await at('done')
    })
  })

  test.describe(`${theme}, permissions`, () => {
    test.use({
      colorScheme: theme,
      testConfig: {
        ...windowsConfig('ok'),
        permissions: { platform: 'darwin', screen: 'granted', mic: 'denied' },
      },
    })

    test(`permissions, ${theme}`, async ({ app, popup, machine }) => {
      await machine.waitFor('permissions')
      await check(app, popup, 'permissions', theme)
    })
  })
}

// The first-run model screen of Windows and Linux (DESIGN_SPEC 4.9, Jornada 04): choose, and no space.
for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme}, first model`, () => {
    test.use({
      colorScheme: theme,
      testConfig: { ...windowsConfig('ok'), firstRun: { model: 'ask' } },
    })

    test(`first model, ${theme}`, async ({ app, popup, machine }) => {
      await machine.waitFor('firstModel')
      await expect(popup.getByText(/^Downloads \d+ MB once\.$/u)).toBeVisible()
      await check(app, popup, 'first-model', theme)
    })
  })

  test.describe(`${theme}, first model, small disk`, () => {
    test.use({
      colorScheme: theme,
      testConfig: {
        ...windowsConfig('ok'),
        firstRun: { model: 'ask' },
        faults: ['statfs:free=90MB'],
      },
    })

    test(`first model without room, ${theme}`, async ({ app, popup, machine }) => {
      await machine.waitFor('firstModel')
      await expect(popup.getByRole('alert')).toBeVisible()
      await check(app, popup, 'first-model-nospace', theme)
    })
  })
}
