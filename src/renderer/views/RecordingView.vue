<!--
  Recording pill (UI-06, DESIGN_SPEC 4.4 and 4.5 v1.6.7, Jornadas 10, 11 and 13): 280×48, padding
  0 16 at both ends (Surface). Main controls at the two ends, the focus on the right: [II] (or [▶]
  when paused) at the far left, then ⋯, the readouts in the middle (the timer, the merged 8-bar meter
  and, 4px after it, the flat mic mute button), and the lit [■] (the recording light and the stop
  button) at the far right, pushed there by an auto margin. The pill is a drag region except its
  controls. Paused: the light goes off, the timer blinks, the meter stays empty, and screen readers
  hear "Paused" from a polite live region.

  Mic mute (4.4): an IconButton in its toggle form (3.9) with the fixed label "Mute microphone";
  live (`mic`), muted (`mic-off`, sunk, aria-pressed) or unavailable (the mic was off in Idle or went
  away: `mic-off` at 40 %, disabled). The global hotkey `hotkeys.micMute` does the same from anywhere.
  The meter shows only what goes into the file: with every input muted it is in the muted state.

  The ⋯ menu (224 px, Jornada 10): Mute mic (with its hint), Mute system, Add marker (disabled while
  paused), Keep controls open (a menuitemcheckbox, ✓ at the right) and Discard…, which asks first
  under the pill (the alert of Jornada 11, 3.7: hold DISCARD 600 ms; the ✕ and Esc keep recording).

  Controls kept open (direction C, `pill.controls` = `expanded`): Mute system, Add marker, a hairline
  and Discard… join the row, the pill is 392 wide (main widens the window, App.vue the surface) and
  the ⋯ becomes Collapse controls. Esc does not collapse them. The choice is a setting, so the next
  recording starts as this one ends.
-->
<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useId, watch } from 'vue'
import Icon from '../components/composite/Icon.vue'
import Menu from '../components/composite/Menu.vue'
import type { MenuEntry } from '../components/composite/types'
import { useToasts } from '../components/composite/useToasts'
import Keycap from '../components/keycap/Keycap.vue'
import IconButton from '../components/primitives/IconButton.vue'
import LevelMeter from '../components/primitives/LevelMeter.vue'
import Timer from '../components/primitives/Timer.vue'
import { useLevels } from '../composables/useLevels'
import { elapsedOf, useRecording } from '../composables/useRecording'
import { formatShortcut, usePopupContext } from '../composables/usePopupContext'
import { useFormat, useT } from '../i18n'

const props = withDefaults(defineProps<{ paused?: boolean }>(), { paused: false })
const t = useT()
const { snapshot, send } = useRecording()
const elapsed = computed(() => elapsedOf(snapshot.value, Date.now()))

const format = useFormat()
const { settings, caps, update } = usePopupContext()
const { show, dismiss } = useToasts()
const api = window.keyrec.recording

/** The mic button (4.4): live, muted, or unavailable (off in Idle, or disconnected). */
const micState = computed<'live' | 'muted' | 'off'>(() =>
  !snapshot.value.micAvailable ? 'off' : snapshot.value.micMuted ? 'muted' : 'live',
)
const systemLive = computed(() => snapshot.value.systemAvailable && !snapshot.value.systemMuted)
/** Nothing goes into the file: the meter shows the muted state of 3.3 (not while paused). */
const silent = computed(() => micState.value !== 'live' && !systemLive.value)

// One meter for the pill: the louder of the inputs that go into the file.
const { mic, system } = useLevels()
const level = computed(() =>
  props.paused
    ? 0
    : Math.max(
        micState.value === 'live' ? mic.level.value : 0,
        systemLive.value ? system.level.value : 0,
      ),
)
const peak = computed(() =>
  props.paused
    ? 0
    : Math.max(
        micState.value === 'live' ? mic.peak.value : 0,
        systemLive.value ? system.peak.value : 0,
      ),
)

const expanded = computed(() => settings.value?.pill.controls === 'expanded')
const groupId = useId()
const menuOpen = ref(false)
const more = ref<{ $el: HTMLElement } | null>(null)
const collapseButton = ref<{ $el: HTMLElement } | null>(null)

/** The time of the marker just added, shown for a moment in place of the meter. */
const marker = ref<string | null>(null)
let markerTimer: ReturnType<typeof setTimeout> | undefined
/** What the live region says after a mute or the controls changed (DESIGN_SPEC 6). */
const announcement = ref<string | null>(null)
let discardToast: number | undefined
onUnmounted(() => {
  clearTimeout(markerTimer)
  if (discardToast !== undefined) dismiss(discardToast)
})

const platform = computed(() => caps.value?.platform)
const accelerator = (action: 'marker' | 'micMute', fallback: string): string =>
  settings.value?.hotkeys[action] ?? fallback
const micAccelerator = computed(() => accelerator('micMute', 'CommandOrControl+Shift+U'))
const markerAccelerator = computed(() => accelerator('marker', 'CommandOrControl+Shift+M'))
const micKeys = computed(() => formatShortcut(micAccelerator.value, platform.value))
const markerKeys = computed(() => formatShortcut(markerAccelerator.value, platform.value))
const ariaKeys = (value: string): string => value.replace('CommandOrControl', 'Control')

const micTitle = computed(() =>
  micState.value === 'off'
    ? t('capture.pill.micUnavailable')
    : t(micState.value === 'muted' ? 'capture.pill.unmuteMicTitle' : 'capture.pill.muteMicTitle', {
        keys: micKeys.value,
      }),
)

const items = computed<MenuEntry[]>(() => [
  {
    id: 'mute-mic',
    label: t(snapshot.value.micMuted ? 'capture.pill.unmuteMic' : 'capture.pill.muteMic'),
    shortcut: micKeys.value,
    keyshortcuts: ariaKeys(micAccelerator.value),
    disabled: micState.value === 'off',
  },
  {
    id: 'mute-system',
    label: t(snapshot.value.systemMuted ? 'capture.pill.unmuteSystem' : 'capture.pill.muteSystem'),
    disabled: !snapshot.value.systemAvailable,
  },
  {
    id: 'marker',
    label: t('capture.pill.marker'),
    shortcut: markerKeys.value,
    keyshortcuts: ariaKeys(markerAccelerator.value),
    disabled: props.paused,
  },
  { type: 'separator' },
  {
    id: 'keep-open',
    type: 'checkbox',
    checkAt: 'end',
    label: t('capture.pill.keepOpen'),
    checked: expanded.value,
  },
  { type: 'separator' },
  { id: 'discard', label: t('capture.pill.discard') },
])

// The mutes are announced whoever changed them: the button, the menu or the global hotkey.
watch(
  () => snapshot.value.micMuted,
  (muted) => {
    announcement.value = t(muted ? 'capture.pill.micMuted' : 'capture.pill.micOn')
  },
)
watch(
  () => snapshot.value.systemMuted,
  (muted) => {
    announcement.value = t(muted ? 'capture.pill.systemMuted' : 'capture.pill.systemOn')
  },
)
watch(
  () => props.paused,
  () => {
    announcement.value = null
  },
)

async function toggleMic(): Promise<void> {
  if (micState.value === 'off') return
  await api.setMicMuted({ muted: !snapshot.value.micMuted }).catch(() => undefined)
}

async function toggleSystem(): Promise<void> {
  if (!snapshot.value.systemAvailable) return
  await api.setSystemMuted({ muted: !snapshot.value.systemMuted }).catch(() => undefined)
}

function flashMarker(atMs: number): void {
  marker.value = format.clock(atMs)
  clearTimeout(markerTimer)
  markerTimer = setTimeout(() => {
    marker.value = null
  }, 2000)
}

async function addMarker(): Promise<void> {
  if (props.paused) return
  const added = await api.addMarker().catch(() => null)
  if (added) flashMarker(added.atMs)
}

// The global hotkey adds one in main (DESIGN_SPEC 5): the pill flashes it the same way.
const stopMarkers = api.onMarker(({ atMs }) => {
  flashMarker(atMs)
})
onUnmounted(stopMarkers)

/** Keep controls open, or Collapse controls: saved as `pill.controls`, which main follows too. */
async function setExpanded(next: boolean): Promise<void> {
  await update({ pill: { controls: next ? 'expanded' : 'compact' } })
  announcement.value = t(next ? 'capture.pill.controlsOpen' : 'capture.pill.controlsCollapsed')
  await nextTick()
  // Opening moves the focus to Collapse controls; collapsing gives it back to the ⋯.
  ;(next ? collapseButton.value : more.value)?.$el.focus()
}

/** Discard… asks first, under the pill (Jornada 11, DESIGN_SPEC 3.7). */
function askDiscard(): void {
  if (discardToast !== undefined) return
  discardToast = show({
    // No icon: a warning's amber light says it (DESIGN_SPEC 3.7, point 20).
    tone: 'warning',
    title: t('capture.pill.discardTitle'),
    message: t('capture.pill.discardBody', { time: format.clock(elapsed.value) }),
    actionLabel: t('capture.pill.discardConfirm'),
    actionDeletes: true,
    onAction: () => {
      discardToast = undefined
      void discard()
    },
    close: true,
    closeLabel: t('capture.pill.keepRecording'),
    onClose: () => {
      discardToast = undefined
    },
    duration: 0,
    hold: true,
    hint: t('capture.pill.escKeeps'),
    dialog: true,
  })
}

async function onMenu(id: string): Promise<void> {
  if (id === 'mute-mic') await toggleMic()
  else if (id === 'mute-system') await toggleSystem()
  else if (id === 'marker') await addMarker()
  else if (id === 'keep-open') await setExpanded(!expanded.value)
  else if (id === 'discard') askDiscard()
}

async function discard(): Promise<void> {
  try {
    await api.discard()
    show({
      // Info (DESIGN_SPEC 3.7): the light off, no control, gone after 4 s.
      tone: 'info',
      title: t('capture.pill.discarded'),
      message: t('capture.pill.discardedBody'),
    })
  } catch {
    // Still recording: the pill stays as it was.
  }
}
</script>

<template>
  <section class="kr-pill" :class="{ 'is-paused': props.paused, 'kr-pill--open': expanded }">
    <Keycap
      v-if="props.paused"
      size="sm"
      compact
      :aria-label="t('capture.pill.resume')"
      @click="send('togglePause')"
      ><Icon name="play" :size="12"
    /></Keycap>
    <Keycap
      v-else
      size="sm"
      compact
      :aria-label="t('capture.pill.pause')"
      @click="send('togglePause')"
      ><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="currentColor">
        <rect x="1.5" y="1" width="2.5" height="8" rx=".6" />
        <rect x="6" y="1" width="2.5" height="8" rx=".6" /></svg
    ></Keycap>
    <IconButton
      v-if="expanded"
      ref="collapseButton"
      class="kr-pill__collapse"
      :label="t('capture.pill.collapse')"
      :title="t('capture.pill.collapse')"
      aria-expanded="true"
      :aria-controls="groupId"
      @click="setExpanded(false)"
    >
      <Icon name="chevrons-right-left" />
    </IconButton>
    <Menu
      v-else
      v-model:open="menuOpen"
      :items="items"
      :label="t('capture.pill.menu')"
      @select="onMenu"
    >
      <template #trigger="{ attrs }">
        <IconButton ref="more" v-bind="attrs" class="kr-pill__more" :label="t('capture.pill.more')">
          <Icon name="more" />
        </IconButton>
      </template>
    </Menu>
    <Timer :elapsed-ms="elapsed" :state="props.paused ? 'paused' : 'running'" size="sm" />
    <span v-if="marker" class="kr-pill__marker" aria-hidden="true"
      ><Icon name="flag" :size="14" />{{ marker }}</span
    >
    <LevelMeter
      v-else
      :bars="8"
      size="sm"
      :level="level"
      :peak="peak"
      :muted="silent && !props.paused"
      :label="t('capture.pill.level')"
    />
    <IconButton
      class="kr-pill__mic"
      :label="t('capture.pill.muteMicLabel')"
      :title="micTitle"
      :pressed="micState === 'muted'"
      :disabled="micState === 'off'"
      :aria-keyshortcuts="ariaKeys(micAccelerator)"
      @click="toggleMic"
    >
      <Icon :name="micState === 'live' ? 'mic' : 'mic-off'" />
    </IconButton>
    <span
      v-if="expanded"
      :id="groupId"
      class="kr-pill__controls"
      role="group"
      :aria-label="t('capture.pill.moreControls')"
    >
      <IconButton
        :label="t('capture.pill.muteSystemLabel')"
        :title="
          t(
            snapshot.systemMuted
              ? 'capture.pill.unmuteSystemTitle'
              : 'capture.pill.muteSystemLabel',
          )
        "
        :pressed="snapshot.systemMuted"
        :disabled="!snapshot.systemAvailable"
        @click="toggleSystem"
      >
        <Icon :name="snapshot.systemMuted ? 'volume-x' : 'volume'" />
      </IconButton>
      <IconButton
        :label="t('capture.pill.marker')"
        :title="t('capture.pill.markerTitle', { keys: markerKeys })"
        :aria-keyshortcuts="ariaKeys(markerAccelerator)"
        :disabled="props.paused"
        @click="addMarker"
      >
        <Icon name="flag" />
      </IconButton>
      <i class="kr-pill__sep" aria-hidden="true" />
      <IconButton
        :label="t('capture.pill.discardRecording')"
        :title="t('capture.pill.discard')"
        @click="askDiscard"
      >
        <Icon name="trash-2" />
      </IconButton>
    </span>
    <span class="kr-sr-only" aria-live="polite">{{
      marker
        ? t('capture.pill.markerAdded', { time: marker })
        : (announcement ?? (props.paused ? t('capture.pill.paused') : t('capture.pill.recording')))
    }}</span>
    <Keycap
      class="kr-pill__end"
      size="sm"
      compact
      variant="red-rec"
      :lit="!props.paused"
      :aria-label="t('capture.pill.stop')"
      @click="send('toggleRecording')"
      ><Icon name="square" :size="12"
    /></Keycap>
  </section>
</template>

<style>
.kr-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  block-size: 100%;
  font: var(--type-body);
}

.kr-pill > * {
  flex: none;
}

/* The [■] sits at the far end. An auto margin, not a spacer element: a spacer would cost two gaps,
   and the pill needs those 6px for its 16px end padding (DESIGN_SPEC 4.4). The section in the
   selector outweighs the scoped margin: 0 of Keycap. */
section.kr-pill > .kr-pill__end {
  margin-inline-start: auto;
}

/* 4px between the meter and the mic mute: they read as a pair (bundle.css `.pill .meter+.iconbtn`). */
.kr-pill > .kr-level-meter + .kr-pill__mic,
.kr-pill > .kr-pill__marker + .kr-pill__mic {
  margin-inline-start: -2px;
}

/* The muted state of 3.3: nothing goes into the file, the bars on the track at 50 %, no stroke. */
.kr-pill .kr-level-meter--muted .kr-level-meter__bar {
  opacity: 0.5;
}

/* The marker just added, for 2 s in place of the meter: the flag of Add marker (DESIGN_SPEC 4.4,
   the asset index of 3.9) and its time. */
.kr-pill__marker {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font: var(--type-mono);
  color: var(--text-secondary);
}

/* The controls kept open (direction C): 4px after the mic, the same 6px gap inside. */
.kr-pill__controls {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-inline-start: 4px;
  animation: kr-pill-controls-in 120ms ease-out 60ms both;
}

.kr-pill__controls > * {
  flex: none;
}

/* The 1 × 16 hairline before Discard…: in light, the 3:1 of a line between controls
   (border-control, v1.6.15; nothing more in dark). */
.kr-pill__sep {
  inline-size: 1px;
  block-size: 16px;
  background: var(--border-hairline);
  box-shadow:
    inset 0 0 0 100px var(--border-hairline),
    inset 0 0 0 100px var(--border-control);
}

@keyframes kr-pill-controls-in {
  from {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .kr-pill__controls {
    animation: none;
  }
}
</style>
