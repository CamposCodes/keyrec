import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LANGUAGE_SETTING,
  isLanguageSetting,
  isLocale,
  LANGUAGE_SETTINGS,
  LOCALE_NAMES,
  matchLocale,
  resolveLocale,
  SOURCE_LOCALE,
  SUPPORTED_LOCALES,
} from './locales.ts'

describe('supported locales', () => {
  it('ships English and Brazilian Portuguese, and English is the source', () => {
    expect(SUPPORTED_LOCALES).toEqual(['en', 'pt-BR'])
    expect(SOURCE_LOCALE).toBe('en')
  })

  it('names every locale in itself, and offers every locale plus "system" as a setting', () => {
    expect(Object.keys(LOCALE_NAMES).sort()).toEqual([...SUPPORTED_LOCALES].sort())
    expect(LOCALE_NAMES['pt-BR']).toBe('Português (Brasil)')
    expect(LANGUAGE_SETTINGS).toEqual(['system', 'en', 'pt-BR'])
    expect(DEFAULT_LANGUAGE_SETTING).toBe('system')
  })

  it('tells locales and settings apart from anything else', () => {
    expect(isLocale('pt-BR')).toBe(true)
    expect(isLocale('pt-br')).toBe(false)
    expect(isLocale('system')).toBe(false)
    expect(isLocale(undefined)).toBe(false)
    expect(isLanguageSetting('system')).toBe(true)
    expect(isLanguageSetting('en')).toBe(true)
    expect(isLanguageSetting('fr')).toBe(false)
    expect(isLanguageSetting(42)).toBe(false)
  })
})

describe('matchLocale', () => {
  it.each([
    ['en', 'en'],
    ['EN', 'en'],
    ['en-US', 'en'],
    ['en_GB', 'en'],
    ['en_US.UTF-8', 'en'],
    ['en_US@euro', 'en'],
    ['pt-BR', 'pt-BR'],
    ['pt_BR', 'pt-BR'],
    ['pt-br', 'pt-BR'],
    ['pt_BR.UTF-8', 'pt-BR'],
    // The only Portuguese shipped is the Brazilian one, the nearest for every other region.
    ['pt', 'pt-BR'],
    ['pt-PT', 'pt-BR'],
    ['pt-AO', 'pt-BR'],
  ])('maps %s to %s', (tag, expected) => {
    expect(matchLocale(tag)).toBe(expected)
  })

  it.each(['', 'C', 'POSIX', 'es', 'es-419', 'fr-CA', 'zh-Hans-CN', 'ptx', '.UTF-8'])(
    'maps %j to nothing',
    (tag) => {
      expect(matchLocale(tag)).toBeUndefined()
    },
  )
})

describe('resolveLocale', () => {
  it('uses the setting when it names a supported locale, whatever the system says', () => {
    expect(resolveLocale('pt-BR', ['en-US'])).toBe('pt-BR')
    expect(resolveLocale('en', ['pt-BR'])).toBe('en')
  })

  it('follows the first language of the system list that is supported', () => {
    expect(resolveLocale('system', ['fr-CA', 'pt-BR', 'en-US'])).toBe('pt-BR')
    expect(resolveLocale('system', ['en-GB', 'pt-BR'])).toBe('en')
    // A Linux environment hands over POSIX names.
    expect(resolveLocale('system', ['C', 'pt_BR.UTF-8'])).toBe('pt-BR')
  })

  it('treats a missing or unknown setting as "system"', () => {
    expect(resolveLocale(undefined, ['pt-PT'])).toBe('pt-BR')
    expect(resolveLocale('fr', ['pt-BR'])).toBe('pt-BR')
    expect(resolveLocale('', ['en-US'])).toBe('en')
  })

  it('falls back to English when nothing matches', () => {
    expect(resolveLocale('system', ['fr-CA', 'de'])).toBe('en')
    expect(resolveLocale('system', [])).toBe('en')
  })
})
