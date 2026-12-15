<!--
  SourcePicker (UI-12): the body of the Sources screen (DESIGN_SPEC 3.4 and 4.2, "Teclas e canais"),
  in order A (2026-12-08): the MODE label and the mode caps, the label of the grid (Displays, Windows
  or Region) and the grid of screens or windows, the two audio channels. The header ("Back",
  "Sources") and the footer (DONE, and REC with a region kept) belong to the view.

  <SourcePicker v-model:source="source" v-model:source-id="chosen" v-model:mic="mic"
                v-model:system="system" :sources="sources" :picker="picker" :loading="loading"
                :region="region" @select="onCap" />

  v-model:source     screen, window or region: the latched cap of SegmentedSource
  v-model:source-id  the id of the screen or window that is chosen, or null. Screens and windows come
                     from one list (`sources`); the grid shows the ones of the chosen kind, and the
                     screens under REGION
  sources            `[{ id, kind, name, thumbnail }]`: the `sources` of the capture-sources contract.
                     A source with `thumbnail: null` is a tile with the icon of its kind: the listing
                     without thumbnails comes first (0.15 s) and the full one follows (up to 2.7 s),
                     and the thumbnails appear in the tiles when it does
  picker             `app` (default): our own grid. `portal`: a Wayland session, where the desktop
                     asks which screen to share when recording starts, so there is no grid and the
                     picker says so
  loading            the listing is on its way: the grid is busy, and an empty list is not reported
  region             the area kept from the overlay (preview P1): under REGION the grid label reads
                     Region and the tile of that display shows the area, with a veil outside it and
                     its size in a chip. Without one, REGION shows the displays as SCREEN does
  v-model:mic, v-model:system
                     the two channels, `{ enabled, deviceId, devices, deviceName?, reading?,
                     disabled?, unavailable? }`, which SourceRow draws. Update events carry the
                     whole object with the change in it
  select             a cap was activated, by click, Enter or Space, even the one that is already
                     chosen (SegmentedSource's event): REGION needs it to open the crosshair overlay

  The tiles are 148x84 (the box the listing fits a picture into), radius.sm, the picture drawn whole
  (object-fit: contain) on the sunken ground, the name under it. The chosen one has a 2px `focus`
  outline 2px out; keyboard focus fills the gap inside that outline with `focus` at 30 %.

  The grid is a radio group with one tab stop: Tab reaches the chosen tile (or the first), the arrow
  keys move the choice and the focus (Left and Up go back, Right and Down forward, and they wrap),
  Home and End jump. It is the only part of Sources that scrolls: it takes the room the view leaves,
  with a 6px scrollbar in the pop-up's right padding and a 10px fade at the edge where tiles are
  hidden (DESIGN_SPEC 4.2, "Grid scroller").
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, useId, watch } from 'vue'
import { useT } from '../../i18n'
import SegmentedSource from '../keycap/SegmentedSource.vue'
import type { SourceKind } from '../keycap/types.ts'
import Icon from './Icon.vue'
import SourceRow from './SourceRow.vue'
import type { AudioChannel, SourceRegionPreview, SourceTile } from './types.ts'

const props = withDefaults(
  defineProps<{
    sources?: readonly SourceTile[]
    picker?: 'app' | 'portal'
    loading?: boolean
    region?: SourceRegionPreview | null
  }>(),
  { sources: () => [], picker: 'app', loading: false, region: null },
)
const source = defineModel<SourceKind>('source', { required: true })
const sourceId = defineModel<string | null>('sourceId', { default: null })
const mic = defineModel<AudioChannel>('mic', { required: true })
const system = defineModel<AudioChannel>('system', { required: true })
const emit = defineEmits<{ select: [source: SourceKind] }>()

const t = useT()
const grid = ref<HTMLElement | null>(null)
const labelId = useId()

// ---------------------------------------------------------------------------------------------
// the grid
// ---------------------------------------------------------------------------------------------

// REGION lists the displays: the area is drawn on one of them, and another one is a way back to SCREEN.
const kind = computed<'screen' | 'window'>(() => (source.value === 'window' ? 'window' : 'screen'))
const tiles = computed(() => props.sources.filter((tile) => tile.kind === kind.value))
const kept = computed<SourceRegionPreview | null>(() => {
  const area = props.region
  if (source.value !== 'region' || area === null) return null
  return tiles.value.some((tile) => tile.id === area.tileId) ? area : null
})
const showGrid = computed(() => props.picker === 'app' && tiles.value.length > 0)
const showEmpty = computed(
  () => props.picker === 'app' && tiles.value.length === 0 && !props.loading,
)
const showPortal = computed(() => props.picker === 'portal' && source.value !== 'region')

const gridLabel = computed(() => {
  if (kept.value) return t('composite.sources.region')
  return t(kind.value === 'window' ? 'composite.sources.windows' : 'composite.sources.screens')
})
const emptyText = computed(() =>
  t(kind.value === 'window' ? 'composite.sources.noWindows' : 'composite.sources.noScreens'),
)

// The one tile in the tab order: the chosen one, else the first.
const tabbable = computed(
  () => tiles.value.find((tile) => tile.id === sourceId.value)?.id ?? tiles.value[0]?.id,
)

function choose(tile: SourceTile): void {
  sourceId.value = tile.id
}

const ARROW_STEP: Readonly<Record<string, 1 | -1>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
}

function focusTile(tile: SourceTile | undefined): void {
  if (tile === undefined) return
  sourceId.value = tile.id
  // The focus follows the choice, once the new tab stop is rendered. Focusing scrolls the tile into
  // the scroller; its scroll padding keeps the outline in view.
  void nextTick(() => {
    grid.value?.querySelector<HTMLElement>(`[data-id="${tile.id}"]`)?.focus()
  })
}

function onGridKeydown(event: KeyboardEvent): void {
  const list = tiles.value
  if (list.length === 0) return
  const current = Math.max(
    0,
    list.findIndex((tile) => tile.id === tabbable.value),
  )
  const step = ARROW_STEP[event.key]
  if (step !== undefined) {
    event.preventDefault()
    focusTile(list[(current + step + list.length) % list.length])
  } else if (event.key === 'Home') {
    event.preventDefault()
    focusTile(list[0])
  } else if (event.key === 'End') {
    event.preventDefault()
    focusTile(list.at(-1))
  }
}

// ---------------------------------------------------------------------------------------------
// the region kept, on its display's tile (preview P1)
// ---------------------------------------------------------------------------------------------

// The shape of each picture as it loads, so the area is laid on the picture and not on the
// letterbox around it. A display with no picture yet takes the shape the region gives, or 16:9.
const ratios = reactive(new Map<string, number>())

function onImageLoad(tile: SourceTile, event: Event): void {
  const image = event.target as HTMLImageElement
  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
    ratios.set(tile.id, image.naturalWidth / image.naturalHeight)
  }
}

const unit = (value: number): number => Math.min(Math.max(value, 0), 1)
const percent = (value: number): string => `${String(Math.round(unit(value) * 10000) / 100)}%`

const TILE = { width: 148, height: 84 } as const

/** Where the picture of the region's display sits in its tile (contained), and the area on it. */
const crop = computed(() => {
  const area = kept.value
  if (!area) return null
  const ratio = ratios.get(area.tileId) ?? area.aspect ?? 16 / 9
  const wide = ratio >= TILE.width / TILE.height
  const width = wide ? TILE.width : Math.round(TILE.height * ratio)
  const height = wide ? Math.round(TILE.width / ratio) : TILE.height
  const x = unit(area.x)
  const y = unit(area.y)
  return {
    frame: { width: `${String(width)}px`, height: `${String(height)}px` },
    area: {
      left: percent(x),
      top: percent(y),
      width: percent(Math.min(area.width, 1 - x)),
      height: percent(Math.min(area.height, 1 - y)),
    },
    size: area.size,
  }
})

// ---------------------------------------------------------------------------------------------
// the scroller's edges: a fade where tiles are hidden
// ---------------------------------------------------------------------------------------------

const hiddenAbove = ref(false)
const hiddenBelow = ref(false)

function measure(): void {
  const element = grid.value
  if (!element) {
    hiddenAbove.value = false
    hiddenBelow.value = false
    return
  }
  hiddenAbove.value = element.scrollTop > 1
  hiddenBelow.value = element.scrollTop + element.clientHeight < element.scrollHeight - 1
}

const edges = computed(() => {
  if (hiddenAbove.value && hiddenBelow.value) return 'both'
  if (hiddenAbove.value) return 'above'
  if (hiddenBelow.value) return 'below'
  return undefined
})

// jsdom and old engines have no ResizeObserver: the fade then follows scrolling only.
const resizes =
  typeof ResizeObserver === 'undefined'
    ? null
    : new ResizeObserver(() => {
        measure()
      })

watch(
  grid,
  (element, previous) => {
    if (previous) resizes?.unobserve(previous)
    if (element) resizes?.observe(element)
    measure()
  },
  { flush: 'post' },
)
watch(tiles, () => void nextTick(measure))

onBeforeUnmount(() => {
  resizes?.disconnect()
})

// ---------------------------------------------------------------------------------------------
// the channels
// ---------------------------------------------------------------------------------------------

function update(channel: 'mic' | 'system', changes: Partial<AudioChannel>): void {
  if (channel === 'mic') mic.value = { ...mic.value, ...changes }
  else system.value = { ...system.value, ...changes }
}
</script>

<template>
  <section class="kr-source-picker">
    <div class="kr-source-picker__capture">
      <span class="kr-source-picker__label">{{ t('composite.sources.capture') }}</span>
      <SegmentedSource
        v-model="source"
        class="kr-source-picker__modes"
        @select="emit('select', $event)"
      />
    </div>

    <div v-if="showGrid || showEmpty || showPortal" class="kr-source-picker__sources">
      <span :id="labelId" class="kr-source-picker__label kr-source-picker__label--grid">{{
        gridLabel
      }}</span>
      <div
        v-if="showGrid"
        ref="grid"
        class="kr-source-picker__grid"
        role="radiogroup"
        :aria-labelledby="labelId"
        :aria-busy="loading ? 'true' : undefined"
        :data-hidden="edges"
        @keydown="onGridKeydown"
        @scroll.passive="measure"
      >
        <button
          v-for="tile in tiles"
          :key="tile.id"
          type="button"
          role="radio"
          class="kr-thumb"
          :class="{ 'is-selected': tile.id === sourceId }"
          :aria-checked="tile.id === sourceId ? 'true' : 'false'"
          :tabindex="tile.id === tabbable ? 0 : -1"
          :data-id="tile.id"
          :title="tile.name"
          @click="choose(tile)"
        >
          <span class="kr-thumb__image">
            <span
              v-if="crop && tile.id === kept?.tileId"
              class="kr-thumb__frame"
              :style="crop.frame"
            >
              <img
                v-if="tile.thumbnail !== null"
                :src="tile.thumbnail"
                alt=""
                draggable="false"
                @load="onImageLoad(tile, $event)"
              />
              <span class="kr-thumb__area" :style="crop.area">
                <span class="kr-thumb__size">{{ crop.size }}</span>
              </span>
            </span>
            <img
              v-else-if="tile.thumbnail !== null"
              :src="tile.thumbnail"
              alt=""
              draggable="false"
              @load="onImageLoad(tile, $event)"
            />
            <Icon
              v-else
              class="kr-thumb__placeholder"
              :name="tile.kind === 'window' ? 'app-window' : 'monitor'"
            />
          </span>
          <span class="kr-thumb__name">{{ tile.name }}</span>
        </button>
      </div>
      <p v-else-if="showEmpty" class="kr-source-picker__note" role="status">{{ emptyText }}</p>
      <p v-else class="kr-source-picker__note">{{ t('composite.sources.portal') }}</p>
    </div>

    <div class="kr-source-picker__channels" role="group" :aria-label="t('composite.sources.audio')">
      <SourceRow
        :enabled="mic.enabled"
        :device-id="mic.deviceId"
        :label="t('composite.sources.mic')"
        :name="t('composite.sources.micName')"
        :menu-label="t('composite.sources.micDevices')"
        :devices="mic.devices"
        :device-name="mic.deviceName"
        :reading="mic.reading"
        :disabled="mic.disabled"
        :unavailable="mic.unavailable"
        @update:enabled="update('mic', { enabled: $event })"
        @update:device-id="update('mic', { deviceId: $event })"
      />
      <SourceRow
        :enabled="system.enabled"
        :device-id="system.deviceId"
        :label="t('composite.sources.system')"
        :name="t('composite.sources.systemName')"
        :menu-label="t('composite.sources.systemDevices')"
        :devices="system.devices"
        :device-name="system.deviceName"
        :reading="system.reading"
        :disabled="system.disabled"
        :unavailable="system.unavailable"
        @update:enabled="update('system', { enabled: $event })"
        @update:device-id="update('system', { deviceId: $event })"
      />
    </div>
  </section>
</template>

<style>
/* The sections of the body of Sources, 8px apart (DESIGN_SPEC 2.5: the gap between caps). */
.kr-source-picker {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-block-size: 0;
}

.kr-source-picker__capture {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--space-3);
}

/* The mode row (DESIGN_SPEC 4.2): the three caps spread across the content width, the first on the
   left edge and the last on the right, at their own size. The 8px gap of SegmentedSource stays as
   the least space between them. Three classes: more specific than the scoped rule of the cap row. */
.kr-source-picker .kr-source-picker__capture > .kr-source-picker__modes {
  justify-content: space-between;
}

.kr-source-picker__label {
  color: var(--text-secondary);
  font: var(--type-label);
  letter-spacing: var(--type-label-tracking);
  text-transform: var(--type-label-transform);
}

/* The label of the grid and the grid: they take the room the view leaves (DESIGN_SPEC 4.2). */
.kr-source-picker__sources {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-4);
  min-block-size: 0;
}

.kr-source-picker__label--grid {
  flex: none;
}

/* The grid of screens or windows, and its scroller: two 148px columns spread like the mode caps
   (16 to 344px), 12px between rows. Its padding holds the outline of the chosen tile (2px plus a 2px
   offset) and the margin that undoes it keeps the tiles where the layout puts them; at the bottom it
   reaches 8px into the gap under it, and at the right into the pop-up's padding, where the 6px
   scrollbar sits in a gutter that is always kept, so the columns never move. */
.kr-source-picker__grid {
  --kr-grid-pad: var(--space-2);
  --kr-grid-gutter: 6px;

  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(2, 148px);
  justify-content: space-between;
  row-gap: var(--space-5);
  align-content: start;
  min-block-size: 0;
  margin-block: calc(var(--kr-grid-pad) * -1) calc(var(--space-4) * -1);
  margin-inline: calc(var(--kr-grid-pad) * -1) calc((var(--space-3) + var(--kr-grid-gutter)) * -1);
  padding-block: var(--kr-grid-pad) var(--space-4);
  padding-inline: var(--kr-grid-pad) var(--space-3);
  scroll-padding-block: var(--kr-grid-pad) var(--space-4);
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-gutter: stable;
}

.kr-source-picker__grid::-webkit-scrollbar {
  inline-size: var(--kr-grid-gutter);
}

.kr-source-picker__grid::-webkit-scrollbar-track {
  background: transparent;
}

.kr-source-picker__grid::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: var(--scrollbar-thumb);
}

/* Where tiles are hidden, the edge fades out over 10px, which at rest falls in the padding and never
   dims a name; with everything in view there is no fade. */
.kr-source-picker__grid[data-hidden='below'] {
  mask-image: linear-gradient(to bottom, var(--text-on-light) calc(100% - 10px), transparent);
}

.kr-source-picker__grid[data-hidden='above'] {
  mask-image: linear-gradient(to bottom, transparent, var(--text-on-light) 10px);
}

.kr-source-picker__grid[data-hidden='both'] {
  mask-image: linear-gradient(
    to bottom,
    transparent,
    var(--text-on-light) 10px,
    var(--text-on-light) calc(100% - 10px),
    transparent
  );
}

/* A tile (DESIGN_SPEC 4.2): the 148x84 picture, the name 6px under it. A button that is a radio. */
.kr-thumb {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  box-sizing: border-box;
  inline-size: 148px;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text-secondary);
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  text-align: start;
  cursor: pointer;
  -webkit-app-region: no-drag;
}

/* The picture: the sunken ground with a hairline inside, which the OS thumbnail covers. Before the
   picture comes, the icon of the kind sits in the middle. */
.kr-thumb__image {
  position: relative;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  block-size: 84px;
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--surface-sunken);
  color: var(--text-tertiary);
}

.kr-thumb__image::after {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 0 0.5px var(--border-hairline);
  content: '';
  pointer-events: none;
}

/* The listing fits a thumbnail into 148x84: drawn whole, a window narrower than 16:9 sits centred. */
.kr-thumb__image img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
}

.kr-thumb__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The chosen tile: a 2px `focus` outline, 2px out, and its name in the primary color at 500. */
.kr-thumb.is-selected .kr-thumb__image {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.kr-thumb.is-selected {
  color: var(--text-primary);
  font-weight: 500;
}

/* Keyboard focus: the ring around the picture, and the gap inside it filled with `focus` at 30 %, so
   that focus shows on the chosen tile too. The global ring of the button is not drawn. */
.kr-thumb:focus-visible {
  outline: none;
}

.kr-thumb:focus-visible .kr-thumb__image {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--focus-ring) 30%, transparent);
}

/* The region kept (DESIGN_SPEC 4.2, P1): the picture of the display in the shape of the display, the
   area on it with the overlay's edge (1px white, a 0.5px black line outside), a black veil at 42 %
   outside it, and the size in a DM Mono chip 3px inside its top-left corner. */
.kr-thumb__frame {
  position: relative;
  display: block;
  overflow: hidden;
}

.kr-thumb__image .kr-thumb__frame img {
  position: absolute;
  inset: 0;
  object-fit: fill;
}

.kr-thumb__area {
  position: absolute;
  box-sizing: border-box;
  border: 1px solid var(--text-on-color);
  box-shadow:
    0 0 0 0.5px color-mix(in srgb, var(--text-on-light) 70%, transparent),
    0 0 0 999px color-mix(in srgb, var(--text-on-light) 42%, transparent);
}

.kr-thumb__size {
  position: absolute;
  inset-block-start: 3px;
  inset-inline-start: 3px;
  max-inline-size: calc(100% - 6px);
  padding: 0 3px;
  border-radius: var(--radius-xs);
  overflow: hidden;
  background: color-mix(in srgb, var(--text-on-light) 62%, transparent);
  color: var(--text-on-color);
  font: 400 10px/12px var(--font-mono);
  white-space: nowrap;
}

.kr-source-picker__note {
  margin: 0;
  color: var(--text-secondary);
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
}

/* The two channel columns of Sources (DESIGN_SPEC 4.2). Each column fills its half and centers its
   parts itself: a column sized to its content would grow to the width of a long device name and
   spill out of its half, over the other column and past the edge of the window. */
.kr-source-picker__channels {
  display: grid;
  flex: none;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-5);
  align-items: start;
  justify-items: stretch;
}

/* Windows High Contrast turns backgrounds into the canvas color: the tile gets a border, so that it
   is a tile, and the chosen one keeps its outline in the selection color. */
@media (forced-colors: active) {
  .kr-thumb__image {
    border: 1px solid ButtonBorder;
  }

  .kr-thumb.is-selected .kr-thumb__image,
  .kr-thumb:focus-visible .kr-thumb__image {
    outline-color: Highlight;
  }

  .kr-source-picker__grid[data-hidden] {
    mask-image: none;
  }
}
</style>
