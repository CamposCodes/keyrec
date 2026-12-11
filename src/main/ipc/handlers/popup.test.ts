import { beforeEach, expect, it, vi } from 'vitest'

const popup = vi.hoisted(() => ({ resetPosition: vi.fn(), present: true }))
vi.mock('electron', () => ({}))
vi.mock('../../windows/popup', () => ({
  findPopup: () => (popup.present ? { resetPosition: popup.resetPosition } : undefined),
}))

import { contract, samples } from '../../../shared/ipc/popup'
import handlers from './popup'

type Handler = (payload: unknown, context: never) => unknown
const reset = handlers.handlers['popup.resetPosition'] as unknown as Handler

beforeEach(() => {
  popup.resetPosition.mockClear()
  popup.present = true
})

it('resets the place of the pop-up window, as the tray item does', () => {
  expect(reset(undefined, undefined as never)).toBeUndefined()
  expect(popup.resetPosition).toHaveBeenCalledOnce()
})

it('does nothing, and does not throw, before the window exists', () => {
  popup.present = false
  expect(() => reset(undefined, undefined as never)).not.toThrow()
  expect(popup.resetPosition).not.toHaveBeenCalled()
})

it('takes nothing: any payload is refused', () => {
  const request = contract.invoke['popup.resetPosition'].request
  for (const ok of samples['popup.resetPosition'].valid)
    expect(request.safeParse(ok).success).toBe(true)
  for (const bad of samples['popup.resetPosition'].invalid)
    expect(request.safeParse(bad).success).toBe(false)
})
