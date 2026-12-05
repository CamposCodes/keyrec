<!--
  Recording pill (UI-06, DESIGN_SPEC 4.4 and 4.5, Jornada 10/13): 248×48. v1.6.1 order: [II] (or
  [▶] when paused) at the far left, ⋯, the timer (timerSm) and the 8-bar meter in the middle, and the
  lit [■] at the far right: the recording light and the stop button, which breathes while recording
  and goes dark when paused. The pill is a drag region except its controls. Paused: the timer blinks,
  the meter stays empty, and screen readers hear "Paused" from a polite live region.
-->
<script setup lang="ts">
import { computed } from 'vue'
import Icon from '../components/composite/Icon.vue'
import Keycap from '../components/keycap/Keycap.vue'
import IconButton from '../components/primitives/IconButton.vue'
import LevelMeter from '../components/primitives/LevelMeter.vue'
import Timer from '../components/primitives/Timer.vue'
import { useLevels } from '../composables/useLevels'
import { elapsedOf, useRecording } from '../composables/useRecording'
import { useT } from '../i18n'

const props = withDefaults(defineProps<{ paused?: boolean }>(), { paused: false })
const t = useT()
const { snapshot, send } = useRecording()
const elapsed = computed(() => elapsedOf(snapshot.value, Date.now()))
// One meter for the pill: the louder of the two channels.
const { mic, system } = useLevels()
const level = computed(() => Math.max(mic.level.value, system.level.value))
const peak = computed(() => Math.max(mic.peak.value, system.peak.value))
</script>

<template>
  <section class="kr-pill" :class="{ 'is-paused': props.paused }">
    <Keycap
      v-if="props.paused"
      size="sm"
      compact
      :aria-label="t('capture.pill.resume')"
      @click="send('togglePause')"
      ><Icon name="play" :size="12"
    /></Keycap>
    <Keycap
      v-else
      size="sm"
      compact
      :aria-label="t('capture.pill.pause')"
      @click="send('togglePause')"
    >
      <svg class="kr-pill__bars" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <rect x="1.5" y="1" width="2.5" height="8" rx=".6" />
        <rect x="6" y="1" width="2.5" height="8" rx=".6" />
      </svg>
    </Keycap>
    <IconButton class="kr-pill__more" :label="t('capture.pill.more')" disabled>
      <Icon name="more" />
    </IconButton>
    <Timer :elapsed-ms="elapsed" :state="props.paused ? 'paused' : 'running'" size="sm" />
    <LevelMeter
      :bars="8"
      size="sm"
      :level="level"
      :peak="peak"
      :muted="props.paused"
      :label="t('capture.pill.level')"
    />
    <span class="kr-sr-only" aria-live="polite">{{
      props.paused ? t('capture.pill.paused') : t('capture.pill.recording')
    }}</span>
    <span class="kr-pill__spacer" />
    <Keycap
      size="sm"
      compact
      variant="red-rec"
      :lit="!props.paused"
      :aria-label="t('capture.pill.stop')"
      @click="send('toggleRecording')"
      >■</Keycap
    >
  </section>
</template>

<style>
.kr-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  block-size: 100%;
  font: var(--type-body);
}

.kr-pill > * {
  flex: none;
}

.kr-pill__spacer {
  flex: 1 1 0;
  min-inline-size: 0;
}

.kr-pill__bars {
  fill: currentcolor;
}

.kr-pill__more {
  --kr-icon-button-inline-size: 24px;
}
</style>
