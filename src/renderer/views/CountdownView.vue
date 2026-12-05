<!--
  Countdown (UI-06, DESIGN_SPEC 4.3, Jornada 09): 360×220. The lg neutral cap shows the digit
  (28px legend), pressed once per beat, inside an 88px progress ring that fills each second; a ripple
  leaves the cap on every beat, and in the last second ring and ripple turn red. "Recording starts…"
  and [esc] cancel. Reduced motion: nothing moves, the ring is a static two thirds.
-->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Keycap from '../components/keycap/Keycap.vue'
import { useRecording } from '../composables/useRecording'
import { useT } from '../i18n'

const t = useT()
const { snapshot, send } = useRecording()
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined

const digit = computed(() => {
  const { countdownEndsAt, countdownSec } = snapshot.value
  if (countdownEndsAt === null) return Math.max(1, countdownSec)
  return Math.max(1, Math.ceil((countdownEndsAt - now.value) / 1000))
})
const last = computed(() => digit.value <= 1)

function cancel(): void {
  void send('toggleRecording')
}
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && !event.repeat) {
    event.preventDefault()
    cancel()
  }
}

onMounted(() => {
  timer = setInterval(() => {
    now.value = Date.now()
  }, 100)
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  clearInterval(timer)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <section class="kr-view kr-countdown">
    <div
      :key="digit"
      class="kr-countdown__cd"
      :class="{ 'is-last': last }"
      role="timer"
      :aria-label="t('capture.countdown.timer', { count: digit })"
    >
      <svg class="kr-countdown__ring" viewBox="0 0 88 88" aria-hidden="true">
        <circle class="kr-countdown__track" cx="44" cy="44" r="42" />
        <circle class="kr-countdown__arc" cx="44" cy="44" r="42" />
      </svg>
      <Keycap class="kr-countdown__cap" size="lg" pressed decorative>
        <b class="kr-countdown__digit">{{ digit }}</b>
      </Keycap>
    </div>
    <p class="kr-countdown__line">
      <span>{{ t('capture.countdown.starts') }}</span>
      <span class="kr-countdown__esc">
        <Keycap size="sm" @click="cancel">esc</Keycap>
        <span class="kr-view__caption">{{ t('capture.countdown.cancel') }}</span>
      </span>
    </p>
  </section>
</template>

<style>
.kr-countdown {
  align-items: center;
  justify-content: center;
  gap: var(--space-6);
}

.kr-countdown__cd {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 88px;
  block-size: 88px;
}

.kr-countdown__cd::after {
  content: '';
  position: absolute;
  inset: 0;
  border: 2px solid var(--focus);
  border-radius: 50%;
  opacity: 0;
  pointer-events: none;
  animation: kr-cd-ripple 1s ease-out both;
}

.kr-countdown__cd.is-last::after {
  border-color: var(--rec-dot);
}

.kr-countdown__ring {
  position: absolute;
  inset: 0;
  inline-size: 88px;
  block-size: 88px;
  transform: rotate(-90deg);
  pointer-events: none;
}

.kr-countdown__ring circle {
  fill: none;
  stroke-width: 2;
  stroke-linecap: round;
}

.kr-countdown__track {
  stroke: var(--border-hairline);
}

.kr-countdown__arc {
  stroke: var(--focus);
  stroke-dasharray: 264;
  stroke-dashoffset: 264;
  animation: kr-cd-ring 1s linear both;
}

.kr-countdown__cd.is-last .kr-countdown__arc {
  stroke: var(--rec-dot);
}

.kr-countdown__cap {
  --keycap-legend-size: 28px;

  animation: kr-cd-tap 1s both;
}

.kr-countdown__digit {
  display: inline-block;
  font: inherit;
  font-family: var(--font-mono);
  animation: kr-cd-digit 100ms ease-out both;
}

.kr-countdown__line {
  display: flex;
  align-items: center;
  gap: var(--space-5);
  margin: 0;
  color: var(--text-secondary);
}

.kr-countdown__esc {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

@keyframes kr-cd-ripple {
  0% {
    opacity: 0.45;
    transform: scale(1);
  }

  100% {
    opacity: 0;
    transform: scale(1.45);
  }
}

@keyframes kr-cd-ring {
  to {
    stroke-dashoffset: 0;
  }
}

@keyframes kr-cd-tap {
  0% {
    transform: translateY(0);
  }

  12% {
    transform: translateY(2px);
  }

  45%,
  100% {
    transform: translateY(0);
  }
}

@keyframes kr-cd-digit {
  from {
    transform: scale(1.25);
  }

  to {
    transform: scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .kr-countdown__cd::after,
  .kr-countdown__arc,
  .kr-countdown__cap,
  .kr-countdown__digit {
    animation: none;
  }

  .kr-countdown__arc {
    stroke-dashoffset: 88;
  }
}
</style>
