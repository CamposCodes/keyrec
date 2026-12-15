<!--
  TranscriptView (UI-12): the transcript of a recording, a well with a search field on top and the
  segments under it (DESIGN_SPEC 3.8, 4.7; the design system's TranscriptView and TranscriptSegment).

  <TranscriptView :segments="transcript.segments" v-model:active-id="current" @select="seek" />

  segments        the `Segment`s of a Transcript (src/shared/transcription/types.ts), in time order.
                  Each shows its start as hh:mm:ss in a 64px column of DM Mono, and its text
  v-model:query   the search text. Optional: the field keeps its own when no one binds it. Only the
                  segments that contain it are shown, each match marked; case and accents do not
                  matter ("reuniao" finds "reunião")
  v-model:active-id  the segment that is current: a faint blue fill. A click on a segment (or Enter)
                  makes it current, and `select` says which, so a view can seek the video to it
  select          a segment was chosen (the click, Enter or Space), with the segment itself
  low-confidence  the probability under which a word is drawn with a dotted underline in the warning
                  color: 0.5 by default. Only for segments that have `words`
  searchable      false hides the search field (the model list, an embedded preview)

  Size. The well takes the height its parent gives it: 260px when nothing does (the design system's
  Done view), and --kr-transcript-block-size says another. Done (4.7) asks 150px for it.

  Semantics. The list is a listbox of options (a segment is something that one chooses), with ONE tab
  stop: Tab reaches the list, Up and Down move a cursor over the segments (aria-activedescendant),
  Home and End jump, Enter and Space choose the one that the cursor is on. The list scrolls, so it is
  focusable, which a scrollable region has to be. A live region says how many segments match a
  search. Selecting text with the pointer works as in any page; copying the transcript is the
  Done view's job (it goes through main: the page's own clipboard API is denied by the permission policy).

  A uncertain word is drawn, not announced. The text of a segment is the text of the transcript and
  nothing is added to it.
-->
<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import type { Segment } from '../../../shared/transcription/types.ts'
import { useFormat, useT } from '../../i18n'
import Icon from './Icon.vue'
import { useKeyboardFocus } from '../../composables/useKeyboardFocus'
import { buildRuns, findMatches, uncertainRanges, type Run } from './transcriptSearch.ts'

const props = withDefaults(
  defineProps<{
    segments: readonly Segment[]
    lowConfidence?: number
    searchable?: boolean
  }>(),
  { lowConfidence: 0.5, searchable: true },
)
const query = defineModel<string>('query', { default: '' })
const activeId = defineModel<number | null>('activeId', { default: null })
const emit = defineEmits<{ select: [segment: Segment] }>()

const t = useT()
// The search field marks a focus that came from the keyboard (DESIGN_SPEC 6, point 14).
const {
  keyboardFocus: searchKeyboardFocus,
  onFocus: onSearchFocus,
  onBlur: onSearchBlur,
} = useKeyboardFocus()
const format = useFormat()
const uid = useId()
const rowId = (id: number): string => `${uid}-segment-${String(id)}`

const scroller = ref<HTMLElement | null>(null)

// ---------------------------------------------------------------------------------------------
// what is on screen
// ---------------------------------------------------------------------------------------------

interface Row {
  readonly segment: Segment
  readonly runs: readonly Run[]
  readonly speaker: string | undefined
}

// The unsure words of a segment do not depend on the search, so they are found once.
const prepared = computed(() =>
  props.segments.map((segment) => ({
    segment,
    uncertain: uncertainRanges(segment.text, segment.words, props.lowConfidence),
  })),
)

const searching = computed(() => query.value.trim() !== '')

const rows = computed<Row[]>(() => {
  const found: Row[] = []
  for (const { segment, uncertain } of prepared.value) {
    const hits = searching.value ? findMatches(segment.text, query.value) : []
    if (searching.value && hits.length === 0) continue
    found.push({
      segment,
      runs: buildRuns(segment.text, hits, uncertain),
      speaker:
        segment.speaker === undefined
          ? undefined
          : t(`composite.transcript.speaker.${segment.speaker}`),
    })
  }
  return found
})

const status = computed(() => {
  if (!searching.value) return ''
  const count = rows.value.length
  return count === 0
    ? t('composite.transcript.noMatches', { query: query.value.trim() })
    : t('composite.transcript.matches', { count: format.number(count) }, count)
})

const emptyText = computed(() =>
  props.segments.length === 0
    ? t('composite.transcript.empty')
    : t('composite.transcript.noMatches', { query: query.value.trim() }),
)

// ---------------------------------------------------------------------------------------------
// the cursor: where the keys are, which is not the same as the segment that is current
// ---------------------------------------------------------------------------------------------

const cursor = ref<number | null>(null)

const cursorIndex = computed(() => rows.value.findIndex((row) => row.segment.id === cursor.value))

// Start from the current segment when it is on screen, else from the first one.
function startCursor(): void {
  if (cursorIndex.value !== -1) return
  const current = rows.value.find((row) => row.segment.id === activeId.value)
  cursor.value = (current ?? rows.value[0])?.segment.id ?? null
}

// A search can take the segment that the cursor is on off the screen.
watch(rows, () => {
  if (cursorIndex.value === -1) cursor.value = null
})

function scrollTo(id: number | null): void {
  if (id === null) return
  void nextTick(() => {
    const element = document.getElementById(rowId(id))
    // jsdom has no scrollIntoView.
    if (element !== null && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ block: 'nearest' })
    }
  })
}

watch(cursor, scrollTo)
// A segment that becomes current from outside (the video moved on) comes into view.
watch(activeId, scrollTo)

function moveCursor(to: number): void {
  const row = rows.value[Math.max(0, Math.min(to, rows.value.length - 1))]
  if (row !== undefined) cursor.value = row.segment.id
}

function choose(segment: Segment): void {
  activeId.value = segment.id
  cursor.value = segment.id
  emit('select', segment)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  startCursor()
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      moveCursor(cursorIndex.value + 1)
      break
    case 'ArrowUp':
      event.preventDefault()
      moveCursor(cursorIndex.value - 1)
      break
    case 'Home':
      event.preventDefault()
      moveCursor(0)
      break
    case 'End':
      event.preventDefault()
      moveCursor(rows.value.length - 1)
      break
    case 'Enter':
    case ' ': {
      event.preventDefault()
      const row = rows.value[cursorIndex.value]
      if (row !== undefined) choose(row.segment)
      break
    }
  }
}
</script>

<template>
  <div class="kr-transcript">
    <label
      v-if="searchable"
      class="kr-transcript__search"
      :class="{ 'is-keyboard-focus': searchKeyboardFocus }"
    >
      <Icon name="search" />
      <input
        v-model="query"
        type="search"
        class="kr-transcript__input"
        autocomplete="off"
        spellcheck="false"
        :placeholder="t('composite.transcript.search')"
        :aria-label="t('composite.transcript.search')"
        @focus="onSearchFocus"
        @blur="onSearchBlur"
      />
    </label>
    <div class="sr-only" role="status">{{ status }}</div>
    <div
      v-if="rows.length > 0"
      ref="scroller"
      class="kr-transcript__scroller"
      role="listbox"
      tabindex="0"
      :aria-label="t('composite.transcript.label')"
      :aria-activedescendant="cursor === null ? undefined : rowId(cursor)"
      @focus="startCursor"
      @keydown="onKeydown"
    >
      <div
        v-for="row in rows"
        :id="rowId(row.segment.id)"
        :key="row.segment.id"
        class="kr-transcript__segment"
        :class="{
          'is-active': row.segment.id === activeId,
          'is-cursor': row.segment.id === cursor,
        }"
        role="option"
        :aria-selected="row.segment.id === activeId ? 'true' : 'false'"
        @click="choose(row.segment)"
      >
        <span class="kr-transcript__time">{{ format.timestamp(row.segment.startMs) }}</span>
        <span class="kr-transcript__text">
          <span v-if="row.speaker !== undefined" class="kr-transcript__speaker">{{
            row.speaker
          }}</span>
          <template v-for="(run, index) in row.runs" :key="index">
            <component
              :is="run.hit ? 'mark' : 'span'"
              v-if="run.hit || run.uncertain"
              :class="{ 'kr-transcript__hit': run.hit, 'kr-transcript__uncertain': run.uncertain }"
              >{{ run.text }}</component
            >
            <template v-else>{{ run.text }}</template>
          </template>
        </span>
      </div>
    </div>
    <p v-else class="kr-transcript__empty">{{ emptyText }}</p>
  </div>
</template>

<style>
/* The well (DESIGN_SPEC 3.8): sunken, radius.sm, shadow.well, 12px padding. A well inside the
   translucent pop-up gets an 80% solid base (DESIGN_SPEC 6). It is as tall as its parent says. */
.kr-transcript {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  box-sizing: border-box;
  block-size: var(--kr-transcript-block-size, 260px);
  min-block-size: 0;
  padding: var(--space-5);
  border-radius: var(--radius-sm);
  overflow: hidden;
  background:
    linear-gradient(var(--surface-sunken), var(--surface-sunken)), var(--surface-well-base);
  color: var(--text-primary);
  box-shadow: var(--shadow-well);
  outline: var(--outline-contrast);
  outline-offset: -1px;
}

/* The search field: 28px tall, raised, a hairline of 0.5px, and in light the 3:1 outline of a field
   (border-control, v1.6.15; none in dark). */
.kr-transcript__search {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-3);
  box-sizing: border-box;
  block-size: 28px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
  color: var(--text-secondary); /* the search icon: secondary, the placeholder stays tertiary */
  box-shadow:
    0 0 0 0.5px var(--border-hairline),
    inset 0 0 0 1px var(--border-control);
  outline: var(--outline-contrast);
  outline-offset: -1px;
  cursor: text;
}

/* No ring on the field (DESIGN_SPEC 6, point 14): a focus from the keyboard lays one step of
   surface.sunken over the raised fill; a click shows the caret only. Windows High Contrast keeps the
   system's outline. */
.kr-transcript__search.is-keyboard-focus {
  background-image: linear-gradient(var(--surface-sunken), var(--surface-sunken));
}

@media (forced-colors: active) {
  .kr-transcript__search:focus-within {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }
}

.kr-transcript__input {
  flex: 1 1 auto;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: none;
  color: var(--text-primary);
  font: var(--type-body);
  letter-spacing: var(--type-body-tracking);
  appearance: none;
}

/* DESIGN_SPEC 6 allows the tertiary color for placeholders. */
.kr-transcript__input::placeholder {
  color: var(--text-tertiary);
  opacity: 1;
}

/* The scroller reaches 6px into the padding of the well on each side, so that its scrollbar sits in
   the padding and the rows line up with the search field. The scrollbar is thin (6px) and draws
   nothing but its thumb: DESIGN_SPEC 3.8, "thin, 6px, overlay style". Only the -webkit- parts can
   say 6px: scrollbar-width would switch them off. */
.kr-transcript__scroller {
  flex: 1 1 auto;
  min-block-size: 0;
  margin-inline: calc(var(--space-3) * -1);
  overflow-x: hidden;
  overflow-y: auto;
}

.kr-transcript__scroller::-webkit-scrollbar {
  inline-size: 6px;
}

.kr-transcript__scroller::-webkit-scrollbar-track {
  background: transparent;
}

.kr-transcript__scroller::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: var(--scrollbar-thumb);
}

/* The cursor is the ring on a segment, so the list itself draws none. */
.kr-transcript__scroller:focus-visible {
  outline: none;
}

/* A segment: a 64px column for the time, a 12px gap, the text (DESIGN_SPEC 3.8). */
.kr-transcript__segment {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: start;
  column-gap: var(--space-5);
  padding: 3px var(--space-3);
  border-radius: var(--radius-xs);
  cursor: default;
}

/* Active, and under a fine pointer hovered: a faint blue fill. */
.kr-transcript__segment.is-active {
  background: var(--surface-segment-active);
}

@media (hover: hover) and (pointer: fine) {
  .kr-transcript__segment:hover {
    background: var(--surface-segment-active);
  }
}

.kr-transcript__scroller:focus-visible .kr-transcript__segment.is-cursor {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}

/* type.mono in the tertiary color (DESIGN_SPEC 3.8; 6 allows it for timestamps), with the 20px line
   of the text next to it so that the baselines meet. */
.kr-transcript__time {
  color: var(--text-tertiary);
  font: var(--type-mono);
  letter-spacing: var(--type-mono-tracking);
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}

.kr-transcript__text {
  min-inline-size: 0;
  font: var(--type-transcript);
  letter-spacing: var(--type-transcript-tracking);
  overflow-wrap: anywhere;
}

.kr-transcript__speaker {
  margin-inline-end: var(--space-3);
  color: var(--text-secondary);
  font: var(--type-caption);
  font-weight: 500;
  letter-spacing: var(--type-caption-tracking);
}

/* Low confidence: a dotted underline in the warning ink (DESIGN_SPEC 3.8, 2.1). */
.kr-transcript__uncertain {
  text-decoration: underline dotted var(--ink-warning);
  text-underline-offset: 3px;
}

/* A search match. */
.kr-transcript__hit {
  border-radius: 2px;
  background: var(--surface-search-hit);
  color: inherit;
}

.kr-transcript__empty {
  margin: auto;
  padding: 0 var(--space-5);
  color: var(--text-secondary);
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  text-align: center;
}

/* Windows High Contrast turns backgrounds into the canvas color, so the current segment gets an
   outline and a match the system's own highlight colors, which are kept. */
@media (forced-colors: active) {
  .kr-transcript__segment.is-active {
    outline: 1px solid Highlight;
    outline-offset: -1px;
  }

  .kr-transcript__hit {
    background: Mark;
    color: MarkText;
    forced-color-adjust: none;
  }
}
</style>
