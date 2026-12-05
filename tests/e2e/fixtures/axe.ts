import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test as appTest } from './app'

async function checkAccessibility(page: Page): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .setLegacyMode()
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()

  const blocking = violations
    .filter(({ impact }) => impact === 'serious' || impact === 'critical')
    .map(({ id, impact, nodes }) => ({ id, impact, targets: nodes.map(({ target }) => target) }))
  expect(blocking, 'Serious or critical accessibility violations').toEqual([])
}

export const test = appTest.extend<{ checkAccessibility: typeof checkAccessibility }>({
  // eslint-disable-next-line no-empty-pattern
  checkAccessibility: async ({}, use) => {
    await use(checkAccessibility)
  },
})

export { expect }
