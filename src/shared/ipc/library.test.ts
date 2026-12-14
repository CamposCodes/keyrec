import { describe, expect, it } from 'vitest'
import { buildRegistry, checkSamples, expectedApiKeys, type InvokeChannelInfo } from './core'
import * as libraryDomain from './library'
import {
  AUDIO_TRACKS,
  LIBRARY_LIMITS,
  LIVE_RECORDING_STATUSES,
  RECORDING_STATUSES,
  recordingIdSchema,
  recordingSchema,
  searchHitSchema,
  SOURCE_KINDS,
} from './library'

// The `library` IPC domain (STO-02). The generic contract suite (TEST-05) will check every domain;
// this is the check for this one with the checker that ARCH-06 ships, and for the rules that are
// particular to it: the defaults of a request, and that no response can carry a path.

const registry = buildRegistry({ './library.ts': libraryDomain.contract })

function channel(name: string): InvokeChannelInfo {
  const info = registry.invoke.get(name)
  if (info === undefined) throw new Error(`no channel ${name}`)
  return info
}

const recording = {
  id: '5eed0000-0000-4000-8000-000000000007',
  title: 'Planejamento do lançamento em São Paulo',
  fileName: 'video.mp4',
  createdAt: 1_791_374_400_000,
  updatedAt: 1_791_378_600_000,
  durationMs: 4_200_000,
  fileSize: 512_345_678,
  container: 'mp4',
  videoCodec: 'h264',
  audioTracks: ['mic', 'system'],
  sourceKind: 'window',
  sourceLabel: 'Slides',
  status: 'finalized',
  transcript: {
    status: 'done',
    model: 'base',
    language: 'pt',
    durationMs: 4_200_000,
    wordCount: 40,
    createdAt: 1_791_378_720_000,
    error: null,
  },
}

describe('the library IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './library.ts': libraryDomain })).toEqual([])
  })

  it('declares three reads, three actions on a recording, and the crash recovery notice with its discard', () => {
    expect([...registry.invoke.keys()]).toEqual([
      'library.list',
      'library.get',
      'library.search',
      'library.open',
      'library.reveal',
      'library.trash',
      'library.takeRecovered',
      'library.discardRecovered',
    ])
    expect([...registry.events.keys()]).toEqual(['library.recovered'])
    expect(expectedApiKeys(registry)).toEqual({
      library: [
        'discardRecovered',
        'get',
        'list',
        'onRecovered',
        'open',
        'reveal',
        'search',
        'takeRecovered',
        'trash',
      ],
    })
  })
})

describe('the actions on the file of a recording (STO-03)', () => {
  const ACTIONS = [
    'library.get',
    'library.open',
    'library.reveal',
    'library.trash',
    'library.discardRecovered',
  ] as const

  it.each(ACTIONS)('%s takes a recording id and nothing else', (name) => {
    const { request } = channel(name)

    expect(request.safeParse({ id: 'rec-001' }).success).toBe(true)
    expect(request.safeParse({ id: '5eed0000-0000-4000-8000-000000000001' }).success).toBe(true)
    expect(request.safeParse({}).success).toBe(false)
    expect(request.safeParse(undefined).success).toBe(false)
    expect(request.safeParse('rec-001').success).toBe(false)
  })

  it.each(ACTIONS)('%s refuses a request that carries a path, under any name', (name) => {
    const { request } = channel(name)

    for (const key of ['path', 'filePath', 'file', 'folder', 'target']) {
      expect(
        request.safeParse({ id: 'rec-001', [key]: '/home/user/video.webm' }).success,
        key,
      ).toBe(false)
    }
    expect(request.safeParse({ path: '/home/user/video.webm' }).success).toBe(false)
  })

  it.each(ACTIONS)('%s refuses an id that could name a path', (name) => {
    const { request } = channel(name)

    for (const id of ['../x', '..', 'a/b', 'a\\b', 'C:\\Windows', '/etc/passwd', '.hidden', '']) {
      expect(request.safeParse({ id }).success, id).toBe(false)
    }
  })

  it('answers library.open with whether the system opened it, and nothing else', () => {
    const { response } = channel('library.open')

    expect(response.safeParse({ opened: true }).success).toBe(true)
    expect(response.safeParse({ opened: false }).success).toBe(true)
    expect(response.safeParse({}).success).toBe(false)
    expect(response.safeParse({ opened: 'yes' }).success).toBe(false)
    // No path can ride along with the answer.
    expect(response.safeParse({ opened: true, path: '/home/user/video.webm' }).success).toBe(false)
    expect(response.safeParse(undefined).success).toBe(false)
  })

  it.each(['library.reveal', 'library.trash'])('answers %s with nothing', (name) => {
    const { response } = channel(name)

    expect(response.safeParse(undefined).success).toBe(true)
    expect(response.safeParse(null).success).toBe(false)
    expect(response.safeParse({}).success).toBe(false)
    expect(response.safeParse({ path: '/home/user/video.webm' }).success).toBe(false)
  })
})

describe('library.list', () => {
  const { request, response } = channel('library.list')

  it('is the first page of everything, newest first, when it has no argument', () => {
    expect(request.parse(undefined)).toEqual({ order: 'newest', limit: 50, offset: 0 })
    expect(request.parse({})).toEqual({ order: 'newest', limit: 50, offset: 0 })
  })

  it('keeps what it is given and fills in the rest', () => {
    expect(
      request.parse({
        status: ['finalized'],
        createdFrom: 5,
        createdBefore: 9,
        order: 'oldest',
        limit: 200,
      }),
    ).toEqual({
      status: ['finalized'],
      createdFrom: 5,
      createdBefore: 9,
      order: 'oldest',
      limit: 200,
      offset: 0,
    })
    expect(request.parse({ limit: 5 })).toEqual({ order: 'newest', limit: 5, offset: 0 })
  })

  it('takes no more than 200 recordings at a time, and no unknown key', () => {
    expect(request.safeParse({ limit: LIBRARY_LIMITS.listLimit }).success).toBe(true)
    expect(request.safeParse({ limit: LIBRARY_LIMITS.listLimit + 1 }).success).toBe(false)
    expect(request.safeParse({ limit: 10, extra: true }).success).toBe(false)
    // ... and no request can ask for the deleted ones.
    expect(request.safeParse({ status: ['deleted'] }).success).toBe(false)
    expect(request.safeParse({ status: ['recording', 'finalized', 'missing'] }).success).toBe(true)
  })

  it('answers with recordings, the total count and the total bytes over all pages', () => {
    const totals = { totalCount: 1, totalBytes: 2048 }
    expect(response.safeParse({ items: [recording], total: 1, ...totals }).success).toBe(true)
    expect(response.safeParse({ items: [], total: 0, totalCount: 0, totalBytes: 0 }).success).toBe(
      true,
    )
    expect(response.safeParse({ items: [recording], ...totals }).success).toBe(false)
    expect(response.safeParse({ items: [recording], total: 1 }).success).toBe(false)
    expect(
      response.safeParse({ items: [recording], total: 1, totalCount: 1, totalBytes: -1 }).success,
    ).toBe(false)
    expect(
      response.safeParse({ items: [recording], total: 1, totalCount: 1, totalBytes: 1.5 }).success,
    ).toBe(false)
    expect(response.safeParse({ items: [recording], total: -1, ...totals }).success).toBe(false)
    expect(
      response.safeParse({
        items: Array.from({ length: 201 }, () => recording),
        total: 201,
        totalCount: 201,
        totalBytes: 0,
      }).success,
    ).toBe(false)
  })
})

describe('library.get', () => {
  const { request, response } = channel('library.get')

  it('answers a recording, or null when there is none', () => {
    expect(response.safeParse(recording).success).toBe(true)
    expect(response.safeParse(null).success).toBe(true)
    expect(response.safeParse(undefined).success).toBe(false)
  })

  it('takes an id and nothing else', () => {
    expect(request.safeParse({ id: 'abc' }).success).toBe(true)
    expect(request.safeParse({ id: 'abc', also: 1 }).success).toBe(false)
    expect(request.safeParse('abc').success).toBe(false)
  })
})

describe('library.search', () => {
  const { request, response } = channel('library.search')

  it('takes the text, 20 results from the start by default, and a text of any length up to 200', () => {
    expect(request.parse({ query: 'lançamento' })).toEqual({
      query: 'lançamento',
      limit: 20,
      offset: 0,
    })
    expect(request.safeParse({ query: '' }).success).toBe(true)
    expect(request.safeParse({ query: 'x'.repeat(200) }).success).toBe(true)
    expect(request.safeParse({ query: 'x'.repeat(201) }).success).toBe(false)
    expect(request.safeParse({ query: 'x', limit: 100 }).success).toBe(true)
    expect(request.safeParse({ query: 'x', limit: 101 }).success).toBe(false)
  })

  it('answers hits, each a recording with the pieces of a quotation, and whether there is more', () => {
    const hit = {
      recording,
      snippet: [
        { text: 'Vamos falar do ', match: false },
        { text: 'lançamento', match: true },
      ],
    }

    expect(response.safeParse({ hits: [hit], hasMore: false }).success).toBe(true)
    expect(response.safeParse({ hits: [], hasMore: true }).success).toBe(true)
    expect(response.safeParse({ hits: [hit] }).success).toBe(false)
    expect(
      response.safeParse({ hits: [{ ...hit, snippet: [{ text: 'x' }] }], hasMore: false }).success,
    ).toBe(false)
  })
})

describe('what a response can carry', () => {
  it('has no path in a recording: a path is rejected, wherever it is put', () => {
    for (const key of ['filePath', 'thumbPath', 'jsonPath', 'path']) {
      expect(
        recordingSchema.safeParse({ ...recording, [key]: '/home/user/video.webm' }).success,
        key,
      ).toBe(false)
    }
    expect(
      recordingSchema.safeParse({
        ...recording,
        transcript: { ...recording.transcript, jsonPath: '/a/b.json' },
      }).success,
    ).toBe(false)
    expect(
      searchHitSchema.safeParse({ recording: { ...recording, filePath: '/a' }, snippet: [] })
        .success,
    ).toBe(false)
  })

  it('knows the statuses, the tracks and the kinds of source', () => {
    expect(RECORDING_STATUSES).toEqual(['recording', 'finalized', 'missing', 'deleted'])
    expect(LIVE_RECORDING_STATUSES).toEqual(['recording', 'finalized', 'missing'])
    expect(AUDIO_TRACKS).toEqual(['mic', 'system'])
    expect(SOURCE_KINDS).toEqual(['screen', 'window', 'region', 'audio', 'import'])
    expect(recordingSchema.safeParse({ ...recording, status: 'archived' }).success).toBe(false)
    // A deleted recording is a tombstone that stays in main: no response can carry one.
    expect(recordingSchema.safeParse({ ...recording, status: 'deleted' }).success).toBe(false)
    expect(recordingSchema.safeParse({ ...recording, audioTracks: ['phone'] }).success).toBe(false)
    expect(recordingSchema.safeParse({ ...recording, sourceKind: 'tv' }).success).toBe(false)
    expect(recordingSchema.safeParse({ ...recording, sourceKind: null }).success).toBe(true)
  })

  it('takes a transcript that failed, with its code and no language', () => {
    const failed = {
      ...recording,
      transcript: {
        ...recording.transcript,
        status: 'error',
        error: 'TRX_E_WHISPER_FAILED',
        language: null,
        wordCount: 0,
      },
    }

    expect(recordingSchema.safeParse(failed).success).toBe(true)
    expect(
      recordingSchema.safeParse({
        ...recording,
        transcript: { ...recording.transcript, status: 'running' },
      }).success,
    ).toBe(false)
  })
})

describe('recordingIdSchema', () => {
  it.each([
    '5eed0000-0000-4000-8000-000000000001',
    '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11',
    'rec-001',
    'session_2026-11-28',
    'A',
    '9',
    'x'.repeat(64),
  ])('accepts %j', (id) => {
    expect(recordingIdSchema.safeParse(id).success).toBe(true)
  })

  it.each([
    '',
    '-leading',
    '_leading',
    '.hidden',
    'with space',
    'a/b',
    'a\\b',
    '..',
    '../x',
    'C:\\x',
    'a.b',
    'a:b',
    'new\nline',
    'x'.repeat(65),
    'ção',
  ])('refuses %j', (id) => {
    expect(recordingIdSchema.safeParse(id).success).toBe(false)
  })
})
