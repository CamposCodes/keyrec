<!--
  Countdown (UI-06, DESIGN_SPEC 4.3, Jornada 09): 360×220. The lg neutral cap shows the digit
  (28px legend), pressed once per beat. With every press a burst of particles leaves the cap's edges,
  behind it (countdownParticles.ts, approved 2026-12-10, in place of the old ring and ripple): field
  colours on 3 and 2, all --rec-dot on the 1. With each press the
  cap shakes, as if it vibrated (kr-cd-shake, 320ms, 2026-12-10): the individual `translate` and
  `rotate` properties, which compose with the press's transform; the :key per digit restarts it. "Recording starts…"
  and [esc] cancel. Reduced motion: nothing moves and no particles.
-->
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import Keycap from '../components/keycap/Keycap.vue'
import { useRecording } from '../composables/useRecording'
import { useT } from '../i18n'
import { burst } from './countdownParticles'

const t = useT()
const { snapshot, send } = useRecording()
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined

const digit = computed(() => {
  const { countdownEndsAt, countdownSec } = snapshot.value
  if (countdownEndsAt === null) return Math.max(1, countdownSec)
  return Math.max(1, Math.ceil((countdownEndsAt - now.value) / 1000))
})
const fx = ref<HTMLElement | null>(null)
let running: Animation[] = []

function stopParticles(): void {
  for (const a of running) a.cancel()
  running = []
}
/** One burst per number, in step with the press and the shake (the keyed block is new). */
function fire(): void {
  stopParticles()
  const reduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const host = fx.value
  if (reduced || !host || typeof host.animate !== 'function') return
  const beat = Math.min(2, Math.max(0, 3 - digit.value))
  running = burst(host, beat)
}
watch(digit, () => {
  void nextTick(fire)
})

function cancel(): void {
  stopParticles()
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
  fire()
})
onUnmounted(() => {
  stopParticles()
  clearInterval(timer)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <section class="kr-view kr-countdown">
    <div
      :key="digit"
      class="kr-countdown__cd"
      role="timer"
      :aria-label="t('capture.countdown.timer', { count: digit })"
    >
      <i ref="fx" class="kr-countdown__fx" aria-hidden="true"></i>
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
  overflow: clip;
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

.kr-countdown__fx {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: 50%;
  z-index: 0;
  inline-size: 0;
  block-size: 0;
  pointer-events: none;
}

.kr-countdown__fx > i {
  position: absolute;
  inset-block-start: 0;
  inset-inline-start: 0;
  inline-size: 3px;
  block-size: 3px;
  margin: -1.5px 0 0 -1.5px;
  opacity: 0;
  will-change: transform, opacity;
}

.kr-countdown__cap {
  --keycap-legend-size: 28px;

  position: relative;
  z-index: 1;
  transform-origin: center;
  animation:
    kr-cd-tap 1s both,
    kr-cd-shake 320ms linear both;
}

.kr-countdown__digit {
  display: inline-block;
  font: inherit;
  animation: kr-cd-digit 300ms ease both;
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

/* Only translate and rotate: they compose with kr-cd-tap's transform instead of replacing it. */
@keyframes kr-cd-shake {
  0% {
    translate: 0;
    rotate: 0deg;
  }

  12.5% {
    translate: -2.5px;
    rotate: -2deg;
  }

  25% {
    translate: 2.5px;
    rotate: 2deg;
  }

  37.5% {
    translate: -2px;
    rotate: -1.5deg;
  }

  50% {
    translate: 2px;
    rotate: 1.5deg;
  }

  62.5% {
    translate: -1.2px;
    rotate: -0.8deg;
  }

  75% {
    translate: 1.2px;
    rotate: 0.8deg;
  }

  87.5% {
    translate: -0.5px;
    rotate: -0.3deg;
  }

  100% {
    translate: 0;
    rotate: 0deg;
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
  .kr-countdown__cap,
  .kr-countdown__digit {
    animation: none;
  }

  .kr-countdown__fx {
    display: none;
  }
}
</style>
