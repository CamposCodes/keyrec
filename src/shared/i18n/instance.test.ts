import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadBundledCatalogs } from './bundled.ts'
import { i18n } from './instance.ts'
import { resolveLocale } from './locales.ts'

afterEach(() => {
  i18n.setLocale('en')
})

describe('the main-process translator', () => {
  it('serves the bundled catalogs, in English until someone applies a language', () => {
    expect(i18n.locale).toBe('en')
    expect(i18n.t('common.actions.cancel')).toBe('Cancel')
    expect(Object.keys(loadBundledCatalogs().en)).toContain('common')
  })

  it('switches to the language the system asks for, and tells whoever rebuilds a menu', () => {
    const rebuildMenu = vi.fn<() => void>()
    const stop = i18n.onLocaleChange(rebuildMenu)

    // What the module that owns the language setting does with `app.getPreferredSystemLanguages()`.
    i18n.setLocale(resolveLocale('system', ['pt-BR', 'en-US']))

    expect(i18n.locale).toBe('pt-BR')
    expect(i18n.t('common.actions.cancel')).toBe('Cancelar')
    expect(i18n.format.number(1842)).toBe('1.842')
    expect(rebuildMenu).toHaveBeenCalledExactlyOnceWith('pt-BR', 'en')
    stop()
  })
})
