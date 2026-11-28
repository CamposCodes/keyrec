/**
 * What the two halves of the audio meter share: the AudioWorkletProcessor on the audio rendering
 * thread (meter-processor.ts) and the window code that listens to it (meter.ts). Nothing in here
 * may use a global that exists in only one of those two scopes.
 *
 * Conventions:
 *  - Levels are dBFS and always finite. Silence is MIN_DBFS, not -Infinity, so a reading survives
 *    JSON, structured clone and zod's `z.number()` (which rejects infinities).
 *  - RMS is sine-calibrated (AES17): a full-scale sine reads 0 dBFS RMS, the same as its peak. So a
 *    sine at -20 dBFS (peak 0.1) reads -20 dBFS RMS and -20 dBFS peak. A plain `20 * log10(rms)`
 *    would read it 3.01 dB lower, at -23 dBFS.
 *  - A multichannel input reads as its loudest channel, so a source panned hard to one side is not
 *    reported 3 dB low.
 *  - Peak is the largest sample (sample peak), not an inter-sample "true peak".
 */

/** A level in dBFS: between MIN_DBFS (silence) and MAX_DBFS. */
export type Dbfs = number

/** What silence reads as. */
export const MIN_DBFS: Dbfs = -100

/** Ceiling. Only a signal boosted absurdly far past full scale gets near it. */
export const MAX_DBFS: Dbfs = 100

/** Name the processor registers under: `new AudioWorkletNode(context, METER_PROCESSOR_NAME)`. */
export const METER_PROCESSOR_NAME = 'keyrec-meter'

/** Length of one metering window. The processor measures, and posts, once per window. */
export const METER_WINDOW_MS = 50

/**
 * The most readings per second that leave the meter. The processor posts at most this often, and
 * so does LevelEmitter.
 */
export const METER_MAX_RATE_HZ = 20

/** Message from the window to the processor that makes it stop, so its node can be released. */
export const METER_STOP_MESSAGE = 'stop'

/** What the processor posts once per window, and what LevelEmitter hands to its callback. */
export interface LevelReading {
  /** RMS level of the window, sine-calibrated (see the conventions above). */
  readonly rms: Dbfs
  /** Largest sample of the window. Above 0 only when the signal runs past full scale. */
  readonly peak: Dbfs
}

/**
 * Frames in one render quantum. Browsers use 128 today, but a processor must not rely on it: the
 * real block size is the length of the input's channels. This is only the fallback for a block
 * with no channels (nothing connected), which still has to advance the window.
 */
const RENDER_QUANTUM_FRAMES = 128

/** Pins a dB value into [MIN_DBFS, MAX_DBFS]. NaN is no level at all and reads as silence. */
export function clampDbfs(db: number): Dbfs {
  // Math.max and Math.min pass NaN through, so it needs its own branch. -Infinity (log10 of 0)
  // lands on the floor and +Infinity on the ceiling.
  if (Number.isNaN(db)) return MIN_DBFS
  return Math.min(MAX_DBFS, Math.max(MIN_DBFS, db))
}

/** dBFS of a linear amplitude, where 1 is full scale. */
export function amplitudeToDbfs(amplitude: number): Dbfs {
  return clampDbfs(20 * Math.log10(amplitude))
}

/** Sine-calibrated RMS, in dBFS, of a signal with this mean square. */
export function meanSquareToRmsDbfs(meanSquare: number): Dbfs {
  // A full-scale sine has a mean square of 1/2, and that has to read 0 dBFS.
  return clampDbfs(10 * Math.log10(2 * meanSquare))
}

/**
 * How many frames make a window of METER_WINDOW_MS at this sample rate. Rounded up, so a window is
 * never shorter than METER_WINDOW_MS and the posting rate can never exceed METER_MAX_RATE_HZ.
 */
export function windowFramesFor(sampleRate: number): number {
  return Math.max(1, Math.ceil((sampleRate * METER_WINDOW_MS) / 1000))
}

/**
 * Measures consecutive render quanta in windows. Feed it every block with `push`; when the window
 * has collected `windowFrames` frames or more it returns the window's reading and starts the next
 * one. Windows are whole blocks, so one runs slightly over (50.67 ms instead of 50 ms for 128-frame
 * blocks at 48 kHz) and the cadence stays at or under 1000 / METER_WINDOW_MS readings per second.
 *
 * It runs on the audio rendering thread, so `push` allocates nothing except the reading it
 * returns at the end of a window.
 */
export class LevelWindow {
  private readonly windowFrames: number
  /** Sum of squares so far in this window, one entry per channel seen. */
  private readonly sumSquares: number[] = []
  private peak = 0
  private frames = 0

  constructor(windowFrames: number) {
    if (!Number.isInteger(windowFrames) || windowFrames < 1) {
      throw new RangeError(`windowFrames must be a positive integer, got ${String(windowFrames)}`)
    }
    this.windowFrames = windowFrames
  }

  /**
   * Adds one block: an array of channels, as the first input of `AudioWorkletProcessor.process`.
   * An empty array means nothing is connected. It counts as silence, so the level falls to
   * MIN_DBFS instead of freezing on the last reading.
   */
  push(channels: readonly Float32Array[]): LevelReading | undefined {
    let index = 0
    for (const samples of channels) {
      let sum = 0
      let peak = this.peak
      for (const sample of samples) {
        sum += sample * sample
        const magnitude = sample < 0 ? -sample : sample
        if (magnitude > peak) peak = magnitude
      }
      this.sumSquares[index] = (this.sumSquares[index] ?? 0) + sum
      this.peak = peak
      index += 1
    }
    this.frames += channels[0]?.length ?? RENDER_QUANTUM_FRAMES
    return this.frames < this.windowFrames ? undefined : this.finish()
  }

  private finish(): LevelReading {
    // `>` is false for NaN, so a channel that carried NaN is skipped instead of poisoning the
    // window. If it was the only channel the window reads as silence.
    let loudest = 0
    for (const sum of this.sumSquares) {
      if (sum > loudest) loudest = sum
    }
    const reading: LevelReading = {
      rms: meanSquareToRmsDbfs(loudest / this.frames),
      peak: amplitudeToDbfs(this.peak),
    }
    this.sumSquares.fill(0)
    this.peak = 0
    this.frames = 0
    return reading
  }
}

/**
 * Reads a message the processor posted. Returns undefined for anything that is not a reading,
 * because a port carries `unknown`. The levels are clamped, so what comes out always honours the
 * range promised by LevelReading.
 */
export function parseLevelReading(data: unknown): LevelReading | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  if (!('rms' in data) || !('peak' in data)) return undefined
  const { rms, peak } = data
  if (typeof rms !== 'number' || typeof peak !== 'number') return undefined
  if (Number.isNaN(rms) || Number.isNaN(peak)) return undefined
  return { rms: clampDbfs(rms), peak: clampDbfs(peak) }
}
