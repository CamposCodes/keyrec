import type { Speaker } from '../types'
import { cleanText } from './text'

// What every exporter takes besides the transcript (TRX-08).

/**
 * What to call each speaker in a file. A transcript holds the id of a speaker (`me`, `others`), not
 * a name, so that it does not depend on the language of the app (types.ts); the exporters write the
 * label that the caller hands them, which is the translated one ("Me", "Eu"). They never write the
 * id itself, unless a label is empty.
 */
export type SpeakerLabels = Readonly<Record<Speaker, string>>

/** The line ending of a text file: LF, or CRLF for the plain-text export on Windows. */
export type LineEnding = 'lf' | 'crlf'

/** The label of `speaker`, cleaned like any other text; the id when the label is blank. */
export function speakerLabel(labels: SpeakerLabels, speaker: Speaker): string {
  return cleanText(labels[speaker]) || speaker
}

/** `text` with the line endings of `ending`. The exporters build their text with LF only. */
export function withLineEnding(text: string, ending: LineEnding): string {
  return ending === 'crlf' ? text.replaceAll('\n', '\r\n') : text
}
