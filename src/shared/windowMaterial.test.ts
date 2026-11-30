import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WINDOW_MATERIAL,
  isWindowMaterial,
  readWindowMaterial,
  WINDOW_MATERIAL_PARAM,
  WINDOW_MATERIALS,
  withWindowMaterial,
} from './windowMaterial'

// The hand-off between main (which picks the material and writes it into the page URL) and the page
// (which reads it and passes it to `Surface`). Both sides use these functions, so the round trip is
// what matters most.

describe('the vocabulary', () => {
  it('is the three materials of Surface, with the page default first', () => {
    expect(WINDOW_MATERIALS).toEqual(['css', 'native', 'solid'])
    expect(DEFAULT_WINDOW_MATERIAL).toBe('css')
    expect(WINDOW_MATERIALS[0]).toBe(DEFAULT_WINDOW_MATERIAL)
    expect(WINDOW_MATERIAL_PARAM).toBe('material')
  })

  it.each(WINDOW_MATERIALS)('knows %s', (material) => {
    expect(isWindowMaterial(material)).toBe(true)
  })

  it.each([['Native'], ['acrylic'], [''], [undefined], [null], [1], [{}]])(
    'does not know %j',
    (value) => {
      expect(isWindowMaterial(value)).toBe(false)
    },
  )
})

describe('readWindowMaterial', () => {
  it.each(WINDOW_MATERIALS)(
    'reads %s from a query, with or without the question mark',
    (material) => {
      expect(readWindowMaterial(`?material=${material}`)).toBe(material)
      expect(readWindowMaterial(`material=${material}`)).toBe(material)
    },
  )

  it('finds it among other parameters', () => {
    expect(readWindowMaterial('?page=1&material=solid&x=y')).toBe('solid')
  })

  it.each([[''], ['?'], ['?material='], ['?material=acrylic'], ['?Material=native'], ['?other=1']])(
    'falls back to the default for %j, and never throws',
    (search) => {
      expect(readWindowMaterial(search)).toBe(DEFAULT_WINDOW_MATERIAL)
    },
  )

  it('takes the first of a repeated parameter', () => {
    expect(readWindowMaterial('?material=native&material=solid')).toBe('native')
  })
})

describe('withWindowMaterial', () => {
  it.each([
    ['app://keyrec/index.html', 'native', 'app://keyrec/index.html?material=native'],
    ['app://keyrec/', 'solid', 'app://keyrec/?material=solid'],
    [
      'http://localhost:5173/index.html',
      'solid',
      'http://localhost:5173/index.html?material=solid',
    ],
  ] as const)('adds it to %s', (url, material, expected) => {
    expect(withWindowMaterial(url, material)).toBe(expected)
  })

  it('replaces one that is there, and keeps the rest of the query and the fragment', () => {
    expect(withWindowMaterial('app://keyrec/index.html?a=1&material=css#top', 'native')).toBe(
      'app://keyrec/index.html?a=1&material=native#top',
    )
  })

  it('throws for text that is not an absolute URL', () => {
    expect(() => withWindowMaterial('index.html', 'native')).toThrow(TypeError)
  })

  it.each(WINDOW_MATERIALS)('round-trips %s through a real page URL', (material) => {
    const url = withWindowMaterial('app://keyrec/index.html', material)
    expect(readWindowMaterial(new URL(url).search)).toBe(material)
  })
})

describe('the Surface that takes the material', () => {
  // Surface.vue (UI-04) declares the values its `material` prop accepts. The page passes what
  // readWindowMaterial returns straight to it, so the two lists have to be the same.
  it('accepts exactly the materials of this file', () => {
    const source = readFileSync(
      resolve(import.meta.dirname, '../renderer/components/primitives/Surface.vue'),
      'utf8',
    )
    const declared = /material\?:\s*((?:'[a-z]+'\s*\|?\s*)+)/.exec(source)?.[1]
    const values = [...(declared ?? '').matchAll(/'([a-z]+)'/g)].map((match) => match[1])
    expect(values.length).toBeGreaterThan(0)
    expect([...values].sort()).toEqual([...WINDOW_MATERIALS].sort())
  })
})
