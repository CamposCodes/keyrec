<!--
  Select (UI-12): a field that shows one value of a short list and opens the list to change it
  (DESIGN_SPEC 3.9, the design system's Select): the language of a transcript, the format and the
  quality of a recording.

  <Select v-model="language" :options="languages" label="Language" />

  v-model        the value of the chosen option: a string or a number, whatever the options hold. A
                 value that none of the options has (or none at all) shows the placeholder
  options        `[{ value, label, disabled? }]`, in order. Labels come from the caller: translate
                 them where the view is
  label          the accessible name ("Language"). Required. `labelledby` names the id of a visible
                 label instead (and wins over `label`)
  placeholder    shown when nothing is chosen. Default: the "Select..." of composite.json
  disabled       the field cannot be opened. It stays in the page, in the tertiary color
  side, align    where the list opens first and the edge it lines up with (the Menu's)

  It is the "select-only combobox" of the WAI-ARIA authoring practices: the field is a button with
  role="combobox", the list is a listbox that opens under it, at least as wide as the field, and the
  focus never leaves the field. The option that the keys or the pointer are on is aria-activedescendant.

  Keyboard. Closed: Down, Up, Enter, Space and Alt+Down open the list on the chosen option, Home and
  End on the first and the last, a letter on the first option that starts with it. Open: Down and Up
  move (they do not wrap), Home and End jump, letters narrow the match down (half a second to type
  the next one), Enter and Space choose, Tab chooses and moves on, Escape closes without a change.
  Disabled options are skipped. A click outside, or leaving the field, closes the list too. The
  pointer lights the option under it and a click chooses it.

  The list scrolls past 260px (the language list has a hundred entries), and it is placed like a
  Menu: below the field or above, inside the window (placement.ts).
-->
<script setup lang="ts" generic="T extends string | number">
import { computed, nextTick, onBeforeUnmount, ref, toRef, useId, watch } from 'vue'
import { useT } from '../../i18n'
import Icon from './Icon.vue'
import './Menu.vue'
import type { PopupAlign, PopupSide } from './placement.ts'
import { createTypeBuffer, findTypeahead } from './typeahead.ts'
import type { SelectOption } from './types.ts'
import { usePopup } from './usePopup.ts'

const props = withDefaults(
  defineProps<{
    options: readonly SelectOption<T>[]
    label: string
    labelledby?: string
    placeholder?: string
    disabled?: boolean
    side?: PopupSide
    align?: PopupAlign
  }>(),
  {
    labelledby: undefined,
    placeholder: undefined,
    disabled: false,
    side: 'bottom',
    align: 'start',
  },
)
const model = defineModel<T | null | undefined>()

const t = useT()

const listId = useId()
const optionId = (index: number): string => `${listId}-option-${String(index)}`

const anchor = ref<HTMLElement | null>(null)
const popup = ref<HTMLElement | null>(null)
const open = ref(false)
// The option the keys or the pointer are on: its index in `options`, or -1.
const active = ref(-1)

usePopup({
  open,
  anchor,
  popup,
  side: toRef(props, 'side'),
  align: toRef(props, 'align'),
  matchWidth: true,
  onOutside: () => {
    close()
  },
})

const chosenIndex = computed(() =>
  props.options.findIndex((option) => option.value === model.value),
)
const shown = computed(
  () =>
    props.options[chosenIndex.value]?.label ??
    props.placeholder ??
    t('composite.select.placeholder'),
)

const isEnabled = (index: number): boolean => props.options[index]?.disabled !== true

/** The next enabled option from `from` in the direction of `step`, or `from` when there is none. */
function neighbour(from: number, step: 1 | -1): number {
  for (let index = from + step; index >= 0 && index < props.options.length; index += step) {
    if (isEnabled(index)) return index
  }
  return from
}

const firstEnabled = (): number => (isEnabled(0) ? 0 : neighbour(0, 1))
const lastEnabled = (): number => {
  const last = props.options.length - 1
  return isEnabled(last) ? last : neighbour(last, -1)
}

// ---------------------------------------------------------------------------------------------
// opening, closing, choosing
// ---------------------------------------------------------------------------------------------

type Landing = 'chosen' | 'first' | 'last'

function openList(landing: Landing): void {
  if (props.disabled || props.options.length === 0) return
  if (landing === 'first') active.value = firstEnabled()
  else if (landing === 'last') active.value = lastEnabled()
  else
    active.value =
      chosenIndex.value >= 0 && isEnabled(chosenIndex.value) ? chosenIndex.value : firstEnabled()
  open.value = true
}

function close(): void {
  open.value = false
  active.value = -1
}

function choose(index: number): void {
  const option = props.options[index]
  if (option === undefined || option.disabled === true) return
  model.value = option.value
  close()
}

function onFieldClick(): void {
  if (open.value) close()
  else openList('chosen')
}

// ---------------------------------------------------------------------------------------------
// keys
// ---------------------------------------------------------------------------------------------

const buffer = createTypeBuffer()

onBeforeUnmount(buffer.clear)

/** A letter goes to the next option that starts with what has been typed in the last half second. */
function typeahead(character: string): void {
  const typed = buffer.add(character)
  const labels = props.options.map((option) => (option.disabled === true ? null : option.label))
  const found = findTypeahead(labels, typed, open.value ? active.value : chosenIndex.value)
  if (found === -1) return
  active.value = found
  open.value = true
}

function onFieldKeydown(event: KeyboardEvent): void {
  if (props.disabled) return
  const isOpen = open.value
  const stop = (): void => {
    event.preventDefault()
    event.stopPropagation()
  }
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      if (!isOpen) openList('chosen')
      else active.value = neighbour(active.value, 1)
      break
    case 'ArrowUp':
      event.preventDefault()
      if (!isOpen) openList('chosen')
      else if (event.altKey) {
        // Alt+Up: take the option that is on and close (the authoring practices).
        choose(active.value)
      } else active.value = neighbour(active.value, -1)
      break
    case 'Home':
      event.preventDefault()
      if (!isOpen) openList('first')
      else active.value = firstEnabled()
      break
    case 'End':
      event.preventDefault()
      if (!isOpen) openList('last')
      else active.value = lastEnabled()
      break
    case 'Enter':
    case ' ':
      // Not a click: a key that is handled here must not also press the button.
      event.preventDefault()
      // A space inside a word that is being typed ("chinese t") belongs to the word.
      if (event.key === ' ' && buffer.current() !== '') typeahead(' ')
      else if (!isOpen) openList('chosen')
      else choose(active.value)
      break
    case 'Escape':
      if (isOpen) {
        stop()
        close()
      }
      break
    case 'Tab':
      // Tab takes the option that is on, and moves on. Not prevented.
      if (isOpen) choose(active.value)
      break
    default:
      if (!event.altKey && !event.ctrlKey && !event.metaKey && event.key.length === 1) {
        event.preventDefault()
        typeahead(event.key)
      }
  }
}

function onFieldBlur(event: FocusEvent): void {
  // Leaving the field closes the list, unless the focus went into it (it never does: see
  // @mousedown.prevent below, which keeps the focus on the field while an option is clicked).
  const next = event.relatedTarget
  if (open.value && !(next instanceof Node && popup.value?.contains(next) === true)) close()
}

function onOptionMove(index: number): void {
  if (isEnabled(index)) active.value = index
}

// Keep the option that the keys are on in view in a long list.
watch(
  active,
  (index) => {
    if (index < 0) return
    void nextTick(() => {
      const element = popup.value?.querySelector<HTMLElement>(`[data-index="${String(index)}"]`)
      // jsdom has no scrollIntoView.
      if (
        element !== null &&
        element !== undefined &&
        typeof element.scrollIntoView === 'function'
      ) {
        element.scrollIntoView({ block: 'nearest' })
      }
    })
  },
  { flush: 'post' },
)
</script>

<template>
  <span ref="anchor" class="kr-select-anchor">
    <button
      type="button"
      class="kr-select"
      role="combobox"
      aria-haspopup="listbox"
      :aria-label="label"
      :aria-labelledby="labelledby"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="open ? listId : undefined"
      :aria-activedescendant="open && active >= 0 ? optionId(active) : undefined"
      :disabled="disabled"
      @click="onFieldClick"
      @keydown="onFieldKeydown"
      @blur="onFieldBlur"
    >
      <span class="kr-select__value" :class="{ 'kr-select__placeholder': chosenIndex < 0 }">{{
        shown
      }}</span>
      <Icon class="kr-select__chevron" name="chevron-down" :size="14" />
    </button>
    <div
      v-if="open"
      :id="listId"
      ref="popup"
      class="kr-menu kr-select__list"
      role="listbox"
      popover="manual"
      :aria-label="label"
      :aria-labelledby="labelledby"
      @mousedown.prevent
    >
      <div
        v-for="(option, index) in options"
        :id="optionId(index)"
        :key="String(option.value)"
        class="kr-menu__item kr-select__option"
        :class="{ 'is-active': index === active }"
        role="option"
        :data-index="index"
        :aria-selected="index === chosenIndex ? 'true' : 'false'"
        :aria-disabled="option.disabled === true ? 'true' : undefined"
        @pointermove="onOptionMove(index)"
        @click="choose(index)"
      >
        <span class="kr-menu__check" aria-hidden="true">
          <Icon v-if="index === chosenIndex" name="check" :size="14" />
        </span>
        <span class="kr-menu__label">{{ option.label }}</span>
      </div>
    </div>
  </span>
</template>

<style>
/* The wrapper is the box that the list is placed against: it fills its container, as the field does. */
.kr-select-anchor {
  display: flex;
  min-inline-size: 0;
  inline-size: 100%;
}

/* DESIGN_SPEC 3.9: 28px tall, radius.sm, surface.sunken, the chevron on the right. A well inside the
   translucent pop-up gets an 80% solid base (DESIGN_SPEC 6), which is what --surface-well-base is. */
.kr-select {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: var(--space-4);
  box-sizing: border-box;
  min-inline-size: 0;
  block-size: 28px;
  margin: 0;
  padding: 0 var(--space-4);
  border: 0;
  border-radius: var(--radius-sm);
  background:
    linear-gradient(var(--surface-sunken), var(--surface-sunken)), var(--surface-well-base);
  color: var(--text-primary);
  font: var(--type-body);
  letter-spacing: var(--type-body-tracking);
  text-align: start;
  white-space: nowrap;
  cursor: pointer;
  /* The 3:1 outline of a field in light (border-control, DESIGN_SPEC 6, v1.6.15; none in dark). */
  box-shadow: inset 0 0 0 1px var(--border-control);
  outline: var(--outline-contrast);
  outline-offset: -1px;
  transition: box-shadow var(--duration-fast) var(--ease-out);
  -webkit-app-region: no-drag;
}

/* Hover only on a fine pointer (DESIGN_SPEC 2.8); an open list holds the same hairline. */
@media (hover: hover) and (pointer: fine) {
  .kr-select:hover:not(:disabled) {
    box-shadow:
      inset 0 0 0 1px var(--border-hairline),
      inset 0 0 0 1px var(--border-control);
  }
}

.kr-select[aria-expanded='true'] {
  box-shadow:
    inset 0 0 0 1px var(--border-hairline),
    inset 0 0 0 1px var(--border-control);
}

/* The focus ring is the global one: :focus-visible { outline: 2px solid var(--focus-ring) }, which the
   contrast outline above must not hide. */
.kr-select:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.kr-select__value {
  flex: 1 1 auto;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* DESIGN_SPEC 6 allows the tertiary color for placeholders. */
.kr-select__placeholder {
  color: var(--text-tertiary);
}

.kr-select__chevron {
  color: var(--text-secondary);
}

.kr-select:disabled {
  color: var(--text-tertiary);
  cursor: default;
}

.kr-select:disabled .kr-select__chevron {
  color: var(--text-tertiary);
}

/* The list is the surface of Menu.vue. A long list scrolls instead of growing past the window. */
.kr-select__list {
  max-block-size: 260px;
}

/* The focus stays on the field, so the option that is on is a class and not :focus. The same fill
   as the highlighted entry of a menu (DESIGN_SPEC 3.6, v1.6.3): `focus` with 28% of the dark ink,
   under white text, which clears 4.5:1 in both themes where plain `focus` does not. */
.kr-select__option.is-active {
  background: color-mix(in srgb, var(--focus), var(--text-on-light) 28%);
  color: var(--text-on-color);
}

.kr-select__option[aria-disabled='true'] {
  color: var(--text-tertiary);
}

@media (prefers-reduced-motion: reduce) {
  .kr-select {
    transition: none;
  }
}

@media (forced-colors: active) {
  .kr-select {
    border: 1px solid ButtonBorder;
  }

  .kr-select:disabled {
    border-color: GrayText;
    color: GrayText;
  }

  .kr-select__option.is-active {
    background: Highlight;
    color: HighlightText;
    forced-color-adjust: none;
  }

  .kr-select__option[aria-disabled='true'] {
    color: GrayText;
  }
}
</style>
