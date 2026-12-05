import { afterEach, describe, expect, it } from 'vitest'
import type { RecoveryResult } from './recovery'
import { noteRecovered, takeRecovered } from './recovery-notice'

function result(id: string | null, recovered = true, durationMs = 511_000.4): RecoveryResult {
  return {
    dir: `/v/KEYREC/${id ?? 'x'}`,
    recovered,
    videoPath: null,
    wavPath: null,
    durationMs,
    truncated: false,
    recordingId: id,
  }
}

afterEach(() => {
  takeRecovered()
})

describe('the crash recovery notice', () => {
  it('keeps what was recovered into the library, and gives it once', () => {
    const noted = noteRecovered([result('a'), result(null), result('b', false)])
    expect(noted).toEqual({ recordings: [{ id: 'a', durationMs: 511_000, truncated: false }] })
    expect(takeRecovered().recordings.map((recording) => recording.id)).toEqual(['a'])
    expect(takeRecovered()).toEqual({ recordings: [] })
  })

  it('keeps at most 20, the newest', () => {
    noteRecovered(Array.from({ length: 25 }, (_, index) => result(`r${String(index)}`)))
    const taken = takeRecovered().recordings
    expect(taken).toHaveLength(20)
    expect(taken[0]?.id).toBe('r5')
  })
})
