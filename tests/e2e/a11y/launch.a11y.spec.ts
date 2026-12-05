import { expect, test } from '../fixtures/axe'

for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ colorScheme: theme })

    test('launch window meets the accessibility threshold', async ({
      popup,
      checkAccessibility,
    }) => {
      await expect(popup.getByRole('main')).toBeVisible()
      await expect(popup.locator('body')).toHaveAttribute('data-theme', theme)
      await checkAccessibility(popup)
    })
  })
}

test('the scan rejects an unnamed button', async ({ popup, checkAccessibility }) => {
  await expect(popup.getByRole('main')).toBeVisible()
  await popup.evaluate(() => {
    const button = document.createElement('button')
    button.id = 'unnamed-control'
    document.body.append(button)
  })
  await expect(checkAccessibility(popup)).rejects.toThrow(/button-name/)
})
