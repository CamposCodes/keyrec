import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  METER_MAX_RATE_HZ,
  METER_PROCESSOR_NAME,
  METER_STOP_MESSAGE,
  METER_WINDOW_MS,
  MIN_DBFS,
  parseLevelReading,
  type LevelReading,
} from './meter-core'

// meter-processor.ts only runs inside an AudioWorkletGlobalScope. These tests give it the three
// globals that scope provides (sampleRate, AudioWorkletProcessor, registerProcessor), load the real
// module so that it registers itself the way a browser would see it, and then play the part of the
// audio rendering thread: one process() call per 128-frame block.

const SAMPLE_RATE = 48_000
const BLOCK = 128
/** Seconds of tone, as long as the planned tests/fixtures/media/tone-1k-minus20dbfs-48k.wav. */
const TONE_SECONDS = 10
/** What the spec allows: "-20 dBFS sine reads -20 +-0.5 dB RMS". */
const AC_TOLERANCE_DB = 0.5

class FakePort {
  onmessage: ((event: { data: unknown }) => void) | null = null
  readonly posted: unknown[] = []
  postMessage(message: unknown): void {
    this.posted.push(message)
  }
}

interface Processor {
  readonly port: FakePort
  process(inputs: Float32Array[][]): boolean
}

type ProcessorClass = new () => Processor

interface Loaded {
  readonly registrations: readonly (readonly [string, ProcessorClass])[]
  /** A new processor, as the engine makes one for each AudioWorkletNode. */
  create(): Processor
}

async function loadProcessor(sampleRate = SAMPLE_RATE): Promise<Loaded> {
  vi.resetModules()
  const registrations: [string, ProcessorClass][] = []
  vi.stubGlobal('sampleRate', sampleRate)
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      readonly port = new FakePort()
    },
  )
  vi.stubGlobal('registerProcessor', (name: string, processorClass: ProcessorClass) => {
    registrations.push([name, processorClass])
  })
  await import('./meter-processor')
  return {
    registrations,
    create() {
      const [registration] = registrations
      if (registration === undefined) throw new Error('the module registered no processor')
      return new registration[1]()
    },
  }
}

/**
 * One block of a 1 kHz sine at this peak amplitude, rounded to 16 bits the way the WAV fixture
 * stores it. `block` is the block's position in the stream, so consecutive blocks join up.
 */
function toneBlock(amplitude: number, block: number, sampleRate = SAMPLE_RATE): Float32Array {
  const samples = new Float32Array(BLOCK)
  for (let i = 0; i < BLOCK; i++) {
    const frame = block * BLOCK + i
    const exact = amplitude * 32767 * Math.sin((2 * Math.PI * 1000 * frame) / sampleRate)
    samples[i] = Math.round(exact) / 32768
  }
  return samples
}

/** Plays `blocks` render quanta into the processor. */
function render(
  processor: Processor,
  blocks: number,
  inputs: (block: number) => Float32Array[][],
): void {
  for (let block = 0; block < blocks; block++) processor.process(inputs(block))
}

/** What the processor posted, checked to be well-formed readings. */
function readingsOf(processor: Processor): LevelReading[] {
  return processor.port.posted.map((message) => {
    const reading = parseLevelReading(message)
    if (reading === undefined) throw new Error(`not a level reading: ${JSON.stringify(message)}`)
    return reading
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('meter-processor module', () => {
  it('registers one processor, under the name meter.ts looks for', async () => {
    const { registrations } = await loadProcessor()
    expect(registrations).toHaveLength(1)
    expect(registrations[0]?.[0]).toBe(METER_PROCESSOR_NAME)
  })
})

describe('meter-processor with the -20 dBFS tone', () => {
  const blocks = (TONE_SECONDS * SAMPLE_RATE) / BLOCK

  it('reads -20 dBFS RMS, within the 0.5 dB the spec allows, in every window', async () => {
    const processor = (await loadProcessor()).create()
    render(processor, blocks, (block) => [[toneBlock(0.1, block)]])

    const readings = readingsOf(processor)
    // 3750 blocks, 19 to a window.
    expect(readings).toHaveLength(Math.floor(blocks / 19))
    for (const { rms } of readings) {
      expect(Math.abs(rms - -20)).toBeLessThanOrEqual(AC_TOLERANCE_DB)
      // Far tighter than the spec asks: only a change in the calibration could move this.
      expect(rms).toBeCloseTo(-20, 1)
    }
  })

  it('reads -20 dBFS peak, in every window', async () => {
    const processor = (await loadProcessor()).create()
    render(processor, blocks, (block) => [[toneBlock(0.1, block)]])
    for (const { peak } of readingsOf(processor)) expect(peak).toBeCloseTo(-20, 2)
  })

  it('posts at most 20 readings per second of audio', async () => {
    const processor = (await loadProcessor()).create()
    render(processor, blocks, (block) => [[toneBlock(0.1, block)]])
    expect(processor.port.posted.length / TONE_SECONDS).toBeLessThanOrEqual(METER_MAX_RATE_HZ)
  })

  it('reads the same with a stereo input of the tone, and with the tone on one side only', async () => {
    const both = (await loadProcessor()).create()
    render(both, 200, (block) => [[toneBlock(0.1, block), toneBlock(0.1, block)]])
    const left = (await loadProcessor()).create()
    render(left, 200, (block) => [[toneBlock(0.1, block), new Float32Array(BLOCK)]])
    for (const reading of [...readingsOf(both), ...readingsOf(left)]) {
      expect(reading.rms).toBeCloseTo(-20, 1)
    }
  })
})

describe('meter-processor cadence', () => {
  it.each([8_000, 16_000, 22_050, 44_100, 48_000, 96_000])(
    'never posts more often than every 50 ms of audio at %i Hz',
    async (sampleRate) => {
      const processor = (await loadProcessor(sampleRate)).create()
      const seconds = 5
      const postedAt: number[] = []
      for (let block = 0; block < (seconds * sampleRate) / BLOCK; block++) {
        const before = processor.port.posted.length
        processor.process([[toneBlock(0.1, block, sampleRate)]])
        if (processor.port.posted.length > before) postedAt.push(block)
      }

      expect(postedAt.length).toBeGreaterThan(0)
      expect(postedAt.length / seconds).toBeLessThanOrEqual(METER_MAX_RATE_HZ)
      const gapsMs = postedAt.slice(1).map((at, i) => {
        const previous = postedAt[i] ?? 0
        return (((at - previous) * BLOCK) / sampleRate) * 1000
      })
      expect(Math.min(...gapsMs)).toBeGreaterThanOrEqual(METER_WINDOW_MS)
    },
  )
})

describe('meter-processor process()', () => {
  it('keeps the node alive, whether or not anything is connected', async () => {
    const processor = (await loadProcessor()).create()
    expect(processor.process([[toneBlock(0.1, 0)]])).toBe(true)
    expect(processor.process([[]])).toBe(true)
    expect(processor.process([])).toBe(true)
  })

  it('reads an input with nothing connected as silence, so the meter falls instead of freezing', async () => {
    const processor = (await loadProcessor()).create()
    render(processor, 19, () => [[]])
    expect(readingsOf(processor)).toEqual([{ rms: MIN_DBFS, peak: MIN_DBFS }])
  })

  it('treats a missing input the same way, and does not throw', async () => {
    const processor = (await loadProcessor()).create()
    expect(() => {
      render(processor, 19, () => [])
    }).not.toThrow()
    expect(readingsOf(processor)).toEqual([{ rms: MIN_DBFS, peak: MIN_DBFS }])
  })

  it('posts only finite readings, whatever the samples', async () => {
    const processor = (await loadProcessor()).create()
    render(processor, 100, (block) => {
      const samples = toneBlock(0.1, block)
      if (block % 3 === 0) samples[5] = NaN
      if (block % 5 === 0) samples[9] = Infinity
      return [[samples]]
    })
    const readings = readingsOf(processor)
    expect(readings.length).toBeGreaterThan(0)
    for (const { rms, peak } of readings) {
      expect(Number.isFinite(rms)).toBe(true)
      expect(Number.isFinite(peak)).toBe(true)
    }
  })

  it('gives each processor its own window', async () => {
    const { create } = await loadProcessor()
    const loud = create()
    const quiet = create()
    for (let block = 0; block < 19; block++) {
      loud.process([[toneBlock(0.1, block)]])
      quiet.process([[new Float32Array(BLOCK)]])
    }
    expect(readingsOf(loud)[0]?.rms).toBeCloseTo(-20, 1)
    expect(readingsOf(quiet)).toEqual([{ rms: MIN_DBFS, peak: MIN_DBFS }])
  })
})

describe('meter-processor stop message', () => {
  it('ends the processor, so the browser can release its node', async () => {
    const processor = (await loadProcessor()).create()
    render(processor, 18, (block) => [[toneBlock(0.1, block)]])

    processor.port.onmessage?.({ data: METER_STOP_MESSAGE })

    // The 19th block would have completed a window.
    expect(processor.process([[toneBlock(0.1, 18)]])).toBe(false)
    expect(processor.port.posted).toEqual([])
  })

  it('ignores any other message', async () => {
    const processor = (await loadProcessor()).create()
    processor.port.onmessage?.({ data: 'hello' })
    processor.port.onmessage?.({ data: { type: METER_STOP_MESSAGE } })
    processor.port.onmessage?.({ data: undefined })
    expect(processor.process([[toneBlock(0.1, 0)]])).toBe(true)
  })
})
