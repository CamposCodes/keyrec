import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  CAPTURE_SOURCE_KINDS,
  captureSourceIdSchema,
  captureSourceSchema,
  SOURCE_LIMITS,
  SOURCE_THUMBNAIL_SIZE,
  thumbnailSchema,
  type CaptureSource,
  type SourceList,
} from './capture-sources'
import * as captureSourcesDomain from './capture-sources'
import { buildRegistry, checkSamples, expectedApiKeys, type KeyrecApi } from './core'
import { registry } from './index'

// The `capture-sources` IPC domain (CAP-05). The generic contract suite (TEST-05) will check every
// domain; this is the check for this one with the checker that ARCH-06 ships, plus the shape of the
// answer, which no generic suite knows.

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////'

const screen: CaptureSource = {
  id: 'screen:0:0',
  kind: 'screen',
  name: 'Screen 1',
  displayId: '2120179087',
  thumbnail: JPEG,
}

const window: CaptureSource = {
  id: 'window:263156:0',
  kind: 'window',
  name: 'Notes - Document',
  displayId: '',
  thumbnail: null,
}

const own = buildRegistry({ './capture-sources.ts': captureSourcesDomain.contract })
const list = own.invoke.get('sources.list')

describe('the capture-sources IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './capture-sources.ts': captureSourcesDomain })).toEqual([])
  })

  it('declares the one invoke channel, in the `sources` namespace, and no event', () => {
    expect([...own.invoke.keys()]).toEqual(['sources.list'])
    expect([...own.events.keys()]).toEqual([])
    expect([...own.domains.keys()]).toEqual(['capture-sources'])
    expect(expectedApiKeys(own)).toEqual({ sources: ['list'] })
  })

  it('is found by the real registry without an edit to a core file, and leaves `capture` alone', () => {
    expect(registry.domains.get('capture-sources')?.invoke.map((info) => info.channel)).toEqual([
      'sources.list',
    ])
    expect(registry.invoke.get('sources.list')?.namespace).toBe('sources')
    expect(expectedApiKeys(registry)['sources']).toEqual(['list'])
    // The test of CAP-01 compares the `capture` namespace with exactly one key.
    expect(expectedApiKeys(registry)['capture']).toEqual(['getCapabilities'])
  })

  it('types window.keyrec.sources.list from the contract', () => {
    expectTypeOf<KeyrecApi['sources']['list']>().toBeCallableWith()
    expectTypeOf<KeyrecApi['sources']['list']>().toBeCallableWith({ kind: 'window' })
    expectTypeOf<KeyrecApi['sources']['list']>().toBeCallableWith({ thumbnails: false })
    expectTypeOf<KeyrecApi['sources']['list']>().returns.resolves.toEqualTypeOf<SourceList>()
  })
})

describe('the request of sources.list', () => {
  it('lists everything, with thumbnails, when it has no argument or an empty one', () => {
    for (const request of [undefined, {}]) {
      expect(list?.request.parse(request)).toEqual({ thumbnails: true })
    }
  })

  it('takes one kind and the switch for the thumbnails', () => {
    expect(list?.request.parse({ kind: 'screen' })).toEqual({ kind: 'screen', thumbnails: true })
    expect(list?.request.parse({ kind: 'window', thumbnails: false })).toEqual({
      kind: 'window',
      thumbnails: false,
    })
  })

  it.each([
    ['null', null],
    ['a number', 1],
    ['a string', 'screen'],
    ['an array', []],
    ['a kind that is not one', { kind: 'tab' }],
    ['a kind in capitals', { kind: 'Screen' }],
    ['a list of kinds', { kind: ['screen'] }],
    ['a null kind', { kind: null }],
    ['a thumbnails flag that is not a boolean', { thumbnails: 'yes' }],
    ['a thumbnails flag that is a number', { thumbnails: 1 }],
    ['a size', { size: 300 }],
    ['an extra key next to a good one', { kind: 'screen', extra: true }],
  ])('rejects %s', (_name, request) => {
    expect(list?.request.safeParse(request).success).toBe(false)
  })
})

describe('the answer of sources.list', () => {
  const schema = list?.response

  it('takes a list for our own picker, and an empty one for the portal', () => {
    expect(schema?.safeParse({ picker: 'app', sources: [screen, window] }).success).toBe(true)
    expect(schema?.safeParse({ picker: 'portal', sources: [] }).success).toBe(true)
    expect(schema?.safeParse({ picker: 'app', sources: [] }).success).toBe(true)
  })

  it('keeps every key it was given, and none it was not', () => {
    const answer = { picker: 'app', sources: [screen, window] }
    expect(schema?.parse(answer)).toEqual(answer)
  })

  it.each([
    ['nothing', undefined],
    ['a picker that does not exist', { picker: 'system', sources: [] }],
    ['no picker', { sources: [] }],
    ['no sources', { picker: 'app' }],
    ['an extra key', { picker: 'app', sources: [], more: true }],
    ['sources that are not a list', { picker: 'app', sources: screen }],
    [
      `more than ${String(SOURCE_LIMITS.sources)} sources`,
      { picker: 'app', sources: Array.from({ length: SOURCE_LIMITS.sources + 1 }, () => window) },
    ],
  ])('rejects %s', (_name, answer) => {
    expect(schema?.safeParse(answer).success).toBe(false)
  })
})

describe('captureSourceSchema', () => {
  it('accepts a screen with a thumbnail and a window without one', () => {
    expect(captureSourceSchema.safeParse(screen).success).toBe(true)
    expect(captureSourceSchema.safeParse(window).success).toBe(true)
  })

  it.each<[string, unknown]>([
    ['no id', { ...screen, id: undefined }],
    ['an id that is not a source', { ...screen, id: 'tab:1:1' }],
    ['an id with a path in it', { ...screen, id: 'screen:../../x:0' }],
    ['an unknown kind', { ...screen, kind: 'tab' }],
    ['an empty name', { ...screen, name: '' }],
    ['a name that is too long', { ...screen, name: 'x'.repeat(SOURCE_LIMITS.nameLength + 1) }],
    ['a display id that is not text', { ...screen, displayId: 7 }],
    ['a display id that is too long', { ...screen, displayId: '1'.repeat(41) }],
    ['a thumbnail that is not a data URL', { ...screen, thumbnail: 'https://example.com/a.jpg' }],
    ['no thumbnail key (null is the answer for "none")', { ...screen, thumbnail: undefined }],
    ['an extra key', { ...screen, appIcon: null }],
  ])('rejects %s', (_name, source) => {
    expect(captureSourceSchema.safeParse(source).success).toBe(false)
  })
})

describe('captureSourceIdSchema', () => {
  it.each(['screen:0:0', 'screen:1:0', 'window:263156:0', 'window:13566050:1', 'screen:-1:0'])(
    'accepts %s',
    (id) => {
      expect(captureSourceIdSchema.safeParse(id).success).toBe(true)
    },
  )

  it.each([
    '',
    'screen',
    'screen:0',
    'screen:a:0',
    'tab:1:1',
    'window:1:0:0',
    ' screen:0:0',
    'screen:0:0\n',
    'screen:1e3:0',
  ])('rejects %j', (id) => {
    expect(captureSourceIdSchema.safeParse(id).success).toBe(false)
  })
})

describe('thumbnailSchema', () => {
  it('takes a JPEG as a data URL, and nothing that could load something', () => {
    expect(thumbnailSchema.safeParse(JPEG).success).toBe(true)
    for (const other of [
      'data:image/png;base64,iVBORw0KGgo=',
      'data:image/svg+xml;base64,PHN2Zy8+',
      'data:text/html;base64,PGI+',
      'data:image/jpeg,raw',
      'blob:app://keyrec/1',
      'app://keyrec/x.jpg',
    ]) {
      expect(thumbnailSchema.safeParse(other).success).toBe(false)
    }
  })

  it('stops at the size that the contract allows', () => {
    const base = 'data:image/jpeg;base64,'
    const longest = `${base}${'A'.repeat(SOURCE_LIMITS.thumbnailLength - base.length)}`
    expect(thumbnailSchema.safeParse(longest).success).toBe(true)
    expect(thumbnailSchema.safeParse(`${longest}A`).success).toBe(false)
  })
})

describe('the vocabulary', () => {
  it('names the two kinds, and a thumbnail box of 148 by 84', () => {
    expect([...CAPTURE_SOURCE_KINDS]).toEqual(['screen', 'window'])
    expect(SOURCE_THUMBNAIL_SIZE).toEqual({ width: 148, height: 84 })
  })
})
