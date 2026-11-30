/**
 * What TranscriptView needs to find words and to mark them (UI-12): plain functions over text, no
 * Vue. A transcript is Portuguese or English or another of the 100 languages of whisper, and a
 * person types "reuniao" for "reunião", so the search folds case and accents on both sides. The
 * folded text is shorter or longer than the original in rare cases, so every match is mapped back
 * to a range of the text that was searched, which is what gets marked.
 */

/** A half-open range of a text: from `start` up to, not including, `end`. */
export type Range = readonly [start: number, end: number]

/** What `foldText` gives: the folded text, and for each of its code units the span it came from. */
export interface FoldedText {
  readonly folded: string
  readonly from: readonly number[]
  readonly to: readonly number[]
}

const MARKS = /\p{M}/gu
const STARTS_WITH_MARK = /^\p{M}/u

/**
 * Lower case, and no accents: "Reunião" is "reuniao". `from[i]` and `to[i]` are where the character
 * that produced `folded[i]` starts and ends in `text`. A combining mark belongs to the letter before
 * it ("e" and U+0301 are one character), so that a match never ends between a letter and its accent.
 */
export function foldText(text: string): FoldedText {
  let folded = ''
  const from: number[] = []
  const to: number[] = []
  let index = 0
  while (index < text.length) {
    // One whole character (a surrogate pair is one) with the marks that follow it, so that a fold
    // never cuts it.
    let character = String.fromCodePoint(text.codePointAt(index) ?? 0)
    let end = index + character.length
    for (;;) {
      const next = end < text.length ? String.fromCodePoint(text.codePointAt(end) ?? 0) : ''
      if (next === '' || !STARTS_WITH_MARK.test(next)) break
      character += next
      end += next.length
    }
    const piece = character.normalize('NFD').replace(MARKS, '').toLocaleLowerCase()
    for (let unit = 0; unit < piece.length; unit += 1) {
      from.push(index)
      to.push(end)
    }
    folded += piece
    index = end
  }
  return { folded, from, to }
}

/** Every place `query` occurs in `text`, as ranges of `text`, in order, not overlapping. */
export function findMatches(text: string, query: string): Range[] {
  const needle = foldText(query.trim()).folded
  if (needle === '') return []
  const haystack = foldText(text)
  const found: Range[] = []
  let position = haystack.folded.indexOf(needle)
  while (position !== -1) {
    const last = position + needle.length - 1
    const start = haystack.from[position]
    const end = haystack.to[last]
    if (start !== undefined && end !== undefined) found.push([start, end])
    position = haystack.folded.indexOf(needle, position + needle.length)
  }
  return found
}

/** The part of a transcript that is a word, as far as this file needs to know. */
export interface SpokenWord {
  readonly text: string
  /** The probability that whisper gave the word, 0 to 1. */
  readonly p: number
}

/**
 * The ranges of `text` that hold a word whose probability is below `threshold`. The words are
 * looked for in order, each after the one before, so that a word that occurs twice is marked in its
 * own place; a word that cannot be found is left out.
 */
export function uncertainRanges(
  text: string,
  words: readonly SpokenWord[] | undefined,
  threshold: number,
): Range[] {
  if (words === undefined) return []
  const ranges: Range[] = []
  let cursor = 0
  for (const word of words) {
    const at = text.indexOf(word.text, cursor)
    if (at === -1) continue
    cursor = at + word.text.length
    if (word.p < threshold) ranges.push([at, cursor])
  }
  return ranges
}

/** A stretch of a segment's text that is drawn the same way all through. */
export interface Run {
  readonly text: string
  /** Part of a search match. */
  readonly hit: boolean
  /** Part of a word that whisper was not sure of. */
  readonly uncertain: boolean
}

const covers = (ranges: readonly Range[], start: number, end: number): boolean =>
  ranges.some(([from, to]) => from <= start && end <= to)

/**
 * `text` cut into runs, so that no run is half a match and half not. Neighbouring runs that look
 * alike are one run.
 */
export function buildRuns(
  text: string,
  hits: readonly Range[],
  uncertain: readonly Range[],
): Run[] {
  const cuts = new Set<number>([0, text.length])
  for (const [start, end] of [...hits, ...uncertain]) {
    cuts.add(Math.max(0, Math.min(start, text.length)))
    cuts.add(Math.max(0, Math.min(end, text.length)))
  }
  const points = [...cuts].sort((a, b) => a - b)
  const runs: Run[] = []
  for (let index = 0; index + 1 < points.length; index += 1) {
    const start = points[index] ?? 0
    const end = points[index + 1] ?? start
    if (end <= start) continue
    const hit = covers(hits, start, end)
    const unsure = covers(uncertain, start, end)
    const previous = runs.at(-1)
    const piece = text.slice(start, end)
    if (previous !== undefined && previous.hit === hit && previous.uncertain === unsure) {
      runs[runs.length - 1] = { text: previous.text + piece, hit, uncertain: unsure }
    } else {
      runs.push({ text: piece, hit, uncertain: unsure })
    }
  }
  return runs
}
