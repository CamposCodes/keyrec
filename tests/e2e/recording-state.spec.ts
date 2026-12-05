import type {} from '../../src/renderer/types/keyrec'
import { expect, test } from './fixtures/app'

test('reload restores the recording state from main', async ({ popup }) => {
  const body = popup.locator('body')
  await expect(body).toHaveAttribute('data-state', /^(idle|permissions)$/)
  const before = await popup.evaluate(() => window.keyrec.recording.getSnapshot())
  await popup.reload()
  await expect(body).toHaveAttribute('data-state', before.state)
  expect(await popup.evaluate(() => window.keyrec.recording.getSnapshot())).toEqual(before)
})
