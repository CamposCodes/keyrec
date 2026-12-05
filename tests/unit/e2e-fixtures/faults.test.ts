import { describe, expect, it } from 'vitest'
import { fault } from '../../e2e/fixtures/faults'
import { parseFault } from '../../../src/main/testing/seams/faults'

// TEST-03: the strings that the `fault` builders give are the grammar of the faults seam of TEST-02
// (src/main/testing/seams/faults.ts), so that a scenario cannot spell a fault in a way that the app
// refuses at start-up.

describe('fault', () => {
  it('builds strings that the faults seam parses', () => {
    expect(parseFault(fault.enospcAtChunk(5))).toEqual({ kind: 'enospc', chunk: 5 })
    expect(parseFault(fault.lowDisk('50MB'))).toEqual({ kind: 'statfs', freeBytes: 50 * 1024 ** 2 })
    expect(parseFault(fault.lowDisk(4096))).toEqual({ kind: 'statfs', freeBytes: 4096 })
    expect(parseFault(fault.trackEnded(2_000))).toEqual({ kind: 'trackEnded', afterMs: 2_000 })
    expect(parseFault(fault.micEnded(1_500))).toEqual({ kind: 'micEnded', afterMs: 1_500 })
    expect(parseFault(fault.stopTimeout)).toEqual({ kind: 'stopTimeout' })
  })

  it.each(['remux', 'recover', 'wav16k', 'exportMp4', 'all'] as const)(
    'names the ffmpeg job %s',
    (job) => {
      expect(parseFault(fault.ffmpegFails(job))).toEqual({ kind: 'ffmpegFail', job })
    },
  )
})
