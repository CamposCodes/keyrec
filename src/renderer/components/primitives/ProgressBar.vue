<!--
  The progress bar (DESIGN_SPEC 3.9): 4px high, fully rounded, on the sunken track, the fill in the
  info colour. Used for transcription and model downloads.

  `value` is a percentage from 0 to 100. Without a number (null or undefined) the bar is
  indeterminate: a segment of 30% runs across the track every 1.2s. With reduced motion the segment
  becomes the whole track, fading slowly in and out. `label` names the bar for screen readers
  ("Transcription progress"); an indeterminate bar has no value.

  It takes the width of its container. In a row, give it the room with a class on it: it falls
  through to the root element.
-->
<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    /** Percentage from 0 to 100. null or undefined: indeterminate. */
    value?: number | null
    /** What the bar measures, for screen readers. */
    label: string
  }>(),
  { value: null },
)

// null for an indeterminate bar. A value out of range is held to 0..100.
const percent = computed(() =>
  props.value === null || !Number.isFinite(props.value)
    ? null
    : Math.min(100, Math.max(0, props.value)),
)
// The width goes through a custom property, set from script: the page's CSP allows no inline style
// attribute, and the stylesheet decides how the width moves.
const fillStyle = computed(() =>
  percent.value === null ? undefined : { '--kr-progress': `${String(percent.value)}%` },
)
const valueNow = computed(() => (percent.value === null ? undefined : Math.round(percent.value)))
</script>

<template>
  <div
    class="kr-progress"
    :class="{ 'kr-progress--indeterminate': percent === null }"
    role="progressbar"
    :aria-label="label"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="valueNow"
  >
    <span class="kr-progress__fill" :style="fillStyle" />
  </div>
</template>

<style>
.kr-progress {
  position: relative;
  box-sizing: border-box;
  inline-size: 100%;
  block-size: 4px;
  overflow: hidden;
  border-radius: var(--radius-pill);
  background: var(--surface-sunken);
  box-shadow: inset 0 0 0 100px var(--border-hairline);
}

.kr-progress__fill {
  position: absolute;
  inset: 0 auto 0 0;
  inline-size: var(--kr-progress, 0%);
  border-radius: inherit;
  background: var(--info);
  transition: inline-size var(--duration-base) var(--ease-out);
}

.kr-progress--indeterminate .kr-progress__fill {
  inline-size: 30%;
  transition: none;
  animation: kr-progress-run 1.2s cubic-bezier(0.77, 0, 0.175, 1) infinite;
}

@keyframes kr-progress-run {
  from {
    transform: translateX(-100%);
  }

  to {
    transform: translateX(340%);
  }
}

@keyframes kr-progress-fade {
  50% {
    opacity: 0.4;
  }
}

@media (prefers-reduced-motion: reduce) {
  .kr-progress__fill {
    transition: none;
  }

  .kr-progress--indeterminate .kr-progress__fill {
    inline-size: 100%;
    animation: kr-progress-fade 1.6s ease-in-out infinite;
  }
}

/* Windows High Contrast drops backgrounds and shadows: outline the track, fill with the highlight. */
@media (forced-colors: active) {
  .kr-progress {
    outline: 1px solid ButtonBorder;
    outline-offset: -1px;
  }

  .kr-progress__fill {
    forced-color-adjust: none;
    background: Highlight;
  }
}
</style>
