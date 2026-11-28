/**
 * The window side of the audio meter. `attachMeters` taps audio nodes with the meter worklet and
 * hands `{ rms, peak }` readings, in dBFS, to a callback at most 20 times a second, for all taps
 * together. The capture renderer relays them to main (02-capture.md, section 2).
 *
 *   const meters = await attachMeters(
 *     context,
 *     { mic: micGain, system: systemGain },
 *     ({ mic, system }) => send({ micRms: mic.rms, micPeak: mic.peak, sysRms: system.rms, ... }),
 *   )
 *   ...
 *   meters.dispose() // before closing the context
 *
 * What the caller provides, and what was checked (Electron 45.5.0, Chromium 156, in a window
 * created with `show: false`):
 *  - A running AudioContext. A suspended one renders no audio, meters included, so await
 *    `context.resume()` when `context.state` is not 'running'. Electron's default autoplay policy
 *    starts a context as running without a user gesture.
 *  - A Content-Security-Policy that lets the page load the worklet, which is a separate script
 *    (`./meter-processor?worker&url`). `script-src 'self'` is enough, on an `app://` page.
 *  - Nothing connected to the context's destination. The meter nodes have no output and are still
 *    processed, and a tap that goes idle reads as silence.
 *
 * The throttle runs on one `setTimeout`. A throttled timer can only make readings arrive less
 * often, never more often, so the 20 a second cap holds either way. In practice about 17 a second
 * arrive: a reading that lands inside the 50 ms cooldown waits for the timer.
 */
import {
  METER_MAX_RATE_HZ,
  METER_PROCESSOR_NAME,
  METER_STOP_MESSAGE,
  MIN_DBFS,
  clampDbfs,
  parseLevelReading,
  type Dbfs,
  type LevelReading,
} from './meter-core'
import meterProcessorUrl from './meter-processor?worker&url'

export {
  MAX_DBFS,
  METER_MAX_RATE_HZ,
  METER_WINDOW_MS,
  MIN_DBFS,
  type Dbfs,
  type LevelReading,
} from './meter-core'

/** Shortest time between two emissions. */
const EMIT_INTERVAL_MS = 1000 / METER_MAX_RATE_HZ

const SILENCE: LevelReading = { rms: MIN_DBFS, peak: MIN_DBFS }

/** The readings of one source since the last emission, folded into one. */
interface Collected {
  readonly rms: Dbfs
  readonly peak: Dbfs
  readonly windows: number
}

function toPower(db: Dbfs): number {
  return 10 ** (db / 10)
}

function fold(collected: Collected, reading: LevelReading): Collected {
  const windows = collected.windows + 1
  // RMS of the combined windows is the mean of their powers. Averaging the dB values instead
  // would let quiet windows pull a short burst down. Peak keeps the highest, so a clip survives.
  const power = (toPower(collected.rms) * collected.windows + toPower(reading.rms)) / windows
  return {
    rms: clampDbfs(10 * Math.log10(power)),
    peak: Math.max(collected.peak, reading.peak),
    windows,
  }
}

/**
 * Throttles the readings of one or more sources into one callback that fires at most
 * METER_MAX_RATE_HZ times a second, however fast, or in whatever bursts, the readings arrive.
 *
 * A reading that finds the emitter idle goes out at once. Readings that arrive during the 50 ms
 * after an emission are folded together (RMS as mean power, peak as maximum) and go out when it
 * ends, so nothing is dropped. A source with no new reading keeps the level it last had. Every key
 * is always present in what the callback receives, so a quiet source shows up as a low level and
 * never as a missing key.
 */
export class LevelEmitter<K extends string> {
  private readonly onLevels: (levels: Readonly<Record<K, LevelReading>>) => void
  private readonly latest = new Map<K, LevelReading>()
  private readonly collected = new Map<K, Collected>()
  private cooldown: ReturnType<typeof setTimeout> | undefined
  private disposed = false

  /** Every key starts at silence, so the first emission already has all of them. */
  constructor(keys: readonly K[], onLevels: (levels: Readonly<Record<K, LevelReading>>) => void) {
    this.onLevels = onLevels
    for (const key of keys) this.latest.set(key, SILENCE)
  }

  push(key: K, reading: LevelReading): void {
    if (this.disposed) return
    const collected = this.collected.get(key)
    this.collected.set(
      key,
      collected === undefined ? { ...reading, windows: 1 } : fold(collected, reading),
    )
    if (this.cooldown === undefined) this.emit()
  }

  /** Cancels the pending emission and ignores later readings. */
  dispose(): void {
    this.disposed = true
    clearTimeout(this.cooldown)
    this.cooldown = undefined
    this.collected.clear()
  }

  private emit(): void {
    for (const [key, collected] of this.collected) {
      this.latest.set(key, { rms: collected.rms, peak: collected.peak })
    }
    this.collected.clear()
    // The cooldown is what bounds the rate. It is armed before the callback runs, so a callback
    // that throws cannot leave the emitter free to fire again at once.
    this.cooldown = setTimeout(() => {
      this.cooldown = undefined
      if (this.collected.size > 0) this.emit()
    }, EMIT_INTERVAL_MS)
    // Object.fromEntries types its result as a plain string index, but the keys are all K.
    this.onLevels(Object.fromEntries(this.latest) as Record<K, LevelReading>)
  }
}

export interface AttachMetersOptions {
  /** Where the processor module is loaded from. The default is the bundled meter-processor. */
  readonly moduleUrl?: string
  /**
   * A meter's processor failed. Its node then outputs silence for good, which would otherwise look
   * like a source that went quiet.
   */
  readonly onError?: (error: Error) => void
}

export interface MeterHandle {
  /** Stops the meters and releases their nodes. Safe to call more than once. */
  dispose(): void
}

interface Attached {
  readonly source: AudioNode
  readonly node: AudioWorkletNode
}

function detach({ source, node }: Attached): void {
  node.port.onmessage = null
  node.onprocessorerror = null
  // Without this the processor keeps running, and keeps its node alive, until the context closes.
  node.port.postMessage(METER_STOP_MESSAGE)
  try {
    source.disconnect(node)
  } catch (error) {
    // The caller may have torn the graph down already. Anything else is a real failure.
    if (!(error instanceof DOMException && error.name === 'InvalidAccessError')) throw error
  }
}

/**
 * Taps each source with a meter and reports their levels through `onLevels`, at most
 * METER_MAX_RATE_HZ times a second in total. The sources keep working as they did: the meter node
 * only listens, it has no output.
 *
 * Rejects if the worklet module cannot be loaded or a node cannot be created. Nothing stays
 * attached then, and since metering is not needed to record, the caller can carry on without it.
 */
export async function attachMeters<K extends string>(
  context: BaseAudioContext,
  sources: Readonly<Record<K, AudioNode>>,
  onLevels: (levels: Readonly<Record<K, LevelReading>>) => void,
  options: AttachMetersOptions = {},
): Promise<MeterHandle> {
  await context.audioWorklet.addModule(options.moduleUrl ?? meterProcessorUrl)

  // Object.keys types its result as string[], but `sources` has no keys other than K.
  const keys = Object.keys(sources) as K[]
  const emitter = new LevelEmitter(keys, onLevels)
  const attached: Attached[] = []

  const dispose = (): void => {
    emitter.dispose()
    for (const item of attached.splice(0)) detach(item)
  }

  try {
    for (const key of keys) {
      const source = sources[key]
      const node = new AudioWorkletNode(context, METER_PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 0,
      })
      // Recorded before it is wired, so a failure below still lets dispose() release it.
      attached.push({ source, node })
      node.port.onmessage = (event: MessageEvent<unknown>) => {
        const reading = parseLevelReading(event.data)
        if (reading !== undefined) emitter.push(key, reading)
      }
      node.onprocessorerror = (event) => {
        options.onError?.(
          new Error(`meter "${key}" failed: ${event.message}`, { cause: event.error }),
        )
      }
      source.connect(node)
    }
  } catch (error) {
    dispose()
    throw error
  }

  return { dispose }
}
