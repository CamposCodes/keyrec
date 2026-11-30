import { describe, expect, it } from 'vitest'
import { EXPORT_FORMATS } from '../types'
import {
  PARAGRAPH_GAP_MS,
  SUBTITLE_MAX_LINES,
  exportMarkdown,
  exportSrt,
  exportTranscript,
  exportTxt,
  exportVtt,
} from './index'
import { speakerLabel, withLineEnding } from './options'
import {
  LABELS_EN,
  LABELS_PT,
  makeSegment,
  makeTranscript,
  sample,
  sampleTranscripts,
} from './transcript.testkit'

// The entry point of the exporters (TRX-08): what the export handler calls.

const options = { speakerLabels: LABELS_PT, title: 'Reunião' }

describe('exportTranscript', () => {
  const transcript = sample('speakers')

  it('is the exporter of the format, with the options that it takes', () => {
    expect(exportTranscript('srt', transcript, options)).toBe(exportSrt(transcript, options))
    expect(exportTranscript('vtt', transcript, options)).toBe(exportVtt(transcript, options))
    expect(exportTranscript('md', transcript, options)).toBe(exportMarkdown(transcript, options))
    expect(exportTranscript('txt', transcript, options)).toBe(
      exportTxt(transcript, { speakerLabels: LABELS_PT }),
    )
  })

  it('takes the timestamps option for the plain text', () => {
    const text = exportTranscript('txt', transcript, { ...options, timestamps: true })

    expect(text).toBe(exportTxt(transcript, { speakerLabels: LABELS_PT, timestamps: true }))
    expect(text.startsWith('[00:00] Eu: ')).toBe(true)
  })

  it('has CRLF for the plain text on a platform that has it, and LF for every other format', () => {
    const crlf = { ...options, nativeEol: 'crlf' } as const

    expect(exportTranscript('txt', transcript, crlf)).toBe(
      exportTxt(transcript, { speakerLabels: LABELS_PT, eol: 'crlf' }),
    )
    expect(exportTranscript('txt', transcript, crlf)).toContain('\r\n')
    for (const format of ['srt', 'vtt', 'md'] as const) {
      expect(exportTranscript(format, transcript, crlf)).not.toContain('\r')
      expect(exportTranscript(format, transcript, crlf)).toBe(
        exportTranscript(format, transcript, options),
      )
    }
  })

  it('writes every format, for every kind of transcript, as text with no byte order mark', () => {
    for (const format of EXPORT_FORMATS) {
      for (const sample of Object.values(sampleTranscripts())) {
        const text = exportTranscript(format, sample, options)

        expect(typeof text).toBe('string')
        expect(text.charCodeAt(0)).not.toBe(0xfeff)
        // UTF-8 can encode it: no lone surrogate
        expect(text.isWellFormed()).toBe(true)
      }
    }
  })

  it('writes the labels it is given and never the ids, whatever the format', () => {
    const labelled = makeTranscript([
      makeSegment(0, 2000, 'Hi.', { speaker: 'me' }),
      makeSegment(2000, 4000, 'Hello.', { speaker: 'others' }),
    ])

    for (const format of EXPORT_FORMATS) {
      const text = exportTranscript(format, labelled, { speakerLabels: LABELS_EN, title: 'Call' })

      expect(text).toContain('Me')
      expect(text).toContain('Others')
      expect(text).not.toMatch(/\b(?:me|others)\b/)
    }
  })

  it('has the exporters for exactly the formats of a transcript', () => {
    expect(EXPORT_FORMATS).toEqual(['srt', 'vtt', 'txt', 'md'])
  })

  it('exports the limits that its documentation names', () => {
    expect(SUBTITLE_MAX_LINES).toBe(2)
    expect(PARAGRAPH_GAP_MS).toBe(2000)
  })
})

describe('speakerLabel', () => {
  it('is the label, cleaned like any other text', () => {
    expect(speakerLabel({ me: '  Eu\n(local) ', others: 'Outros' }, 'me')).toBe('Eu (local)')
  })

  it('is the id of the speaker when the label is blank, so that a file never has an empty name', () => {
    expect(speakerLabel({ me: ' ', others: '' }, 'me')).toBe('me')
    expect(speakerLabel({ me: ' ', others: '' }, 'others')).toBe('others')
  })
})

describe('withLineEnding', () => {
  it('turns every LF into CRLF for crlf and leaves the text alone for lf', () => {
    expect(withLineEnding('a\nb\n', 'crlf')).toBe('a\r\nb\r\n')
    expect(withLineEnding('a\nb\n', 'lf')).toBe('a\nb\n')
    expect(withLineEnding('', 'crlf')).toBe('')
  })
})
