import type { Transcript } from '../types'
import { speakerLabel, type SpeakerLabels } from './options'
import { buildParagraphs } from './segments'
import { cleanText } from './text'
import { formatClock, formatDuration } from './time'

// The Markdown exporter (TRX-08): front matter, a title, and a `## [mm:ss] Speaker` block for each
// paragraph (docs/plan/03-transcription.md 3.4).

export interface MarkdownOptions {
  speakerLabels: SpeakerLabels
  /** The title of the document: the recording's. A blank one falls back to the recording id. */
  title: string
}

/**
 * `text` as a YAML double-quoted scalar. JSON strings are valid YAML, and the four characters that
 * YAML 1.1 reads as line breaks or as a mark (NEXT LINE, the two separators and the BOM) are
 * written as escapes. Values are always quoted, because `language: no` (Norwegian) is `false` to
 * a YAML 1.1 parser, and `12:34` is a number in base 60.
 */
export function yamlString(text: string): string {
  return JSON.stringify(text).replace(
    /[\u{85}\u{2028}\u{2029}\u{feff}]/gu,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
}

/**
 * Text that Markdown shows as it is. Backslash-escapes what makes inline markup (`` ` `` `*` `[`
 * `]` `~` and a backslash, and `_` unless it is inside a word), a `<` that could start a tag or an
 * autolink, and a `&` that could start a character reference, and, at the start, what would turn a
 * paragraph into a heading, a quote, a list or a rule. What cannot start anything is left alone,
 * so "a < b", "AT&T", "relatorio_final.xlsx" and a URL with underscores read as they were said (an
 * underscore between two letters or digits never marks emphasis in CommonMark or GFM).
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/[\\`*[\]~]/g, '\\$&')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
    .replace(/<(?=[A-Za-z/!?])/g, '\\<')
    .replace(/&(?=#?[A-Za-z0-9]+;)/g, '\\&')
    .replace(/^(?=#{1,6}(?:\s|$)|[>+-])/, '\\')
    .replace(/^(\d{1,9})(?=[.)](?:\s|$))/, '$1\\')
}

/**
 * The transcript as a Markdown file:
 *
 *     ---
 *     title: "..."
 *     date: 2026-11-28T14:03:22.000Z
 *     duration: "00:12:34"
 *     model: "base"
 *     language: "pt"
 *     ---
 *
 *     # Title
 *
 *     ## [00:00] Eu
 *
 *     The text of the paragraph.
 *
 * `date` is when the transcript was made, as the transcript holds it (UTC). `language` is the
 * spoken language, and `translated: true` follows it when the text is the English translation.
 * Each paragraph (`buildParagraphs`) has a heading with the time it starts and, when it has one,
 * the speaker's label. A transcript with no speech has the front matter and the title only.
 * Lines end with LF and the text has no BOM.
 */
export function exportMarkdown(transcript: Transcript, options: MarkdownOptions): string {
  const title = cleanText(options.title) || transcript.recordingId
  const lines = [
    '---',
    `title: ${yamlString(title)}`,
    `date: ${transcript.createdAt}`,
    `duration: ${yamlString(formatDuration(transcript.durationMs))}`,
    `model: ${yamlString(transcript.model)}`,
    `language: ${yamlString(transcript.language)}`,
    ...(transcript.translated ? ['translated: true'] : []),
    '---',
    '',
    `# ${escapeMarkdown(title)}`,
  ]
  for (const paragraph of buildParagraphs(transcript.segments)) {
    const label =
      paragraph.speaker === undefined
        ? ''
        : ` ${escapeMarkdown(speakerLabel(options.speakerLabels, paragraph.speaker))}`
    lines.push(
      '',
      `## [${formatClock(paragraph.startMs)}]${label}`,
      '',
      escapeMarkdown(paragraph.text),
    )
  }
  return `${lines.join('\n')}\n`
}
