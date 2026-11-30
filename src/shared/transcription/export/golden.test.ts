import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  FIXTURES_DIR,
  readCatalog,
  readFixture,
  sha256,
} from '../../../../scripts/test-fixtures/gen-media.mjs'
import { transcriptSchema, type ExportFormat, type Transcript } from '../types'
import {
  SUBTITLE_MAX_LINE_LENGTH,
  SUBTITLE_MAX_LINES,
  exportSrt,
  exportTranscript,
  exportTxt,
  type ExportOptions,
} from './index'
import { graphemeLength } from './text'
import { parseSrt } from './srt-parser.testkit'
import { LABELS_EN, LABELS_PT } from './transcript.testkit'
import { parseVtt } from './vtt-parser.testkit'

// Golden files (TRX-08): each exporter's output for fixed transcripts, compared byte for byte with
// the files of tests/fixtures/transcription. They are the specification that a person can read:
// open pt-BR.srt next to pt-BR.transcript.json to see what a format does with a long sentence, a
// speaker change, a URL or a pause.
//
//   pt-BR      12 segments, two speakers, word times on most, diacritics, characters that formats
//              treat as markup (< & > --> * _), a URL longer than a line, a pause of 2 s and more,
//              a segment of no length
//   en         a translation: no speakers, no word times, long sentences cut by length
//   long-300   300 segments (a long meeting), a silence of 40 minutes that takes the timeline
//              past one hour; its text export has timestamps
//   empty      no speech: the files that have anything to hold. An empty SRT and an empty text
//              file are 0 bytes, which a fixture cannot be, so they are asserted here instead.
//
// Every subtitle golden is also read back by the strict parsers of the testkits and held to the
// line-length rules, so a golden that is not a valid file is not accepted just because the exporter
// writes it. (tests of the exporters that need no file are in the other files of this folder.)
//
// To change an exporter on purpose, run
//   UPDATE_GOLDEN=1 npx vitest run --project node src/shared/transcription/export/golden.test.ts
// read the diff of tests/fixtures/transcription, and commit it with tests/fixtures/catalog.json,
// where the run records the new sizes and SHA-256 of the files. It refuses to run on CI.

const UPDATE = process.env.UPDATE_GOLDEN === '1'

interface Case {
  name: string
  /** Formats that have a golden file. */
  formats: readonly ExportFormat[]
  options: ExportOptions
}

const ALL: readonly ExportFormat[] = ['srt', 'vtt', 'txt', 'md']
const PT_BR: Case = {
  name: 'pt-BR',
  formats: ALL,
  options: { speakerLabels: LABELS_PT, title: 'Reunião de produto: lançamento' },
}
const EN: Case = {
  name: 'en',
  formats: ALL,
  options: { speakerLabels: LABELS_EN, title: 'Weekly "sync" call' },
}
const LONG: Case = {
  name: 'long-300',
  formats: ALL,
  options: { speakerLabels: LABELS_PT, title: 'Reunião longa', timestamps: true },
}
const EMPTY: Case = {
  name: 'empty',
  formats: ['vtt', 'md'],
  options: { speakerLabels: LABELS_EN, title: 'Silence' },
}
const CASES: readonly Case[] = [PT_BR, EN, LONG, EMPTY]

const FORMAT_NAMES: Record<ExportFormat, string> = {
  srt: 'SubRip (.srt)',
  vtt: 'WebVTT (.vtt)',
  txt: 'plain text (.txt)',
  md: 'Markdown (.md)',
}

const INPUT_DESCRIPTIONS: Record<string, string> = {
  'pt-BR':
    'A short Brazilian Portuguese meeting as a Transcript (TRX-08): two speakers, word times on most segments, diacritics, a long sentence cut at a comma, a URL longer than a line, characters that SRT, VTT and Markdown treat as markup, a pause of more than 2 s and a segment of no length. The input of the pt-BR goldens.',
  en: 'The English translation of a Portuguese call as a Transcript (TRX-08): translated, no speakers, no word times, long sentences that are cut by length, a pause of more than 2 s and a segment of no length. The input of the en goldens.',
  empty:
    'A Transcript with no segments (TRX-08): a recording in which no speech was found. The input of the empty goldens.',
  'long-300':
    '300 segments of a long Brazilian Portuguese meeting as a Transcript (TRX-08): two speakers, word times on 60% of the segments, pauses of 2 s and more, a silence of 40 minutes that takes the timeline past one hour, and a segment of no length. The input of the long-300 goldens.',
}

const INPUT_SOURCES: Record<string, string> = {
  'pt-BR': 'Hand-written for KEYREC (TRX-08)',
  en: 'Hand-written for KEYREC (TRX-08)',
  empty: 'Hand-written for KEYREC (TRX-08)',
  'long-300':
    'Generated for KEYREC (TRX-08) by a deterministic script with a fixed seed, from sentences written for it. The script is not kept: the file is the fixture.',
}
const GOLDEN_SOURCE =
  'Output of the TRX-08 exporters (src/shared/transcription/export), read through by hand and held byte for byte by golden.test.ts'

const goldenPath = (name: string, format: ExportFormat): string => `transcription/${name}.${format}`
const inputPath = (name: string): string => `transcription/${name}.transcript.json`

function readTranscript(name: string): Transcript {
  return transcriptSchema.parse(JSON.parse(readFixture(inputPath(name)).toString('utf8')))
}

function render(item: Case, format: ExportFormat): string {
  return exportTranscript(format, readTranscript(item.name), item.options)
}

// With UPDATE_GOLDEN=1: write the golden files, and record the size and SHA-256 of them and of the
// inputs in the catalog (a new entry gets the description and the source below).
function updateGoldens(): void {
  if (process.env.CI !== undefined && process.env.CI !== '' && process.env.CI !== 'false') {
    throw new Error('UPDATE_GOLDEN rewrites the golden files and must not run on CI')
  }
  const written: [path: string, description: string, source: string][] = []
  for (const item of CASES) {
    written.push([
      inputPath(item.name),
      INPUT_DESCRIPTIONS[item.name] ?? '',
      INPUT_SOURCES[item.name] ?? '',
    ])
    for (const format of item.formats) {
      const path = goldenPath(item.name, format)
      writeFileSync(join(FIXTURES_DIR, path), Buffer.from(render(item, format), 'utf8'))
      written.push([
        path,
        `The ${FORMAT_NAMES[format]} export of ${inputPath(item.name)} (TRX-08), compared byte for byte by src/shared/transcription/export/golden.test.ts. Reviewed by hand: change it only with the exporter.`,
        GOLDEN_SOURCE,
      ])
    }
  }
  const catalog = readCatalog()
  for (const [path, description, source] of written) {
    const bytes = readFixture(path)
    const before = catalog.fixtures[path]
    catalog.fixtures[path] = {
      committed: true,
      text: true,
      description: before?.description ?? description,
      bytes: bytes.length,
      sha256: sha256(bytes),
      source: before?.source ?? source,
      license: before?.license ?? 'MIT (this repository)',
    }
  }
  writeFileSync(join(FIXTURES_DIR, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`)
}

beforeAll(() => {
  if (UPDATE) updateGoldens()
})

describe('the input transcripts', () => {
  it.each(CASES.map((item) => item.name))('%s is a valid Transcript', (name) => {
    expect(() => readTranscript(name)).not.toThrow()
  })

  it('have the features that the goldens are meant to show', () => {
    const portuguese = readTranscript('pt-BR')
    const long = readTranscript('long-300')

    expect(readTranscript('empty').segments).toEqual([])
    expect(long.segments).toHaveLength(300)
    expect(new Set(portuguese.segments.map((segment) => segment.speaker))).toEqual(
      new Set(['me', 'others']),
    )
    expect(portuguese.segments.some((segment) => segment.words === undefined)).toBe(true)
    expect(portuguese.segments.some((segment) => segment.endMs === segment.startMs)).toBe(true)
    expect(portuguese.segments.some((segment) => /[ãçéô]/.test(segment.text))).toBe(true)
    expect(readTranscript('en').translated).toBe(true)
    expect(readTranscript('en').segments.some((segment) => segment.speaker !== undefined)).toBe(
      false,
    )
    expect(Math.max(...long.segments.map((segment) => segment.endMs))).toBeGreaterThan(3_600_000)
  })
})

// The scenarios of docs/plan/05 section 4.4 (EX-01 to EX-04: SRT, VTT, TXT and MD golden files
// with pt-BR diacritics and long lines). EX-05, the export dialog that writes a file, is the E2E
// of TRX-11 and TEST-09.
const SCENARIOS: Record<ExportFormat, string> = {
  srt: 'EX-01',
  vtt: 'EX-02',
  txt: 'EX-03',
  md: 'EX-04',
}

describe('the golden files', () => {
  const pairs = CASES.flatMap((item) =>
    item.formats.map((format) => ({
      scenario: SCENARIOS[format],
      name: item.name,
      format,
      item,
    })),
  )

  it.each(pairs)(
    '$scenario: $name has the $format export the exporter writes, byte for byte',
    ({ item, format }) => {
      const expected = readFixture(goldenPath(item.name, format))
      const actual = render(item, format)

      // The text first, for a diff that a person can read, and then the bytes.
      expect(actual).toBe(expected.toString('utf8'))
      expect(Buffer.from(actual, 'utf8').equals(expected)).toBe(true)
    },
  )

  it.each(pairs)(
    '$name.$format is UTF-8 with no byte order mark and no carriage return',
    ({ item, format }) => {
      const bytes = readFixture(goldenPath(item.name, format))

      expect([...bytes.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf])
      expect(bytes.includes(0x0d)).toBe(false)
      expect(bytes.at(-1)).toBe(0x0a)
      expect(bytes.toString('utf8').isWellFormed()).toBe(true)
      expect(bytes.toString('utf8')).not.toContain('\u{fffd}')
    },
  )

  it('has no golden for the formats of a transcript with no speech that would be empty', () => {
    expect(render(EMPTY, 'srt')).toBe('')
    expect(render(EMPTY, 'txt')).toBe('')
    expect(readFixture(goldenPath('empty', 'vtt')).toString('utf8')).toBe('WEBVTT\n\n')
  })
})

describe('what a reader makes of the subtitle goldens', () => {
  const subtitled = CASES.filter((item) => item.formats.includes('srt'))

  it.each(subtitled.map((item) => item.name))(
    '%s: SRT and VTT parse, and every cue follows the rules of line length',
    (name) => {
      const segments = readTranscript(name).segments.length
      const srt = parseSrt(readFixture(goldenPath(name, 'srt')).toString('utf8'))
      const vtt = parseVtt(readFixture(goldenPath(name, 'vtt')).toString('utf8')).cues

      // At least a cue for each segment. The two files need not have the same cues: the SRT of a
      // transcript with speakers has their labels in the text, which take room from a line.
      expect(srt.length).toBeGreaterThanOrEqual(segments)
      expect(vtt.length).toBeGreaterThanOrEqual(segments)
      expect(srt.map((cue) => cue.index)).toEqual(srt.map((_cue, index) => index + 1))
      for (const lines of [...srt.map((cue) => cue.lines), ...vtt.map((cue) => cue.lines)]) {
        expect(lines.length).toBeLessThanOrEqual(SUBTITLE_MAX_LINES)
        for (const line of lines) {
          expect(graphemeLength(line)).toBeLessThanOrEqual(SUBTITLE_MAX_LINE_LENGTH)
        }
      }
    },
  )

  it.each(subtitled.map((item) => item.name))(
    '%s: the VTT holds all the text of the transcript, in order',
    (name) => {
      const transcript = readTranscript(name)
      const vtt = parseVtt(readFixture(goldenPath(name, 'vtt')).toString('utf8'))
      const kept = vtt.cues
        .flatMap((cue) => cue.lines)
        .join('')
        .replaceAll(' ', '')
      const spoken = transcript.segments
        .map((segment) => segment.text)
        .join('')
        .replaceAll(' ', '')

      expect(kept).toBe(spoken)
    },
  )

  it('long-300: the cues run in time, and the timeline goes past one hour', () => {
    const cues = parseSrt(readFixture(goldenPath('long-300', 'srt')).toString('utf8'))

    expect(cues.length).toBeGreaterThan(300)
    for (const [index, cue] of cues.entries()) {
      const previous = cues[index - 1]
      if (previous !== undefined) expect(cue.startMs).toBeGreaterThanOrEqual(previous.startMs)
    }
    expect(cues.at(-1)?.endMs).toBeGreaterThan(3_600_000)
  })
})

describe('what the goldens show', () => {
  it('pt-BR: diacritics come through as written, and labels are the Portuguese ones', () => {
    for (const format of ALL) {
      const text = readFixture(goldenPath('pt-BR', format)).toString('utf8')

      expect(text).toContain('Olá')
      expect(text).toContain('coração, ação, informação e emoção')
      expect(text).toContain('Também falamos de café, avô e pôr do sol.')
      // the ids of the speakers never show where a label goes
      expect(text).not.toMatch(/<v (?:me|others)>|^(?:me|others): |\] (?:me|others)$/m)
    }
    expect(readFixture(goldenPath('pt-BR', 'srt')).toString('utf8')).toContain('Eu: Olá, esta é')
    expect(readFixture(goldenPath('pt-BR', 'vtt')).toString('utf8')).toContain('<v Outros>')
    expect(readFixture(goldenPath('pt-BR', 'md')).toString('utf8')).toContain('] Outros\n')
  })

  it('en: no speaker, so no label anywhere, and the translation is flagged in the front matter', () => {
    for (const format of ALL) {
      const text = readFixture(goldenPath('en', format)).toString('utf8')

      expect(text).not.toMatch(/\bMe\b|\bOthers\b/)
    }
    expect(readFixture(goldenPath('en', 'md')).toString('utf8')).toContain(
      'language: "pt"\ntranslated: true\n',
    )
    expect(readFixture(goldenPath('en', 'vtt')).toString('utf8')).not.toContain('<v ')
  })

  it('long-300: the plain text has a paragraph for each heading of the Markdown, and timestamps', () => {
    const txt = readFixture(goldenPath('long-300', 'txt')).toString('utf8')
    const md = readFixture(goldenPath('long-300', 'md')).toString('utf8')
    const paragraphs = txt.trimEnd().split('\n\n')

    expect(paragraphs.length).toBeGreaterThan(20)
    expect(md.match(/^## \[/gm)).toHaveLength(paragraphs.length)
    expect(paragraphs.every((paragraph) => /^\[(?:\d{2}:)?\d{2}:\d{2}\] /.test(paragraph))).toBe(
      true,
    )
    // both forms of a timestamp: mm:ss below an hour, and hh:mm:ss from one hour on
    expect(paragraphs.some((paragraph) => /^\[\d{2}:\d{2}\] /.test(paragraph))).toBe(true)
    expect(paragraphs.some((paragraph) => /^\[\d{2}:\d{2}:\d{2}\] /.test(paragraph))).toBe(true)
  })

  it('has the plain text of the Windows form: the golden with CRLF at every line end', () => {
    const transcript = readTranscript('pt-BR')
    const golden = readFixture(goldenPath('pt-BR', 'txt')).toString('utf8')
    const crlf = exportTxt(transcript, { speakerLabels: LABELS_PT, eol: 'crlf' })

    expect(crlf).toBe(golden.replaceAll('\n', '\r\n'))
    expect(exportTranscript('txt', transcript, { ...PT_BR.options, nativeEol: 'crlf' })).toBe(crlf)
  })

  it('en: the SRT is what exportSrt writes with the English labels', () => {
    const golden = readFixture(goldenPath('en', 'srt')).toString('utf8')

    expect(exportSrt(readTranscript('en'), { speakerLabels: LABELS_EN })).toBe(golden)
  })
})
