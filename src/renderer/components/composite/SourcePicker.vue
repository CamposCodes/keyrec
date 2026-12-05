<!--
  SourcePicker (UI-12): the body of the Sources screen (DESIGN_SPEC 3.4 and 4.2, "Teclas e canais"):
  order of the Jornada v19 prototype: the CAPTURE label and the mode caps, the grid of screens or
  windows (named for assistive technology only), the two audio channels.
  The header ("Back", "Sources") and the DONE cap belong to the view.

  <SourcePicker v-model:source="source" v-model:source-id="chosen" v-model:mic="mic"
                v-model:system="system" :sources="sources" :picker="picker" :loading="loading"
                @select="onCap" />

  v-model:source     screen, window or region: the latched cap of SegmentedSource
  v-model:source-id  the id of the screen or window that is chosen, or null. Screens and windows come
                     from one list (`sources`); the grid shows the ones of the chosen kind
  sources            `[{ id, kind, name, thumbnail }]`: the `sources` of the capture-sources contract.
                     A source with `thumbnail: null` is a plain tile with its name: the listing
                     without thumbnails comes first (0.15 s) and the full one follows (up to 2.7 s),
                     and the thumbnails appear in the tiles when it does
  picker             `app` (default): our own grid. `portal`: a Wayland session, where the desktop
                     asks which screen to share when recording starts, so there is no grid and the
                     picker says so
  loading            the listing is on its way: the grid is busy, and an empty list is not reported
  v-model:mic, v-model:system
                     the two channels, `{ enabled, deviceId, devices, deviceName?, reading?,
                     disabled?, unavailable? }`, which SourceRow draws. Update events carry the
                     whole object with the change in it
  select             a cap was activated, by click, Enter or Space, even the one that is already
                     chosen (SegmentedSource's event): REGION needs it to open the crosshair overlay

  Region has no grid: the pop-up hides and the overlay takes over. The thumbnails are 148x64,
  radius.sm, with the name in a chip at their bottom left; the chosen one has a 2px `focus` outline 2px out. The images
  of the listing are at most 148x84 and are cropped to the box (object-fit: cover).

  The grid is a radio group with one tab stop: Tab reaches the chosen tile (or the first), the arrow
  keys move the choice and the focus (Left and Up go back, Right and Down forward, and they wrap),
  Home and End jump. When the grid is taller than the room the view leaves it, it scrolls, with a
  6px scrollbar.
-->
<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useT } from '../../i18n'
import SegmentedSource from '../keycap/SegmentedSource.vue'
import type { SourceKind } from '../keycap/types.ts'
import SourceRow from './SourceRow.vue'
import type { AudioChannel, SourceTile } from './types.ts'

const props = withDefaults(
  defineProps<{
    sources?: readonly SourceTile[]
    picker?: 'app' | 'portal'
    loading?: boolean
  }>(),
  { sources: () => [], picker: 'app', loading: false },
)
const source = defineModel<SourceKind>('source', { required: true })
const sourceId = defineModel<string | null>('sourceId', { default: null })
const mic = defineModel<AudioChannel>('mic', { required: true })
const system = defineModel<AudioChannel>('system', { required: true })
const emit = defineEmits<{ select: [source: SourceKind] }>()

const t = useT()
const grid = ref<HTMLElement | null>(null)

// ---------------------------------------------------------------------------------------------
// the grid
// ---------------------------------------------------------------------------------------------

const kind = computed<'screen' | 'window' | null>(() =>
  source.value === 'region' ? null : source.value,
)
const tiles = computed(() => props.sources.filter((tile) => tile.kind === kind.value))
const showGrid = computed(
  () => props.picker === 'app' && kind.value !== null && tiles.value.length > 0,
)
const showEmpty = computed(
  () => props.picker === 'app' && kind.value !== null && tiles.value.length === 0 && !props.loading,
)
const showPortal = computed(() => props.picker === 'portal' && kind.value !== null)

const gridLabel = computed(() =>
  t(kind.value === 'window' ? 'composite.sources.windows' : 'composite.sources.screens'),
)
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
  // The focus follows the choice, once the new tab stop is rendered.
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
      <SegmentedSource v-model="source" @select="emit('select', $event)" />
    </div>

    <div
      v-if="showGrid"
      ref="grid"
      class="kr-source-picker__grid"
      role="radiogroup"
      :aria-label="gridLabel"
      :aria-busy="loading ? 'true' : undefined"
      @keydown="onGridKeydown"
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
        @click="choose(tile)"
      >
        <span class="kr-thumb__image">
          <img v-if="tile.thumbnail !== null" :src="tile.thumbnail" alt="" draggable="false" />
          <span class="kr-thumb__name">{{ tile.name }}</span>
        </span>
      </button>
    </div>
    <p v-else-if="showEmpty" class="kr-source-picker__note" role="status">{{ emptyText }}</p>
    <p v-else-if="showPortal" class="kr-source-picker__note">{{ t('composite.sources.portal') }}</p>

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

.kr-source-picker__label {
  color: var(--text-secondary);
  font: var(--type-label);
  letter-spacing: var(--type-label-tracking);
  text-transform: var(--type-label-transform);
}

/* The grid of screens or windows: two 148px columns, tiles with their names on them. It scrolls
   when the view leaves it less room than it needs. The padding holds the outline of the chosen tile
   (2px plus a 2px offset), which would otherwise be cut at the edges of the scroller; the negative
   margin keeps the tiles where the layout puts them. */
.kr-source-picker__grid {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(2, 148px);
  gap: var(--space-4);
  align-content: start;
  min-block-size: 0;
  margin: calc(var(--space-2) * -1);
  padding: var(--space-2);
  overflow-x: hidden;
  overflow-y: auto;
}

.kr-source-picker__grid::-webkit-scrollbar {
  inline-size: 6px;
}

.kr-source-picker__grid::-webkit-scrollbar-track {
  background: transparent;
}

.kr-source-picker__grid::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: var(--scrollbar-thumb);
}

/* A tile (DESIGN_SPEC 3.4): 148x64, radius.sm, the name at 11px in a chip on it. A button that is a radio. */
.kr-thumb {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  box-sizing: border-box;
  inline-size: 148px;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-secondary);
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  text-align: start;
  cursor: pointer;
  -webkit-app-region: no-drag;
}

.kr-thumb__image {
  position: relative;
  display: block;
  box-sizing: border-box;
  block-size: 64px;
  border-radius: var(--radius-sm);
  overflow: hidden;
  /* Before the thumbnail comes (or when there is none): a quiet gradient of the surface colors. */
  background:
    linear-gradient(135deg, var(--surface-sunken), var(--border-hairline)), var(--surface-well-base);
  box-shadow: inset 0 0 0 0.5px var(--border-hairline);
}

/* The listing fits a thumbnail into 148x84; the tile is 148x64, so it is cropped, not squeezed. */
.kr-thumb__image img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

/* The name sits in a dark chip at the bottom left of the image (prototype .thumb__n). White on the
   70% dark scrim stays above 4.5:1 even over a white thumbnail. */
.kr-thumb__name {
  position: absolute;
  inset-inline-start: 6px;
  inset-block-end: 6px;
  max-inline-size: calc(100% - 12px);
  box-sizing: border-box;
  padding: 2px 6px;
  border-radius: var(--radius-xs);
  background: color-mix(in srgb, var(--text-on-light) 70%, transparent);
  color: var(--text-on-color);
  backdrop-filter: blur(8px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The chosen tile: a 2px `focus` outline, 2px out, and its name in the primary color. */
.kr-thumb.is-selected .kr-thumb__image {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.kr-thumb.is-selected {
  color: var(--text-primary);
}

.kr-source-picker__note {
  margin: 0;
  color: var(--text-secondary);
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
}

/* The two channel columns of Sources (DESIGN_SPEC 4.2). */
.kr-source-picker__channels {
  display: grid;
  flex: none;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-5);
  align-items: start;
  justify-items: center;
}

/* Windows High Contrast turns backgrounds into the canvas color: the tile gets a border, so that it
   is a tile, and the chosen one keeps its outline in the selection color. */
@media (forced-colors: active) {
  .kr-thumb__image {
    border: 1px solid ButtonBorder;
  }

  .kr-thumb.is-selected .kr-thumb__image {
    outline-color: Highlight;
  }
}
</style>
