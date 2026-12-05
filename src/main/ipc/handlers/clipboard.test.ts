import { expect, it, vi } from 'vitest'

const writeText = vi.hoisted(() => vi.fn(() => Promise.resolve()))
vi.mock('electron', () => ({ clipboard: { writeText } }))

import { contract, samples, CLIPBOARD_MAX_LENGTH } from '../../../shared/ipc/clipboard'
import handlers from './clipboard'

it('writes the transcript with the clipboard of main', async () => {
  const handler = handlers.handlers['clipboard.writeText'] as unknown as (
    text: string,
    ctx: never,
  ) => unknown
  await handler('Bom dia a todos.', undefined as never)
  expect(writeText).toHaveBeenCalledWith('Bom dia a todos.')
})

it('refuses what is not a string, or is longer than the cap', () => {
  const request = contract.invoke['clipboard.writeText'].request
  for (const ok of samples['clipboard.writeText'].valid)
    expect(request.safeParse(ok).success).toBe(true)
  for (const bad of samples['clipboard.writeText'].invalid)
    expect(request.safeParse(bad).success).toBe(false)
  expect(request.safeParse('x'.repeat(CLIPBOARD_MAX_LENGTH)).success).toBe(true)
})
