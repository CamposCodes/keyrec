import type { Transcript } from '../types'
import { buildCues } from './cues'
import { speakerLabel, type SpeakerLabels } from './options'
import { formatVttTime } from './time'

// The WebVTT exporter (TRX-08), after https://www.w3.org/TR/webvtt1/. The cue rules (42 characters,
// two lines, word times) are in ./cues.ts, the same as for SRT.

export interface VttOptions {
  speakerLabels: SpeakerLabels
}

/**
 * Text as WebVTT cue text wants it: `&`, `<` and `>` as character references. A raw `&` or `<` is
 * not allowed in a cue (the parser would read a tag or a reference), and escaping `>` means that
 * the text can never hold `-->`, which a cue payload must not.
 */
export function escapeVttText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/**
 * The transcript as a WebVTT file: the `WEBVTT` signature and a blank line, then the cues, each
 * with its times as `HH:MM:SS.mmm`, its one or two lines of text and a blank line between it and
 * the next. The text of a cue whose segment has a speaker is wrapped in a voice span with the
 * speaker's label, `<v Eu>...</v>`. A transcript with no speech gives the signature alone. Lines
 * end with LF and the text has no BOM.
 */
export function exportVtt(transcript: Pick<Transcript, 'segments'>, options: VttOptions): string {
  const blocks = buildCues(transcript.segments).map((cue) => {
    const times = `${formatVttTime(cue.startMs)} --> ${formatVttTime(cue.endMs)}`
    const text = cue.lines.map(escapeVttText).join('\n')
    const payload =
      cue.speaker === undefined
        ? text
        : `<v ${escapeVttText(speakerLabel(options.speakerLabels, cue.speaker))}>${text}</v>`
    return `${times}\n${payload}\n`
  })
  return `WEBVTT\n\n${blocks.join('\n')}`
}
