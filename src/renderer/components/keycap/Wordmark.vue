<!--
  Wordmark (UI-03): the six sm keycaps K E Y R E C with a 4px gap, and the tagline below
  (DESIGN_SPEC 3.9). R is blue-glass, C is red-rec and keeps its light. Use it in the panel header
  (Idle, Processing) and on the permission screen: one per screen, never recolored, never as flat
  text.

  <Wordmark />                      with the tagline
  <Wordmark :tagline="false" />     the caps only

  The whole mark is one image for assistive technology, named "KEYREC, Transcription & recording".
  Its caps are decorative Keycaps, so nothing inside it can take the focus.
-->
<script setup lang="ts">
import { computed } from 'vue'
import { useT } from '../../i18n'
import Keycap from './Keycap.vue'
import type { KeycapVariant } from './types.ts'

withDefaults(defineProps<{ tagline?: boolean; compact?: boolean }>(), {
  tagline: true,
  compact: false,
})

const t = useT()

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
  <div class="wordmark" :class="{ 'wordmark--compact': compact }" role="img" :aria-label="label">
    <span class="wordmark__caps">
      <Keycap
        v-for="(cap, index) in CAPS"
        :key="index"
        decorative
        size="sm"
        :variant="cap.variant"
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

/* The compact form of the panel header (DESIGN_SPEC 3.9, v1.5): 20px caps, 3px gap, no tagline. */
.wordmark--compact .wordmark__caps {
  gap: 3px;
}

.wordmark--compact :deep(.keycap) {
  --kc-h: 20px;

  font-size: 8px;
  font-weight: 400;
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
