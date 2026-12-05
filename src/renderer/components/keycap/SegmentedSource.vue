<!--
  SegmentedSource (UI-03): the three capture caps of the source picker, SCREEN, WINDOW and REGION
  (DESIGN_SPEC 3.4 and 4.2). The chosen cap is latched: down 2px with its green LED. The caps are
  `act` size (36px, min width 88: DESIGN_SPEC v1.6.1, the mode row of Sources).

  <SegmentedSource v-model="source" @select="onSelect" />

  v-model         the chosen source. Arrow keys move it (and the focus with it)
  select          fires every time a cap is activated, by click, Enter or Space, even when it is
                  the one already chosen. REGION needs that: choosing it again opens the crosshair
                  overlay again, and a v-model that does not change would say nothing. Arrow keys
                  change the model only, so walking over REGION does not open the overlay
  disabled        disables all three

  Semantics: one choice out of three is a radio group, so the caps are role="radio" with
  aria-checked, and only the chosen one is in the tab order (arrow keys do the rest). The caps are
  still the Keycap of the family: Keycap says aria-checked instead of aria-pressed for a radio.
-->
<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { TranslationKey } from '../../../shared/i18n/schema.ts'
import { useT } from '../../i18n'
import Keycap from './Keycap.vue'
import { SOURCE_KINDS, type SourceKind } from './types.ts'

const props = defineProps<{ disabled?: boolean }>()
const model = defineModel<SourceKind>({ required: true })
const emit = defineEmits<{ select: [source: SourceKind] }>()

const t = useT()
const group = ref<HTMLElement | null>(null)

const LABEL_KEYS = {
  screen: 'keycap.source.screen',
  window: 'keycap.source.window',
  region: 'keycap.source.region',
} as const satisfies Record<SourceKind, TranslationKey>

const ARROW_STEP: Readonly<Record<string, 1 | -1>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
}

// The one cap in the tab order. A model that is not one of the three still leaves the group
// reachable, through the first cap.
const tabbable = computed<SourceKind>(() =>
  SOURCE_KINDS.includes(model.value) ? model.value : SOURCE_KINDS[0],
)

/** The source `step` places after (or before) `from`, wrapping round the ends. */
function neighbour(from: SourceKind, step: 1 | -1): SourceKind {
  const count = SOURCE_KINDS.length
  return SOURCE_KINDS[(SOURCE_KINDS.indexOf(from) + step + count) % count] ?? from
}

function choose(source: SourceKind): void {
  if (props.disabled) return
  model.value = source
  emit('select', source)
}

function onKeydown(event: KeyboardEvent): void {
  const step = ARROW_STEP[event.key]
  if (step === undefined || props.disabled) return
  event.preventDefault()
  const next = neighbour(tabbable.value, step)
  model.value = next
  // The focus follows the choice, once the new tab stop is rendered.
  void nextTick(() => {
    group.value?.querySelector<HTMLElement>(`[data-source="${next}"]`)?.focus()
  })
}
</script>

<template>
  <div
    ref="group"
    class="segmented-source"
    role="radiogroup"
    :aria-label="t('keycap.source.label')"
    @keydown="onKeydown"
  >
    <Keycap
      v-for="source in SOURCE_KINDS"
      :key="source"
      role="radio"
      size="act"
      :active="model === source"
      :disabled="disabled"
      :tabindex="source === tabbable ? 0 : -1"
      :data-source="source"
      @click="choose(source)"
    >
      {{ t(LABEL_KEYS[source]) }}
    </Keycap>
  </div>
</template>

<style scoped>
.segmented-source {
  display: flex;
  gap: var(--space-4);
}
</style>
