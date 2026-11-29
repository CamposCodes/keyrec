import { cleanLine, truncate } from './text'
import type { SnippetPart } from './types'

// Full-text search over the transcripts (STO-02): turning what a person typed into an FTS5 query,
// the SQL of the steps of a search, and reading the marked text that FTS5 gives back.
//
// FTS5 has a query language of its own (`AND`, `OR`, `NOT`, `NEAR`, `col:term`, `-term`, `^`, `*`, `"`,
// parentheses), and a text that breaks its syntax is an error, not an empty result. Nothing a person
// types is handed to it as it is: `toMatchExpression` makes every word a quoted phrase, in which
// every character but the quote is literal.

/** Words of a search that count. The rest are dropped, which keeps a pasted paragraph cheap. */
export const MAX_QUERY_WORDS = 12

/** Characters of one word that count. */
export const MAX_QUERY_WORD_LENGTH = 64

/** The most characters of a search that are looked at before it is split into words. */
const MAX_QUERY_LENGTH = 1_000

/**
 * The control characters that FTS5's `snippet()` puts around a match. They cannot be in the stored
 * text (`cleanLine` removes control characters), so they cannot be forged by a transcript.
 */
export const SENTINEL_OPEN = '\u0002'
export const SENTINEL_CLOSE = '\u0003'

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

/**
 * The FTS5 `MATCH` expression for what a person typed, or `undefined` when it has no word in it
 * (nothing to look for: the answer is no result, not an error).
 *
 *   "lanç Marc"  ->  "lanç" "Marc"*
 *
 * Every word has to appear (an implicit AND), the last one may be the beginning of a word (the
 * person is still typing it), and accents and case do not matter because the index folds them. A
 * word is quoted whole, with its punctuation: the tokenizer splits `don't` into `don` and `t` inside
 * the quotes, which then have to appear next to each other, as they do in the text. A word with no
 * letter or digit (`-`, `"`, `...`) is dropped.
 */
export function toMatchExpression(input: string): string | undefined {
  const words = cleanLine(truncate(input, MAX_QUERY_LENGTH))
    .split(' ')
    .filter((word) => HAS_LETTER_OR_DIGIT.test(word))
    .slice(0, MAX_QUERY_WORDS)
    .map((word) => `"${truncate(word, MAX_QUERY_WORD_LENGTH).replaceAll('"', '""')}"`)
  const last = words.pop()
  if (last === undefined) return undefined
  return [...words, `${last}*`].join(' ')
}

/**
 * Cuts the text that `snippet(..., char(2), char(3), ...)` returned into pieces: the text between
 * the two marks is a match. The pieces joined are the text without the marks. A mark that does not
 * pair up (which a stored text cannot cause) is dropped and its text is kept.
 */
export function splitHighlighted(marked: string): SnippetPart[] {
  const [head = '', ...rest] = marked.split(SENTINEL_OPEN)
  const parts: SnippetPart[] = []
  const add = (text: string, match: boolean): void => {
    if (text !== '') parts.push({ text, match })
  }
  add(head.replaceAll(SENTINEL_CLOSE, ''), false)
  for (const chunk of rest) {
    const close = chunk.indexOf(SENTINEL_CLOSE)
    if (close === -1) {
      add(chunk, false)
    } else {
      add(chunk.slice(0, close), true)
      add(chunk.slice(close + 1).replaceAll(SENTINEL_CLOSE, ''), false)
    }
  }
  return parts
}

// ---------------------------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------------------------

// A search is two statements, then the recordings of the page. They are written the way they are
// because of how SQLite 3.54's FTS5 behaves (each point below was found with a probe, and
// tests/integration/library/service.test.ts holds the behaviour down):
//
//  - `WHERE <fts> MATCH @match AND rowid = @id` does NOT filter by rowid: it returns every match.
//    (`rowid >= @id AND rowid <= @id` does.) So a rowid is never looked up with a constant on the
//    FTS table. The FTS table is read on its own, in a MATERIALIZED CTE, and joined afterwards, so
//    that the planner cannot turn the join into a rowid lookup on the FTS table.
//  - The auxiliary functions (`bm25`, `snippet`) only work in the select list of the statement that
//    reads the FTS table, so they are computed there.
//  - A statement computes its result columns for every row before it sorts them, so `snippet`, which
//    reads and tokenizes the whole transcript, is kept out of the statement that ranks and pages.
//    It runs only for the page that is answered.
//  - Numbered parameters (`?1`) do not work in better-sqlite3 13, so every parameter is named.

/**
 * Step 1: the transcripts that match, best first, one page of them. bm25 is negative and smaller is
 * better, and a tie goes to the newer recording (the order of `listRecordings`). A recording that
 * was deleted is never a result, whatever is left in its rows.
 */
export const WINNERS_SQL = `
WITH hits AS MATERIALIZED (
  SELECT rowid AS transcript_id, bm25(transcripts_fts) AS rank
  FROM transcripts_fts
  WHERE transcripts_fts MATCH @match
)
SELECT t.id AS transcript_id, t.recording_id AS recording_id
FROM hits AS h
JOIN transcripts AS t ON t.id = h.transcript_id
JOIN recordings AS r ON r.id = t.recording_id
WHERE r.status <> 'deleted'
ORDER BY h.rank, r.created_at DESC, r.id DESC
LIMIT @limit OFFSET @offset`

/** How many tokens (about as many words) of a transcript a snippet quotes. FTS5 allows 64 at most. */
export const SNIPPET_TOKENS = 24

/**
 * Step 2: the passage that matches best, for the transcripts of the page (`@ids` is a JSON array of
 * transcript ids), with the matches marked. The FTS table comes first (`CROSS JOIN` keeps the order)
 * and the ids only filter the rows it finds, so `snippet` runs for the page and for no other row.
 */
export const SNIPPETS_SQL = `
SELECT t.id AS transcript_id,
       snippet(transcripts_fts, 0, char(2), char(3), '…', ${SNIPPET_TOKENS}) AS marked
FROM transcripts_fts
CROSS JOIN transcripts AS t ON t.id = transcripts_fts.rowid
WHERE transcripts_fts MATCH @match
  AND t.id IN (SELECT value FROM json_each(@ids))`
