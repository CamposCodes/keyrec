// What whisper-cli v1.9.6 prints while it runs (TRX-09), read line by line.
//
// stderr carries the progress (`whisper_print_progress_callback: progress =  28%`, only with
// `--print-progress`, once per 30 s window of audio), the detected language
// (`whisper_full_with_state: auto-detected language: en (p = 0.979171)`) and the moment the model
// is loaded and decoding starts (`main: processing '...'`). stdout carries each segment as soon as
// it is decoded (`[00:00:00.000 --> 00:00:10.560]   And so, ...`), which is the "last text" line of
// the Processing view. Windows ends the lines with CRLF, so a trailing `\r` is dropped.
//
// No Electron import here: the utility process runs this file too.

export type WhisperLineEvent =
  | { readonly type: 'progress'; readonly pct: number }
  | { readonly type: 'language'; readonly language: string; readonly probability: number }
  | { readonly type: 'processing' }
  | { readonly type: 'segment'; readonly text: string }

const PROGRESS = /progress\s*=\s*(\d{1,3})\s*%/
const LANGUAGE = /auto-detected language:\s*([a-z]{2,3})\s*\(p\s*=\s*([\d.]+)\)/
const PROCESSING = /^main: processing '/
const SEGMENT = /^\[\d{2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[.,]\d{3}\]\s*(.*)$/

/** One stderr line, or `undefined` when it says nothing the app uses. */
export function parseStderrLine(raw: string): WhisperLineEvent | undefined {
  const line = raw.replace(/\r$/, '')
  if (line.includes('whisper_print_progress_callback')) {
    const match = PROGRESS.exec(line)
    if (match?.[1] !== undefined) {
      return { type: 'progress', pct: Math.min(100, Math.max(0, Number.parseInt(match[1], 10))) }
    }
    return undefined
  }
  const language = LANGUAGE.exec(line)
  if (language?.[1] !== undefined && language[2] !== undefined) {
    const probability = Number.parseFloat(language[2])
    if (Number.isFinite(probability)) {
      return {
        type: 'language',
        language: language[1],
        probability: Math.min(1, Math.max(0, probability)),
      }
    }
  }
  if (PROCESSING.test(line)) return { type: 'processing' }
  return undefined
}

/** One stdout line: a decoded segment, or `undefined`. */
export function parseStdoutLine(raw: string): WhisperLineEvent | undefined {
  const line = raw.replace(/\r$/, '')
  const match = SEGMENT.exec(line)
  if (match?.[1] === undefined) return undefined
  const text = match[1].trim()
  return text === '' || /^\[[A-Z_ ]+\]$/.test(text) ? undefined : { type: 'segment', text }
}

/**
 * Cuts a stream into lines. `push` takes a chunk and hands each complete line to `onLine`; `end`
 * hands over what is left. A line longer than `maxLine` characters is cut, so that a stream with
 * no newline cannot grow without bound.
 */
export class LineSplitter {
  private rest = ''

  constructor(
    private readonly onLine: (line: string) => void,
    private readonly maxLine = 16_384,
  ) {}

  push(chunk: string): void {
    const text = this.rest + chunk
    const lines = text.split('\n')
    this.rest = lines.pop() ?? ''
    if (this.rest.length > this.maxLine) {
      lines.push(this.rest)
      this.rest = ''
    }
    for (const line of lines) this.onLine(line)
  }

  end(): void {
    if (this.rest !== '') this.onLine(this.rest)
    this.rest = ''
  }
}
