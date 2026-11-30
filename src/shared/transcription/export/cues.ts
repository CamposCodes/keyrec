import type { Segment, Speaker } from '../types'
import { spokenSegments } from './segments'
import { chunkGraphemes, graphemeLength } from './text'

// Subtitle cues (TRX-08): how the segments of a transcript become the cues of an SRT or a WebVTT
// file, which is where the line-length rules live. Both formats share this, so a file in one reads
// the same as a file in the other. Plain TypeScript, erasable syntax only.
//
// The rules, from docs/plan/03-transcription.md 3.4 ("at most 42 characters per line and 2 lines,
// split on word timestamps"):
//
//   - A line has at most `SUBTITLE_MAX_LINE_LENGTH` characters and a cue at most
//     `SUBTITLE_MAX_LINES` lines. A character is a grapheme (a decomposed "ã" is one), and the
//     space between two words counts.
//   - A segment that does not fit in one cue is cut into several. Where is decided over the whole
//     segment (`partitionUnits`): the fewest cues, as even as the words allow, with a preference
//     for ending a cue at the end of a sentence or at a comma. A greedy fill would leave a cue of
//     one word at the end of a long sentence.
//   - Each cue gets the times of its words when the segment has them (`words`, whisper-cli's -ojf).
//     The first cue starts when the segment does and the last one ends when it does. A segment
//     without word times, or whose words do not match its text, is spread over its time by the
//     length of the words. `text` is what is written, always: a transcript that a user has edited
//     keeps its edit, and stale word times are not trusted.
//   - Two lines are balanced, so that the first is not 42 characters and the second one word.
//   - A word longer than a line (a URL) is cut at the line length. There is no better place, and
//     text without spaces (Chinese, Japanese, Thai) gets the same treatment, counted in characters
//     as well: the 42 of the plan are not scaled for full-width scripts.

/** The longest line of a cue, in characters. */
export const SUBTITLE_MAX_LINE_LENGTH = 42
/** The most lines in a cue. The layout below is written for two. */
export const SUBTITLE_MAX_LINES = 2
// What a cue could hold if every character were used: the size that a cue is measured against.
const CAPACITY = SUBTITLE_MAX_LINE_LENGTH * SUBTITLE_MAX_LINES

/** How long a cue that has no duration (a segment of zero length) stays on screen. */
export const MIN_CUE_MS = 500

// A cut that ends a cue lowers the cost of the plan, so that a split falls at the end of a sentence
// or after a comma when that costs little evenness (see `cueCost`). In squared characters: moving a
// cut d characters off the middle of two cues costs 2 * d * d, so a sentence end pays for a cut
// about twenty characters off the middle, and a comma for one about twelve.
const SENTENCE_END_BONUS = 800
const CLAUSE_END_BONUS = 300
// The closing marks that may follow the punctuation: )"'» and the typographic ” and ’.
const SENTENCE_END = /[.!?…。！？][)"'»”’\]]*$/u
const CLAUSE_END = /[,;:،，；：、][)"'»”’\]]*$/u

interface Span {
  startMs: number
  endMs: number
}

/** A word, or a piece of a word that was too long for a line, with its time. */
export interface Unit extends Span {
  text: string
  /** `text` in graphemes. */
  length: number
}

export interface Cue extends Span {
  /** One or two lines of plain text (not escaped for any format), none longer than the limit. */
  lines: string[]
  speaker: Speaker | undefined
}

export interface CueOptions {
  /**
   * Text to put in front of the first cue of a segment whose speaker differs from the one before
   * it, such as `Eu:` (SRT has no speaker markup). It takes room from the first line. VTT does not
   * pass it: its cues carry the speaker in a voice tag.
   */
  speakerPrefix?: (speaker: Speaker) => string
}

// `items[index]` for an index that the caller has checked: noUncheckedIndexedAccess types it as
// possibly undefined, and a cast says what the loops below guarantee.
function at<T>(items: readonly T[], index: number): T {
  return items[index] as T
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high)

// ---------------------------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------------------------

/**
 * Cuts the time from `startMs` to `endMs` into runs that follow each other with no gap, each as
 * long as its weight is among the others. The edges are rounded, so the runs add up to exactly the
 * whole.
 */
function spread(weights: readonly number[], startMs: number, endMs: number): Span[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  const edge = (before: number): number =>
    startMs + Math.round(((endMs - startMs) * before) / total)
  let before = 0
  return weights.map((weight) => {
    const start = edge(before)
    before += weight
    return { startMs: start, endMs: edge(before) }
  })
}

/**
 * The time of each word of `segment`: the word times when there is one per word of the text, and
 * otherwise the segment's time shared out by length (a space counts, so the words follow each
 * other with no gap).
 */
function wordSpans(words: readonly string[], segment: Segment): Span[] {
  const given = segment.words
  if (given?.length === words.length) {
    return given.map(({ startMs, endMs }) => ({ startMs, endMs }))
  }
  return spread(
    words.map((word) => graphemeLength(word) + 1),
    segment.startMs,
    segment.endMs,
  )
}

/** The words as units, a word that is longer than a line cut into line-sized pieces. */
function toUnits(words: readonly string[], spans: readonly Span[]): Unit[] {
  return words.flatMap((word, index) => {
    const span = at(spans, index)
    const length = graphemeLength(word)
    if (length <= SUBTITLE_MAX_LINE_LENGTH) return [{ ...span, text: word, length }]
    const pieces = chunkGraphemes(word, SUBTITLE_MAX_LINE_LENGTH)
    const lengths = pieces.map(graphemeLength)
    const parts = spread(lengths, span.startMs, span.endMs)
    return pieces.map((text, piece) => ({ ...at(parts, piece), text, length: at(lengths, piece) }))
  })
}

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

// The width of `units[from..to)` written on one line, spaces included.
function widthOf(units: readonly Unit[], from: number, to: number): number {
  let width = to - from - 1
  for (let index = from; index < to; index += 1) width += at(units, index).length
  return width
}

const joinUnits = (units: readonly Unit[], from: number, to: number): string =>
  units
    .slice(from, to)
    .map((unit) => unit.text)
    .join(' ')

interface Measure {
  /** The width of `units[from..to)` on one line, spaces included. */
  width: (from: number, to: number) => number
  /**
   * Whether `units[from..to)` fits in a cue: on one line, or on two when the first holds as many
   * units as it can and the second takes the rest. (That is the way of two lines that leaves the
   * most room for the second, so if it does not work, nothing does.)
   */
  fits: (from: number, to: number) => boolean
}

// Sums of the lengths up to each unit, and for each unit where a line that starts there ends, so
// that a width and a fit cost one step and not one per unit.
function measure(units: readonly Unit[]): Measure {
  const total = [0]
  for (const unit of units) total.push(at(total, total.length - 1) + unit.length + 1)
  const width = (from: number, to: number): number => at(total, to) - at(total, from) - 1

  const lineEnd: number[] = []
  let end = 0
  for (let from = 0; from < units.length; from += 1) {
    end = Math.max(end, from + 1)
    while (end < units.length && width(from, end + 1) <= SUBTITLE_MAX_LINE_LENGTH) end += 1
    lineEnd.push(end)
  }

  return {
    width,
    fits: (from, to) =>
      width(from, to) <= SUBTITLE_MAX_LINE_LENGTH ||
      width(at(lineEnd, from), to) <= SUBTITLE_MAX_LINE_LENGTH,
  }
}

/** Whether `units[from..to)` fits in a cue (`Measure.fits`). Exported for the tests. */
export function fitsCue(units: readonly Unit[], from: number, to: number): boolean {
  return measure(units).fits(from, to)
}

function endBonus(text: string): number {
  if (SENTENCE_END.test(text)) return SENTENCE_END_BONUS
  return CLAUSE_END.test(text) ? CLAUSE_END_BONUS : 0
}

// The price of making `units[from..to)` one cue: how far it is from full, squared, less the bonus
// for ending at a sentence or a clause. The squares make one cue of 60 characters cheaper than
// two of 30 (a long cue is better than a needless split) and two of 50 cheaper than 80 and 20 (a
// split should be even). The last cue ends the segment, which every plan does, so it gets no bonus.
function cueCost(
  units: readonly Unit[],
  width: Measure['width'],
  from: number,
  to: number,
): number {
  const slack = CAPACITY - width(from, to)
  const bonus = to === units.length ? 0 : endBonus(at(units, to - 1).text)
  return slack * slack - bonus
}

/**
 * Where each cue of a segment ends, as indexes into `units` (the last one is `units.length`):
 * the plan of the least total `cueCost` among those where every cue fits (`fitsCue`). Found by
 * dynamic programming over the end of the plan so far, which takes about as many steps as there
 * are units times the number of units that a cue can hold.
 */
export function partitionUnits(units: readonly Unit[]): number[] {
  const count = units.length
  const { width, fits } = measure(units)
  const best = Array.from({ length: count + 1 }, () => Infinity)
  const origin = Array.from({ length: count + 1 }, () => 0)
  best[0] = 0
  for (let from = 0; from < count; from += 1) {
    // A cue of one unit always fits, because a unit is at most a line long: every `from` is reached.
    for (let to = from + 1; to <= count && fits(from, to); to += 1) {
      const cost = at(best, from) + cueCost(units, width, from, to)
      if (cost < at(best, to)) {
        best[to] = cost
        origin[to] = from
      }
    }
  }
  const ends: number[] = []
  for (let to = count; to > 0; to = at(origin, to)) ends.push(to)
  return ends.reverse()
}

/** What `partitionUnits` minimizes, for a plan given as the ends of its cues. For the tests. */
export function planCost(units: readonly Unit[], ends: readonly number[]): number {
  const { width } = measure(units)
  let from = 0
  let total = 0
  for (const to of ends) {
    total += cueCost(units, width, from, to)
    from = to
  }
  return total
}

// The lines of the cue `units[from..to)`: one when it fits, and otherwise two that are as even as
// the break between two words allows, the first the shorter when it is a tie.
function wrapLines(units: readonly Unit[], from: number, to: number): string[] {
  if (widthOf(units, from, to) <= SUBTITLE_MAX_LINE_LENGTH) return [joinUnits(units, from, to)]
  let split = from + 1
  let uneven = Infinity
  for (let cut = from + 1; cut < to; cut += 1) {
    const top = widthOf(units, from, cut)
    const bottom = widthOf(units, cut, to)
    if (top > SUBTITLE_MAX_LINE_LENGTH || bottom > SUBTITLE_MAX_LINE_LENGTH) continue
    if (Math.abs(top - bottom) < uneven) {
      uneven = Math.abs(top - bottom)
      split = cut
    }
  }
  return [joinUnits(units, from, split), joinUnits(units, split, to)]
}

// ---------------------------------------------------------------------------------------------
// Cues
// ---------------------------------------------------------------------------------------------

function segmentCues(segment: Segment, prefix: string | undefined): Cue[] {
  const words = segment.text.split(' ')
  const spans = wordSpans(words, segment)
  // The prefix is part of the first word as far as layout goes, and takes none of its time.
  const shown = prefix === undefined ? words : [`${prefix} ${at(words, 0)}`, ...words.slice(1)]
  const units = toUnits(shown, spans)

  const cues: Cue[] = []
  let from = 0
  let cursor = segment.startMs
  for (const [index, to] of partitionUnits(units).entries()) {
    const first = index === 0
    const startMs = first ? segment.startMs : at(units, from).startMs
    const endMs = to === units.length ? segment.endMs : at(units, to - 1).endMs
    // Word times come from a model and can be a little off: keep the cues in order and inside
    // the segment, whatever they say.
    const start = clamp(startMs, cursor, segment.endMs)
    const end = clamp(endMs, start, segment.endMs)
    cues.push({
      startMs: start,
      endMs: end,
      lines: wrapLines(units, from, to),
      speaker: segment.speaker,
    })
    cursor = end
    from = to
  }
  return cues
}

// A cue must end after it starts (WebVTT says so, and a player may not show the others). A segment
// can come out of whisper with no length: give it `MIN_CUE_MS`, or what is left before the next
// cue starts.
function settle(cues: readonly Cue[]): void {
  for (const [index, cue] of cues.entries()) {
    if (cue.endMs > cue.startMs) continue
    const next = cues[index + 1]
    const wanted = cue.startMs + MIN_CUE_MS
    cue.endMs =
      next !== undefined && next.startMs > cue.startMs ? Math.min(wanted, next.startMs) : wanted
  }
}

/**
 * The cues of a transcript, in the order of their start. Segments with no text are skipped.
 * Overlapping segments (two speakers talking at once) stay overlapping: cues may overlap in both
 * formats, and the times are what was said, not what is convenient.
 */
export function buildCues(segments: readonly Segment[], options: CueOptions = {}): Cue[] {
  const cues: Cue[] = []
  let previous: Speaker | undefined
  for (const segment of spokenSegments(segments)) {
    const { speaker } = segment
    const prefix =
      speaker !== undefined && speaker !== previous ? options.speakerPrefix?.(speaker) : undefined
    cues.push(...segmentCues(segment, prefix))
    previous = speaker
  }
  settle(cues)
  return cues
}
