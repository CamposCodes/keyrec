import { createApp } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { settingsSchema } from '../../shared/settingsSchema'
import { installMediaStub, type MediaStub } from '../composables/mediaStub.testkit'
import { disposeTheme, useTheme } from '../composables/useTheme'
import { getAppI18n } from '../i18n'
import installBoot from './boot'

let media: MediaStub
beforeEach(() => {
  disposeTheme()
  media = installMediaStub()
})
afterEach(() => {
  disposeTheme()
  media.remove()
  vi.unstubAllGlobals()
})

it('applies the saved theme and language, follows changes and forwards errors', async () => {
  let changed: ((s: ReturnType<typeof settingsSchema.parse>) => void) | undefined
  const rendererError = vi.fn(() => Promise.resolve())
  const saved = settingsSchema.parse({ general: { theme: 'dark', language: 'pt-BR' } })
  vi.stubGlobal('keyrec', {
    log: { rendererError },
    settings: {
      get: () => Promise.resolve(saved),
      onChanged: (listener: typeof changed) => {
        changed = listener
        return vi.fn()
      },
    },
  })
  const app = createApp({ render: () => null })
  await installBoot(app)
  expect(useTheme().preference.value).toBe('dark')
  expect(getAppI18n().locale.value).toBe('pt-BR')
  changed?.(settingsSchema.parse({ general: { theme: 'light', language: 'en' } }))
  expect(useTheme().preference.value).toBe('light')
  expect(getAppI18n().locale.value).toBe('en')
  app.config.errorHandler?.(new Error('boom'), null, 'render')
  expect(rendererError).toHaveBeenCalledWith(expect.objectContaining({ kind: 'vue' }))
  window.dispatchEvent(
    new ErrorEvent('error', { error: new Error('uncaught'), message: 'uncaught' }),
  )
  expect(rendererError).toHaveBeenCalledWith(expect.objectContaining({ kind: 'error' }))
})
