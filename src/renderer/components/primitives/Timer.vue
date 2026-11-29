<!--
  The recording timer (DESIGN_SPEC 3.2): DM Mono with tabular digits, so that nothing jitters, and
  the colons in the tertiary text colour.

  It counts on its own while `state` is "running" and stands still while it is "paused", and it stays
  right across a pause (elapsed.ts): pausing freezes the reading, resuming continues from it.
  `elapsedMs` is what the owner knows (for example from the recording machine in main) as of the
  moment it set the prop. Setting it again corrects the clock. Without it the timer starts at zero.

    size="lg"    type.timer, 28px.     size="sm"   type.timerSm, 13px, for the pill.
    format="hms"  always HH:MM:SS, 00:12:47 (the pill and the expanded timer, as in the prototype).
    format="auto" 12:47 until one hour, then 1:02:03 (the rule "hours only after 59:59" of 3.2).

  Paused: the digits blink between 100% and 50% opacity every second (3.2). With reduced motion the
  blink stops and the digits take the secondary text colour, not 50% opacity: the dimmed digits
  measure 3.1:1 on the light popup surface (axe-core), below the 4.5:1 that 6 asks of body text,
  while the secondary colour keeps 5.4:1 there and 7:1 in the dark theme. The word PAUSED is not
  drawn (the pill has no room, 4.5). The accessible name says it ("Elapsed time, paused"), and the
  view announces the change through its aria-live region.
  `role="timer"` with `aria-live="off"`: the digits are not read out each second.
-->
<script setup lang="ts">
import { computed } from 'vue'
import { useFormat, useT } from '../../i18n/index.ts'
import { useElapsedClock } from './elapsed.ts'

const props = withDefaults(
  defineProps<{
    /** Elapsed time in milliseconds as of the moment this prop was last set. */
    elapsedMs?: number
    state?: 'running' | 'paused'
    size?: 'lg' | 'sm'
    format?: 'hms' | 'auto'
    /** The accessible name. Default: "Elapsed time", or "Elapsed time, paused". */
    label?: string
  }>(),
  { elapsedMs: 0, state: 'running', size: 'lg', format: 'hms', label: undefined },
)

const t = useT()
const formatter = useFormat()

const paused = computed(() => props.state === 'paused')
const elapsed = useElapsedClock({
  elapsedMs: () => props.elapsedMs,
  running: () => !paused.value,
})

// "00:12:47" or "12:47", cut at the colons so that those can be drawn in their own colour.
const parts = computed(() =>
  (props.format === 'auto'
    ? formatter.clock(elapsed.value)
    : formatter.timestamp(elapsed.value)
  ).split(':'),
)
const name = computed(
  () => props.label ?? t(paused.value ? 'primitives.timer.labelPaused' : 'primitives.timer.label'),
)
</script>

<template>
  <span
    class="kr-timer"
    :class="[`kr-timer--${size}`, { 'kr-timer--paused': paused }]"
    role="timer"
    aria-live="off"
    :aria-label="name"
  >
    <template v-for="(part, index) in parts" :key="index">
      <span v-if="index > 0" class="kr-timer__colon">:</span>
      <span class="kr-timer__digits">{{ part }}</span>
    </template>
  </span>
</template>

<style>
.kr-timer {
  color: var(--text-primary);
  white-space: nowrap;
}

/* The `font` shorthand resets the font-variant longhands, so they come after it. */
.kr-timer--lg {
  font: var(--type-timer);
  font-feature-settings: var(--type-timer-features);
  font-variant-numeric: tabular-nums;
  letter-spacing: var(--type-timer-tracking);
}

.kr-timer--sm {
  font: var(--type-timer-sm);
  font-feature-settings: var(--type-timer-sm-features);
  font-variant-numeric: tabular-nums;
  letter-spacing: var(--type-timer-sm-tracking);
}

.kr-timer__colon {
  color: var(--text-tertiary);
}

.kr-timer--paused {
  animation: kr-timer-blink 1s linear infinite;
}

@keyframes kr-timer-blink {
  0%,
  49.9% {
    opacity: 1;
  }

  50%,
  100% {
    opacity: 0.5;
  }
}

@media (prefers-reduced-motion: reduce) {
  .kr-timer--paused {
    animation: none;
    color: var(--text-secondary);
  }
}
</style>
