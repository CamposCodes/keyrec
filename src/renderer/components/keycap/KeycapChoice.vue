<!--
  KeycapChoice: one choice out of a few, as small keycaps side by side (DESIGN_SPEC 4.8, Settings ›
  Output, 2026-12-14). The chosen cap is latched, down 2px with its green LED, as the mode caps of
  Sources (SegmentedSource). Every option is in sight and one click away, where a select hides the
  ones that are not chosen.

  <KeycapChoice v-model="format" :options="[{ value: 'webm', label: 'WebM' }, …]" label="Format" />

  v-model     the chosen value. Arrow keys move it, and the focus with it
  options     the values and their legends, in order
  label       the accessible name of the group

  Semantics as in SegmentedSource: a radio group of role="radio" caps with aria-checked, only the
  chosen one in the tab order. The caps are "sm wide" (32px tall, at least 48 wide).
-->
<script setup lang="ts" generic="Value extends string">
import { computed, nextTick, ref } from 'vue'
import Keycap from './Keycap.vue'

const props = defineProps<{
  options: readonly { readonly value: Value; readonly label: string }[]
  label: string
}>()
const model = defineModel<Value>({ required: true })

const group = ref<HTMLElement | null>(null)

const ARROW_STEP: Readonly<Record<string, 1 | -1>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
}

// The one cap in the tab order: the chosen one, or the first when the model is none of them.
const tabbable = computed<Value | undefined>(() =>
  props.options.some((option) => option.value === model.value)
    ? model.value
    : props.options[0]?.value,
)

function onKeydown(event: KeyboardEvent): void {
  const step = ARROW_STEP[event.key]
  const count = props.options.length
  if (step === undefined || count === 0) return
  event.preventDefault()
  const from = props.options.findIndex((option) => option.value === tabbable.value)
  const next = props.options[(from + step + count) % count]?.value
  if (next === undefined) return
  model.value = next
  void nextTick(() => {
    group.value?.querySelector<HTMLElement>(`[data-value="${next}"]`)?.focus()
  })
}
</script>

<template>
  <div ref="group" class="keycap-choice" role="radiogroup" :aria-label="label" @keydown="onKeydown">
    <Keycap
      v-for="option in options"
      :key="option.value"
      role="radio"
      size="sm"
      wide
      :active="model === option.value"
      :tabindex="option.value === tabbable ? 0 : -1"
      :data-value="option.value"
      @click="model = option.value"
    >
      {{ option.label }}
    </Keycap>
  </div>
</template>

<style scoped>
.keycap-choice {
  display: flex;
  gap: var(--space-3);
}
</style>
