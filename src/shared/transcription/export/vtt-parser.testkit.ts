// A strict WebVTT reader for tests (TRX-08), written from the file syntax of the W3C Recommendation
// (https://www.w3.org/TR/webvtt1/, section 4, "WebVTT file structure" and "WebVTT cue text"), not
// from what the exporter happens to write, so that it can disagree with it. `parseVtt` takes a
// whole file and throws a `VttSyntaxError` that names the line at the first thing that is wrong:
//
//   - the file starts with `WEBVTT` (optionally followed by a space or tab and text) and two or
//     more line terminators; a byte order mark is refused, which the spec allows but KEYREC does
//     not write (docs/plan/03-transcription.md 3.4: UTF-8 without BOM);
//   - the blocks after it are separated by blank lines: NOTE, STYLE and REGION blocks, which are
//     skipped (STYLE and REGION only before the first cue), and cue blocks;
//   - a cue block is an optional identifier (not holding `-->`, unique in the file), the timing
//     line `[hh:]mm:ss.ttt --> [hh:]mm:ss.ttt` plus optional settings, and the payload;
//   - a cue ends after it starts, and starts do not go back: both are rules of the spec;
//   - the payload never holds `-->`, and its text is well formed: `&` only as one of the character
//     references the exporters use (`&amp;` `&lt;` `&gt;` `&lrm;` `&rlm;` `&nbsp;` and numeric
//     ones), `<` only as a tag (`c`, `i`, `b`, `u`, `v`, `lang`, `ruby`, `rt` or a timestamp) with
//     its end tag, and a voice span with a name.
//
// Stricter than the spec on purpose, to catch the exporter's own slips: a cue has at least one line
// of text, and no line has a control character or a space at either end. Not part of the app:
// only tests import it.

export interface VttCue {
  identifier: string | undefined
  startMs: number
  endMs: number
  settings: Record<string, string>
  /** The payload lines as they are in the file. */
  payload: string[]
  /** The payload as text: tags removed and character references decoded, one entry per line. */
  lines: string[]
  /** The names of the voice spans of the payload, decoded, in order. */
  voices: string[]
}

export interface VttFile {
  /** What follows `WEBVTT` on the first line, without the space that separates it. */
  header: string
  cues: VttCue[]
  /** How many NOTE blocks the file has. */
  notes: number
}

export class VttSyntaxError extends Error {
  readonly line: number

  constructor(message: string, line: number) {
    super(`line ${String(line)}: ${message}`)
    this.name = 'VttSyntaxError'
    this.line = line
  }
}

const SIGNATURE = /^WEBVTT(?:[ \t]([^\r\n]*))?(?:\r\n|\n|\r)(?:\r\n|\n|\r)/
const TIMESTAMP = '(?:(\\d{2,}):)?([0-5]\\d):([0-5]\\d)\\.(\\d{3})'
const TIMING = new RegExp(`^${TIMESTAMP}[ \\t]+-->[ \\t]+${TIMESTAMP}(?:[ \\t]+(\\S.*))?$`)
const TIMESTAMP_TAG = /^(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}$/
const SETTING_NAMES = new Set(['vertical', 'line', 'position', 'size', 'align', 'region'])
const CHARACTER_REFERENCE = /^&(?:(amp|lt|gt|lrm|rlm|nbsp)|#(\d+)|#x([0-9a-fA-F]+));/
const REFERENCES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  lrm: '\u{200e}',
  rlm: '\u{200f}',
  nbsp: '\u{a0}',
}
// A tag without the angle brackets: its name, the classes after dots, and an annotation after a
// space or a tab.
const START_TAG = /^(c|i|b|u|v|lang|ruby|rt)((?:\.[^\s.&<>]+)*)(?:[ \t]+(.*))?$/s
// eslint-disable-next-line no-control-regex -- finding the control characters is the point
const CONTROL = /[\u{0}-\u{1f}\u{7f}-\u{9f}]/u

function milliseconds(parts: readonly (string | undefined)[], from: number): number {
  const [hours = '0', minutes = '0', seconds = '0', millis = '0'] = parts.slice(from, from + 4)
  return (Number(hours) * 60 + Number(minutes)) * 60_000 + Number(seconds) * 1000 + Number(millis)
}

function decodeReference(match: RegExpExecArray, line: number): string {
  const [, name, decimal, hex] = match
  if (name !== undefined) return REFERENCES[name] ?? ''
  const code = decimal === undefined ? Number.parseInt(hex ?? '', 16) : Number(decimal)
  if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
    throw new VttSyntaxError(`the character reference ${match[0]} is not a character`, line)
  }
  return String.fromCodePoint(code)
}

// Decodes text that may have references but no tags: an annotation.
function decodeAnnotation(text: string, line: number): string {
  let decoded = ''
  for (let at = 0; at < text.length; at += 1) {
    if (text.charAt(at) !== '&') {
      decoded += text.charAt(at)
      continue
    }
    const match = CHARACTER_REFERENCE.exec(text.slice(at))
    if (match === null) throw new VttSyntaxError('a "&" that is not a character reference', line)
    decoded += decodeReference(match, line)
    at += match[0].length - 1
  }
  return decoded
}

interface Payload {
  lines: string[]
  voices: string[]
}

// Reads the cue text of a payload, which may run over several lines, with a stack of open tags.
function parsePayload(rows: readonly string[], line: number): Payload {
  const source = rows.join('\n')
  const open: string[] = []
  const voices: string[] = []
  let text = ''
  for (let at = 0; at < source.length;) {
    const char = source.charAt(at)
    if (char === '<') {
      const end = source.indexOf('>', at)
      const inner = end < 0 ? '' : source.slice(at + 1, end)
      if (end < 0 || inner.includes('<') || inner.includes('\n')) {
        throw new VttSyntaxError('a "<" that does not start a tag', line)
      }
      if (inner.startsWith('/')) {
        const name = inner.slice(1)
        if (open.pop() !== name)
          throw new VttSyntaxError(`the end tag </${name}> has no start`, line)
      } else if (!TIMESTAMP_TAG.test(inner)) {
        const tag = START_TAG.exec(inner)
        if (tag === null) throw new VttSyntaxError(`<${inner}> is not a cue tag`, line)
        const [, name = '', , annotation] = tag
        const named = name === 'v' || name === 'lang'
        if (named && (annotation === undefined || annotation.trim() === '')) {
          throw new VttSyntaxError(`<${name}> needs an annotation`, line)
        }
        if (!named && annotation !== undefined) {
          throw new VttSyntaxError(`<${name}> takes no annotation`, line)
        }
        const decoded = decodeAnnotation(annotation ?? '', line)
        if (name === 'v') voices.push(decoded)
        open.push(name)
      }
      at = end + 1
    } else if (char === '&') {
      const match = CHARACTER_REFERENCE.exec(source.slice(at))
      if (match === null) throw new VttSyntaxError('a "&" that is not a character reference', line)
      text += decodeReference(match, line)
      at += match[0].length
    } else {
      text += char
      at += 1
    }
  }
  // A voice span that covers the whole cue text may leave out its end tag, and nothing else may.
  if (open.length > 1 || (open.length === 1 && open[0] !== 'v')) {
    throw new VttSyntaxError(`the tag <${open.join('>, <')}> is not closed`, line)
  }
  return { lines: text.split('\n'), voices }
}

function parseSettings(text: string | undefined, line: number): Record<string, string> {
  const settings: Record<string, string> = {}
  for (const setting of (text ?? '').split(/[ \t]+/).filter((part) => part !== '')) {
    const colon = setting.indexOf(':')
    const name = setting.slice(0, colon)
    if (colon < 1 || colon === setting.length - 1 || !SETTING_NAMES.has(name)) {
      throw new VttSyntaxError(`"${setting}" is not a cue setting`, line)
    }
    if (name in settings) throw new VttSyntaxError(`the setting "${name}" is given twice`, line)
    settings[name] = setting.slice(colon + 1)
  }
  return settings
}

/** The parts of a WebVTT file. Throws a `VttSyntaxError` on anything that is not well formed. */
export function parseVtt(source: string): VttFile {
  if (source.startsWith('\u{feff}')) throw new VttSyntaxError('starts with a byte order mark', 1)
  const signature = SIGNATURE.exec(source)
  if (signature === null) {
    throw new VttSyntaxError('does not start with WEBVTT and a blank line', 1)
  }
  const header = signature[1] ?? ''
  if (header.includes('-->')) throw new VttSyntaxError('the first line holds "-->"', 1)

  const file: VttFile = { header, cues: [], notes: 0 }
  const identifiers = new Set<string>()
  // Blocks are runs of lines that are not empty. Line 3 is the first one after the signature and
  // the blank line that ends it.
  const blocks: { line: number; rows: string[] }[] = []
  let current: { line: number; rows: string[] } | undefined
  for (const [offset, row] of source
    .slice(signature[0].length)
    .split(/\r\n|\n|\r/)
    .entries()) {
    if (row === '') {
      current = undefined
    } else if (current === undefined) {
      current = { line: offset + 3, rows: [row] }
      blocks.push(current)
    } else {
      current.rows.push(row)
    }
  }

  for (const { line, rows } of blocks) {
    const first = rows[0] ?? ''
    if (/^NOTE(?:[ \t]|$)/.test(first)) {
      if (rows.some((row) => row.includes('-->'))) {
        throw new VttSyntaxError('a NOTE block holds "-->"', line)
      }
      file.notes += 1
      continue
    }
    if (/^(?:STYLE|REGION)[ \t]*$/.test(first)) {
      if (file.cues.length > 0) {
        throw new VttSyntaxError(`a ${first.trim()} block after the first cue`, line)
      }
      if (first.startsWith('STYLE') && rows.some((row) => row.includes('-->'))) {
        throw new VttSyntaxError('a STYLE block holds "-->"', line)
      }
      continue
    }

    // A cue block: an identifier is a first line without the arrow, and then the arrow is next.
    const hasIdentifier = !first.includes('-->')
    const identifier = hasIdentifier ? first : undefined
    const timingAt = hasIdentifier ? 1 : 0
    const timing = TIMING.exec(rows[timingAt] ?? '')
    if (timing === null) {
      throw new VttSyntaxError(`not a cue timing line: "${rows[timingAt] ?? ''}"`, line + timingAt)
    }
    if (identifier !== undefined) {
      if (identifiers.has(identifier)) {
        throw new VttSyntaxError(`the identifier "${identifier}" is used twice`, line)
      }
      identifiers.add(identifier)
    }
    const startMs = milliseconds(timing, 1)
    const endMs = milliseconds(timing, 5)
    if (endMs <= startMs) {
      throw new VttSyntaxError('the cue does not end after it starts', line + timingAt)
    }
    const previous = file.cues.at(-1)
    if (previous !== undefined && startMs < previous.startMs) {
      throw new VttSyntaxError('the cue starts before the one before it', line + timingAt)
    }

    const payload = rows.slice(timingAt + 1)
    if (payload.length === 0) throw new VttSyntaxError('the cue has no text', line + timingAt)
    for (const [offset, row] of payload.entries()) {
      const where = line + timingAt + 1 + offset
      if (row.includes('-->')) throw new VttSyntaxError('the payload holds "-->"', where)
      if (row !== row.trim()) throw new VttSyntaxError('a line with a space at an end', where)
      if (CONTROL.test(row)) throw new VttSyntaxError('a control character', where)
    }
    const { lines, voices } = parsePayload(payload, line + timingAt + 1)
    file.cues.push({
      identifier,
      startMs,
      endMs,
      settings: parseSettings(timing[9], line + timingAt),
      payload,
      lines,
      voices,
    })
  }
  return file
}
