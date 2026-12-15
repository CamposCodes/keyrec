<!--
  Wordmark (UI-03): the six sm keycaps K E Y R E C with a 4px gap, and the tagline below
  (DESIGN_SPEC 3.9). R is blue-glass, C is red-rec and keeps its light. Use it in the panel header
  (Idle, Processing) and on the permission screen: one per screen, never recolored, never as flat
  text.

  <Wordmark />                      with the tagline
  <Wordmark :tagline="false" />     the caps only

  <Wordmark compact opening />      the Idle header: the opening, then the C lit and still
  <Wordmark compact loading />      a download or a warm-up: the calm Loading loop, the C red, unlit

  The whole mark is one image for assistive technology, named "KEYREC, Transcription & recording".
  Its caps are decorative Keycaps, so nothing inside it can take the focus.

  `opening` (Idle only, 2026-12-09): once per launch, the first time the mark is on screen, a beat
  runs along the caps and the C, white until then, sinks, turns red and lights up; then it stays
  lit and still for as long as the mark is shown (point 15, 2026-12-14: it does not breathe, since a
  blinking red C is the recording light of the pill). Later mounts in the same launch show the C lit
  at once. Under reduced motion there is no beat: the C is red and lit from the start, the same
  steady light. The motion and its source are in wordmarkOpening.ts. It is decoration: the caps are aria-hidden and take no
  pointer, so nothing waits for it.

  `loading` (2026-12-11, DESIGN_SPEC 2.8): while it is true the caps play the Loading loop of
  wordmarkLoading.ts (the first-run model download); the C stays red and never lights. Under
  reduced motion nothing moves and the white caps dip in opacity instead.
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useT } from '../../i18n'
import Keycap from './Keycap.vue'
import type { KeycapVariant } from './types.ts'
import {
  OPENING_MS,
  beatKeyframes,
  cKeyframes,
  claimOpening,
  openingPlayed,
  prefersReducedMotion,
} from './wordmarkOpening.ts'
import { LOADING_MS, loadingDimKeyframes, loadingKeyframes } from './wordmarkLoading.ts'

const props = withDefaults(
  defineProps<{ tagline?: boolean; compact?: boolean; opening?: boolean; loading?: boolean }>(),
  {
    tagline: true,
    compact: false,
    opening: false,
    loading: false,
  },
)

const t = useT()

// The C. Without `opening` it is the plain red cap, unlit, as everywhere else.
const cRed = ref(true)
const cPressed = ref(false)
const cLit = ref(false)
const cIgniting = ref(false)
const running = ref(false)

function settle(): void {
  cRed.value = true
  cPressed.value = false
  cIgniting.value = false
  cLit.value = true
}

if (props.opening) {
  if (openingPlayed()) settle()
  else if (prefersReducedMotion()) {
    claimOpening()
    settle()
  } else cRed.value = false
}

const capsEl = ref<HTMLElement>()
const timers: ReturnType<typeof setTimeout>[] = []
const animations: Animation[] = []
let waitingForVisibility = false

function at(ms: number, run: () => void): void {
  timers.push(setTimeout(run, ms))
}

function play(): void {
  if (!claimOpening()) {
    settle()
    return
  }
  running.value = true
  const caps = Array.from(capsEl.value?.children ?? []) as HTMLElement[]
  caps.forEach((cap, index) => {
    if (typeof cap.animate !== 'function') return
    const frames = index < 5 ? beatKeyframes(index) : cKeyframes()
    animations.push(cap.animate(frames, { duration: OPENING_MS.total, easing: 'linear' }))
  })
  at(OPENING_MS.cHit, () => {
    cPressed.value = true
  })
  at(OPENING_MS.cBottom, () => {
    cPressed.value = false
    cRed.value = true
  })
  at(OPENING_MS.lit, () => {
    cIgniting.value = true
    cLit.value = true
  })
  at(OPENING_MS.settled, () => {
    cIgniting.value = false
  })
  at(OPENING_MS.total, () => {
    running.value = false
  })
}

// A hidden window (the pop-up is made hidden at launch) waits until it is shown.
function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') return
  stopWaiting()
  play()
}

function stopWaiting(): void {
  if (!waitingForVisibility) return
  waitingForVisibility = false
  document.removeEventListener('visibilitychange', onVisibilityChange)
}

// The Loading loop: one animation per cap, looping, cancelled when loading turns false.
const loops: Animation[] = []

function stopLoading(): void {
  for (const animation of loops) animation.cancel()
  loops.length = 0
}

function startLoading(): void {
  stopLoading()
  const caps = Array.from(capsEl.value?.children ?? []) as HTMLElement[]
  const reduced = prefersReducedMotion()
  caps.forEach((cap, index) => {
    if (typeof cap.animate !== 'function') return
    if (reduced && index === 5) return
    const frames = reduced ? loadingDimKeyframes(index) : loadingKeyframes(index)
    loops.push(
      cap.animate(frames, { duration: LOADING_MS.period, easing: 'linear', iterations: Infinity }),
    )
  })
}

watch(
  () => props.loading,
  (on) => {
    if (on) startLoading()
    else stopLoading()
  },
)

onMounted(() => {
  if (props.loading) startLoading()
  if (!props.opening || cLit.value) return
  if (document.visibilityState !== 'hidden') {
    play()
    return
  }
  waitingForVisibility = true
  document.addEventListener('visibilitychange', onVisibilityChange)
})

// Leaving half way (REC pressed during the opening) stops it; the next mount finds it played.
onBeforeUnmount(() => {
  stopWaiting()
  for (const timer of timers) clearTimeout(timer)
  for (const animation of animations) animation.cancel()
  stopLoading()
})

const CAPS: readonly {
  readonly legend: string
  readonly variant: KeycapVariant
}[] = [
  { legend: 'K', variant: 'neutral' },
  { legend: 'E', variant: 'neutral' },
  { legend: 'Y', variant: 'neutral' },
  { legend: 'R', variant: 'neutral' },
  { legend: 'E', variant: 'neutral' },
  { legend: 'C', variant: 'red-rec' },
]

const label = computed(() =>
  t('keycap.wordmark.label', { name: t('common.app.name'), tagline: t('common.app.tagline') }),
)
</script>

<template>
  <div
    class="wordmark"
    :class="{ 'wordmark--compact': compact, 'wordmark--opening': running }"
    role="img"
    :aria-label="label"
  >
    <span ref="capsEl" class="wordmark__caps">
      <Keycap
        v-for="(cap, index) in CAPS"
        :key="index"
        decorative
        size="sm"
        :class="{ wordmark__c: index === 5, 'wordmark__c--igniting': index === 5 && cIgniting }"
        :variant="index === 5 && !cRed ? 'neutral' : cap.variant"
        :pressed="index === 5 && cPressed"
        :lit="index === 5 && cLit && !loading"
        :led="false"
      >
        {{ cap.legend }}
      </Keycap>
    </span>
    <span v-if="tagline && !compact" class="wordmark__tagline">{{ t('common.app.tagline') }}</span>
  </div>
</template>

<style scoped>
.wordmark {
  display: inline-flex;
  flex-direction: column;
  gap: var(--space-3);
}

.wordmark__caps {
  display: flex;
  gap: var(--space-2);
}

/* The mark keeps the look of the brand material (MARCA.md 5): no keycap-edge contour on its caps in
   the light theme (DESIGN_SPEC 3.1, v1.6.15). The lit C's halo is wordmark-halo, half of the REC dot's
   in light (point 13: the full halo was a pink blot on the light panel) and the same in dark. */
.wordmark :deep(.keycap) {
  --kc-edge-filter: var(--keycap-edge-filter-none);
}

.wordmark :deep(.wordmark__c) {
  --kc-halo: var(--wordmark-halo);
  --kc-halo-glow: var(--wordmark-halo-glow);
}

/* The compact form of the panel header (DESIGN_SPEC 3.9, v1.5): 20px caps, 3px gap, no tagline. */
.wordmark--compact .wordmark__caps {
  gap: 3px;
}

.wordmark--compact :deep(.keycap) {
  --kc-h: 20px;

  font-size: 8px;
  font-weight: 400;
}

/* The opening (wordmarkOpening.ts). The keyframes move the outer element of each cap; these are
   the pivots of the prototype's squash and press. */
.wordmark--opening :deep(.keycap) {
  transform-origin: 100% 55%;
}

.wordmark--opening :deep(.wordmark__c) {
  transform-origin: 50% 70%;

  /* The press of the C: the keyframes carry its 2px, so the cap inside does not travel again, and
     its shadow tightens in the 60ms of the prototype. */
  --keycap-press-travel: 0px;
  --duration-press: 60ms;
}

/* The C of the mark never breathes (point 15, 2026-12-14): lit, it is the peak of Keycap's light,
   steady, as under reduced motion. A blinking red C means recording, and that is the pill's. */
.wordmark .wordmark__c :deep(.keycap__cap) {
  animation: none;
}

/* The C lights up in 120ms (the lit filter as a transition). */
.wordmark .wordmark__c--igniting :deep(.keycap__cap) {
  transition: filter var(--duration-fade) linear;
}

/* type.label with +0.24em tracking, in text.secondary (DESIGN_SPEC 3.9, 6). */
.wordmark__tagline {
  font: var(--type-label);
  letter-spacing: 0.24em;
  text-transform: var(--type-label-transform);
  white-space: nowrap;
  color: var(--text-secondary);
}
</style>
