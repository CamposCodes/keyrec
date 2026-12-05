import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LineSplitter, parseStderrLine, parseStdoutLine } from './progress-parser'

// TRX-09: the parser held to the stderr of the pinned whisper-cli (v1.9.6), captured by TRX-04.

const FIXTURE = join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures', 'whisper')

describe('the whisper-cli progress parser (v1.9.6 fixture)', () => {
  const lines = readFileSync(join(FIXTURE, 'progress-v1.9.6.txt'), 'utf8').split('\n')
  const events = lines.map(parseStderrLine).filter((event) => event !== undefined)

  it('reads every progress line of the capture, in order', () => {
    expect(events.filter((e) => e.type === 'progress').map((e) => e.pct)).toEqual([28, 57, 85, 100])
  })

  it('reads the detected language and its probability', () => {
    expect(events).toContainEqual({ type: 'language', language: 'en', probability: 0.979171 })
  })

  it('sees the start of decoding', () => {
    expect(events.some((event) => event.type === 'processing')).toBe(true)
  })

  it('drops the CR of Windows line endings', () => {
    expect(parseStderrLine('whisper_print_progress_callback: progress =   5%\r')).toEqual({
      type: 'progress',
      pct: 5,
    })
  })

  it('ignores the other lines', () => {
    expect(parseStderrLine('whisper_model_load: n_vocab       = 51865')).toBeUndefined()
    expect(parseStderrLine('')).toBeUndefined()
  })
})

describe('the stdout segment parser', () => {
  it('reads a segment line', () => {
    expect(parseStdoutLine('[00:00:00.000 --> 00:00:10.560]   And so, my fellow\r')).toEqual({
      type: 'segment',
      text: 'And so, my fellow',
    })
  })

  it('skips markers and other lines', () => {
    expect(parseStdoutLine('[00:00:00.000 --> 00:00:01.000]   [BLANK_AUDIO]')).toBeUndefined()
    expect(parseStdoutLine('hello')).toBeUndefined()
  })
})

describe('LineSplitter', () => {
  it('joins chunks into lines and flushes the rest at the end', () => {
    const seen: string[] = []
    const splitter = new LineSplitter((line) => seen.push(line))
    splitter.push('ab')
    splitter.push('c\nde\nf')
    splitter.end()
    expect(seen).toEqual(['abc', 'de', 'f'])
  })

  it('cuts a line that never ends', () => {
    const seen: string[] = []
    const splitter = new LineSplitter((line) => seen.push(line), 4)
    splitter.push('abcdefgh')
    expect(seen).toEqual(['abcdefgh'])
  })
})
