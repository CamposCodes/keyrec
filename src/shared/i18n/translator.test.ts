import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadBundledCatalogs } from './bundled.ts'
import type { Catalogs } from './catalog.ts'
import { createTranslator } from './translator.ts'

const catalogs: Catalogs = {
  en: {
    common: {
      actions: { cancel: 'Cancel' },
      greeting: 'Hello {name}!',
      words: '{count} word | {count} words',
      files: 'no files | one file | {count} files',
      onlyEnglish: 'Only in English',
    },
  },
  'pt-BR': {
    common: {
      actions: { cancel: 'Cancelar' },
      greeting: 'Olá, {name}!',
      words: '{count} palavra | {count} palavras',
      files: 'nenhum arquivo | um arquivo | {count} arquivos',
    },
  },
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createTranslator', () => {
  it('starts in English unless told otherwise', () => {
    expect(createTranslator<string>({ catalogs }).locale).toBe('en')
    expect(createTranslator<string>({ catalogs, locale: 'pt-BR' }).locale).toBe('pt-BR')
  })

  it('translates with the active locale', () => {
    const i18n = createTranslator<string>({ catalogs })
    expect(i18n.t('common.actions.cancel')).toBe('Cancel')
    i18n.setLocale('pt-BR')
    expect(i18n.t('common.actions.cancel')).toBe('Cancelar')
  })

  it('fills named placeholders and picks plural forms', () => {
    const i18n = createTranslator<string>({ catalogs, locale: 'pt-BR' })
    expect(i18n.t('common.greeting', { name: 'Ana' })).toBe('Olá, Ana!')
    expect(i18n.t('common.words', 1)).toBe('1 palavra')
    expect(i18n.t('common.words', 3)).toBe('3 palavras')
    expect(i18n.t('common.files', 0)).toBe('nenhum arquivo')
    expect(i18n.t('common.files', 1)).toBe('um arquivo')
    expect(i18n.t('common.files', 9)).toBe('9 arquivos')
    expect(i18n.t('common.words', { count: i18n.format.number(1842) }, 1842)).toBe('1.842 palavras')
  })

  it('works when `t` is passed around on its own', () => {
    const { t } = createTranslator<string>({ catalogs })
    expect(['common.actions.cancel'].map((key) => t(key))).toEqual(['Cancel'])
  })

  it('formats for the active locale', () => {
    const i18n = createTranslator<string>({ catalogs })
    expect(i18n.format.locale).toBe('en')
    expect(i18n.format.number(1842)).toBe('1,842')
    i18n.setLocale('pt-BR')
    expect(i18n.format.locale).toBe('pt-BR')
    expect(i18n.format.number(1842)).toBe('1.842')
  })

  describe('a missing message', () => {
    it('falls back to English and warns once per locale and key', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const i18n = createTranslator<string>({ catalogs, locale: 'pt-BR' })
      expect(i18n.t('common.onlyEnglish')).toBe('Only in English')
      expect(i18n.t('common.onlyEnglish')).toBe('Only in English')
      expect(warn).toHaveBeenCalledOnce()
      expect(warn.mock.calls[0]?.[0]).toContain('"pt-BR"')
      expect(warn.mock.calls[0]?.[0]).toContain('common.onlyEnglish')
    })

    it('returns the key when no locale has it', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const i18n = createTranslator<string>({ catalogs })
      expect(i18n.t('common.nope')).toBe('common.nope')
      expect(i18n.has('common.nope')).toBe(false)
    })

    it('tells the onMissing hook instead of the console when there is one', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const onMissing = vi.fn<(key: string, locale: string) => void>()
      const i18n = createTranslator<string>({ catalogs, locale: 'pt-BR', onMissing })
      i18n.t('common.onlyEnglish')
      i18n.t('common.nope')
      expect(onMissing.mock.calls).toEqual([
        ['common.onlyEnglish', 'pt-BR'],
        ['common.nope', 'pt-BR'],
      ])
      expect(warn).not.toHaveBeenCalled()
    })

    it('does not report a key the active locale has', () => {
      const onMissing = vi.fn()
      createTranslator<string>({ catalogs, onMissing }).t('common.actions.cancel')
      expect(onMissing).not.toHaveBeenCalled()
    })
  })

  it('says whether a key has a message in the active or the fallback locale', () => {
    const i18n = createTranslator<string>({ catalogs, locale: 'pt-BR' })
    expect(i18n.has('common.actions.cancel')).toBe(true)
    expect(i18n.has('common.onlyEnglish')).toBe(true)
    expect(i18n.has('common')).toBe(false)
  })

  describe('changing the locale', () => {
    it('tells the listeners the new and the previous locale', () => {
      const i18n = createTranslator<string>({ catalogs })
      const listener = vi.fn()
      i18n.onLocaleChange(listener)
      i18n.setLocale('pt-BR')
      i18n.setLocale('en')
      expect(listener.mock.calls).toEqual([
        ['pt-BR', 'en'],
        ['en', 'pt-BR'],
      ])
    })

    it('is silent when the locale does not change', () => {
      const i18n = createTranslator<string>({ catalogs })
      const listener = vi.fn()
      i18n.onLocaleChange(listener)
      i18n.setLocale('en')
      expect(listener).not.toHaveBeenCalled()
    })

    it('shows the new locale to a listener that translates', () => {
      const i18n = createTranslator<string>({ catalogs })
      const seen: string[] = []
      i18n.onLocaleChange(() => seen.push(i18n.t('common.actions.cancel')))
      i18n.setLocale('pt-BR')
      expect(seen).toEqual(['Cancelar'])
    })

    it('stops telling a listener once it is removed', () => {
      const i18n = createTranslator<string>({ catalogs })
      const listener = vi.fn()
      const remove = i18n.onLocaleChange(listener)
      remove()
      i18n.setLocale('pt-BR')
      expect(listener).not.toHaveBeenCalled()
    })

    it('keeps going when a listener throws', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const i18n = createTranslator<string>({ catalogs })
      const second = vi.fn()
      i18n.onLocaleChange(() => {
        throw new Error('boom')
      })
      i18n.onLocaleChange(second)
      i18n.setLocale('pt-BR')
      expect(second).toHaveBeenCalledWith('pt-BR', 'en')
      expect(i18n.locale).toBe('pt-BR')
      expect(error).toHaveBeenCalledOnce()
    })
  })
})

describe('the bundled catalogs', () => {
  it('type the keys: only keys of locales/en compile', () => {
    const i18n = createTranslator({ catalogs: loadBundledCatalogs() })
    expect(i18n.t('common.actions.cancel')).toBe('Cancel')
    i18n.setLocale('pt-BR')
    expect(i18n.t('common.actions.cancel')).toBe('Cancelar')

    // Never called: these lines only have to fail to compile, which `npm run typecheck` checks.
    const rejected = (): string[] => [
      // @ts-expect-error not a key of locales/en
      i18n.t('common.actions.nope'),
      // @ts-expect-error a namespace is not a message
      i18n.t('common'),
      // @ts-expect-error a namespace nobody registered
      i18n.t('nonexistentNamespace.title'),
      // @ts-expect-error a number is the plural count, not a key
      i18n.t(3),
    ]
    expect(rejected).toBeTypeOf('function')
  })
})
