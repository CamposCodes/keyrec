import { describe, expect, it } from 'vitest'
import { buildCues } from './cues'
import { exportSrt } from './srt'
import { parseSrt } from './srt-parser.testkit'
import {
  LABELS_EN,
  LABELS_PT,
  makeSegment,
  makeTranscript,
  sampleTranscripts,
} from './transcript.testkit'

// The SRT exporter (TRX-08): the form of the file, the numbering, the speakers, and that a strict
// reader takes what it writes, whatever the transcript.

const options = { speakerLabels: LABELS_PT }

describe('exportSrt', () => {
  it('writes the number, the times, the text and a blank line for each cue, the last one too', () => {
    const transcript = makeTranscript([
      makeSegment(0, 2500, 'Olá, mundo.'),
      makeSegment(3_723_456, 3_725_000, 'Segunda linha.'),
    ])

    expect(exportSrt(transcript, options)).toBe(
      '1\n00:00:00,000 --> 00:00:02,500\nOlá, mundo.\n\n' +
        '2\n01:02:03,456 --> 01:02:05,000\nSegunda linha.\n\n',
    )
  })

  it('writes a cue of two lines on two lines', () => {
    const transcript = makeTranscript([
      makeSegment(0, 4620, 'Olá, esta é uma gravação de teste do que elec.'),
    ])

    expect(exportSrt(transcript, options)).toBe(
      '1\n00:00:00,000 --> 00:00:04,620\nOlá, esta é uma gravação\nde teste do que elec.\n\n',
    )
  })

  it('numbers the cues from 1 straight through the cues that a long segment is cut into', () => {
    const transcript = makeTranscript([
      makeSegment(
        0,
        10_000,
        'Isso é uma frase longa que termina aqui. E aqui começa outra frase que também é bastante longa, mas não tanto assim.',
      ),
      makeSegment(10_000, 12_000, 'Fim.'),
    ])

    const cues = parseSrt(exportSrt(transcript, options))

    expect(cues.map((cue) => cue.index)).toEqual([1, 2, 3])
    expect(cues.map((cue) => cue.lines)).toEqual([
      ['Isso é uma frase longa que termina aqui.'],
      ['E aqui começa outra frase que também', 'é bastante longa, mas não tanto assim.'],
      ['Fim.'],
    ])
  })

  it('puts the label of a speaker in front of the first cue each time the speaker changes', () => {
    const transcript = makeTranscript([
      makeSegment(0, 2000, 'Bom dia.', { speaker: 'me' }),
      makeSegment(2000, 4000, 'Vamos começar.', { speaker: 'me' }),
      makeSegment(4000, 6000, 'Pode falar.', { speaker: 'others' }),
      makeSegment(6000, 8000, 'Certo.', { speaker: 'me' }),
    ])

    expect(exportSrt(transcript, options)).toBe(
      '1\n00:00:00,000 --> 00:00:02,000\nEu: Bom dia.\n\n' +
        '2\n00:00:02,000 --> 00:00:04,000\nVamos começar.\n\n' +
        '3\n00:00:04,000 --> 00:00:06,000\nOutros: Pode falar.\n\n' +
        '4\n00:00:06,000 --> 00:00:08,000\nEu: Certo.\n\n',
    )
  })

  it('writes the labels it is given, in whatever language, and never the ids', () => {
    const transcript = makeTranscript([makeSegment(0, 2000, 'Hello.', { speaker: 'others' })])

    const english = exportSrt(transcript, { speakerLabels: LABELS_EN })
    const custom = exportSrt(transcript, { speakerLabels: { me: 'Ana', others: 'Rui\n(guest)' } })

    expect(english).toContain('Others: Hello.')
    expect(custom).toContain('Rui (guest): Hello.')
    expect(`${english}${custom}`).not.toContain('others:')
  })

  it('has no labels when the transcript has no speakers', () => {
    const transcript = makeTranscript([makeSegment(0, 2000, 'Hello.')])

    expect(exportSrt(transcript, options)).not.toContain(':  ')
    expect(exportSrt(transcript, options)).toBe('1\n00:00:00,000 --> 00:00:02,000\nHello.\n\n')
  })

  it('is empty for a transcript with no speech: no cues, and a file with nothing in it', () => {
    expect(exportSrt(makeTranscript([]), options)).toBe('')
    expect(exportSrt(makeTranscript([makeSegment(0, 1000, '  ')]), options)).toBe('')
  })

  it('writes the text as it is: SRT has no markup, so nothing is escaped', () => {
    const transcript = makeTranscript([makeSegment(0, 2000, 'a < b & c > d --> e')])

    expect(exportSrt(transcript, options)).toContain('\na < b & c > d --> e\n')
  })

  it('writes LF and no byte order mark', () => {
    for (const transcript of Object.values(sampleTranscripts())) {
      const srt = exportSrt(transcript, options)

      expect(srt).not.toContain('\r')
      expect(srt.charCodeAt(0)).not.toBe(0xfeff)
    }
  })
})

describe('what a strict reader makes of the output', () => {
  it.each(Object.entries(sampleTranscripts()))(
    'reads the file of the transcript "%s" and finds its cues and nothing else',
    (_name, transcript) => {
      const srt = exportSrt(transcript, options)
      const cues = parseSrt(srt)
      const expected = buildCues(transcript.segments, {
        speakerPrefix: (speaker) => `${options.speakerLabels[speaker]}:`,
      })

      expect(cues).toHaveLength(expected.length)
      for (const [index, cue] of cues.entries()) {
        expect(cue.lines).toEqual(expected[index]?.lines)
        expect(cue.startMs).toBe(expected[index]?.startMs)
        expect(cue.endMs).toBe(expected[index]?.endMs)
      }
    },
  )
})
