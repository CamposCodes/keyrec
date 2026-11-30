import { describe, expect, it } from 'vitest'
import { exportTxt } from './txt'
import {
  LABELS_EN,
  LABELS_PT,
  makeSegment,
  makeTranscript,
  sampleTranscripts,
} from './transcript.testkit'

// The plain-text exporter (TRX-08): paragraphs, the optional timestamps, the speakers, the line
// ending.

const options = { speakerLabels: LABELS_PT }

const paragraphs = makeTranscript([
  makeSegment(0, 2000, 'Olá, pessoal.'),
  makeSegment(2000, 4000, 'Vamos começar.'),
  makeSegment(10_000, 12_000, 'Segundo parágrafo.'),
])

describe('exportTxt', () => {
  it('writes a line for each paragraph and a blank line between them, and ends the file with a line ending', () => {
    expect(exportTxt(paragraphs, options)).toBe(
      'Olá, pessoal. Vamos começar.\n\nSegundo parágrafo.\n',
    )
  })

  it('starts each paragraph with the time it starts when timestamps are on, and not otherwise', () => {
    expect(exportTxt(paragraphs, { ...options, timestamps: true })).toBe(
      '[00:00] Olá, pessoal. Vamos começar.\n\n[00:10] Segundo parágrafo.\n',
    )
    expect(exportTxt(paragraphs, { ...options, timestamps: false })).not.toContain('[')
  })

  it('shows the hours of a timestamp once there is an hour', () => {
    const transcript = makeTranscript([
      makeSegment(3_599_000, 3_600_000, 'Quase.'),
      makeSegment(3_723_000, 3_725_000, 'Passou.'),
    ])

    expect(exportTxt(transcript, { ...options, timestamps: true })).toBe(
      '[59:59] Quase.\n\n[01:02:03] Passou.\n',
    )
  })

  it('starts the paragraph of a speaker with the label and a colon, and a new one when the speaker changes', () => {
    const transcript = makeTranscript([
      makeSegment(0, 2000, 'Bom dia.', { speaker: 'me' }),
      makeSegment(2000, 4000, 'Vamos começar.', { speaker: 'me' }),
      makeSegment(4000, 6000, 'Pode falar.', { speaker: 'others' }),
      makeSegment(6000, 8000, 'Sem voz.'),
    ])

    expect(exportTxt(transcript, options)).toBe(
      'Eu: Bom dia. Vamos começar.\n\nOutros: Pode falar.\n\nSem voz.\n',
    )
    expect(exportTxt(transcript, { speakerLabels: LABELS_EN, timestamps: true })).toBe(
      '[00:00] Me: Bom dia. Vamos começar.\n\n[00:04] Others: Pode falar.\n\n[00:06] Sem voz.\n',
    )
  })

  it('writes the text as it is: nothing is escaped', () => {
    const transcript = makeTranscript([makeSegment(0, 2000, '*ênfase* <b> & # 1 [x] `y`')])

    expect(exportTxt(transcript, options)).toBe('*ênfase* <b> & # 1 [x] `y`\n')
  })

  it('has CRLF at every line end when asked, and LF when not', () => {
    const lf = exportTxt(paragraphs, options)
    const crlf = exportTxt(paragraphs, { ...options, eol: 'crlf' })

    expect(crlf).toBe(lf.replaceAll('\n', '\r\n'))
    expect(crlf.match(/\r\n/g)).toHaveLength(3)
    expect(crlf.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/)
    expect(exportTxt(paragraphs, { ...options, eol: 'lf' })).toBe(lf)
  })

  it('is empty for a transcript with no speech, in either line ending', () => {
    expect(exportTxt(makeTranscript([]), options)).toBe('')
    expect(exportTxt(makeTranscript([]), { ...options, eol: 'crlf' })).toBe('')
  })

  it('writes no byte order mark', () => {
    for (const transcript of Object.values(sampleTranscripts())) {
      expect(exportTxt(transcript, options).charCodeAt(0)).not.toBe(0xfeff)
    }
  })
})
