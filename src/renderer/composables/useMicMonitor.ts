import { computed, onScopeDispose, readonly, shallowRef, watch, type Ref } from 'vue'
import type { AudioReading } from '../components/composite/types'
import { openMicMeter, type MicMeter, type OpenMicMeter } from './micMeter'
import { LEVELS_STALE_MS } from './useLevels'

// The live MIC meter of Sources (DESIGN_SPEC 4.2, 2026-12-14, point 6): while Sources is shown and
// the microphone is on, the pop-up measures the chosen microphone (./micMeter.ts), with no button.
// The meter runs only while all of these hold, and stops as soon as one does not:
//   - the owner says so (`active`): the view is Sources, its MIC pin is on, the settings are known.
//     Leaving Sources (Back, DONE, Esc, Settings, REGION, a countdown that starts) also unmounts the
//     view, which stops it;
//   - the page is visible: a hidden pop-up measures nothing.
// A change of device opens the new one. Readings that stop (an unplugged device) bring the meter back
// to zero after LEVELS_STALE_MS, as the capture meters do (./useLevels.ts).
//
// The real capture opens its own microphone in the hidden capture window, when a start is prepared;
// the machine leaves Sources for the countdown once it is (`prepared`), which stops this test at
// least the 3 s of the countdown before the recorders start.

export interface UseMicMonitorOptions {
  /** Whether the microphone is to be measured now. */
  readonly active: Readonly<Ref<boolean>>
  /** The device the settings choose; null for the default one, as the capture does. */
  readonly deviceId: Readonly<Ref<string | null>>
  /** Opens the meter. Default: the microphone of this page (./micMeter.ts). */
  readonly open?: OpenMicMeter
}

function pageVisible(): boolean {
  return document.visibilityState !== 'hidden'
}

/** What the microphone reads, in dBFS, or null while nothing is measured. */
export function useMicMonitor(options: UseMicMonitorOptions): Readonly<Ref<AudioReading | null>> {
  const open = options.open ?? openMicMeter
  const reading = shallowRef<AudioReading | null>(null)
  const visible = shallowRef(pageVisible())
  const onVisibilityChange = (): void => {
    visible.value = pageVisible()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)

  let meter: MicMeter | undefined
  // Every start and stop takes a new number, so a meter that opens after it was given up is closed
  // at once, and its readings are dropped.
  let generation = 0
  let stale: ReturnType<typeof setTimeout> | undefined

  function clearStale(): void {
    if (stale !== undefined) clearTimeout(stale)
    stale = undefined
  }

  function stop(): void {
    generation += 1
    clearStale()
    meter?.stop()
    meter = undefined
    reading.value = null
  }

  function start(deviceId: string | null): void {
    stop()
    const mine = generation
    open(deviceId, (next) => {
      if (mine !== generation) return
      reading.value = next
      clearStale()
      stale = setTimeout(() => {
        reading.value = null
      }, LEVELS_STALE_MS)
    })
      .then((opened) => {
        if (mine === generation) meter = opened
        else opened.stop()
      })
      // Refused, missing or busy: the meter stays at zero, as it does without a test. The capture
      // reports its own failures when it opens the microphone.
      .catch(() => undefined)
  }

  const wanted = computed(() => options.active.value && visible.value)
  watch(
    [wanted, options.deviceId],
    ([on, deviceId]) => {
      if (on) start(deviceId)
      else stop()
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    stop()
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })

  return readonly(reading)
}
