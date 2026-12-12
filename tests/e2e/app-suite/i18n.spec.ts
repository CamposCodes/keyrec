import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type {} from '../../../src/renderer/types/keyrec'
import { expect, test } from '../fixtures/app'
import { installModel, recordClip, windowsConfig } from '../transcription/helpers'

// TEST-11: i18n, I18N-01 to I18N-04 of docs/plan/05 section 4.4, plus the pt-BR overflow check of
// section 4.3 for the views a test reaches without a recording.

const ROOT = join(__dirname, '..', '..', '..')

test.use({ testConfig: windowsConfig('ok') })

/** Text nodes whose whole text looks like a translation key (`views.done.ready`). */
function rawKeys(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? ''
      if (/^[a-z]+(\.[a-zA-Z]+)+$/.test(text)) found.push(text)
    }
    for (const element of document.querySelectorAll('[aria-label],[title],[placeholder]')) {
      for (const name of ['aria-label', 'title', 'placeholder']) {
        const text = element.getAttribute(name) ?? ''
        if (/^[a-z]+(\.[a-zA-Z]+)+$/.test(text)) found.push(text)
      }
    }
    return found
  })
}

/** Elements with text whose content is wider than their box. */
function overflowing(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.body.querySelectorAll<HTMLElement>('*')]
      .filter((element) => {
        const hasText = [...element.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && (node.textContent?.trim() ?? '') !== '',
        )
        // A value of any length (a device name, a path) may be cut with an ellipsis when it says so
        // with data-overflow="ellipsis" (05 section 4.3). Every other text must fit its box.
        return (
          hasText &&
          element.scrollWidth > element.clientWidth + 1 &&
          getComputedStyle(element).overflowX !== 'visible' &&
          element.dataset.overflow !== 'ellipsis'
        )
      })
      .map(
        (element) =>
          `${element.tagName.toLowerCase()}.${element.className}: ${element.textContent.trim()}`,
      ),
  )
}

test('I18N-01: switching to pt-BR at runtime updates the pop-up and the tray', async ({
  popup,
  machine,
  seams,
}) => {
  await machine.waitFor('idle')
  await expect(popup.getByRole('button', { name: 'Start recording' })).toBeVisible()
  await popup.evaluate(() => window.keyrec.settings.set({ general: { language: 'pt-BR' } }))
  await expect(popup.getByRole('button', { name: 'Começar a gravar' })).toBeVisible()
  await expect(popup.locator('html')).toHaveAttribute('lang', /^pt/)
  await expect
    .poll(async () => (await seams.tray.snapshot())[0]?.menu?.[0]?.label)
    .toBe('Iniciar gravação')
  await popup.evaluate(() => window.keyrec.settings.set({ general: { language: 'en' } }))
  await expect(popup.getByRole('button', { name: 'Start recording' })).toBeVisible()
})

test.describe('I18N-05: the system language', () => {
  test.use({ locale: 'pt-BR' })

  test('a first launch on a pt-BR system speaks pt-BR in the pop-up and the tray', async ({
    popup,
    machine,
    seams,
  }) => {
    await machine.waitFor('idle')
    expect(await popup.evaluate(() => window.keyrec.settings.get())).toMatchObject({
      general: { language: 'system' },
    })
    await expect(popup.getByRole('button', { name: 'Começar a gravar' })).toBeVisible()
    await expect
      .poll(async () => (await seams.tray.snapshot())[0]?.menu?.[0]?.label)
      .toBe('Iniciar gravação')
  })
})

test('I18N-02: a missing key fails check:i18n and the shipped locales pass it', () => {
  const run = (args: string[]) =>
    spawnSync(
      process.execPath,
      ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/check-i18n.ts', ...args],
      {
        cwd: ROOT,
        encoding: 'utf8',
      },
    )
  expect(run(['--locales', 'tests/fixtures/i18n/missing-key']).status).not.toBe(0)
  expect(run(['--locales', 'tests/fixtures/i18n/in-step']).status).toBe(0)
})

async function visitViews(
  popup: Page,
  machine: { waitFor(state: string): Promise<void> },
  check: (state: string) => Promise<void>,
): Promise<void> {
  for (const state of ['idle', 'sourceSelect', 'settings'] as const) {
    if (state === 'sourceSelect')
      await popup.evaluate(() => window.keyrec.recording.command('selectSource'))
    if (state === 'settings')
      await popup.evaluate(() => window.keyrec.recording.command('openSettings'))
    await machine.waitFor(state)
    await check(state)
    if (state !== 'idle') await popup.evaluate(() => window.keyrec.recording.command('back'))
    await machine.waitFor('idle')
  }
}

async function useLanguage(popup: Page, language: 'en' | 'pt-BR'): Promise<void> {
  await popup.evaluate(
    (lang) => window.keyrec.settings.set({ general: { language: lang } }),
    language,
  )
  await expect(popup.locator('html')).toHaveAttribute('lang', language === 'en' ? /^en/ : /^pt/)
}

for (const language of ['en', 'pt-BR'] as const) {
  test(`I18N-03: no raw key is rendered (${language})`, async ({ popup, machine }) => {
    await machine.waitFor('idle')
    await useLanguage(popup, language)
    await visitViews(popup, machine, async (state) => {
      expect(await rawKeys(popup), state).toEqual([])
    })
  })
}

test('I18N-03: no text overflows its box in English', async ({ popup, machine }) => {
  await machine.waitFor('idle')
  await useLanguage(popup, 'en')
  await visitViews(popup, machine, async (state) => {
    expect(await overflowing(popup), state).toEqual([])
  })
})

test('I18N-03: no text overflows its box in pt-BR', async ({ popup, machine }) => {
  await machine.waitFor('idle')
  await useLanguage(popup, 'pt-BR')
  await visitViews(popup, machine, async (state) => {
    expect(await overflowing(popup), state).toEqual([])
  })
})

test('I18N-04: the durations and counts of the Done view follow the locale', async ({
  app,
  popup,
  machine,
  workDir,
  userDataDir,
}) => {
  await installModel(userDataDir)
  await recordClip(app, popup, machine, workDir)
  await machine.waitFor('done', { timeout: 30_000 })
  const summary = popup.getByText(/\d+:\d\d · \d+ words?$/)
  await expect(summary).toBeVisible()
  await popup.evaluate(() => window.keyrec.settings.set({ general: { language: 'pt-BR' } }))
  await expect(popup.getByText(/\d+:\d\d · \d+ palavras?$/)).toBeVisible()
})

// The first-run model screen of Windows and Linux (DESIGN_SPEC 4.9), with and without disk room:
// the no-space state has the longest lines of the screen.
for (const lowDisk of [false, true]) {
  test.describe(`I18N-03: the first-run model screen${lowDisk ? ', small disk' : ''}`, () => {
    test.use({
      testConfig: {
        ...windowsConfig('ok'),
        firstRun: { model: 'ask' },
        ...(lowDisk ? { faults: ['statfs:free=50MB'] } : {}),
      },
    })

    for (const language of ['en', 'pt-BR'] as const) {
      test(`no raw key and no text overflows (${language})`, async ({ popup, machine }) => {
        await machine.waitFor('firstModel')
        await useLanguage(popup, language)
        if (lowDisk) await expect(popup.getByRole('alert')).toBeVisible()
        expect(await rawKeys(popup)).toEqual([])
        expect(await overflowing(popup)).toEqual([])
      })
    }
  })
}
