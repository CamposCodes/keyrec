import type { ElectronApplication, Page } from '@playwright/test'
import type {} from '../../../src/renderer/types/keyrec'
import { expect, test } from '../fixtures/axe'
import { installModel, windowsConfig } from '../transcription/helpers'

// UI-11: the region overlay under axe, the pill menu open, and reduced motion
// (DESIGN_SPEC 6): with prefers-reduced-motion nothing loops, and what runs is a 120ms cross-fade
// at most.

const REGION_HANDLE = '__keyrecTestRegion'

function overlayPages(app: ElectronApplication): Page[] {
  return app.windows().filter((page) => page.url().endsWith('/overlay.html'))
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ colorScheme: theme, testConfig: windowsConfig('ok') })

    test('the region overlay meets the threshold', async ({ app, machine, checkAccessibility }) => {
      await machine.waitFor('idle')
      await app.evaluate((_e, h) => {
        ;(Reflect.get(globalThis, h) as { begin(): void }).begin()
      }, REGION_HANDLE)
      await expect.poll(() => overlayPages(app).length).toBeGreaterThan(0)
      for (const page of overlayPages(app)) {
        await page.locator('.kr-region').waitFor({ state: 'attached' })
        await checkAccessibility(page)
      }
      await app.evaluate((_e, h) => {
        ;(Reflect.get(globalThis, h) as { cancel(): void }).cancel()
      }, REGION_HANDLE)
    })
  })
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} pill`, () => {
    test.use({ colorScheme: theme, testConfig: windowsConfig('ok') })

    test('the pill menu (⋯) meets the threshold while open', async ({
      app,
      popup,
      machine,
      workDir,
      checkAccessibility,
    }) => {
      await machine.waitFor('idle')
      await app.evaluate(({ app }, dir) => {
        app.setPath('videos', dir)
      }, workDir)
      await popup.evaluate(() =>
        window.keyrec.settings.set({
          general: { countdownSec: 3 },
          transcription: { enabled: false, model: 'tiny-q5_1' },
          // The ⋯ is the compact pill's: the controls are kept open by default (point 18).
          pill: { controls: 'compact' },
        }),
      )
      await popup.getByRole('button', { name: 'Start recording' }).click()
      await machine.waitFor('recording', { timeout: 20_000 })
      await popup.getByRole('button', { name: 'More', exact: true }).click()
      await expect(popup.getByRole('menu')).toBeVisible()
      await checkAccessibility(popup)
      await popup.keyboard.press('Escape')
      await popup.getByRole('button', { name: 'Stop', exact: true }).click()
      await machine.waitFor('done', { timeout: 30_000 })
    })
  })
}

/** Every animation and transition that runs now, with what reduced motion forbids. */
function running(page: Page) {
  return page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === 'running')
      .map((a) => {
        const timing = a.effect?.getComputedTiming()
        const target = (a.effect as KeyframeEffect | null)?.target
        return {
          name: a instanceof CSSAnimation ? a.animationName : 'transition',
          target: target instanceof Element ? target.className : '',
          duration: Number(timing?.duration ?? 0),
          iterations: timing?.iterations ?? 1,
        }
      })
      .filter((a) => a.iterations === Infinity || a.duration > 120),
  )
}

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce', testConfig: windowsConfig('ok') })

  test('no loop and nothing longer than the 120ms cross-fade in any state', async ({
    app,
    popup,
    machine,
    userDataDir,
    workDir,
  }) => {
    test.setTimeout(120_000)
    await installModel(userDataDir)
    await app.evaluate(({ app }, dir) => {
      app.setPath('videos', dir)
    }, workDir)
    await machine.waitFor('idle')
    await popup.evaluate(() => window.keyrec.settings.set({ general: { countdownSec: 3 } }))
    expect(await running(popup), 'idle').toEqual([])
    await popup.getByRole('button', { name: 'Start recording' }).click()
    await machine.waitFor('countdown')
    expect(await running(popup), 'countdown').toEqual([])
    await machine.waitFor('recording', { timeout: 20_000 })
    expect(await running(popup), 'recording').toEqual([])
    await popup.evaluate(() => window.keyrec.recording.command('togglePause'))
    await machine.waitFor('paused')
    expect(await running(popup), 'paused').toEqual([])
    await popup.evaluate(() => window.keyrec.recording.command('toggleRecording'))
    await machine.waitFor('done', { timeout: 30_000 })
    // The machine says done while the Transcribing view, with its reduced-motion progress fade, is
    // still cross-fading out (120ms): wait for it to leave instead of reading that one frame.
    await expect.poll(() => running(popup), { message: 'done' }).toEqual([])
  })
})
