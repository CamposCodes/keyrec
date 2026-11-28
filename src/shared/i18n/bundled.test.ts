import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { groupCatalogs, loadBundledCatalogs } from './bundled.ts'
import { SUPPORTED_LOCALES } from './locales.ts'

const localesDir = join(import.meta.dirname, '..', '..', '..', 'locales')

function onDisk(locale: string): Record<string, unknown> {
  const files = readdirSync(join(localesDir, locale)).filter((name) => name.endsWith('.json'))
  return Object.fromEntries(
    files.map((name) => [
      name.slice(0, -'.json'.length),
      JSON.parse(readFileSync(join(localesDir, locale, name), 'utf8')) as unknown,
    ]),
  )
}

describe('groupCatalogs', () => {
  it('files each path under its locale and its namespace', () => {
    const catalogs = groupCatalogs({
      '../../../locales/en/common.json': { a: 'A' },
      '../../../locales/pt-BR/common.json': { a: 'Á' },
      '../../../locales/en/tray.json': { start: 'Start' },
      '/abs/locales/pt-BR/tray.json': { start: 'Iniciar' },
    })
    expect(catalogs).toEqual({
      en: { common: { a: 'A' }, tray: { start: 'Start' } },
      'pt-BR': { common: { a: 'Á' }, tray: { start: 'Iniciar' } },
    })
  })

  it('has an empty catalog for a locale that has no files', () => {
    expect(groupCatalogs({})).toEqual({ en: {}, 'pt-BR': {} })
  })

  it('leaves out a folder that is not a locale, a name that is not a namespace and a stray path', () => {
    const catalogs = groupCatalogs({
      '../../../locales/fr/common.json': { a: 'A' },
      '../../../locales/en/my-file.json': { a: 'A' },
      '../../../locales/en/__proto__.json': { a: 'A' },
      '../../../locales/en/common.json': { ok: 'yes' },
      '../../../elsewhere/en/other.json': { a: 'A' },
    })
    expect(catalogs).toEqual({ en: { common: { ok: 'yes' } }, 'pt-BR': {} })
    expect(Object.getPrototypeOf(catalogs.en)).toBe(Object.prototype)
  })
})

describe('loadBundledCatalogs', () => {
  const catalogs = loadBundledCatalogs()

  it('has a catalog for every supported locale', () => {
    expect(Object.keys(catalogs).sort()).toEqual([...SUPPORTED_LOCALES].sort())
  })

  it('holds exactly the namespace files of locales/<locale>/, content included', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(catalogs[locale]).toEqual(onDisk(locale))
    }
    expect(Object.keys(catalogs.en)).toContain('common')
  })

  it('has the same namespaces in every locale', () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(catalogs[locale]).sort()).toEqual(Object.keys(catalogs.en).sort())
    }
  })
})
