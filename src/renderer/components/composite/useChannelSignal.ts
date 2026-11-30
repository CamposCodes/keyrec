import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue'
import { dbfsToLevel } from '../primitives/meterScale.ts'
import type { AudioReading } from './types.ts'

/**
 * What a channel of the source picker makes of the capture meter's readings (UI-12). The meter sends
 * `{ rms, peak }` in dBFS, up to 20 times a second (src/capture-renderer/audio/meter.ts); the bars
 * show them, and two more things are the UI's job (docs/plan/02-capture.md section 7, "From CAP-04"
 * in CHANGE-REQUESTS):
 *
 *  - a clip LED that lights when the peak goes above -1 dBFS (the signal is about to distort), and
 *    stays lit for CLIP_HOLD_MS so that a single loud sample can be seen;
 *  - a "no signal" hint after NO_SIGNAL_AFTER_MS of readings below -55 dBFS: a muted microphone, a
 *    wrong device, a cable that is not plugged in. A reading above the floor takes it away.
 *
 * Both only count while the channel is on and readings arrive. A channel that is off, or whose
 * readings stop (`null`), shows neither: there is nothing to judge.
 */

/** A peak above this is clipping. */
export const CLIP_THRESHOLD_DBFS = -1
/** How long the clip LED stays lit after the last clipping reading. */
export const CLIP_HOLD_MS = 1500
/** A peak below this is silence. */
export const NO_SIGNAL_DBFS = -55
/** How long silence lasts before the hint shows. */
export const NO_SIGNAL_AFTER_MS = 5000

export interface UseChannelSignalOptions {
  readonly reading: Readonly<Ref<AudioReading | null | undefined>>
  /** Whether the channel is on. */
  readonly active: Readonly<Ref<boolean>>
}

export interface ChannelSignal {
  /** The signal for the bars, 0 to 1. */
  readonly level: ComputedRef<number>
  /** The highest recent signal, 0 to 1 (the peak-hold tick). */
  readonly peak: ComputedRef<number>
  readonly clipping: Readonly<Ref<boolean>>
  readonly noSignal: Readonly<Ref<boolean>>
}

export function useChannelSignal(options: UseChannelSignalOptions): ChannelSignal {
  const level = computed(() => {
    const reading = options.reading.value
    return reading === null || reading === undefined ? 0 : dbfsToLevel(reading.rms)
  })
  const peak = computed(() => {
    const reading = options.reading.value
    return reading === null || reading === undefined ? 0 : dbfsToLevel(reading.peak)
  })

  const clipping = ref(false)
  const noSignal = ref(false)
  let clipTimer: ReturnType<typeof setTimeout> | undefined
  let quietTimer: ReturnType<typeof setTimeout> | undefined

  function stopClip(): void {
    if (clipTimer !== undefined) clearTimeout(clipTimer)
    clipTimer = undefined
  }

  function stopQuiet(): void {
    if (quietTimer !== undefined) clearTimeout(quietTimer)
    quietTimer = undefined
  }

  watch(
    [options.reading, options.active],
    ([reading, active]) => {
      if (!active || reading === null || reading === undefined) {
        // Nothing to judge: neither the LED nor the hint.
        stopClip()
        stopQuiet()
        clipping.value = false
        noSignal.value = false
        return
      }
      if (reading.peak > CLIP_THRESHOLD_DBFS) {
        clipping.value = true
        stopClip()
        clipTimer = setTimeout(() => {
          clipTimer = undefined
          clipping.value = false
        }, CLIP_HOLD_MS)
      }
      if (reading.peak < NO_SIGNAL_DBFS) {
        // The silence started with the first quiet reading: the timer is not restarted by the next.
        quietTimer ??= setTimeout(() => {
          noSignal.value = true
        }, NO_SIGNAL_AFTER_MS)
      } else {
        stopQuiet()
        noSignal.value = false
      }
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    stopClip()
    stopQuiet()
  })

  return { level, peak, clipping, noSignal }
}
