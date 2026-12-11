<!--
  Test support (UI-03): the story page of the keycap family. Nothing in the app imports it.

  tests/visual/keycap/index.html loads it through gallery.testkit.ts, and the Playwright spec of
  tests/visual/keycap takes the visual baselines and the axe scan from it. Both themes sit side by
  side (tokens.css lets any element carry data-theme), so every variant x state cell exists twice.
  `hover` and `focus` are drawn by the spec with a real pointer and a real Tab; the other states
  are props. Legends use only Latin letters and inline icons, so a baseline never depends on a
  fallback font.
-->
<script setup lang="ts">
import { reactive } from 'vue'
import Keycap from './Keycap.vue'
import SegmentedSource from './SegmentedSource.vue'
import { KEYCAP_STATES, KEYCAP_VARIANTS, type KeycapVariant, type SourceKind } from './types.ts'
import Wordmark from './Wordmark.vue'

const THEMES = ['light', 'dark'] as const

const LEGENDS: Readonly<Record<KeycapVariant, string>> = {
  neutral: 'esc',
  'red-rec': 'rec',
  'blue-glass': 'R',
  orange: 'copy',
  green: 'go',
  amber: 'ii',
  'green-glass': 'ok',
}

const SIZES = [
  { id: 'sm', size: 'sm', compact: false, wide: false, legend: 'K' },
  { id: 'compact', size: 'sm', compact: true, wide: false, legend: 'K' },
  { id: 'md', size: 'md', compact: false, wide: false, legend: 'K' },
  { id: 'lg', size: 'lg', compact: false, wide: false, legend: 'K' },
  { id: 'wide', size: 'wide', compact: false, wide: false, legend: 'SCREEN' },
  { id: 'sm-wide', size: 'sm', compact: false, wide: true, legend: 'GET' },
] as const

const sources = reactive<Record<(typeof THEMES)[number], SourceKind>>({
  light: 'screen',
  dark: 'screen',
})
</script>

<template>
  <main class="gallery">
    <h1 class="gallery__title">Keycap family</h1>

    <div class="gallery__panels">
      <section
        v-for="theme in THEMES"
        :key="theme"
        class="gallery__panel"
        :data-theme="theme"
        :data-testid="`panel-${theme}`"
      >
        <h2 class="gallery__heading">{{ theme }}</h2>

        <h3 class="gallery__subheading">Variants and states</h3>
        <div class="gallery__states">
          <span />
          <span v-for="state in KEYCAP_STATES" :key="state" class="gallery__colhead">
            {{ state }}
          </span>
          <template v-for="variant in KEYCAP_VARIANTS" :key="variant">
            <span class="gallery__rowhead">{{ variant }}</span>
            <div
              v-for="state in KEYCAP_STATES"
              :key="state"
              class="gallery__cell"
              :data-testid="`cell-${theme}-${variant}-${state}`"
            >
              <Keycap
                :variant="variant"
                :active="state === 'active' ? true : undefined"
                :pressed="state === 'pressed'"
                :disabled="state === 'disabled'"
                :data-variant="variant"
                :data-state="state"
              >
                {{ LEGENDS[variant] }}
              </Keycap>
            </div>
          </template>
        </div>

        <h3 class="gallery__subheading">Sizes</h3>
        <div class="gallery__row">
          <div
            v-for="entry in SIZES"
            :key="entry.id"
            class="gallery__cell gallery__cell--auto"
            :data-testid="`size-${theme}-${entry.id}`"
          >
            <Keycap
              :size="entry.size"
              :compact="entry.compact"
              :wide="entry.wide"
              :data-size="entry.id"
            >
              {{ entry.legend }}
            </Keycap>
          </div>
        </div>

        <h3 class="gallery__subheading">Recording light</h3>
        <div class="gallery__row">
          <div class="gallery__cell" :data-testid="`lit-${theme}-lg-off`">
            <Keycap variant="red-rec" size="lg">rec</Keycap>
          </div>
          <div class="gallery__cell" :data-testid="`lit-${theme}-lg-on`">
            <Keycap variant="red-rec" size="lg" lit aria-label="Stop recording">
              <svg class="gallery__icon" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="1.5" />
              </svg>
            </Keycap>
          </div>
          <div class="gallery__cell" :data-testid="`lit-${theme}-pill-off`">
            <Keycap variant="red-rec" size="sm" compact aria-label="Stop recording">
              <svg class="gallery__icon" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="1.5" />
              </svg>
            </Keycap>
          </div>
          <div class="gallery__cell" :data-testid="`lit-${theme}-pill-on`">
            <Keycap variant="red-rec" size="sm" compact lit aria-label="Stop recording">
              <svg class="gallery__icon" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6" y="6" width="12" height="12" rx="1.5" />
              </svg>
            </Keycap>
          </div>
          <div class="gallery__cell" :data-testid="`digit-${theme}`">
            <Keycap class="gallery__digit" size="lg">3</Keycap>
          </div>
        </div>

        <h3 class="gallery__subheading">Source picker</h3>
        <div class="gallery__cell gallery__cell--auto" :data-testid="`segmented-${theme}`">
          <SegmentedSource v-model="sources[theme]" />
        </div>

        <h3 class="gallery__subheading">Wordmark</h3>
        <div class="gallery__cell gallery__cell--auto" :data-testid="`wordmark-${theme}`">
          <Wordmark />
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.gallery {
  padding: var(--space-8);
  background: var(--bg-canvas);
  color: var(--text-primary);
}

.gallery__title {
  margin: 0 0 var(--space-6);
  font: var(--type-title);
}

.gallery__panels {
  display: grid;
  grid-template-columns: repeat(2, max-content);
  gap: var(--space-8);
  align-items: start;
}

.gallery__panel {
  padding: var(--space-8);
  border-radius: var(--radius-popup);
  background: var(--surface-popup-solid);
  color: var(--text-primary);
  box-shadow: var(--shadow-popup);
}

.gallery__heading {
  margin: 0 0 var(--space-6);
  font: var(--type-display);
  letter-spacing: var(--type-display-tracking);
}

.gallery__subheading {
  margin: var(--space-6) 0 var(--space-3);
  font: var(--type-label);
  letter-spacing: var(--type-label-tracking);
  text-transform: var(--type-label-transform);
  color: var(--text-secondary);
}

.gallery__states {
  display: grid;
  grid-template-columns: 80px repeat(6, 88px);
  align-items: center;
}

.gallery__colhead,
.gallery__rowhead {
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  color: var(--text-secondary);
}

.gallery__colhead {
  text-align: center;
}

.gallery__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
}

.gallery__cell {
  display: grid;
  place-items: center;
  width: 88px;
  height: 88px;
}

.gallery__cell--auto {
  width: auto;
  min-width: 88px;
  padding: 0 var(--space-6);
}

.gallery__icon {
  width: 16px;
  height: 16px;
  fill: currentcolor;
}

/* The countdown digit of DESIGN_SPEC 4.3: the public hooks of Keycap. */
.gallery__digit {
  --keycap-legend-size: 28px;
  --keycap-legend-tracking: 0;
}
</style>
