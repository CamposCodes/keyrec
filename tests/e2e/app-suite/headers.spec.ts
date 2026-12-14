import type { Page } from '@playwright/test'
import type {} from '../../../src/renderer/types/keyrec'
import { expect, test } from '../fixtures/app'
import { windowsConfig } from '../transcription/helpers'

// Point 7: the header of Sources is the header of Settings, Library and About (DESIGN_SPEC 4.2,
// 4.8): ‹ Back at the left content edge, the chevron 2 px from the word, the title 12 px after
// Back. The title of Sources was centred on the pop-up and laid over Back.

test.use({ testConfig: windowsConfig('ok') })

interface HeaderGeometry {
  readonly back: DOMRect
  readonly chevron: DOMRect
  readonly word: DOMRect
  readonly title: DOMRect
  readonly backRegion: string
  readonly titleRegion: string
  readonly topmostAtBack: boolean
}

function measure(page: Page, backSelector: string, titleSelector: string): Promise<HeaderGeometry> {
  return page.evaluate(
    ([backSel, titleSel]) => {
      const back = document.querySelector(backSel)
      const title = document.querySelector(titleSel)
      const chevron = back?.querySelector('svg')
      const text = [...(back?.childNodes ?? [])].find(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '',
      )
      if (!back || !title || !chevron || !text) throw new Error('header not found')
      const range = document.createRange()
      range.selectNodeContents(text)
      const box = back.getBoundingClientRect()
      const centre = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      const region = (element: Element) =>
        getComputedStyle(element).getPropertyValue('-webkit-app-region').trim()
      return {
        back: box.toJSON() as DOMRect,
        chevron: chevron.getBoundingClientRect().toJSON() as DOMRect,
        word: range.getBoundingClientRect().toJSON() as DOMRect,
        title: title.getBoundingClientRect().toJSON() as DOMRect,
        backRegion: region(back),
        titleRegion: region(title),
        topmostAtBack: centre !== null && back.contains(centre),
      }
    },
    [backSelector, titleSelector] as const,
  )
}

async function open(
  popup: Page,
  machine: { waitFor(state: string): Promise<void> },
  state: 'sourceSelect' | 'settings',
): Promise<void> {
  await machine.waitFor('idle')
  if (state === 'sourceSelect')
    await popup.evaluate(() => window.keyrec.recording.command('selectSource'))
  else await popup.evaluate(() => window.keyrec.recording.command('openSettings'))
  await machine.waitFor(state)
}

test('Sources: the title follows Back, 12 px after it, and nothing lies over Back (point 7)', async ({
  popup,
  machine,
}) => {
  await open(popup, machine, 'sourceSelect')
  const sources = await measure(popup, '.kr-sources__hdr .kr-view__back', '.kr-sources__hdr h1')

  expect(sources.back.x).toBe(16)
  expect(sources.back.height).toBe(28)
  expect(sources.title.x - (sources.back.x + sources.back.width)).toBeCloseTo(12, 0)
  expect(sources.word.x - (sources.chevron.x + sources.chevron.width)).toBeCloseTo(2, 0)
  // The title starts after Back: it no longer spans the header over it.
  expect(sources.title.x).toBeGreaterThanOrEqual(sources.back.x + sources.back.width)
  expect(sources.topmostAtBack).toBe(true)
  expect(sources.backRegion).toBe('no-drag')
  expect(sources.titleRegion).not.toBe('no-drag')
})

test('Sources and Settings draw the same Back and the same gap to the title (point 7)', async ({
  popup,
  machine,
}) => {
  await open(popup, machine, 'sourceSelect')
  const sources = await measure(popup, '.kr-sources__hdr .kr-view__back', '.kr-sources__hdr h1')
  await popup.evaluate(() => window.keyrec.recording.command('back'))
  await open(popup, machine, 'settings')
  const settings = await measure(popup, '[data-testid="settings-back"]', '.kr-settings__title')

  expect(sources.back.x).toBe(settings.back.x)
  expect(sources.back.width).toBeCloseTo(settings.back.width, 0)
  expect(sources.back.height).toBe(settings.back.height)
  expect(sources.word.x - sources.chevron.x - sources.chevron.width).toBeCloseTo(
    settings.word.x - settings.chevron.x - settings.chevron.width,
    0,
  )
  expect(sources.title.x).toBeCloseTo(settings.title.x, 0)
  expect(settings.topmostAtBack).toBe(true)
})
