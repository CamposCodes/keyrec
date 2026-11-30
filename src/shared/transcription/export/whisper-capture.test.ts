import { describe, expect, it } from 'vitest'
import { readFixture } from '../../../../scripts/test-fixtures/gen-media.mjs'
import type { Segment, Word } from '../types'
import { buildCues } from './cues'
import { exportSrt } from './srt'
import { parseSrt } from './srt-parser.testkit'
import { LABELS_PT, makeTranscript } from './transcript.testkit'
import { exportVtt } from './vtt'
import { parseVtt } from './vtt-parser.testkit'

// What the exporters do with what whisper-cli v1.9.6 really wrote (TRX-08). The captures of
// tests/fixtures/whisper are its `-ojf` output (TEST-04). The normalizer of TRX-09 does not exist
// yet, so a small one stands in for it, as in src/shared/transcription/types.test.ts: it drops the
// markers, trims, and joins the tokens of one word. If the real normalizer makes words that are not
// the whitespace-separated words of the text, the exporters fall back to spreading the segment's
// time by length: still a valid file, but without the real times of the words. This is where that
// would show.

interface Token {
  text: string
  offsets?: { from: number; to: number }
  p: number
}

interface Capture {
  transcription: { offsets: { from: number; to: number }; text: string; tokens?: Token[] }[]
}

// `[_BEG_]` and `[_TT_231]`: the begin marker and the timestamp tokens.
const MARKER = /^\[_[A-Z]+_\d*\]$/

function wordsOf(tokens: readonly Token[]): Word[] {
  const words: Word[] = []
  for (const token of tokens) {
    const { offsets } = token
    if (MARKER.test(token.text) || offsets === undefined || token.text.trim() === '') continue
    const last = words.at(-1)
    if (last === undefined || token.text.startsWith(' ')) {
      words.push({ text: token.text.trim(), startMs: offsets.from, endMs: offsets.to, p: token.p })
    } else {
      last.text += token.text
      last.endMs = Math.max(last.endMs, offsets.to)
    }
  }
  return words
}

function segmentsOf(name: string): Segment[] {
  const capture = JSON.parse(readFixture(`whisper/${name}.json`).toString('utf8')) as Capture
  return capture.transcription.map((entry, id) => ({
    id,
    startMs: entry.offsets.from,
    endMs: entry.offsets.to,
    text: entry.text.trim(),
    words: entry.tokens === undefined ? undefined : wordsOf(entry.tokens),
  }))
}

describe.each(['pt-BR', 'en'])('the capture %s of whisper-cli', (name) => {
  const segments = segmentsOf(name)

  it('has one word for each word of the text, so that the word times are the ones used', () => {
    expect(segments.length).toBeGreaterThan(0)
    for (const segment of segments) {
      expect(segment.words?.map((word) => word.text)).toEqual(segment.text.split(' '))
    }
  })

  it('is cut where the words are: a cue ends with its last word and the next starts with its first', () => {
    const cues = buildCues(segments)

    for (const segment of segments) {
      const words = segment.words ?? []
      const mine = cues.filter(
        (cue) => cue.startMs >= segment.startMs && cue.endMs <= segment.endMs,
      )
      let spoken = 0
      for (const [index, cue] of mine.entries()) {
        spoken += cue.lines.join(' ').split(' ').length
        const last = words[spoken - 1]
        const next = words[spoken]
        if (index < mine.length - 1) {
          expect(cue.endMs).toBe(Math.max(last?.endMs ?? 0, cue.startMs))
          expect(mine[index + 1]?.startMs).toBe(Math.max(next?.startMs ?? 0, cue.endMs))
        }
      }
      expect(spoken).toBe(words.length)
    }
  })

  it('exports to SRT and VTT that a strict reader takes', () => {
    const transcript = makeTranscript(segments)

    expect(parseSrt(exportSrt(transcript, { speakerLabels: LABELS_PT })).length).toBeGreaterThan(0)
    expect(
      parseVtt(exportVtt(transcript, { speakerLabels: LABELS_PT })).cues.length,
    ).toBeGreaterThan(0)
  })
})
