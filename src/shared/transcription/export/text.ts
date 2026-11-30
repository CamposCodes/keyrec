// Text helpers of the exporters (TRX-08): what turns the text of a segment into something that is
// safe to put in a subtitle or a document, and how its length is counted. Plain TypeScript with no
// Electron, Node or Vue, so main, the preload and the renderer can all load it, and erasable
// TypeScript only (no enums, no parameter properties), like src/shared/errors.ts.

// Spaces that end a word and that a line may break at: the ASCII whitespace, NEXT LINE, and the
// Unicode separators that are not "no-break". NO-BREAK SPACE (U+00A0), FIGURE SPACE (U+2007) and
// NARROW NO-BREAK SPACE (U+202F) are left out on purpose: a text that has one, such as "R$ 1.000"
// written with U+00A0 or a French "mot !", means the two sides to stay on one line.
const BREAKING_SPACE =
  /[\t-\r \u{85}\u{1680}\u{2000}-\u{2006}\u{2008}-\u{200a}\u{2028}\u{2029}\u{205f}\u{3000}]+/gu

// Control characters other than the whitespace above, and the byte order mark. A NUL or an ESC in a
// subtitle breaks players, and a BOM in the middle of a line is invisible and never meant.
// eslint-disable-next-line no-control-regex -- removing the control characters is the point
const UNWANTED = /[\u{0}-\u{8}\u{e}-\u{1f}\u{7f}-\u{84}\u{86}-\u{9f}\u{feff}]/gu

/**
 * The text of a segment as the exporters write it: a lone surrogate becomes U+FFFD, control
 * characters and the BOM go, every run of breaking spaces (a newline included) becomes one space,
 * and the ends are trimmed. Nothing else changes: no Unicode normalization, so a decomposed "ã"
 * stays decomposed, and the zero-width joiners that emoji and several scripts need stay too.
 */
export function cleanText(text: string): string {
  return text.toWellFormed().replace(UNWANTED, '').replace(BREAKING_SPACE, ' ').trim()
}

// Graphemes (what a reader counts as one character) do not depend on the locale.
const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// Text made only of the code units from SPACE to U+02FF: Latin letters, digits, punctuation and
// symbols, composed accents included. Nothing there joins to its neighbour (the first combining
// mark is U+0300, and the joiner, the variation selectors, the emoji modifiers, the regional
// indicators and the Hangul jamo are all higher), and none is a surrogate, so each code unit is one
// grapheme and `Intl.Segmenter`, which takes about 15 microseconds for a word, need not be asked.
// Most of a transcript in Portuguese, English or Spanish is such text. Control characters below
// SPACE are left out because CR LF is one grapheme. text.test.ts checks this against the segmenter
// for every code unit of the range, in pairs and in random strings.
const ONE_UNIT_EACH = /^[\u{20}-\u{2ff}]*$/u

/**
 * The user-perceived characters of `text`. A line of 42 of them is 42 characters on screen, whether
 * the text is composed ("ã", one code point), decomposed ("a" and U+0303), or an emoji sequence.
 */
export function splitGraphemes(text: string): string[] {
  if (ONE_UNIT_EACH.test(text)) return text.split('')
  return Array.from(GRAPHEME_SEGMENTER.segment(text), ({ segment }) => segment)
}

export function graphemeLength(text: string): number {
  return ONE_UNIT_EACH.test(text) ? text.length : splitGraphemes(text).length
}

// Where a word that is too long for a line may be cut when there is a choice: after the marks that
// URLs, paths and file names are made of, and after the stops and commas of scripts that write no
// spaces (Chinese, Japanese).
const URL_MARKS = ['/', '-', '_', '.', ',', ';', ':', '?', '&', '=', '#']
const CJK_MARKS = ['、', '。', '，', '；', '：', '！', '？']
const SOFT_BREAKS: ReadonlySet<string> = new Set([...URL_MARKS, ...CJK_MARKS])

/**
 * `text` cut into pieces of at most `size` graphemes. A piece ends after a soft break (a slash, a
 * dash, a full stop ...) when there is one in the last third of it, so that a URL is cut at
 * "/2026/" and not at "/nov|embro"; otherwise it is `size` long. The last piece is the shorter.
 */
export function chunkGraphemes(text: string, size: number): string[] {
  const graphemes = splitGraphemes(text)
  const chunks: string[] = []
  let from = 0
  while (from < graphemes.length) {
    let to = Math.min(from + size, graphemes.length)
    if (to < graphemes.length) {
      for (let cut = to; cut >= from + Math.ceil((size * 2) / 3); cut -= 1) {
        const last = graphemes[cut - 1]
        if (last !== undefined && SOFT_BREAKS.has(last)) {
          to = cut
          break
        }
      }
    }
    chunks.push(graphemes.slice(from, to).join(''))
    from = to
  }
  return chunks
}
