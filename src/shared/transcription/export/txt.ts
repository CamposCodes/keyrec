import type { Transcript } from '../types'
import { speakerLabel, withLineEnding, type LineEnding, type SpeakerLabels } from './options'
import { buildParagraphs } from './segments'
import { formatClock } from './time'

// The plain-text exporter (TRX-08): the transcript as paragraphs (docs/plan/03-transcription.md 3.4).

export interface TxtOptions {
  speakerLabels: SpeakerLabels
  /** Put `[mm:ss]` at the start of each paragraph. Off by default: "plain" text. */
  timestamps?: boolean
  /** The line ending. LF unless told otherwise; the plan wants CRLF on Windows for this format. */
  eol?: LineEnding
}

/**
 * The transcript as plain text: one line per paragraph (segments of one speaker with no pause of
 * 2 s or more between them, see `buildParagraphs`) and a blank line between paragraphs. A paragraph
 * starts with `[mm:ss]` when `timestamps` is on (the hours show from one hour on), and then with
 * the speaker's label and a colon when the segments have a speaker. The file ends with a line
 * ending, and a transcript with no speech gives an empty text.
 */
export function exportTxt(transcript: Pick<Transcript, 'segments'>, options: TxtOptions): string {
  const paragraphs = buildParagraphs(transcript.segments).map((paragraph) => {
    const parts: string[] = []
    if (options.timestamps === true) parts.push(`[${formatClock(paragraph.startMs)}]`)
    if (paragraph.speaker !== undefined) {
      parts.push(`${speakerLabel(options.speakerLabels, paragraph.speaker)}:`)
    }
    parts.push(paragraph.text)
    return parts.join(' ')
  })
  const text = paragraphs.length === 0 ? '' : `${paragraphs.join('\n\n')}\n`
  return withLineEnding(text, options.eol ?? 'lf')
}
