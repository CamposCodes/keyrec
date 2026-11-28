import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import whisperPin from '../../../resources/whisper/VERSION.json'
import { FIXTURES, lf } from './helpers'

// The canned output of whisper-cli (tests/fixtures/whisper) against the shape that whisper.cpp v1.9.6
// writes (examples/cli/cli.cpp, `output_json`, read at the commit pinned in resources/whisper/VERSION.json
// and checked against runs of the real tiny model on the media fixtures). TRX-09's parser reads this
// shape, and the stub of whisper-cli writes it, so a fixture that drifts from the real binary fails here
// first.

const WHISPER = join(FIXTURES, 'whisper')
const read = (name: string): string => lf(readFileSync(join(WHISPER, name), 'utf8'))

/** `HH:MM:SS,mmm` for a time in milliseconds, as `to_timestamp(t, true)` writes it. */
function timestamp(ms: number): string {
  const pad = (value: number, width = 2): string => String(value).padStart(width, '0')
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  const seconds = Math.floor((ms % 60_000) / 1000)
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(ms % 1000, 3)}`
}

const TIMESTAMP = /^\d{2}:\d{2}:\d{2},\d{3}$/
const span = z.strictObject({ from: z.int().nonnegative(), to: z.int().nonnegative() })
const stamps = z.strictObject({
  from: z.string().regex(TIMESTAMP),
  to: z.string().regex(TIMESTAMP),
})
const dimensions = z.strictObject({
  ctx: z.int(),
  state: z.int(),
  head: z.int(),
  layer: z.int(),
})
// Written by `-ojf` only. The times of a token are there when the token has them.
const token = z.strictObject({
  text: z.string(),
  timestamps: stamps.optional(),
  offsets: span.optional(),
  id: z.int(),
  p: z.number(),
  t_dtw: z.number(),
})
const segment = z.strictObject({
  timestamps: stamps,
  offsets: span,
  text: z.string(),
  tokens: z.array(token).optional(),
})
/** What `output_json` writes: `-oj` and `-ojf`. */
const whisperJson = z.strictObject({
  systeminfo: z.string().min(1),
  model: z.strictObject({
    type: z.string(),
    multilingual: z.boolean(),
    vocab: z.int(),
    audio: dimensions,
    text: dimensions,
    mels: z.int(),
    ftype: z.int(),
  }),
  params: z.strictObject({ model: z.string(), language: z.string(), translate: z.boolean() }),
  result: z.strictObject({ language: z.string().min(2) }),
  transcription: z.array(segment),
})

type WhisperJson = z.infer<typeof whisperJson>

const CANNED = ['en', 'pt-BR', 'empty', 'long'] as const
const documents = Object.fromEntries(
  CANNED.map((name) => [name, JSON.parse(read(`${name}.json`)) as unknown]),
) as Record<(typeof CANNED)[number], unknown>

describe('the canned whisper-cli output', () => {
  it.each(CANNED)('%s.json has the shape that output_json writes', (name) => {
    const parsed = whisperJson.parse(documents[name])

    expect(Object.keys(parsed)).toEqual([
      'systeminfo',
      'model',
      'params',
      'result',
      'transcription',
    ])
    for (const entry of parsed.transcription) {
      // `text` follows the times, and the tokens (-ojf) come after it.
      expect(Object.keys(entry).slice(0, 3)).toEqual(['timestamps', 'offsets', 'text'])
      for (const item of entry.tokens ?? []) {
        expect(Object.keys(item)).toEqual(
          item.offsets
            ? ['text', 'timestamps', 'offsets', 'id', 'p', 't_dtw']
            : ['text', 'id', 'p', 't_dtw'],
        )
      }
    }
  })

  it.each(CANNED)('%s.json writes every time twice, as a clock and as milliseconds', (name) => {
    const parsed = whisperJson.parse(documents[name])
    let previousEnd = 0

    for (const entry of parsed.transcription) {
      expect(entry.timestamps.from).toBe(timestamp(entry.offsets.from))
      expect(entry.timestamps.to).toBe(timestamp(entry.offsets.to))
      expect(entry.offsets.from).toBeGreaterThanOrEqual(previousEnd)
      expect(entry.offsets.to).toBeGreaterThan(entry.offsets.from)
      previousEnd = entry.offsets.to
      for (const item of entry.tokens ?? []) {
        if (item.offsets && item.timestamps) {
          expect(item.timestamps.from).toBe(timestamp(item.offsets.from))
          expect(item.timestamps.to).toBe(timestamp(item.offsets.to))
        }
      }
    }
  })

  it('en.json is the transcription of the 11 s speech fixture: one segment with its tokens', () => {
    const parsed = whisperJson.parse(documents.en)
    const [only, ...others] = parsed.transcription
    const tokens = only?.tokens ?? []

    expect(others).toHaveLength(0)
    expect(only?.text).toBe(
      ' And so, my fellow Americans, ask not what your country can do for you, ask what you can do for your country.',
    )
    expect(only?.offsets).toEqual({ from: 0, to: 10_560 })
    expect(parsed.result.language).toBe('en')
    expect(parsed.params).toEqual({ model: 'ggml-tiny.bin', language: 'auto', translate: false })
    // The special tokens that a parser has to leave out of the words: the start and a timestamp token.
    expect(tokens[0]?.text).toBe('[_BEG_]')
    expect(tokens.at(-1)?.text).toMatch(/^\[_TT_\d+\]$/)
    expect(tokens.map((item) => item.text).filter((text) => text.startsWith('['))).toHaveLength(2)
  })

  it('pt-BR.json has Portuguese text with diacritics, four segments and a detected language of pt', () => {
    const parsed = whisperJson.parse(documents['pt-BR'])
    const text = parsed.transcription.map((entry) => entry.text).join('')

    expect(parsed.transcription).toHaveLength(4)
    expect(parsed.result.language).toBe('pt')
    for (const word of [
      'Olá',
      'é',
      'gravação',
      'transcrição',
      'coração',
      'ação',
      'café',
      'atenção',
    ]) {
      expect(text).toContain(word)
    }
    // Every segment starts with the space whisper puts in front of the text.
    for (const entry of parsed.transcription) expect(entry.text.startsWith(' ')).toBe(true)
    // A token can end in the middle of a word, and the text of the segment is the tokens put together.
    for (const entry of parsed.transcription) {
      const joined = (entry.tokens ?? [])
        .map((item) => item.text)
        .filter((piece) => !piece.startsWith('['))
        .join('')
      expect(joined).toBe(entry.text)
    }
  })

  it('empty.json is what whisper-cli writes for audio under 100 ms: no segments', () => {
    const parsed = whisperJson.parse(documents.empty)

    expect(parsed.transcription).toEqual([])
    expect(parsed.result.language).toBe('en')
  })

  it('long.json has 300 segments in Portuguese, one after the other, and no tokens (-oj)', () => {
    const parsed = whisperJson.parse(documents.long)

    expect(parsed.transcription).toHaveLength(300)
    expect(parsed.result.language).toBe('pt')
    expect(parsed.transcription.every((entry) => entry.tokens === undefined)).toBe(true)
    expect(parsed.transcription[0]?.offsets.from).toBe(0)
    expect(parsed.transcription.at(-1)?.timestamps.to).toBe('00:24:42,000')
    // Segments of different length, none of them empty, and diacritics all along.
    const lengths = new Set(
      parsed.transcription.map((entry) => entry.offsets.to - entry.offsets.from),
    )
    expect(lengths.size).toBeGreaterThan(1)
    expect(parsed.transcription.every((entry) => entry.text.trim() !== '')).toBe(true)
    expect(
      parsed.transcription.filter((entry) => /[çãéóú]/.test(entry.text)).length,
    ).toBeGreaterThan(200)
  })

  it('describes the model that wrote it: the pinned tiny model, multilingual, with its real sizes', () => {
    for (const name of CANNED) {
      const parsed: WhisperJson = whisperJson.parse(documents[name])

      expect(parsed.model).toEqual({
        type: 'tiny',
        multilingual: true,
        vocab: 51_865,
        audio: { ctx: 1500, state: 384, head: 6, layer: 4 },
        text: { ctx: 448, state: 384, head: 6, layer: 4 },
        mels: 80,
        ftype: 1,
      })
    }
  })

  it('holds no path of the machine that captured it', () => {
    const files = readdirSync(WHISPER)

    expect(files.length).toBeGreaterThanOrEqual(6)
    for (const file of files) {
      expect(read(file), file).not.toMatch(
        /[A-Za-z]:\\(Users|Windows)|\/(Users|home)\/|AppData|scratchpad/,
      )
    }
  })

  it('is small enough for the 5 MB budget of the fixture corpus', () => {
    const bytes = readdirSync(WHISPER).reduce(
      (total, file) => total + statSync(join(WHISPER, file)).size,
      0,
    )

    expect(bytes).toBeLessThan(150 * 1024)
  })
})

describe('the captured stderr of whisper-cli (progress-v1.9.6.txt)', () => {
  const lines = read('progress-v1.9.6.txt').split('\n')
  const progress = lines.filter((line) => line.includes('progress ='))

  it('is the stderr of a run of whisper.cpp v1.9.6 with --print-progress on 77 s of audio', () => {
    expect(whisperPin.whisperCpp.tag).toBe('v1.9.6')
    expect(lines).toContain(
      "main: processing 'long.wav' (1232000 samples, 77.0 sec), 4 threads, 1 processors, 5 beams + best of 5, lang = auto, task = transcribe, timestamps = 1 ...",
    )
    expect(
      lines.some((line) =>
        /^whisper_init_from_file_with_params_no_state: loading model from '/.test(line),
      ),
    ).toBe(true)
    expect(lines.at(-1)).toBe('')
  })

  it('has one progress line per window, in the format of whisper_print_progress_callback', () => {
    const values = progress.map((line) => {
      const match = /^whisper_print_progress_callback: progress = ([ \d]{2}\d)%$/.exec(line)
      expect(match, line).not.toBeNull()
      return Number(match?.[1])
    })

    expect(values).toEqual([28, 57, 85, 100])
    // Padded to three characters, so that the percent signs line up.
    expect(progress[0]).toBe('whisper_print_progress_callback: progress =  28%')
    expect(progress.at(-1)).toBe('whisper_print_progress_callback: progress = 100%')
  })

  it('has the language line after the processing line and before the first progress line', () => {
    const detected = lines.findIndex((line) => line.includes('auto-detected language'))

    expect(lines[detected]).toBe(
      'whisper_full_with_state: auto-detected language: en (p = 0.979171)',
    )
    expect(detected).toBeGreaterThan(lines.findIndex((line) => line.startsWith('main: processing')))
    expect(detected).toBeLessThan(lines.findIndex((line) => line.includes('progress =')))
  })

  it('names no path of the machine that captured it, apart from the neutral one of the backend', () => {
    expect(lines.find((line) => line.startsWith('load_backend:'))).toBe(
      'load_backend: loaded CPU backend from C:\\keyrec\\resources\\whisper\\win32-x64\\ggml-cpu-cascadelake.dll',
    )
  })
})

describe('the captured usage text of whisper-cli (help-v1.9.6.txt)', () => {
  const help = read('help-v1.9.6.txt')

  it('starts with a blank line and the usage line, as whisper_print_usage prints them', () => {
    expect(help.startsWith('\nusage: whisper-cli [options] file0 file1 ...\n')).toBe(true)
    expect(help).toContain('supported audio formats: flac, mp3, ogg, wav')
    expect(help).toContain('Voice Activity Detection (VAD) options:')
  })

  it('does not list a -vad option: docs/plan/03 section 3 has the flag wrong, it is --vad', () => {
    expect(help).toMatch(/^ +--vad +\[false {2}\] enable Voice Activity Detection/m)
    expect(help).not.toMatch(/^ +-vad[ ,]/m)
  })
})
