import { glob } from 'node:fs/promises'
import { join } from 'node:path'
import type {} from '../../src/renderer/types/keyrec'
import { expect, test } from './fixtures/app'

// UI-06/UI-07 flow (SM-05..16 with synthetic sources): idle → Sources → back → REC → countdown →
// recording → pause → resume → stop → done, driven through the views, in both themes. Set
// KEYREC_UI_SHOTS to a folder to keep a screenshot of every view.

const SHOTS = process.env['KEYREC_UI_SHOTS']

test.use({
  testConfig: {
    sources: { screens: 1, windows: 0 },
    permissions: { platform: 'win32', screen: 'granted', mic: 'granted' },
    capabilities: { platform: 'win32' },
    binaries: { ffmpeg: 'ok', ffprobe: 'ok' },
  },
})

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme })

    test('records through the views from idle to done', async ({
      app,
      popup,
      workDir,
      machine,
    }) => {
      await app.evaluate(({ app }, dir) => {
        app.setPath('videos', dir)
      }, workDir)
      const shot = async (name: string): Promise<void> => {
        if (SHOTS === undefined) return
        await popup.waitForTimeout(450)
        await popup.screenshot({ path: join(SHOTS, `${name}-${colorScheme}.png`) })
      }
      // No whisper model in the test profile: this flow ends at Done without a transcript.
      await popup.evaluate(() => window.keyrec.settings.set({ transcription: { enabled: false } }))
      await machine.waitFor('idle')
      await expect(popup.getByRole('button', { name: 'Start recording' })).toBeVisible()
      await shot('idle')

      await popup.getByRole('button', { name: /^Sources:/ }).click()
      await machine.waitFor('sourceSelect')
      await expect(popup.getByRole('heading', { name: 'Sources' })).toBeVisible()
      await shot('sources')
      await popup.getByRole('button', { name: 'Done', exact: true }).click()
      await machine.waitFor('idle')

      await popup.getByRole('button', { name: 'Start recording' }).click()
      await machine.waitFor('countdown')
      await expect(popup.getByRole('timer')).toHaveAttribute('aria-label', /Recording starts in \d/)
      await shot('countdown')

      await machine.waitFor('recording')
      await expect(popup.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
      await shot('recording')
      await popup.getByRole('button', { name: 'Pause', exact: true }).click()
      await machine.waitFor('paused')
      await shot('paused')
      await popup.getByRole('button', { name: 'Resume', exact: true }).click()
      await machine.waitFor('recording')
      await popup.getByRole('button', { name: 'Stop', exact: true }).click()
      await machine.waitFor('done', { timeout: 30_000 })
      await expect(popup.getByRole('button', { name: 'New rec', exact: true })).toBeVisible()
      await shot('done')

      const manifests: string[] = []
      for await (const file of glob('**/manifest.json', { cwd: join(workDir, 'KEYREC') }))
        manifests.push(file)
      expect(manifests).toHaveLength(1)

      await popup.getByRole('button', { name: 'New rec', exact: true }).click()
      await machine.waitFor('idle')
    })
  })
}
