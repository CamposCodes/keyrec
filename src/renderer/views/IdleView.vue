<!--
  Idle (UI-06, DESIGN_SPEC 4.1, Jornada 05 v21): 360×236. Header with the compact Wordmark (no
  tagline) and its opening (once per launch; then the C stays lit and still), ⚙ and ✕ 8px apart. The source summary is a light line, not a well: the icon of the
  source kind (monitor, app-window, scan), "Kind · Name" and a chevron; it opens Sources. The MIC
  and SYS rows: label and device on the left, the pin beside its meter on the right. Footer:
  "Start recording" over the hotkey on the left, REC (lg red cap) at the right edge, where the
  primary action sits (DESIGN_SPEC 3.1). A channel that is off has its meter crossed by a grey
  stroke; an unavailable system audio (capture.caps) disables the pin, cuts the meter (the stroke in
  text.secondary) and puts the word "Unavailable" in place of the device name, with the reason as
  its tooltip and as the description of the pin (2026-12-14, point 8). The MIC and SYS labels are
  the <label>s of their pins: a click on one flips the channel as the pin does (point 17), with the
  pin as the one control for assistive technology and the keyboard.
-->
<script setup lang="ts">
import { computed, onMounted, shallowRef, useId } from 'vue'
import type { CaptureSource } from '../../shared/ipc/capture-sources'
import Icon from '../components/composite/Icon.vue'
import PinSwitch from '../components/hardware/PinSwitch.vue'
import Keycap from '../components/keycap/Keycap.vue'
import Wordmark from '../components/keycap/Wordmark.vue'
import IconButton from '../components/primitives/IconButton.vue'
import LevelMeter from '../components/primitives/LevelMeter.vue'
import { useLevels } from '../composables/useLevels'
import { useRecording } from '../composables/useRecording'
import { formatShortcut, usePopupContext } from '../composables/usePopupContext'
import { unavailableReason } from '../composables/unavailable'
import { useT } from '../i18n'

const t = useT()
const { snapshot, send } = useRecording()
const { settings, caps, update } = usePopupContext()
const sources = shallowRef<readonly CaptureSource[]>([])
const levels = useLevels()
const sysReasonId = useId()
const micSwitchId = useId()
const sysSwitchId = useId()

onMounted(() => {
  window.keyrec.sources
    .list({ thumbnails: false })
    .then((list) => {
      sources.value = list.sources
    })
    .catch(() => undefined)
})

const kindLabel = computed(() => t(`keycap.source.${snapshot.value.source.kind}`))
const KIND_ICON = { screen: 'monitor', window: 'app-window', region: 'scan' } as const
const kindIcon = computed(() => KIND_ICON[snapshot.value.source.kind])
const sourceName = computed(() => {
  const { kind, id } = snapshot.value.source
  // A kept area reads as its size in physical pixels, as on its tile in Sources (DESIGN_SPEC 4.2).
  if (kind === 'region') {
    const area = snapshot.value.region
    return area === null
      ? t('capture.idle.regionName')
      : `${String(area.width)} × ${String(area.height)}`
  }
  const found = sources.value.find((item) => item.id === id)
  if (found) return found.name
  const first = sources.value.find((item) => item.kind === kind)
  if (kind === 'window') return t('capture.idle.defaultWindow')
  return first?.name ?? t('capture.idle.defaultScreen')
})

const micOn = computed(() => settings.value?.capture.micEnabled ?? true)
const sysReason = computed(() => unavailableReason(t, caps.value))
const sysOn = computed(
  () => sysReason.value === null && (settings.value?.capture.systemAudioEnabled ?? true),
)
const shortcut = computed(() =>
  formatShortcut(
    settings.value?.hotkeys.startStop ?? 'CommandOrControl+Shift+R',
    caps.value?.platform,
  ),
)
const blocked = computed(() => snapshot.value.error === 'CAP_E_DISK_LOW')

function setMic(on: boolean): void {
  void update({ capture: { micEnabled: on } })
}
function setSys(on: boolean): void {
  void update({ capture: { systemAudioEnabled: on } })
}
</script>

<template>
  <section class="kr-view kr-idle" :class="{ 'is-blocked': blocked }">
    <header class="kr-view__hdr">
      <Wordmark compact opening />
      <span class="kr-view__tools">
        <IconButton
          class="kr-veilable"
          :label="t('capture.idle.settings')"
          :disabled="blocked"
          @click="send('openSettings')"
        >
          <Icon name="settings" />
        </IconButton>
        <IconButton :label="t('capture.idle.close')" @click="send('hide')">
          <Icon name="x" />
        </IconButton>
      </span>
    </header>

    <div class="kr-idle__body kr-veilable">
      <button
        type="button"
        class="kr-idle__source"
        :aria-label="t('capture.idle.sourceButton', { kind: kindLabel, name: sourceName })"
        :disabled="blocked"
        @click="send('selectSource')"
      >
        <Icon :name="kindIcon" />
        <b class="kr-idle__source-name">{{ kindLabel }} · {{ sourceName }}</b>
        <Icon name="chevron-down" />
      </button>

      <div class="kr-idle__row">
        <label
          class="kr-view__label kr-idle__tag"
          :class="{ 'is-disabled': blocked }"
          :for="micSwitchId"
          >{{ t('capture.idle.mic') }}</label
        >
        <span class="kr-idle__device">{{ t('capture.idle.defaultMic') }}</span>
        <span class="kr-idle__pair">
          <PinSwitch
            :id="micSwitchId"
            :model-value="micOn"
            size="sm"
            :label="t('capture.idle.micName')"
            :disabled="blocked"
            @update:model-value="setMic"
          />
          <LevelMeter
            :level="levels.mic.level.value"
            :peak="levels.mic.peak.value"
            :muted="!micOn || blocked"
            :off="!micOn"
            :label="t('capture.pill.level')"
          />
        </span>
      </div>

      <div class="kr-idle__row" :class="{ 'is-unavailable': sysReason !== null }">
        <label
          class="kr-view__label kr-idle__tag"
          :class="{ 'is-disabled': blocked || sysReason !== null }"
          :for="sysSwitchId"
          >{{ t('capture.idle.sys') }}</label
        >
        <span
          class="kr-idle__device"
          :class="{ 'is-unavailable': sysReason !== null }"
          :title="sysReason ?? undefined"
          >{{
            sysReason === null ? t('capture.idle.systemAudio') : t('capture.unavailable.label')
          }}</span
        >
        <span v-if="sysReason !== null" :id="sysReasonId" class="sr-only">{{ sysReason }}</span>
        <span class="kr-idle__pair">
          <PinSwitch
            :id="sysSwitchId"
            :model-value="sysOn"
            size="sm"
            :label="t('capture.idle.sysName')"
            :disabled="blocked || sysReason !== null"
            :aria-describedby="sysReason === null ? undefined : sysReasonId"
            @update:model-value="setSys"
          />
          <LevelMeter
            :level="levels.system.level.value"
            :peak="levels.system.peak.value"
            :muted="!sysOn || blocked"
            :off="!sysOn && sysReason === null"
            :cut="sysReason !== null"
            :label="sysReason === null ? t('capture.pill.level') : t('capture.unavailable.label')"
          />
        </span>
      </div>
    </div>

    <div class="kr-idle__foot">
      <div class="kr-idle__action-label">
        <b class="kr-idle__start">{{
          blocked ? t('capture.idle.noSpace') : t('capture.idle.start')
        }}</b>
        <span class="kr-view__mono kr-veilable">{{ shortcut }}</span>
      </div>
      <Keycap
        class="kr-veilable"
        variant="red-rec"
        size="lg"
        :disabled="blocked"
        :aria-label="t('capture.idle.startName')"
        @click="send('toggleRecording')"
        >{{ t('capture.idle.rec') }}</Keycap
      >
    </div>
  </section>
</template>

<style>
.kr-idle {
  gap: var(--space-4);
}

.kr-idle__body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.kr-idle .kr-view__hdr {
  min-block-size: 28px;
  margin: 0;
}
/* A row with a pin is 32px, the height of the lever's hit box (36x30, 32px tall to the pointer), so
   the MIC and SYS boxes never overlap (DESIGN_SPEC 3.5, 4.1). */
.kr-idle .kr-idle__row {
  min-block-size: 32px;
}
.kr-idle__action-label {
  display: grid;
  gap: var(--space-2);
  min-inline-size: 0;
}
.kr-idle__source {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  block-size: 26px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.kr-idle__source-name {
  flex: 1;
  min-inline-size: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kr-idle__source:focus-visible {
  border-radius: var(--radius-xs);
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.kr-idle__row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-block-size: 28px;
}

.kr-idle__tag {
  position: relative;
  inline-size: 28px;
  flex: none;
  cursor: pointer;
  user-select: none;
}

/* The label flips its channel through the pin (point 17): a hit area 24px tall and 4px wider than
   the label on each side (DESIGN_SPEC 6), laid around it so the row keeps its layout. */
.kr-idle__tag::before {
  content: '';
  position: absolute;
  inset-block: calc(50% - 12px);
  inset-inline: calc(var(--space-2) * -1);
}

.kr-idle__tag.is-disabled {
  cursor: default;
}

@media (hover: hover) and (pointer: fine) {
  .kr-idle__tag:not(.is-disabled):hover {
    color: var(--text-primary);
  }
}

.kr-idle__row.is-unavailable .kr-idle__tag {
  color: var(--text-secondary);
}

.kr-idle__device {
  flex: 1;
  min-inline-size: 0;
  overflow: hidden;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kr-idle__pair {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-4);
}

.kr-idle__foot {
  display: flex;
  align-items: center;
  gap: var(--space-5);
  justify-content: space-between;
  margin-block-start: auto;
}

.kr-idle__start {
  flex: 1;
  font: var(--type-title);
  letter-spacing: var(--type-title-tracking);
  color: var(--text-primary);
}

/* Not enough disk (DESIGN_SPEC 4.1): a veil of the popup colour over everything but the label and ✕. */
.kr-idle.is-blocked .kr-veilable {
  position: relative;
}

.kr-idle.is-blocked .kr-veilable::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--surface-popup) 78%, transparent);
  pointer-events: none;
}

[data-theme='dark'] .kr-idle.is-blocked .kr-veilable::after {
  background: color-mix(in srgb, var(--surface-popup) 80%, transparent);
}

.kr-idle.is-blocked .kr-idle__start {
  color: var(--text-secondary);
}
</style>
