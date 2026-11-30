import type { ExportFormat, Transcript } from '../types'
import { exportMarkdown } from './markdown'
import type { LineEnding, SpeakerLabels } from './options'
import { exportSrt } from './srt'
import { exportTxt } from './txt'
import { exportVtt } from './vtt'

// The exporters of a transcript (TRX-08): SRT, WebVTT, plain text and Markdown, as pure functions
// from a `Transcript` to a string. They write nothing and know nothing of the app: the export
// handler (TRX-10) reads the transcript, calls `exportTranscript`, and writes the text to a file
// with the atomic rename of docs/plan/03-transcription.md 3.4 (UTF-8, no BOM: the strings hold no
// BOM, and `fs.writeFile(path, text, 'utf8')` adds none).
//
//   import { exportTranscript } from '../../shared/transcription/export'
//
//   const text = exportTranscript(format, transcript, {
//     speakerLabels: { me: t('...'), others: t('...') },   // translated by the caller
//     title: recording.title,
//     nativeEol: process.platform === 'win32' ? 'crlf' : 'lf',
//   })
//
// What is in each format, and the rules for cues, are in the file of each (srt.ts, vtt.ts, txt.ts,
// markdown.ts, cues.ts). The tests are next to them, and the golden files that they compare byte
// for byte are in tests/fixtures/transcription.

export type { SpeakerLabels, LineEnding } from './options'
export { exportSrt, type SrtOptions } from './srt'
export { exportVtt, escapeVttText, type VttOptions } from './vtt'
export { exportTxt, type TxtOptions } from './txt'
export { exportMarkdown, escapeMarkdown, type MarkdownOptions } from './markdown'
export {
  MIN_CUE_MS,
  SUBTITLE_MAX_LINE_LENGTH,
  SUBTITLE_MAX_LINES,
  buildCues,
  type Cue,
} from './cues'
export { PARAGRAPH_GAP_MS } from './segments'

/** What `exportTranscript` takes besides the transcript and the format. */
export interface ExportOptions {
  /**
   * What to call each speaker: the label in the language of the app ("Me", "Eu"). The exporters
   * write labels and never the ids of a transcript, and only for a transcript that has speakers.
   */
  speakerLabels: SpeakerLabels
  /** The title of the Markdown document: the recording's title. */
  title: string
  /** Put `[mm:ss]` before each paragraph of the plain text. The plan makes it optional: off. */
  timestamps?: boolean
  /**
   * The line ending of the platform, LF unless told otherwise. It applies to the plain text only
   * (docs/plan/03-transcription.md 3.4: CRLF on Windows for TXT); SRT, VTT and Markdown always
   * end their lines with LF.
   */
  nativeEol?: LineEnding
}

/** The text of `transcript` in `format`. */
export function exportTranscript(
  format: ExportFormat,
  transcript: Transcript,
  options: ExportOptions,
): string {
  switch (format) {
    case 'srt':
      return exportSrt(transcript, options)
    case 'vtt':
      return exportVtt(transcript, options)
    case 'txt':
      return exportTxt(transcript, {
        speakerLabels: options.speakerLabels,
        timestamps: options.timestamps,
        eol: options.nativeEol,
      })
    case 'md':
      return exportMarkdown(transcript, options)
  }
}
