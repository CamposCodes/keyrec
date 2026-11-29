// Text hygiene for what goes into the library (STO-02). Titles, labels and transcript segments come
// from other programs and from people (a window title, whisper's output), so they are cleaned once,
// on the way in, and everything after that can rely on one line of plain text.

// Control characters (the C0 and C1 ranges) and every kind of white space, among them the line and
// paragraph separators and the no-break space. `\p{Cc}` and not `\u0000-\u001f`, which the
// `no-control-regex` rule would flag.
const BLANKS = /[\p{Cc}\s]+/gu

/**
 * One line of text: control characters and runs of white space become a single space, and the ends
 * are trimmed. This also removes the two control characters (`SENTINEL_OPEN` and `SENTINEL_CLOSE`
 * of ./search.ts) that mark a match in a search result, so stored text can never forge one.
 */
export function cleanLine(text: string): string {
  return text.replace(BLANKS, ' ').trim()
}

/** The first `max` characters of `text`, counted in code points so that a pair is never cut in two. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  const characters = Array.from(text)
  return characters.length <= max ? text : characters.slice(0, max).join('')
}

/** Words in a text that went through `cleanLine`: what a person would count by spaces. */
export function countWords(line: string): number {
  return line === '' ? 0 : line.split(' ').length
}
