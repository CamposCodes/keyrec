import { describe, expect, it } from 'vitest'
import { SrtSyntaxError, parseSrt } from './srt-parser.testkit'

// The strict SRT reader that the exporter tests lean on (TRX-08). A reader that accepts anything
// would make "the output parses" mean nothing, so it is held to what it must refuse.

const CUE = '1\n00:00:01,000 --> 00:00:02,500\nOlá.\n\n'

function failureOf(source: string): SrtSyntaxError | undefined {
  try {
    parseSrt(source)
  } catch (error) {
    return error instanceof SrtSyntaxError ? error : undefined
  }
  return undefined
}

describe('parseSrt', () => {
  it('reads a file of cues', () => {
    const source = CUE + '2\n01:02:03,004 --> 01:02:05,000\nPrimeira linha\nsegunda linha\n\n'

    expect(parseSrt(source)).toEqual([
      { index: 1, startMs: 1000, endMs: 2500, lines: ['Olá.'] },
      {
        index: 2,
        startMs: 3_723_004,
        endMs: 3_725_000,
        lines: ['Primeira linha', 'segunda linha'],
      },
    ])
  })

  it('reads an empty file as no cues, and hours of more than two digits', () => {
    expect(parseSrt('')).toEqual([])
    expect(parseSrt('1\n100:00:00,000 --> 100:00:01,000\nx\n\n')[0]?.startMs).toBe(360_000_000)
  })

  it('lets two cues start together and overlap', () => {
    const source = '1\n00:00:01,000 --> 00:00:05,000\na\n\n2\n00:00:01,000 --> 00:00:02,000\nb\n\n'

    expect(parseSrt(source)).toHaveLength(2)
  })

  it.each([
    ['a byte order mark', '\u{feff}' + CUE, 1],
    ['a carriage return', CUE.replaceAll('\n', '\r\n'), 1],
    ['no blank line after the last cue', CUE.slice(0, -1), 4],
    ['no line ending at all after the last cue', CUE.slice(0, -2), 3],
    ['two blank lines between cues', CUE + '\n2\n00:00:03,000 --> 00:00:04,000\nb\n\n', 5],
    ['a first cue that is not number 1', CUE.replace('1\n', '2\n'), 1],
    ['a second cue that is not number 2', CUE + '3\n00:00:03,000 --> 00:00:04,000\nb\n\n', 5],
    ['a point for the milliseconds', CUE.replace('01,000', '01.000'), 2],
    ['a timing line with other spacing', CUE.replace(' --> ', '-->'), 2],
    ['minutes of 60', CUE.replace('00:00:01', '00:60:01'), 2],
    ['one digit of hours', CUE.replace('00:00:01', '0:00:01'), 2],
    ['two digits of milliseconds', CUE.replace('01,000', '01,00'), 2],
    ['a cue that ends where it starts', CUE.replace('02,500', '01,000'), 2],
    ['a cue that ends before it starts', CUE.replace('02,500', '00,500'), 2],
    [
      'a cue that starts before the one before it',
      CUE + '2\n00:00:00,500 --> 00:00:04,000\nb\n\n',
      6,
    ],
    ['a cue with no text', '1\n00:00:01,000 --> 00:00:02,500\n\n', 3],
    ['a line made of a space', CUE.replace('Olá.', 'a\n \nb'), 4],
    ['a space at the start of a line', CUE.replace('Olá.', ' Olá.'), 3],
    ['a space at the end of a line', CUE.replace('Olá.', 'Olá. '), 3],
    ['a control character', CUE.replace('Olá.', 'O\u{1b}lá.'), 3],
  ])('refuses %s', (_what, source, line) => {
    const failure = failureOf(source)

    expect(failure).toBeInstanceOf(SrtSyntaxError)
    expect(failure?.line).toBe(line)
    expect(failure?.message.startsWith(`line ${String(line)}: `)).toBe(true)
  })
})
