// A strict SubRip (SRT) reader for tests (TRX-08). SRT has no specification, so this holds a file to
// the form that every player reads and that the exporter promises: no BOM, LF line endings, cues
// numbered 1, 2, 3 ..., a timing line `HH:MM:SS,mmm --> HH:MM:SS,mmm` (hours of two or more digits,
// minutes and seconds below 60), one or more lines of text with nothing blank in them and no space
// at either end, and one blank line after every cue, the last one's too. It also asks that a cue
// ends after it starts and that the starts do not go back, which a player needs to show it.
//
// `parseSrt` throws a `SrtSyntaxError` that names the line at the first thing that is wrong, so
// that a test that parses an exporter's output fails with a reason. Not part of the app: only
// tests import it, and the exporters know nothing of it.

export interface SrtCue {
  index: number
  startMs: number
  endMs: number
  lines: string[]
}

export class SrtSyntaxError extends Error {
  readonly line: number

  constructor(message: string, line: number) {
    super(`line ${String(line)}: ${message}`)
    this.name = 'SrtSyntaxError'
    this.line = line
  }
}

const TIMING = /^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3}) --> (\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/
// eslint-disable-next-line no-control-regex -- finding the control characters is the point
const CONTROL = /[\u{0}-\u{1f}\u{7f}-\u{9f}]/u

function milliseconds(hours: string, minutes: string, seconds: string, millis: string): number {
  return (Number(hours) * 60 + Number(minutes)) * 60_000 + Number(seconds) * 1000 + Number(millis)
}

/** The cues of an SRT file. An empty string is a file with no cues. Throws on anything unusual. */
export function parseSrt(source: string): SrtCue[] {
  if (source === '') return []
  if (source.startsWith('\u{feff}')) throw new SrtSyntaxError('starts with a byte order mark', 1)
  if (source.includes('\r')) throw new SrtSyntaxError('has a carriage return; lines end with LF', 1)
  if (!source.endsWith('\n\n')) {
    throw new SrtSyntaxError(
      'the last cue is not followed by a blank line',
      source.split('\n').length,
    )
  }

  const cues: SrtCue[] = []
  let line = 1
  for (const block of source.slice(0, -2).split('\n\n')) {
    const rows = block.split('\n')
    const [number, timing, ...text] = rows
    const expected = cues.length + 1

    if (number !== String(expected)) {
      throw new SrtSyntaxError(
        `expected the cue number ${String(expected)}, found "${number ?? ''}"`,
        line,
      )
    }
    const match = TIMING.exec(timing ?? '')
    if (match === null) {
      throw new SrtSyntaxError(`not a timing line: "${timing ?? ''}"`, line + 1)
    }
    const [, h1 = '', m1 = '', s1 = '', t1 = '', h2 = '', m2 = '', s2 = '', t2 = ''] = match
    const startMs = milliseconds(h1, m1, s1, t1)
    const endMs = milliseconds(h2, m2, s2, t2)
    if (endMs <= startMs) {
      throw new SrtSyntaxError('the cue does not end after it starts', line + 1)
    }
    const previous = cues.at(-1)
    if (previous !== undefined && startMs < previous.startMs) {
      throw new SrtSyntaxError('the cue starts before the one before it', line + 1)
    }
    if (text.length === 0) throw new SrtSyntaxError('the cue has no text', line + 2)
    for (const [offset, row] of text.entries()) {
      const where = line + 2 + offset
      if (row === '') throw new SrtSyntaxError('a blank line inside a cue', where)
      if (row !== row.trim()) throw new SrtSyntaxError('a line with a space at an end', where)
      if (CONTROL.test(row)) throw new SrtSyntaxError('a control character', where)
    }

    cues.push({ index: expected, startMs, endMs, lines: text })
    line += rows.length + 1
  }
  return cues
}
