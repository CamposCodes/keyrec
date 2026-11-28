import { describe, expect, it } from 'vitest'

import {
  LevelWindow,
  MAX_DBFS,
  METER_MAX_RATE_HZ,
  METER_WINDOW_MS,
  MIN_DBFS,
  amplitudeToDbfs,
  clampDbfs,
  meanSquareToRmsDbfs,
  parseLevelReading,
  windowFramesFor,
} from './meter-core'

const SAMPLE_RATE = 48_000
const BLOCK = 128
/** 50 ms at 48 kHz. */
const WINDOW = 2400
/** The block that completes a window of 2400 frames: 19 * 128 = 2432 is the first sum past 2400. */
const BLOCKS_PER_WINDOW = 19

/** One block of a 1 kHz sine at this peak amplitude. `block` is its position in the stream. */
function sineBlock(amplitude: number, block: number, frames = BLOCK): Float32Array {
  const samples = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    const frame = block * frames + i
    samples[i] = amplitude * Math.sin((2 * Math.PI * 1000 * frame) / SAMPLE_RATE)
  }
  return samples
}

function constantBlock(value: number, frames = BLOCK): Float32Array {
  return new Float32Array(frames).fill(value)
}

/** Pushes blocks until the window completes. Fails the test if it does not. */
function pushUntilReading(
  levels: LevelWindow,
  next: (block: number) => readonly Float32Array[],
  maxBlocks = 1000,
): { rms: number; peak: number; blocks: number } {
  for (let block = 0; block < maxBlocks; block++) {
    const reading = levels.push(next(block))
    if (reading !== undefined) return { ...reading, blocks: block + 1 }
  }
  throw new Error(`no reading after ${String(maxBlocks)} blocks`)
}

describe('dBFS conversions', () => {
  it('keeps levels inside [MIN_DBFS, MAX_DBFS] and never returns a non-finite number', () => {
    expect(clampDbfs(-20)).toBe(-20)
    expect(clampDbfs(-250)).toBe(MIN_DBFS)
    expect(clampDbfs(250)).toBe(MAX_DBFS)
    expect(clampDbfs(-Infinity)).toBe(MIN_DBFS)
    expect(clampDbfs(Infinity)).toBe(MAX_DBFS)
    expect(clampDbfs(NaN)).toBe(MIN_DBFS)
  })

  it('reads amplitude relative to full scale', () => {
    expect(amplitudeToDbfs(1)).toBeCloseTo(0, 10)
    expect(amplitudeToDbfs(0.5)).toBeCloseTo(-6.0206, 4)
    expect(amplitudeToDbfs(0.1)).toBeCloseTo(-20, 10)
    expect(amplitudeToDbfs(0)).toBe(MIN_DBFS)
    expect(amplitudeToDbfs(-0.1)).toBe(MIN_DBFS)
    expect(amplitudeToDbfs(NaN)).toBe(MIN_DBFS)
    expect(amplitudeToDbfs(Infinity)).toBe(MAX_DBFS)
  })

  it('calibrates RMS so that a full-scale sine reads 0 dBFS (AES17)', () => {
    // A sine of peak A has a mean square of A^2 / 2.
    expect(meanSquareToRmsDbfs(0.5)).toBeCloseTo(0, 10)
    expect(meanSquareToRmsDbfs(0.1 ** 2 / 2)).toBeCloseTo(-20, 10)
    // A full-scale square wave has twice the power of a full-scale sine.
    expect(meanSquareToRmsDbfs(1)).toBeCloseTo(3.0103, 4)
    expect(meanSquareToRmsDbfs(0)).toBe(MIN_DBFS)
    expect(meanSquareToRmsDbfs(NaN)).toBe(MIN_DBFS)
  })

  it('says a 50 ms window is 20 readings a second', () => {
    expect(1000 / METER_WINDOW_MS).toBe(METER_MAX_RATE_HZ)
  })
})

describe('windowFramesFor', () => {
  it('turns 50 ms into frames', () => {
    expect(windowFramesFor(48_000)).toBe(WINDOW)
    expect(windowFramesFor(44_100)).toBe(2205)
    expect(windowFramesFor(96_000)).toBe(4800)
    expect(windowFramesFor(8_000)).toBe(400)
  })

  it('rounds up, so a window is never shorter than 50 ms', () => {
    expect(windowFramesFor(22_050)).toBe(1103)
    for (const rate of [8_000, 11_025, 16_000, 22_050, 32_000, 44_100, 48_000, 88_200, 96_000]) {
      expect((windowFramesFor(rate) / rate) * 1000).toBeGreaterThanOrEqual(METER_WINDOW_MS)
    }
  })
})

describe('LevelWindow', () => {
  it('rejects a window that is not a positive whole number of frames', () => {
    for (const bad of [0, -1, 1.5, NaN, Infinity]) {
      expect(() => new LevelWindow(bad)).toThrow(RangeError)
    }
  })

  it('reports once per window, on the block that fills it, then starts over', () => {
    const levels = new LevelWindow(WINDOW)
    const silence = [constantBlock(0)]
    for (let round = 0; round < 3; round++) {
      for (let block = 1; block < BLOCKS_PER_WINDOW; block++) {
        expect(levels.push(silence)).toBeUndefined()
      }
      expect(levels.push(silence)).toBeDefined()
    }
  })

  it('reads a -20 dBFS sine as -20 dBFS RMS and -20 dBFS peak', () => {
    const levels = new LevelWindow(WINDOW)
    const reading = pushUntilReading(levels, (block) => [sineBlock(0.1, block)])
    expect(reading.rms).toBeCloseTo(-20, 1)
    expect(reading.peak).toBeCloseTo(-20, 2)
  })

  it('reads a full-scale sine as 0 dBFS in RMS and in peak', () => {
    const levels = new LevelWindow(WINDOW)
    const reading = pushUntilReading(levels, (block) => [sineBlock(1, block)])
    expect(reading.rms).toBeCloseTo(0, 1)
    expect(reading.peak).toBeCloseTo(0, 2)
  })

  it('reads a constant by its power: 0.5 is -3.01 dBFS RMS and -6.02 dBFS peak', () => {
    const levels = new LevelWindow(WINDOW)
    const reading = pushUntilReading(levels, () => [constantBlock(0.5)])
    expect(reading.rms).toBeCloseTo(10 * Math.log10(2 * 0.25), 6)
    expect(reading.peak).toBeCloseTo(-6.0206, 4)
  })

  it('reads the peak of a negative swing too', () => {
    const levels = new LevelWindow(WINDOW)
    const reading = pushUntilReading(levels, () => [constantBlock(-0.25)])
    expect(reading.peak).toBeCloseTo(amplitudeToDbfs(0.25), 6)
  })

  it('reads digital silence as MIN_DBFS, not -Infinity', () => {
    const levels = new LevelWindow(WINDOW)
    expect(pushUntilReading(levels, () => [constantBlock(0)])).toMatchObject({
      rms: MIN_DBFS,
      peak: MIN_DBFS,
    })
  })

  it('finds the peak wherever in the window it falls', () => {
    const levels = new LevelWindow(WINDOW)
    const reading = pushUntilReading(levels, (block) => {
      const samples = constantBlock(0.01)
      if (block === 7) samples[100] = 0.8
      return [samples]
    })
    expect(reading.peak).toBeCloseTo(amplitudeToDbfs(0.8), 5)
  })

  it('does not carry anything from one window into the next', () => {
    const levels = new LevelWindow(WINDOW)
    const loud = pushUntilReading(levels, () => [constantBlock(0.9)])
    const quiet = pushUntilReading(levels, () => [constantBlock(0.001)])
    expect(loud.peak).toBeGreaterThan(-1)
    expect(quiet.peak).toBeCloseTo(amplitudeToDbfs(0.001), 5)
    expect(quiet.rms).toBeCloseTo(10 * Math.log10(2 * 0.001 ** 2), 4)
  })

  it('counts frames by the block size it is given, not by 128', () => {
    const levels = new LevelWindow(WINDOW)
    // 480-frame blocks (10 ms at 48 kHz): the fifth block is the first to pass 2400.
    const reading = pushUntilReading(levels, () => [constantBlock(0.5, 480)])
    expect(reading.blocks).toBe(5)
  })

  describe('with several channels', () => {
    it('reads the loudest channel, so a source panned hard to one side is not 3 dB low', () => {
      const levels = new LevelWindow(WINDOW)
      const reading = pushUntilReading(levels, (block) => [sineBlock(0.1, block), constantBlock(0)])
      expect(reading.rms).toBeCloseTo(-20, 1)
    })

    it('reads two identical channels the same as one', () => {
      const mono = pushUntilReading(new LevelWindow(WINDOW), (block) => [sineBlock(0.1, block)])
      const stereo = pushUntilReading(new LevelWindow(WINDOW), (block) => [
        sineBlock(0.1, block),
        sineBlock(0.1, block),
      ])
      expect(stereo.rms).toBeCloseTo(mono.rms, 10)
      expect(stereo.peak).toBeCloseTo(mono.peak, 10)
    })

    it('takes the peak from whichever channel has it', () => {
      const levels = new LevelWindow(WINDOW)
      const reading = pushUntilReading(levels, () => [constantBlock(0.1), constantBlock(-0.7)])
      expect(reading.peak).toBeCloseTo(amplitudeToDbfs(0.7), 6)
    })

    it('copes with the channel count changing mid-window', () => {
      const levels = new LevelWindow(WINDOW)
      const reading = pushUntilReading(levels, (block) =>
        block < 5 ? [constantBlock(0.2)] : [constantBlock(0.2), constantBlock(0.2)],
      )
      expect(Number.isFinite(reading.rms)).toBe(true)
      expect(reading.peak).toBeCloseTo(amplitudeToDbfs(0.2), 6)
    })
  })

  describe('with nothing connected (an input with no channels)', () => {
    it('counts as silence and still completes windows, so the level falls instead of freezing', () => {
      const levels = new LevelWindow(WINDOW)
      const reading = pushUntilReading(levels, () => [])
      expect(reading).toMatchObject({ rms: MIN_DBFS, peak: MIN_DBFS, blocks: BLOCKS_PER_WINDOW })
    })

    it('dilutes a window that is part signal, part nothing, by the time each took', () => {
      // 128 frames of 0.2, then 128 frames of nothing: half the energy of 0.2 throughout.
      const levels = new LevelWindow(256)
      expect(levels.push([constantBlock(0.2)])).toBeUndefined()
      const reading = levels.push([])
      expect(reading?.rms).toBeCloseTo(10 * Math.log10(2 * (0.04 / 2)), 6)
      expect(reading?.peak).toBeCloseTo(amplitudeToDbfs(0.2), 6)
    })
  })

  describe('with invalid samples', () => {
    it('still reports a finite level when the only channel carries NaN', () => {
      const levels = new LevelWindow(WINDOW)
      const reading = pushUntilReading(levels, () => {
        const samples = constantBlock(0.1)
        samples[3] = NaN
        return [samples]
      })
      expect(reading.rms).toBe(MIN_DBFS)
      expect(reading.peak).toBeCloseTo(amplitudeToDbfs(0.1), 5)
    })

    it('reads the clean channel when the other one carries NaN', () => {
      const levels = new LevelWindow(WINDOW)
      const reading = pushUntilReading(levels, () => {
        const broken = constantBlock(0.1)
        broken[0] = NaN
        return [broken, constantBlock(0.5)]
      })
      expect(reading.rms).toBeCloseTo(10 * Math.log10(2 * 0.25), 6)
    })

    it('clamps an infinite sample to MAX_DBFS', () => {
      const levels = new LevelWindow(WINDOW)
      const reading = pushUntilReading(levels, () => {
        const samples = constantBlock(0)
        samples[0] = Infinity
        return [samples]
      })
      expect(reading).toMatchObject({ rms: MAX_DBFS, peak: MAX_DBFS })
    })

    it('reports a boosted signal above 0 dBFS, which is what a clip warning needs', () => {
      const levels = new LevelWindow(WINDOW)
      const reading = pushUntilReading(levels, () => [constantBlock(2)])
      expect(reading.peak).toBeCloseTo(6.0206, 4)
    })
  })
})

describe('parseLevelReading', () => {
  it('accepts what the processor posts', () => {
    expect(parseLevelReading({ rms: -20, peak: -12.5 })).toEqual({ rms: -20, peak: -12.5 })
  })

  it('clamps values outside the promised range', () => {
    expect(parseLevelReading({ rms: -1e9, peak: 1e9 })).toEqual({ rms: MIN_DBFS, peak: MAX_DBFS })
    expect(parseLevelReading({ rms: -Infinity, peak: Infinity })).toEqual({
      rms: MIN_DBFS,
      peak: MAX_DBFS,
    })
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a number', 42],
    ['a string', 'stop'],
    ['an empty object', {}],
    ['a missing peak', { rms: -20 }],
    ['a missing rms', { peak: -20 }],
    ['strings for numbers', { rms: '-20', peak: '-20' }],
    ['a NaN rms', { rms: NaN, peak: -20 }],
    ['a NaN peak', { rms: -20, peak: NaN }],
  ])('ignores %s', (_label, data) => {
    expect(parseLevelReading(data)).toBeUndefined()
  })
})
