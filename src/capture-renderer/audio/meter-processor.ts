/**
 * The meter's AudioWorklet module. It measures RMS and peak, in dBFS, over 50 ms windows of the
 * audio that reaches its input, and posts one `LevelReading` per window to its AudioWorkletNode's
 * port, which is at most 20 per second. meter.ts loads this file and does the rest.
 *
 * This file runs in the AudioWorkletGlobalScope, an isolated scope without `window`, `document`
 * or any of the page's other globals, so it may import only code that needs none of them
 * (meter-core.ts). Nothing else should import it: it registers itself as soon as it is evaluated.
 */
import {
  LevelWindow,
  METER_PROCESSOR_NAME,
  METER_STOP_MESSAGE,
  windowFramesFor,
} from './meter-core'

// TypeScript's DOM lib describes AudioWorkletNode, the page side, but not the scope the processor
// lives in. These few globals are declared by hand. The declarations are module-scoped, so they
// leak into no other file, and they emit no code: at run time each name is the scope's own global.
declare const sampleRate: number

declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor & { process(inputs: Float32Array[][]): boolean },
): void

class MeterProcessor extends AudioWorkletProcessor {
  private readonly levels = new LevelWindow(windowFramesFor(sampleRate))
  private running = true

  constructor() {
    super()
    this.port.onmessage = (event: MessageEvent<unknown>) => {
      if (event.data === METER_STOP_MESSAGE) this.running = false
    }
  }

  /**
   * Called for every render quantum. An uncaught error here silences the node for good, so this
   * must not throw. `inputs[0]` is an empty array while nothing is connected to the node.
   */
  process(inputs: Float32Array[][]): boolean {
    // Returning false lets the browser release the node. Until told to stop, it returns true even
    // with nothing connected, so a source going quiet reads as silence instead of freezing.
    if (!this.running) return false
    const reading = this.levels.push(inputs[0] ?? [])
    if (reading !== undefined) this.port.postMessage(reading)
    return true
  }
}

registerProcessor(METER_PROCESSOR_NAME, MeterProcessor)
