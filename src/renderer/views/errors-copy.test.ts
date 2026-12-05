import { describe, expect, it } from 'vitest'
import en from '../../../locales/en/errors.json'
import pt from '../../../locales/pt-BR/errors.json'
import { ERROR_CODES } from '../../shared/errors'

// UI-07: the user-facing copy of every error code, in both languages: one entry per code of
// ERROR_CODES, no missing one and no extra one.
describe.each([
  ['en', en],
  ['pt-BR', pt],
])('locales/%s/errors.json', (_locale, catalog: Record<string, unknown>) => {
  it('has exactly one non-empty entry per error code', () => {
    expect(Object.keys(catalog).sort()).toEqual([...ERROR_CODES].sort())
    for (const code of ERROR_CODES) {
      expect(typeof catalog[code]).toBe('string')
      expect(String(catalog[code]).length).toBeGreaterThan(0)
    }
  })
})
