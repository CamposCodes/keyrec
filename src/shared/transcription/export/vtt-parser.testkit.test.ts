import { describe, expect, it } from 'vitest'
import { VttSyntaxError, parseVtt } from './vtt-parser.testkit'

// The strict WebVTT reader that the exporter tests lean on (TRX-08), written from the W3C grammar.
// A reader that accepts anything would make "the output parses" mean nothing, so it is held to what
// it must refuse as well as to what it must read.

const CUE = '00:00:01.000 --> 00:00:02.000\ntexto'
const vtt = (...blocks: string[]): string => `WEBVTT\n\n${blocks.join('\n\n')}\n`

function failureOf(source: string): VttSyntaxError | undefined {
  try {
    parseVtt(source)
  } catch (error) {
    return error instanceof VttSyntaxError ? error : undefined
  }
  return undefined
}

describe('parseVtt: what it reads', () => {
  it('reads the signature alone, with the text after it', () => {
    expect(parseVtt('WEBVTT\n\n')).toEqual({ header: '', cues: [], notes: 0 })
    expect(parseVtt('WEBVTT - the recording\n\n').header).toBe('- the recording')
    expect(parseVtt('WEBVTT\t\n\n').header).toBe('')
  })

  it('reads cues with their times, with and without hours, and the payload', () => {
    const file = parseVtt(
      vtt('00:01.500 --> 00:03.250\num\ndois', '01:02:03.004 --> 100:00:00.000\ntrês'),
    )

    expect(file.cues).toEqual([
      {
        identifier: undefined,
        startMs: 1500,
        endMs: 3250,
        settings: {},
        payload: ['um', 'dois'],
        lines: ['um', 'dois'],
        voices: [],
      },
      {
        identifier: undefined,
        startMs: 3_723_004,
        endMs: 360_000_000,
        settings: {},
        payload: ['três'],
        lines: ['três'],
        voices: [],
      },
    ])
  })

  it('reads identifiers and cue settings', () => {
    const file = parseVtt(vtt('um\n00:00:01.000 --> 00:00:02.000 align:start line:90%\nx', CUE))

    expect(file.cues[0]).toMatchObject({
      identifier: 'um',
      settings: { align: 'start', line: '90%' },
    })
    expect(file.cues[1]?.identifier).toBeUndefined()
  })

  it('reads NOTE, STYLE and REGION blocks and skips them', () => {
    const file = parseVtt(
      vtt(
        'STYLE\n::cue { color: red }',
        'REGION\nid:fred',
        'NOTE\num comentário',
        CUE,
        'NOTE outro',
      ),
    )

    expect(file.notes).toBe(2)
    expect(file.cues).toHaveLength(1)
  })

  it('lets cues start together and overlap', () => {
    const file = parseVtt(
      vtt('00:00:01.000 --> 00:00:05.000\na', '00:00:01.000 --> 00:00:02.000\nb'),
    )

    expect(file.cues).toHaveLength(2)
  })

  it('takes CRLF and CR for line terminators, as the spec does', () => {
    const source = vtt(CUE, '00:00:03.000 --> 00:00:04.000\nb')

    expect(parseVtt(source.replaceAll('\n', '\r\n')).cues).toHaveLength(2)
    expect(parseVtt(source.replaceAll('\n', '\r')).cues).toHaveLength(2)
  })

  it('reads the tags of cue text, closed, and takes the text out of them', () => {
    const file = parseVtt(
      vtt(
        '00:00:01.000 --> 00:00:09.000\n<b>negrito</b> <i>itálico</i> <u>sublinhado</u> <c.cor.fundo>classe</c>\n' +
          '<lang pt-BR>Olá</lang> <ruby>漢<rt>kan</rt></ruby> <00:00:02.000>depois',
      ),
    )

    expect(file.cues[0]?.lines).toEqual(['negrito itálico sublinhado classe', 'Olá 漢kan depois'])
  })

  it('reads a voice span, over several lines, and its name, with references decoded', () => {
    const file = parseVtt(
      vtt('00:00:01.000 --> 00:00:02.000\n<v A&amp;B &lt;1&gt;>primeira\nsegunda</v>'),
    )

    expect(file.cues[0]).toMatchObject({
      voices: ['A&B <1>'],
      lines: ['primeira', 'segunda'],
      payload: ['<v A&amp;B &lt;1&gt;>primeira', 'segunda</v>'],
    })
  })

  it('lets a voice span that covers the whole text leave out its end tag', () => {
    expect(parseVtt(vtt('00:00:01.000 --> 00:00:02.000\n<v Eu>texto')).cues[0]?.voices).toEqual([
      'Eu',
    ])
  })

  it('decodes the character references that the exporters use, and numeric ones', () => {
    const file = parseVtt(
      vtt(
        '00:00:01.000 --> 00:00:02.000\n&amp; &lt; &gt; &lrm;&rlm;&nbsp; &#233; &#xE9; &#x1F600;',
      ),
    )

    expect(file.cues[0]?.lines).toEqual(['& < > \u{200e}\u{200f}\u{a0} é é \u{1f600}'])
  })

  it('lets a lone ">" through: the spec forbids "&" and "<" in cue text, not ">"', () => {
    expect(parseVtt(vtt('00:00:01.000 --> 00:00:02.000\na > b')).cues[0]?.lines).toEqual(['a > b'])
  })
})

describe('parseVtt: what it refuses', () => {
  it.each([
    ['no signature', 'texto\n\n', 1],
    ['a lower-case signature', 'webvtt\n\n', 1],
    ['a signature that is part of a word', 'WEBVTTX\n\n', 1],
    ['a blank line before the signature', '\nWEBVTT\n\n', 1],
    ['a signature with no line ending', 'WEBVTT', 1],
    ['a signature with one line ending and no blank line', 'WEBVTT\n', 1],
    ['a byte order mark', '\u{feff}WEBVTT\n\n', 1],
    ['an arrow in the first line', 'WEBVTT --> x\n\n', 1],
  ])('refuses %s', (_what, source, line) => {
    expect(failureOf(source)?.line).toBe(line)
  })

  it.each([
    ['a comma for the milliseconds', CUE.replace('01.000', '01,000'), /timing/],
    ['minutes of 60', CUE.replace('00:00:01', '00:60:01'), /timing/],
    ['seconds of 60', CUE.replace('00:00:01', '00:00:60'), /timing/],
    ['one digit of minutes', CUE.replace('00:00:01', '0:01'), /timing/],
    ['two digits of milliseconds', CUE.replace('01.000', '01.00'), /timing/],
    ['hours with one digit', CUE.replace('00:00:01', '1:00:00:01'), /timing/],
    ['no arrow', CUE.replace(' --> ', ' - '), /timing/],
    ['a cue that ends where it starts', CUE.replace('02.000', '01.000'), /does not end after/],
    ['a cue that ends before it starts', CUE.replace('02.000', '00.500'), /does not end after/],
    ['a setting that does not exist', CUE.replace('02.000', '02.000 foo:bar'), /not a cue setting/],
    ['a setting with no value', CUE.replace('02.000', '02.000 align:'), /not a cue setting/],
    ['a setting with no name', CUE.replace('02.000', '02.000 :x'), /not a cue setting/],
    ['a setting twice', CUE.replace('02.000', '02.000 align:start align:end'), /twice/],
    ['a cue with an identifier and no timing', 'um\ntexto', /timing/],
    ['a cue with no text', '00:00:01.000 --> 00:00:02.000', /no text/],
    ['an arrow in the text', CUE + ' --> x', /-->/],
    ['a line with a space at the end', CUE + ' ', /space at an end/],
    ['a line with a space at the start', CUE.replace('texto', ' texto'), /space at an end/],
    ['a control character', CUE.replace('texto', 'te\u{1b}xto'), /control/],
  ])('refuses %s', (_what, cue, message) => {
    const failure = failureOf(vtt(cue))

    expect(failure).toBeInstanceOf(VttSyntaxError)
    expect(failure?.message).toMatch(message)
    expect(failure?.line).toBeGreaterThanOrEqual(3)
  })

  it.each([
    ['a "&" that is not a reference', 'a & b', /not a character reference/],
    ['a reference that does not exist', 'a &foo; b', /not a character reference/],
    ['a reference with no semicolon', 'a &amp b', /not a character reference/],
    ['a reference to NUL', '&#0;', /not a character/],
    ['a reference to a surrogate', '&#xD800;', /not a character/],
    ['a reference past Unicode', '&#x110000;', /not a character/],
    ['a "<" with no ">"', 'a < b', /does not start a tag/],
    ['a tag that is never closed by ">"', 'a <b', /does not start a tag/],
    ['a tag with a "<" in it', 'a <b <i>', /does not start a tag/],
    ['a tag that is not a cue tag', 'a <font>b</font>', /not a cue tag/],
    ['a tag with a name that only starts like one', '<bold>x</bold>', /not a cue tag/],
    ['an empty tag', 'a <> b', /not a cue tag/],
    ['a voice with no name', '<v>texto</v>', /needs an annotation/],
    ['a voice with a blank name', '<v >texto</v>', /needs an annotation/],
    ['a language with no tag', '<lang>texto</lang>', /needs an annotation/],
    ['an annotation on a tag that takes none', '<i foo>texto</i>', /takes no annotation/],
    ['a bare "&" in an annotation', '<v A&B>texto</v>', /not a character reference/],
    ['an end tag with no start', 'texto</b>', /has no start/],
    ['an end tag for another tag', '<b>texto</i>', /has no start/],
    ['a tag that is not closed', '<b>texto', /not closed/],
    ['a tag that is not closed inside a voice', '<v Eu><b>texto</v>', /has no start/],
    ['two tags that are not closed', '<v Eu><b>texto', /not closed/],
  ])('refuses %s', (_what, text, message) => {
    const failure = failureOf(vtt(`00:00:01.000 --> 00:00:02.000\n${text}`))

    expect(failure).toBeInstanceOf(VttSyntaxError)
    expect(failure?.message).toMatch(message)
  })

  it('refuses the same identifier twice, and names the line of the second', () => {
    const failure = failureOf(vtt(`a\n${CUE}`, `a\n00:00:03.000 --> 00:00:04.000\nb`))

    expect(failure?.message).toMatch(/used twice/)
    expect(failure?.line).toBe(7)
  })

  it('refuses a cue that starts before the one before it, and names its line', () => {
    const failure = failureOf(vtt(CUE, '00:00:00.500 --> 00:00:03.000\nb'))

    expect(failure?.message).toMatch(/starts before/)
    expect(failure?.line).toBe(6)
  })

  it('refuses a STYLE or a REGION block after the first cue', () => {
    expect(failureOf(vtt(CUE, 'STYLE\n::cue { color: red }'))?.message).toMatch(
      /after the first cue/,
    )
    expect(failureOf(vtt(CUE, 'REGION\nid:fred'))?.message).toMatch(/after the first cue/)
  })

  it('refuses an arrow in a NOTE or a STYLE block', () => {
    expect(failureOf(vtt('NOTE\na --> b', CUE))?.message).toMatch(/NOTE/)
    expect(failureOf(vtt('STYLE\na --> b', CUE))?.message).toMatch(/STYLE/)
  })

  it('names the line of the error in its message', () => {
    const failure = failureOf(vtt(CUE.replace('01.000', '01,000')))

    expect(failure?.message.startsWith(`line ${String(failure.line)}: `)).toBe(true)
  })
})
