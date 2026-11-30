import type { Segment, Speaker } from '../types'
import { cleanText } from './text'

// The segments of a transcript as the exporters read them (TRX-08).

/**
 * The segments that have something to say, with their text cleaned (`cleanText`) and in the order
 * of their start. A transcript is meant to be in that order already (types.ts: the producer sorts
 * it), but a subtitle file has to be, so this does not take it on trust. The sort is stable, so
 * two segments that start together keep the order they had. The input is not changed.
 */
export function spokenSegments(segments: readonly Segment[]): Segment[] {
  return segments
    .map((segment) => ({ ...segment, text: cleanText(segment.text) }))
    .filter((segment) => segment.text !== '')
    .toSorted((a, b) => a.startMs - b.startMs)
}

/**
 * A pause of this long or longer between two segments starts a new paragraph in the text and
 * Markdown exports (docs/plan/03-transcription.md 3.4).
 */
export const PARAGRAPH_GAP_MS = 2000

/** Consecutive segments of one speaker that follow each other without a long pause. */
export interface Paragraph {
  startMs: number
  endMs: number
  speaker: Speaker | undefined
  text: string
}

/**
 * Groups the segments into paragraphs: a segment joins the paragraph before it when it has the same
 * speaker (or none) and starts less than `PARAGRAPH_GAP_MS` after that paragraph ended. Overlapping
 * segments of one speaker count as a gap of zero.
 */
export function buildParagraphs(segments: readonly Segment[]): Paragraph[] {
  const paragraphs: Paragraph[] = []
  for (const segment of spokenSegments(segments)) {
    const last = paragraphs.at(-1)
    if (
      last !== undefined &&
      last.speaker === segment.speaker &&
      segment.startMs - last.endMs < PARAGRAPH_GAP_MS
    ) {
      last.text += ` ${segment.text}`
      last.endMs = Math.max(last.endMs, segment.endMs)
    } else {
      paragraphs.push({
        startMs: segment.startMs,
        endMs: segment.endMs,
        speaker: segment.speaker,
        text: segment.text,
      })
    }
  }
  return paragraphs
}
