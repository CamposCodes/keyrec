<!--
  LanguagePicker (TRX-11): the transcription language of Settings (DESIGN_SPEC 4.8, journey screen
  18). A 28px select, 210px wide, that opens a list: a search field on top, Auto-detect, the recent
  languages (the app's language and English), then every language whisper decodes, by name in the
  app's language. The ✓ marks the current one. Typing filters; arrows move; Enter picks; Esc closes
  and gives the focus back to the field.

  <LanguagePicker v-model="settings.transcription.language" />
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useFormat, useLocale, useT } from '../../i18n'
import Icon from '../../components/composite/Icon.vue'
import { useKeyboardFocus } from '../../composables/useKeyboardFocus'
import { LANGUAGE_AUTO, WHISPER_LANGUAGES } from '../../../shared/transcription/languages'
import type { TranscriptionLanguage } from '../../../shared/transcription/types'
import './messages'

const props = withDefaults(defineProps<{ disabled?: boolean }>(), { disabled: false })
const model = defineModel<TranscriptionLanguage>({ required: true })

const t = useT()
// The search field marks a focus that came from the keyboard (DESIGN_SPEC 6, point 14).
const {
  keyboardFocus: searchKeyboardFocus,
  onFocus: onSearchFocus,
  onBlur: onSearchBlur,
} = useKeyboardFocus()
const format = useFormat()
const { locale } = useLocale()
const id = useId()
const open = ref(false)
const query = ref('')
const active = ref(0)
const root = ref<HTMLElement | null>(null)
const field = ref<HTMLButtonElement | null>(null)
const search = ref<HTMLInputElement | null>(null)

interface Row {
  readonly kind: 'option'
  readonly value: TranscriptionLanguage
  readonly label: string
}
interface Heading {
  readonly kind: 'heading' | 'separator'
  readonly label: string
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase(locale.value) + text.slice(1)
}

function nameOf(value: TranscriptionLanguage): string {
  return value === LANGUAGE_AUTO
    ? t('transcription.language.auto')
    : capitalize(format.languageName(value))
}

const recent = computed<TranscriptionLanguage[]>(() => {
  const app = locale.value.startsWith('pt') ? 'pt' : 'en'
  return [...new Set<TranscriptionLanguage>([app, 'en'])]
})

const all = computed<Row[]>(() =>
  WHISPER_LANGUAGES.map((code) => ({ kind: 'option' as const, value: code, label: nameOf(code) }))
    .slice()
    .sort((a, b) => a.label.localeCompare(b.label, locale.value)),
)

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
}

const entries = computed<(Row | Heading)[]>(() => {
  const q = normalize(query.value.trim())
  if (q !== '') {
    const auto: Row = { kind: 'option', value: LANGUAGE_AUTO, label: nameOf(LANGUAGE_AUTO) }
    return [auto, ...all.value].filter((row) => normalize(row.label).includes(q) || row.value === q)
  }
  return [
    { kind: 'option', value: LANGUAGE_AUTO, label: nameOf(LANGUAGE_AUTO) },
    { kind: 'separator', label: '' },
    { kind: 'heading', label: t('transcription.language.recent') },
    ...recent.value.map((value) => ({ kind: 'option' as const, value, label: nameOf(value) })),
    { kind: 'separator', label: '' },
    { kind: 'heading', label: t('transcription.language.all') },
    ...all.value,
  ]
})

const options = computed(() =>
  entries.value.filter((entry): entry is Row => entry.kind === 'option'),
)

function optionId(index: number): string {
  return `${id}-opt-${String(index)}`
}

async function show(): Promise<void> {
  if (props.disabled) return
  open.value = true
  query.value = ''
  active.value = Math.max(
    0,
    options.value.findIndex((row) => row.value === model.value),
  )
  await nextTick()
  search.value?.focus()
  scrollActive()
}

function close(refocus = true): void {
  open.value = false
  if (refocus) field.value?.focus()
}

function pick(value: TranscriptionLanguage): void {
  model.value = value
  close()
}

function scrollActive(): void {
  void nextTick(() => {
    root.value?.querySelector(`#${CSS.escape(optionId(active.value))}`)?.scrollIntoView({
      block: 'nearest',
    })
  })
}

function onKey(event: KeyboardEvent): void {
  const count = options.value.length
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    close()
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    active.value = count === 0 ? 0 : (active.value + 1) % count
    scrollActive()
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    active.value = count === 0 ? 0 : (active.value - 1 + count) % count
    scrollActive()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const row = options.value[active.value]
    if (row) pick(row.value)
  }
}

watch(query, () => {
  active.value = 0
})

function onOutside(event: PointerEvent): void {
  if (open.value && root.value && !root.value.contains(event.target as Node)) close(false)
}
watch(open, (isOpen) => {
  if (isOpen) document.addEventListener('pointerdown', onOutside, true)
  else document.removeEventListener('pointerdown', onOutside, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onOutside, true)
})

function indexOf(row: Row): number {
  return options.value.indexOf(row)
}
</script>

<template>
  <div ref="root" class="kr-lang">
    <button
      ref="field"
      type="button"
      class="kr-lang__field"
      :class="{ 'is-open': open }"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-label="`${t('transcription.language.label')}: ${nameOf(model)}`"
      :disabled="disabled"
      data-testid="language-picker"
      @click="open ? close() : show()"
    >
      <span class="kr-lang__value">{{ nameOf(model) }}</span>
      <Icon name="chevron-down" class="kr-lang__chevron" />
    </button>
    <div v-if="open" class="kr-lang__menu" @keydown="onKey">
      <label class="kr-lang__search" :class="{ 'is-keyboard-focus': searchKeyboardFocus }">
        <Icon name="search" class="kr-lang__search-icon" />
        <input
          ref="search"
          v-model="query"
          type="search"
          role="combobox"
          aria-autocomplete="list"
          :aria-controls="`${id}-list`"
          aria-expanded="true"
          :aria-activedescendant="options.length > 0 ? optionId(active) : undefined"
          :placeholder="t('transcription.language.search')"
          :aria-label="t('transcription.language.search')"
          @focus="onSearchFocus"
          @blur="onSearchBlur"
        />
      </label>
      <ul
        :id="`${id}-list`"
        class="kr-lang__list"
        role="listbox"
        :aria-label="t('transcription.language.label')"
      >
        <template v-for="(entry, index) in entries" :key="`${entry.kind}-${index}`">
          <li
            v-if="entry.kind === 'option'"
            :id="optionId(indexOf(entry))"
            class="kr-lang__option"
            :class="{ 'is-active': indexOf(entry) === active }"
            role="option"
            :aria-selected="entry.value === model"
            :data-value="entry.value"
            @pointermove="active = indexOf(entry)"
            @click="pick(entry.value)"
          >
            <span class="kr-lang__mark">
              <Icon v-if="entry.value === model" name="check" />
            </span>
            <span class="kr-lang__label" data-overflow="ellipsis">{{ entry.label }}</span>
          </li>
          <li v-else-if="entry.kind === 'separator'" class="kr-lang__sep" role="separator" />
          <li v-else class="kr-lang__heading t-label" role="presentation">
            {{ entry.label }}
          </li>
        </template>
        <li v-if="options.length === 0" class="kr-lang__none" role="presentation">
          {{ t('transcription.language.none', { query }) }}
        </li>
      </ul>
    </div>
  </div>
</template>

<style>
.kr-lang {
  position: relative;
}
.kr-lang__field {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-3);
  box-sizing: border-box;
  inline-size: 210px;
  block-size: 28px;
  padding: 0 var(--space-4);
  border: 0;
  border-radius: var(--radius-sm);
  background: var(--surface-sunken);
  /* The 3:1 outline of a field in light (border-control, v1.6.15; none in dark). */
  box-shadow: inset 0 0 0 1px var(--border-control);
  color: var(--text-primary);
  font: var(--type-body);
  white-space: nowrap;
  cursor: pointer;
}
.kr-lang__field.is-open {
  box-shadow: inset 0 0 0 1px var(--focus);
}
.kr-lang__field:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.kr-lang__field:disabled {
  opacity: 0.4;
  cursor: default;
}
.kr-lang__value {
  overflow: hidden;
  text-overflow: ellipsis;
}
.kr-lang__chevron {
  flex: none;
  color: var(--text-secondary);
}
.kr-lang__menu {
  position: absolute;
  z-index: 5;
  inset-block-start: calc(100% + var(--space-2));
  inset-inline-end: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  inline-size: 210px;
  max-block-size: 212px;
  padding: var(--space-2);
  border-radius: var(--radius-md);
  background: var(--surface-raised);
  box-shadow: var(--shadow-menu);
}
.kr-lang__search {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-3);
  block-size: 28px;
  margin: var(--space-1) var(--space-1) var(--space-2);
  padding: 0 var(--space-4);
  border-radius: var(--radius-sm);
  background: var(--surface-sunken);
  box-shadow: inset 0 0 0 1px var(--border-control);
}
/* The input drops its own outline and the field draws no ring (DESIGN_SPEC 6, point 14): a focus
   from the keyboard darkens the fill one step of surface.sunken; a click shows the caret only.
   Windows High Contrast keeps the system's outline. */
.kr-lang__search.is-keyboard-focus {
  background-image: linear-gradient(var(--surface-sunken), var(--surface-sunken));
}
@media (forced-colors: active) {
  .kr-lang__search:focus-within {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }
}
.kr-lang__search-icon {
  flex: none;
  color: var(--text-secondary);
}
.kr-lang__search input {
  flex: 1;
  min-inline-size: 0;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font: var(--type-body);
}
.kr-lang__search input::placeholder {
  color: var(--text-tertiary);
}
.kr-lang__list {
  overflow-y: auto;
  margin: 0;
  padding: 0;
  list-style: none;
}
.kr-lang__heading {
  padding: var(--space-3) var(--space-4) var(--space-1);
  color: var(--text-secondary);
}
.kr-lang__sep {
  block-size: 1px;
  margin: var(--space-2) 0;
  background: var(--border-hairline);
}
.kr-lang__option {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  block-size: 26px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-sm);
  color: var(--text-primary);
  font: var(--type-body);
  white-space: nowrap;
  cursor: pointer;
}
.kr-lang__label {
  /* A language name is a value of any length (05 section 4.3): it may end in an ellipsis. */
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
}
.kr-lang__option.is-active {
  background: var(--focus);
  color: var(--text-on-color);
}
.kr-lang__mark {
  display: flex;
  flex: none;
  inline-size: 12px;
}
.kr-lang__mark svg {
  inline-size: 12px;
  block-size: 12px;
}
.kr-lang__none {
  padding: var(--space-4);
  color: var(--text-secondary);
  font: var(--type-caption);
}
</style>
