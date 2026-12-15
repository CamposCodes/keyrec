import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type {} from '../../../src/renderer/types/keyrec'
import type { TestConfig } from '../fixtures/app'
import { expect, test } from '../fixtures/axe'
import { repoRoot } from '../fixtures/build'
import { installModel, windowsConfig } from '../transcription/helpers'

// UI-11 for the import of a video (spec v1.6.14, DESIGN_SPEC 6): axe (serious and critical) on
// Processing while a video is imported and while it is compacted, in both themes and both languages.
// The ffmpeg stub runs slowly, so that each step stays on screen; a probe of 3 h at 4 Mbit/s makes
// the video one that gets a compact copy.

const base = windowsConfig('ok')
const config = {
  ...base,
  binaries: {
    ...(base.binaries as object),
    ffmpeg: {
      mode: 'slow',
      env: {
        STUB_SLOW_MS: '15000',
        STUB_PROBE_DURATION_US: '10800000000',
        STUB_PROBE_BITRATE_KBPS: '4000',
      },
    },
  },
} as TestConfig

for (const [theme, language] of [
  ['light', 'en'],
  ['dark', 'pt-BR'],
] as const) {
  test.describe(`${theme}, ${language}`, () => {
    test.use({ colorScheme: theme, testConfig: config })

    test('importing and compacting a video meet the threshold', async ({
      app,
      popup,
      machine,
      workDir,
      userDataDir,
      seams,
      checkAccessibility,
    }) => {
      test.setTimeout(240_000)
      await installModel(userDataDir)
      const videos = join(workDir, 'videos')
      await mkdir(join(workDir, 'Desktop'), { recursive: true })
      const video = join(workDir, 'Desktop', 'palestra.mp4')
      await copyFile(join(repoRoot, 'tests', 'fixtures', 'media', 'import-speech.mp4'), video)
      await app.evaluate(({ app }, dir) => {
        app.setPath('videos', dir)
      }, videos)
      await machine.waitFor('idle')
      await popup.evaluate(
        (lang) =>
          window.keyrec.settings.set({
            general: { language: lang },
            transcription: { model: 'tiny-q5_1' },
          }),
        language,
      )
      await expect(popup.locator('html')).toHaveAttribute('lang', language === 'en' ? /^en/ : /^pt/)

      await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })
      await popup.evaluate(() => window.keyrec.videoImport.chooseFile())
      await machine.waitFor('importing', { timeout: 60_000 })
      await expect(popup.locator('.kr-processing__step')).not.toBeEmpty()
      await expect(popup.locator('body')).toHaveAttribute('data-theme', theme)
      await checkAccessibility(popup)

      await machine.waitFor('compressing', { timeout: 150_000 })
      await expect(popup.locator('.kr-processing__step')).toHaveText(
        language === 'en' ? 'Compacting video' : 'Compactando o vídeo',
      )
      await checkAccessibility(popup)
      await popup.evaluate(() => window.keyrec.videoImport.cancel())
      await machine.waitFor('done', { timeout: 20_000 })
    })
  })
}
