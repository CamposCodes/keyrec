<!--
  The audio level meter (DESIGN_SPEC 3.3): 12 vertical bars, 3px wide with a 2px gap, 16px high
  ("sm", the rows and the pill) or 24px ("lg"). Lit bars take the colour of their zone, green up to
  bar 8, amber to bar 11, red for bar 12. The pill merges both meters into one with 8 bars (`bars`).

  `level` is the signal from 0 to 1. dbfsToLevel() in meterScale.ts turns a dBFS reading of the
  capture meter into one. Attack is instant and release fades over 300ms (CSS). A peak-hold tick
  stays on the highest bar for 800ms and then falls; it follows `level`, or `peak` when the
  capture meter sends one.

  Rendering is cheap on purpose, so that a stream of readings at 30 per second costs next to
  nothing: the template reads only the number of lit bars and the held peak, so a reading that lights
  the same bars does not render at all, and one that does touches the class of the bars that changed.
  Bars are never animated by script. At most one timer runs, and only while a tick is held or falling.

  `muted` empties the bars. (The slashed icon of 3.3 belongs to the row that holds the meter.)
  `off` is a channel that the person switched off (3.3, 2026-12-14, point 8): the bars are empty and
  a grey diagonal stroke (`text.tertiary`) crosses them; its value reads "Off".
  `cut` is an input that is not there (unavailable, 3.3): the bars are empty and a diagonal stroke in
  `text.secondary` crosses them; it wins over `off`. The holder names it "Unavailable" through
  `label`, and puts the word in place of the device, so that the two strokes are never confused;
  Idle (4.1) and Sources (4.2) draw both the same way. The merged pill meter takes neither.
  `role="meter"`: the accessible value follows the lit bars, not each reading, so a screen reader is
  not flooded. The name comes from `label`, by default "Audio level".
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useT } from '../../i18n/index.ts'
import { PEAK_FALL_MS, PEAK_HOLD_MS, barZone, levelToBars } from './meterScale.ts'

const props = withDefaults(
  defineProps<{
    /** The signal, 0 (silence) to 1 (full scale). */
    level?: number
    /** The highest recent signal, 0 to 1, when it is known. Default: follow `level`. */
    peak?: number
    bars?: 8 | 12
    size?: 'sm' | 'lg'
    muted?: boolean
    /** The channel is switched off: empty bars crossed by a grey diagonal stroke. */
    off?: boolean
    /** The input is unavailable: empty bars crossed by a diagonal stroke. Wins over `off`. */
    cut?: boolean
    /** The accessible name. Default: "Audio level". */
    label?: string
  }>(),
  {
    level: 0,
    peak: undefined,
    bars: 12,
    size: 'sm',
    muted: false,
    off: false,
    cut: false,
    label: undefined,
  },
)

const t = useT()

const zones = computed(() =>
  Array.from({ length: props.bars }, (_, index) => barZone(index, props.bars)),
)
// Muted, off or cut, the bars are empty whatever the signal says.
const empty = computed(() => props.muted || props.off || props.cut)
// The stroke over the bars: the unavailable one, or the grey one of a channel that is off.
const struck = computed(() => props.cut || props.off)
const switchedOff = computed(() => props.off && !props.cut)
const valueText = computed(() => {
  if (switchedOff.value) return t('primitives.levelMeter.off')
  return props.muted ? t('primitives.levelMeter.muted') : undefined
})
const lit = computed(() => (empty.value ? 0 : levelToBars(props.level, props.bars)))
const peakTarget = computed(() => {
  if (empty.value) return 0
  return props.peak === undefined ? lit.value : levelToBars(props.peak, props.bars)
})

// The peak-hold tick: the bar count of the highest recent signal. It shows as a single bar while
// it is above the lit ones. It is held for PEAK_HOLD_MS, then falls one bar every PEAK_FALL_MS
// until it meets the signal. It starts at the signal the meter is mounted with.
const held = ref(Math.max(lit.value, peakTarget.value))
let timer: ReturnType<typeof setTimeout> | undefined

function cancel(): void {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
}

function fall(): void {
  timer = undefined
  if (held.value > lit.value) held.value -= 1
  if (held.value > lit.value) timer = setTimeout(fall, PEAK_FALL_MS)
}

// Mounted with a peak above the level (a `peak` reading of its own): the hold starts at once.
if (held.value > lit.value) timer = setTimeout(fall, PEAK_HOLD_MS)

watch([peakTarget, lit], ([target, current]) => {
  const top = Math.max(target, current)
  if (top >= held.value) {
    held.value = top
    cancel()
    if (top > current) timer = setTimeout(fall, PEAK_HOLD_MS)
  } else if (timer === undefined && held.value > current) {
    // The signal has dropped below the held peak: the hold starts now.
    timer = setTimeout(fall, PEAK_HOLD_MS)
  }
})

watch(empty, (isEmpty) => {
  if (!isEmpty) return
  held.value = 0
  cancel()
})

watch(
  () => props.bars,
  (bars) => {
    held.value = Math.min(held.value, bars)
  },
)

onBeforeUnmount(cancel)

const name = computed(() => props.label ?? t('primitives.levelMeter.label'))
const valueNow = computed(() => Math.round((lit.value / props.bars) * 100))
// The stroke runs corner to corner over the bars: 3px each with 2px between them.
const cutWidth = computed(() => props.bars * 3 + (props.bars - 1) * 2)
const cutPath = computed(() => `M-1 15 ${cutWidth.value + 1} 1`)
</script>

<template>
  <span
    class="kr-level-meter"
    :class="[
      `kr-level-meter--${size}`,
      {
        'kr-level-meter--muted': muted,
        'kr-level-meter--off': switchedOff,
        'kr-level-meter--cut': cut,
      },
    ]"
    role="meter"
    :aria-label="name"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="valueNow"
    :aria-valuetext="valueText"
  >
    <span
      v-for="(zone, index) in zones"
      :key="index"
      class="kr-level-meter__bar"
      :class="[
        `kr-level-meter__bar--${zone}`,
        { 'is-lit': index < lit, 'is-peak': index + 1 === held && held > lit },
      ]"
    />
    <svg
      v-if="struck"
      class="kr-level-meter__cut"
      :viewBox="`0 0 ${cutWidth} 16`"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path class="kr-level-meter__cut-gap" :d="cutPath" />
      <path class="kr-level-meter__cut-line" :d="cutPath" />
    </svg>
  </span>
</template>

<style>
.kr-level-meter {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  block-size: 16px;
  /* The lit colours carry meaning (level, clipping) and stay in Windows High Contrast. */
  forced-color-adjust: none;
}

.kr-level-meter--lg {
  block-size: 24px;
}

/* An unlit bar sits on the track: the sunken surface with meter-track laid over it (the hairline
   of before, DESIGN_SPEC 3.3). */
.kr-level-meter__bar {
  inline-size: 3px;
  block-size: 100%;
  border-radius: var(--radius-xs);
  background: var(--surface-sunken);
  box-shadow: inset 0 0 0 100px var(--meter-track);
  /* Release: a bar that goes dark fades over 300ms. */
  transition:
    background-color 300ms linear,
    box-shadow 300ms linear;
}

/* The lit colours: the meter's in dark, leaf green, dark amber and red in light, 3.2 to 3.4:1 on an
   unlit bar (meter-bar-*, DESIGN_SPEC 3.3, v1.6.15). */
.kr-level-meter__bar--low {
  --kr-bar: var(--meter-bar-low);
}

.kr-level-meter__bar--mid {
  --kr-bar: var(--meter-bar-mid);
}

.kr-level-meter__bar--high {
  --kr-bar: var(--meter-bar-high);
}

/* Attack: a bar that lights up does so at once. */
.kr-level-meter__bar.is-lit,
.kr-level-meter__bar.is-peak {
  background: var(--kr-bar);
  box-shadow: none;
  transition-duration: 0s;
}

.kr-level-meter__bar.is-peak {
  opacity: 0.9;
}

/* Unavailable or off (3.3): a stroke from the bottom left to the top right, over a gap in the
   surface colour so that it reads apart from the bars. */
.kr-level-meter--cut,
.kr-level-meter--off {
  position: relative;
}

.kr-level-meter__cut {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  overflow: visible;
}

.kr-level-meter__cut path {
  fill: none;
}

.kr-level-meter__cut-gap {
  stroke: var(--surface-popup-solid);
  stroke-width: 4.5;
}

.kr-level-meter__cut-line {
  stroke: var(--text-secondary);
  stroke-width: 1.5;
  stroke-linecap: round;
}

/* Off (2026-12-14, point 8): the same stroke in the grey of decoration, lighter than unavailable. */
.kr-level-meter--off .kr-level-meter__cut-line {
  stroke: var(--text-tertiary);
}

@media (prefers-reduced-motion: reduce) {
  .kr-level-meter__bar {
    transition: none;
  }
}
</style>
