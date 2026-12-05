import { computed, getCurrentInstance, onBeforeUnmount, shallowRef, type ComputedRef } from 'vue'
import type { Levels } from '../../shared/ipc/recorder'
import { dbfsToLevel } from '../components/primitives/meterScale'

// The capture meters for the LevelMeters of Idle and of the pill (DESIGN_SPEC 3.3): main passes on
// what the capture window measures as `recording.levels`, at most 20 times a second
// (src/main/modules/recording-levels.ts). A source that is not open has no key, and when the
// readings stop (the capture closed its streams) the bars fall after STALE_MS instead of freezing
// on the last level.

/** No reading for this long: the meters go back to zero. */
export const LEVELS_STALE_MS = 500

export interface ChannelLevel {
  /** The signal for the bars, 0 to 1. */
  readonly level: ComputedRef<number>
  /** The highest recent signal, 0 to 1 (the peak-hold tick). */
  readonly peak: ComputedRef<number>
}

export interface UseLevels {
  readonly mic: ChannelLevel
  readonly system: ChannelLevel
}

type LevelsBridge = Pick<Window['keyrec']['recording'], 'onLevels'>

export function useLevels(bridge: LevelsBridge = window.keyrec.recording): UseLevels {
  const latest = shallowRef<Levels>({})
  let stale: ReturnType<typeof setTimeout> | undefined
  const unsubscribe = bridge.onLevels((levels) => {
    latest.value = levels
    if (stale !== undefined) clearTimeout(stale)
    stale = setTimeout(() => {
      latest.value = {}
    }, LEVELS_STALE_MS)
  })
  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      unsubscribe()
      if (stale !== undefined) clearTimeout(stale)
    })
  }
  const channel = (key: keyof Levels): ChannelLevel => ({
    level: computed(() => {
      const reading = latest.value[key]
      return reading ? dbfsToLevel(reading.rms) : 0
    }),
    peak: computed(() => {
      const reading = latest.value[key]
      return reading ? dbfsToLevel(reading.peak) : 0
    }),
  })
  return { mic: channel('mic'), system: channel('system') }
}
