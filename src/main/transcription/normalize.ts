import { z } from 'zod'
import { KeyrecError } from '../../shared/errors'
import type { Segment, Speaker, Word } from '../../shared/transcription/types'

// The JSON file of `whisper-cli -oj -ojf` (examples/cli/cli.cpp `output_json`, v1.9.6) turned into
// the segments of a `Transcript` (TRX-09). The rules (docs/plan/CHANGE-REQUESTS.md, TRX-09):
//   - text is trimmed; a segment that is only a marker (` [BLANK_AUDIO]`, `[MUSIC]`) is dropped;
//   - special tokens (`[_BEG_]`, `[_TT_42]`) are dropped, and so are tokens without offsets;
//   - tokens are merged into words: a token that starts with a space starts a new word;
//   - ids are unique and the segments are sorted by time (which matters when two tracks merge).
//
// No Electron import here: the utility process runs this file too.

const offsetsSchema = z.object({ from: z.number(), to: z.number() })

const tokenSchema = z.object({
  text: z.string(),
  offsets: offsetsSchema.optional(),
  p: z.number().optional(),
})

const whisperSegmentSchema = z.object({
  offsets: offsetsSchema,
  text: z.string(),
  tokens: z.array(tokenSchema).optional(),
})

export const whisperJsonSchema = z.object({
  result: z.object({ language: z.string() }).optional(),
  transcription: z.array(whisperSegmentSchema),
})

export type WhisperJson = z.infer<typeof whisperJsonSchema>

const SPECIAL_TOKEN = /^\[_[A-Z]+_\d*\]$/
const MARKER_ONLY = /^[[(][A-Za-z _-]+[\])]$/

const ms = (value: number): number => Math.max(0, Math.round(value))
const clampP = (value: number | undefined): number =>
  value === undefined || !Number.isFinite(value) ? 0 : Math.min(1, Math.max(0, value))

/** Parses the text of the `-oj` file. Throws `TRX_E_BAD_OUTPUT` when it is not one. */
export function parseWhisperJson(text: string): WhisperJson {
  let data: unknown
  try {
    data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch (cause) {
    throw new KeyrecError('TRX_E_BAD_OUTPUT', 'The whisper-cli JSON file is not valid JSON', {
      cause,
    })
  }
  const parsed = whisperJsonSchema.safeParse(data)
  if (!parsed.success) {
    throw new KeyrecError('TRX_E_BAD_OUTPUT', 'The whisper-cli JSON file has an unknown layout')
  }
  return parsed.data
}

function wordsOf(tokens: z.infer<typeof tokenSchema>[]): Word[] {
  const words: { text: string; startMs: number; endMs: number; ps: number[] }[] = []
  for (const token of tokens) {
    const trimmed = token.text.trim()
    if (token.offsets === undefined || trimmed === '' || SPECIAL_TOKEN.test(trimmed)) continue
    const startsWord = /^\s/.test(token.text) || words.length === 0
    const last = words.at(-1)
    if (startsWord || last === undefined) {
      words.push({
        text: trimmed,
        startMs: ms(token.offsets.from),
        endMs: ms(Math.max(token.offsets.from, token.offsets.to)),
        ps: [clampP(token.p)],
      })
    } else {
      last.text += trimmed
      last.endMs = Math.max(last.endMs, ms(token.offsets.to))
      last.ps.push(clampP(token.p))
    }
  }
  return words.map((word) => ({
    text: word.text,
    startMs: word.startMs,
    endMs: Math.max(word.startMs, word.endMs),
    p: word.ps.reduce((sum, p) => sum + p, 0) / word.ps.length,
  }))
}

/** The segments of one whisper run, without ids. */
export function segmentsOf(json: WhisperJson, speaker?: Speaker): Omit<Segment, 'id'>[] {
  const segments: Omit<Segment, 'id'>[] = []
  for (const raw of json.transcription) {
    const text = raw.text.trim()
    if (text === '' || MARKER_ONLY.test(text)) continue
    const startMs = ms(raw.offsets.from)
    const endMs = Math.max(startMs, ms(raw.offsets.to))
    const words = raw.tokens === undefined ? undefined : wordsOf(raw.tokens)
    segments.push({
      startMs,
      endMs,
      text,
      ...(speaker === undefined ? {} : { speaker }),
      ...(words === undefined || words.length === 0 ? {} : { words }),
    })
  }
  return segments
}

/** Sorts segments of one or more runs by time and numbers them from 0. */
export function numberSegments(segments: readonly Omit<Segment, 'id'>[]): Segment[] {
  return [...segments]
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    .map((segment, id) => ({ id, ...segment }))
}

/** How many words a transcript has: the merged words when there are any, otherwise the text's. */
export function countWords(segments: readonly Segment[]): number {
  let count = 0
  for (const segment of segments) {
    count += segment.words?.length ?? segment.text.split(/\s+/).filter(Boolean).length
  }
  return count
}
