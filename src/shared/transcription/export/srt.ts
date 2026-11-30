import type { Transcript } from '../types'
import { buildCues } from './cues'
import { speakerLabel, type SpeakerLabels } from './options'
import { formatSrtTime } from './time'

// The SubRip exporter (TRX-08). SRT has no speaker markup, so the label of a speaker goes in front
// of the first cue each time the speaker changes ("Eu: ..."), the usual way of captioning a
// conversation; a transcript with no speakers has none. The cue rules (42 characters, two lines,
// word times) are in ./cues.ts.
//
// The text is written as it is, because SRT has no way to escape anything. Players read a little
// markup in it, and ffmpeg (measured with ffmpeg 9.0.1) takes "a < b & c > d" for a bold tag and
// drops what is inside it, while it shows "&lt;" as it is. Speech has almost no "<" that is
// followed by a letter and, later in the cue, a ">", so the plain text is the better choice.
// WebVTT and Markdown, which do have escapes, are escaped (vtt.ts, markdown.ts).

export interface SrtOptions {
  speakerLabels: SpeakerLabels
}

/**
 * The transcript as an SRT file: for each cue its number from 1, the times as `HH:MM:SS,mmm`, the
 * text in one or two lines, and a blank line, the last cue's included, which is how the format
 * ends. A transcript with no speech gives an empty file. Lines end with LF and the text has no BOM.
 */
export function exportSrt(transcript: Pick<Transcript, 'segments'>, options: SrtOptions): string {
  const cues = buildCues(transcript.segments, {
    speakerPrefix: (speaker) => `${speakerLabel(options.speakerLabels, speaker)}:`,
  })
  return cues
    .map((cue, index) => {
      const times = `${formatSrtTime(cue.startMs)} --> ${formatSrtTime(cue.endMs)}`
      return `${index + 1}\n${times}\n${cue.lines.join('\n')}\n\n`
    })
    .join('')
}
