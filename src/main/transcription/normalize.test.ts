import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { segmentSchema } from '../../shared/transcription/types'
import { countWords, numberSegments, parseWhisperJson, segmentsOf } from './normalize'

const FIXTURE = join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures', 'whisper')
const read = (name: string): string => readFileSync(join(FIXTURE, name), 'utf8')

describe('the whisper JSON normalizer', () => {
  it('turns the -ojf file into valid segments with words', () => {
    const segments = numberSegments(segmentsOf(parseWhisperJson(read('en.json'))))
    expect(segments.length).toBeGreaterThan(0)
    for (const segment of segments) expect(segmentSchema.safeParse(segment).success).toBe(true)
    const first = segments[0]
    expect(first?.text.startsWith('And so')).toBe(true)
    expect(first?.words?.[0]?.text).toBe('And')
    expect(first?.words?.some((word) => /^\[_/.test(word.text))).toBe(false)
    expect(countWords(segments)).toBeGreaterThan(10)
  })

  it('merges tokens into whole words', () => {
    const json = parseWhisperJson(
      JSON.stringify({
        transcription: [
          {
            offsets: { from: 0, to: 1000 },
            text: ' Hello world',
            tokens: [
              { text: '[_BEG_]', offsets: { from: 0, to: 0 }, p: 1 },
              { text: ' Hel', offsets: { from: 0, to: 200 }, p: 0.5 },
              { text: 'lo', offsets: { from: 200, to: 400 }, p: 1 },
              { text: ' world', offsets: { from: 500, to: 900 }, p: 0.9 },
              { text: ' x', p: 0.9 },
              { text: '[_TT_50]', offsets: { from: 1000, to: 1000 }, p: 1 },
            ],
          },
        ],
      }),
    )
    const [segment] = segmentsOf(json)
    expect(segment?.words).toEqual([
      { text: 'Hello', startMs: 0, endMs: 400, p: 0.75 },
      { text: 'world', startMs: 500, endMs: 900, p: 0.9 },
    ])
  })

  it('drops blank-audio segments and sorts merged runs', () => {
    const json = parseWhisperJson(
      JSON.stringify({
        transcription: [
          { offsets: { from: 5000, to: 6000 }, text: ' later' },
          { offsets: { from: 0, to: 1000 }, text: ' [BLANK_AUDIO]' },
          { offsets: { from: 1000, to: 2000 }, text: ' first' },
        ],
      }),
    )
    expect(numberSegments(segmentsOf(json))).toEqual([
      { id: 0, startMs: 1000, endMs: 2000, text: 'first' },
      { id: 1, startMs: 5000, endMs: 6000, text: 'later' },
    ])
  })

  it('refuses a cut file with TRX_E_BAD_OUTPUT', () => {
    const text = read('en.json')
    expect(() => parseWhisperJson(text.slice(0, text.length / 2))).toThrow(
      expect.objectContaining({ code: 'TRX_E_BAD_OUTPUT' }),
    )
    expect(() => parseWhisperJson('{"x":1}')).toThrow(
      expect.objectContaining({ code: 'TRX_E_BAD_OUTPUT' }),
    )
  })

  it('gives no segments for the empty capture', () => {
    expect(segmentsOf(parseWhisperJson(read('empty.json')))).toEqual([])
  })
})
