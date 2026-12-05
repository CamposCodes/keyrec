<!--
  Recording pill (UI-06, DESIGN_SPEC 4.4 and 4.5, Jornada 10/13): 248×48. v1.6.1 order: [II] (or
  [▶] when paused) at the far left, ⋯, the timer (timerSm) and the 8-bar meter in the middle, and the
  lit [■] at the far right: the recording light and the stop button, which breathes while recording
  and goes dark when paused. The pill is a drag region except its controls. Paused: the timer blinks,
  the meter stays empty, and screen readers hear "Paused" from a polite live region.

  The ⋯ menu (Jornada 10): mute or unmute the mic (snapshot.micMuted), add a marker (its time shows
  for a moment in place of the meter) and Discard…, which asks first (Jornada 11). The pill window is
  48px tall, so the question takes the place of the pill's controls instead of opening under it.
-->
<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from 'vue'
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
// One meter for the pill: the louder of the two channels.
const { mic, system } = useLevels()
const level = computed(() => Math.max(mic.level.value, system.level.value))
const peak = computed(() => Math.max(mic.peak.value, system.peak.value))

const format = useFormat()
const { settings, caps } = usePopupContext()
const { show } = useToasts()
const api = window.keyrec.recording
const menuOpen = ref(false)
const confirming = ref(false)
const keep = ref<InstanceType<typeof Keycap> | null>(null)
/** The time of the marker just added, shown for a moment in place of the meter. */
const marker = ref<string | null>(null)
let markerTimer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => {
  clearTimeout(markerTimer)
})

const markerAccelerator = computed(
  () => settings.value?.hotkeys.marker ?? 'CommandOrControl+Shift+M',
)
const items = computed<MenuEntry[]>(() => [
  {
    id: 'mute',
    label: t(snapshot.value.micMuted ? 'capture.pill.unmuteMic' : 'capture.pill.muteMic'),
    icon: snapshot.value.micMuted ? 'mic' : 'mic-off',
  },
  {
    id: 'marker',
    label: t('capture.pill.marker'),
    shortcut: formatShortcut(markerAccelerator.value, caps.value?.platform),
    keyshortcuts: markerAccelerator.value.replace('CommandOrControl', 'Control'),
  },
  { type: 'separator' },
  { id: 'discard', label: t('capture.pill.discard') },
])

async function onMenu(id: string): Promise<void> {
  if (id === 'mute') {
    await api.setMicMuted({ muted: !snapshot.value.micMuted }).catch(() => undefined)
  } else if (id === 'marker') {
    const added = await api.addMarker().catch(() => null)
    if (!added) return
    marker.value = format.clock(added.atMs)
    clearTimeout(markerTimer)
    markerTimer = setTimeout(() => {
      marker.value = null
    }, 2000)
  } else if (id === 'discard') {
    confirming.value = true
    await nextTick()
    ;(keep.value?.$el as HTMLElement | undefined)?.focus()
  }
}

async function discard(): Promise<void> {
  confirming.value = false
  try {
    await api.discard()
    show({
      tone: 'warning',
      title: t('capture.pill.discarded'),
      message: t('capture.pill.discardedBody'),
    })
  } catch {
    // Still recording: the pill stays as it was.
  }
}

function onConfirmKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.preventDefault()
  confirming.value = false
}
</script>

<template>
  <section
    v-if="confirming"
    class="kr-pill kr-pill--confirm"
    role="alertdialog"
    :aria-label="t('capture.pill.discardTitle')"
    @keydown="onConfirmKeydown"
  >
    <b class="kr-pill__question">{{ t('capture.pill.discardTitle') }}</b>
    <span class="kr-pill__spacer" />
    <Keycap ref="keep" size="sm" compact @click="confirming = false">{{
      t('capture.pill.keep')
    }}</Keycap>
    <Keycap size="sm" compact variant="red-rec" @click="discard">{{
      t('capture.pill.discardConfirm')
    }}</Keycap>
  </section>
  <section v-else class="kr-pill" :class="{ 'is-paused': props.paused }">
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
    >
      <svg class="kr-pill__bars" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <rect x="1.5" y="1" width="2.5" height="8" rx=".6" />
        <rect x="6" y="1" width="2.5" height="8" rx=".6" />
      </svg>
    </Keycap>
    <Menu v-model:open="menuOpen" :items="items" :label="t('capture.pill.menu')" @select="onMenu">
      <template #trigger="{ attrs }">
        <IconButton v-bind="attrs" class="kr-pill__more" :label="t('capture.pill.more')">
          <Icon name="more" />
        </IconButton>
      </template>
    </Menu>
    <Timer :elapsed-ms="elapsed" :state="props.paused ? 'paused' : 'running'" size="sm" />
    <span v-if="marker" class="kr-pill__marker" aria-hidden="true">{{
      t('capture.pill.markerShort', { time: marker })
    }}</span>
    <LevelMeter
      v-else
      :bars="8"
      size="sm"
      :level="level"
      :peak="peak"
      :muted="props.paused"
      :label="t('capture.pill.level')"
    />
    <span class="kr-sr-only" aria-live="polite">{{
      marker
        ? t('capture.pill.markerAdded', { time: marker })
        : props.paused
          ? t('capture.pill.paused')
          : t('capture.pill.recording')
    }}</span>
    <span class="kr-pill__spacer" />
    <Keycap
      size="sm"
      compact
      variant="red-rec"
      :lit="!props.paused"
      :aria-label="t('capture.pill.stop')"
      @click="send('toggleRecording')"
      >■</Keycap
    >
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

.kr-pill__spacer {
  flex: 1 1 0;
  min-inline-size: 0;
}

.kr-pill__bars {
  fill: currentcolor;
}

.kr-pill__marker {
  font: var(--type-mono);
  color: var(--text-secondary);
}

.kr-pill__question {
  font-weight: 500;
  white-space: nowrap;
}

.kr-pill__more {
  --kr-icon-button-inline-size: 24px;
}
</style>
