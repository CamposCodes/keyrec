import type { Page } from '@playwright/test'
import type {} from '../../../src/renderer/types/keyrec'
import { expect, test } from '../fixtures/axe'
import { fault } from '../fixtures/faults'
import { installModel, windowsConfig } from '../transcription/helpers'

// UI-11: axe (serious and critical) on every view and state the pop-up draws, in both themes and
// both languages, plus the keyboard rules of DESIGN_SPEC 6 that axe cannot see: Escape closes a
// menu and gives the focus back to its button, and a menu reopened from the keys lands on an entry.

type Language = 'en' | 'pt-BR'
type Scan = (page: Page) => Promise<void>

async function useLanguage(popup: Page, language: Language): Promise<void> {
  await popup.evaluate(
    (lang) => window.keyrec.settings.set({ general: { language: lang } }),
    language,
  )
  await expect(popup.locator('html')).toHaveAttribute('lang', language === 'en' ? /^en/ : /^pt/)
}

const command = (popup: Page, name: Parameters<typeof window.keyrec.recording.command>[0]) =>
  popup.evaluate((c) => window.keyrec.recording.command(c), name)

for (const theme of ['light', 'dark'] as const) {
  for (const language of ['en', 'pt-BR'] as const) {
    test.describe(`${theme}, ${language}`, () => {
      test.use({ colorScheme: theme, testConfig: windowsConfig('ok') })

      test('every view of a recording meets the threshold', async ({
        app,
        popup,
        machine,
        userDataDir,
        workDir,
        checkAccessibility,
      }) => {
        test.setTimeout(180_000)
        const scan: Scan = async (page) => {
          await expect(page.locator('body')).toHaveAttribute('data-theme', theme)
          await checkAccessibility(page)
        }
        await installModel(userDataDir)
        await app.evaluate(({ app }, dir) => {
          app.setPath('videos', dir)
        }, workDir)
        await machine.waitFor('idle')
        await useLanguage(popup, language)
        await popup.evaluate(() =>
          window.keyrec.settings.set({
            general: { countdownSec: 3 },
            transcription: { enabled: true, model: 'tiny-q5_1' },
          }),
        )
        await scan(popup)

        await command(popup, 'selectSource')
        await machine.waitFor('sourceSelect')
        await scan(popup)
        await command(popup, 'back')
        await machine.waitFor('idle')

        await command(popup, 'openSettings')
        await machine.waitFor('settings')
        await scan(popup)
        await popup.getByTestId('open-library').click()
        await expect(popup.getByTestId('library-panel')).toBeVisible()
        await scan(popup)
        await command(popup, 'back')
        await machine.waitFor('idle')

        await popup
          .getByRole('button', { name: language === 'en' ? 'Start recording' : 'Começar a gravar' })
          .click()
        await machine.waitFor('countdown')
        await scan(popup)
        await machine.waitFor('recording', { timeout: 20_000 })
        await scan(popup)
        await command(popup, 'togglePause')
        await machine.waitFor('paused')
        await scan(popup)
        await command(popup, 'togglePause')
        await machine.waitFor('recording')
        await command(popup, 'toggleRecording')
        await machine.waitFor('done', { timeout: 30_000 })
        await scan(popup)

        // The library with a row, and its menu open.
        await command(popup, 'openSettings')
        await machine.waitFor('settings')
        await popup.getByTestId('open-library').click()
        const more = popup.getByTestId('library-panel').locator('[aria-haspopup="menu"]').first()
        await more.click()
        await expect(popup.getByRole('menu')).toBeVisible()
        await scan(popup)
        await popup.keyboard.press('Escape')
        await expect(popup.getByRole('menu')).toHaveCount(0)
        await expect(more).toBeFocused()

        // From the keys: Re-transcribe reopens the menu on the languages, focus on the first one.
        await more.press('ArrowDown')
        const retranscribe = popup.getByRole('menuitem', {
          name: language === 'en' ? 'Re-transcribe' : /Retranscrever|Transcrever de novo/u,
        })
        await retranscribe.focus()
        await retranscribe.press('Enter')
        await expect(popup.getByRole('menu')).toBeVisible()
        await expect(popup.locator('[role="menu"] [role^="menuitem"]').first()).toBeFocused()
        await scan(popup)
        await popup.keyboard.press('Escape')
        await expect(more).toBeFocused()
      })

      test('the error view meets the threshold', async ({
        popup,
        machine,
        faults,
        checkAccessibility,
      }) => {
        await machine.waitFor('idle')
        await useLanguage(popup, language)
        // A full disk while recording (ENOSPC at a chunk) ends at the Error view. A start refused
        // for want of disk no longer does: it blocks Idle (DESIGN_SPEC 3.7).
        await faults.add(fault.enospcAtChunk(3))
        await command(popup, 'toggleRecording').catch(() => undefined)
        await machine.waitFor('error', { timeout: 30_000 })
        await checkAccessibility(popup)
      })
    })

    test.describe(`${theme}, ${language}, permissions`, () => {
      test.use({
        colorScheme: theme,
        testConfig: {
          ...windowsConfig('ok'),
          permissions: { platform: 'darwin', screen: 'granted', mic: 'denied' },
        },
      })

      test('the permissions view meets the threshold', async ({
        popup,
        machine,
        checkAccessibility,
      }) => {
        await machine.waitFor('permissions')
        await useLanguage(popup, language)
        await checkAccessibility(popup)
      })
    })

    test.describe(`${theme}, ${language}, first-run model`, () => {
      test.use({
        colorScheme: theme,
        testConfig: {
          ...windowsConfig('ok'),
          firstRun: { model: 'ask' },
          faults: ['statfs:free=50MB'],
        },
      })

      test('the first-run model view meets the threshold, with its no-space note', async ({
        popup,
        machine,
        checkAccessibility,
      }) => {
        await machine.waitFor('firstModel')
        await useLanguage(popup, language)
        await expect(popup.getByRole('alert')).toBeVisible()
        await checkAccessibility(popup)
      })
    })
  }
}
