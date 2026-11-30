import { describe, expect, it } from 'vitest'
import { buildCues } from './cues'
import { parseSrt } from './srt-parser.testkit'
import { exportSrt } from './srt'
import { escapeVttText, exportVtt } from './vtt'
import { parseVtt } from './vtt-parser.testkit'
import {
  LABELS_EN,
  LABELS_PT,
  makeSegment,
  makeTranscript,
  sampleTranscripts,
} from './transcript.testkit'

// The WebVTT exporter (TRX-08): the form of the file, the escaping that WebVTT cue text needs, the
// voice spans, and that a strict reader written from the W3C grammar takes what it writes,
// whatever the transcript.

const options = { speakerLabels: LABELS_PT }

describe('escapeVttText', () => {
  it('writes & < > as character references, & first so that none is escaped twice', () => {
    expect(escapeVttText('a & b < c > d')).toBe('a &amp; b &lt; c &gt; d')
    expect(escapeVttText('&lt;')).toBe('&amp;lt;')
    expect(escapeVttText('sem nada')).toBe('sem nada')
  })

  it('leaves no way to write the "-->" that a cue payload must not hold', () => {
    expect(escapeVttText('a --> b')).toBe('a --&gt; b')
  })
})

describe('exportVtt', () => {
  it('starts with WEBVTT and a blank line, and writes each cue with a blank line before the next', () => {
    const transcript = makeTranscript([
      makeSegment(0, 2500, 'Olá, mundo.'),
      makeSegment(3_723_456, 3_725_000, 'Segunda linha.'),
    ])

    expect(exportVtt(transcript, options)).toBe(
      'WEBVTT\n\n' +
        '00:00:00.000 --> 00:00:02.500\nOlá, mundo.\n\n' +
        '01:02:03.456 --> 01:02:05.000\nSegunda linha.\n',
    )
  })

  it('is the signature alone, with its blank line, for a transcript with no speech', () => {
    expect(exportVtt(makeTranscript([]), options)).toBe('WEBVTT\n\n')
    expect(parseVtt(exportVtt(makeTranscript([]), options)).cues).toEqual([])
  })

  it('writes a cue of two lines on two lines', () => {
    const transcript = makeTranscript([
      makeSegment(0, 4620, 'Olá, esta é uma gravação de teste do que elec.'),
    ])

    expect(exportVtt(transcript, options)).toBe(
      'WEBVTT\n\n00:00:00.000 --> 00:00:04.620\nOlá, esta é uma gravação\nde teste do que elec.\n',
    )
  })

  it('escapes the text of a cue, and the file reads back as the text', () => {
    const text = 'Se a < b & c > d --> e, então <b>negrito</b> & AT&T.'
    const vtt = exportVtt(makeTranscript([makeSegment(0, 6000, text)]), options)
    const [cue] = parseVtt(vtt).cues

    expect(vtt).toContain('a &lt; b &amp; c &gt; d --&gt; e')
    expect(vtt).not.toContain('<b>')
    expect(cue?.lines.join(' ')).toBe(text)
  })

  it('wraps the text of a cue that has a speaker in a voice span with the label', () => {
    const transcript = makeTranscript([
      makeSegment(0, 2000, 'Bom dia.', { speaker: 'me' }),
      makeSegment(2000, 4000, 'Pode falar.', { speaker: 'others' }),
      makeSegment(4000, 6000, 'Sem voz.'),
    ])

    expect(exportVtt(transcript, options)).toBe(
      'WEBVTT\n\n' +
        '00:00:00.000 --> 00:00:02.000\n<v Eu>Bom dia.</v>\n\n' +
        '00:00:02.000 --> 00:00:04.000\n<v Outros>Pode falar.</v>\n\n' +
        '00:00:04.000 --> 00:00:06.000\nSem voz.\n',
    )
  })

  it('tags every cue of the segment, and a voice span covers both lines of a cue', () => {
    const transcript = makeTranscript([
      makeSegment(
        0,
        10_000,
        'Isso é uma frase longa que termina aqui. E aqui começa outra frase que também é bastante longa, mas não tanto assim.',
        { speaker: 'me' },
      ),
    ])
    const file = parseVtt(exportVtt(transcript, options))

    expect(file.cues.map((cue) => cue.voices)).toEqual([['Eu'], ['Eu']])
    expect(file.cues[1]?.payload).toEqual([
      '<v Eu>E aqui começa outra frase que também',
      'é bastante longa, mas não tanto assim.</v>',
    ])
    expect(file.cues[1]?.lines).toEqual([
      'E aqui começa outra frase que também',
      'é bastante longa, mas não tanto assim.',
    ])
  })

  it('escapes the label in the voice annotation, where "&" and ">" must not be bare', () => {
    const transcript = makeTranscript([makeSegment(0, 2000, 'Oi.', { speaker: 'others' })])
    const vtt = exportVtt(transcript, { speakerLabels: { me: 'Eu', others: 'A&B <1>' } })

    expect(vtt).toContain('<v A&amp;B &lt;1&gt;>Oi.</v>')
    expect(parseVtt(vtt).cues[0]?.voices).toEqual(['A&B <1>'])
  })

  it('writes the labels it is given and never the ids', () => {
    const transcript = makeTranscript([makeSegment(0, 2000, 'Hello.', { speaker: 'me' })])

    expect(exportVtt(transcript, { speakerLabels: LABELS_EN })).toContain('<v Me>Hello.</v>')
    expect(exportVtt(transcript, { speakerLabels: LABELS_EN })).not.toContain('<v me>')
  })

  it('writes LF and no byte order mark', () => {
    for (const transcript of Object.values(sampleTranscripts())) {
      const vtt = exportVtt(transcript, options)

      expect(vtt).not.toContain('\r')
      expect(vtt.charCodeAt(0)).not.toBe(0xfeff)
    }
  })
})

describe('what a strict reader makes of the output', () => {
  it.each(Object.entries(sampleTranscripts()))(
    'reads the file of the transcript "%s" and finds its cues and nothing else',
    (_name, transcript) => {
      const file = parseVtt(exportVtt(transcript, options))
      const expected = buildCues(transcript.segments)

      expect(file.header).toBe('')
      expect(file.notes).toBe(0)
      expect(file.cues).toHaveLength(expected.length)
      for (const [index, cue] of file.cues.entries()) {
        const want = expected[index]
        expect(cue.identifier).toBeUndefined()
        expect(cue.settings).toEqual({})
        expect(cue.startMs).toBe(want?.startMs)
        expect(cue.endMs).toBe(want?.endMs)
        expect(cue.lines).toEqual(want?.lines)
        expect(cue.voices).toEqual(
          want?.speaker === undefined ? [] : [options.speakerLabels[want.speaker]],
        )
      }
    },
  )

  it.each(Object.entries(sampleTranscripts()))(
    'has the same cues, times and text as the SRT of the transcript "%s"',
    (_name, transcript) => {
      const withoutSpeakers = makeTranscript(
        transcript.segments.map((segment) => ({ ...segment, speaker: undefined })),
      )
      const vtt = parseVtt(exportVtt(withoutSpeakers, options)).cues
      const srt = parseSrt(exportSrt(withoutSpeakers, options))

      expect(vtt.map(({ startMs, endMs, lines }) => ({ startMs, endMs, lines }))).toEqual(
        srt.map(({ startMs, endMs, lines }) => ({ startMs, endMs, lines })),
      )
    },
  )
})
