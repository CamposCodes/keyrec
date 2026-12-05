<!--
  Idle (UI-06, DESIGN_SPEC 4.1, Jornada v19 prototype): 360×236. Header with the full Wordmark and
  its tagline, ⚙ and ✕, then a hairline; the source summary in a well (opens Sources); the MIC and
  SYS rows, pin, label and device on the left and the meter on the right; REC (lg red cap), "Start recording" and the hotkey.
  An unavailable system audio (capture.caps) disables the pin, cuts the meter and puts the reason in
  place of the device name.
-->
<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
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

onMounted(() => {
  window.keyrec.sources
    .list({ thumbnails: false })
    .then((list) => {
      sources.value = list.sources
    })
    .catch(() => undefined)
})

const kindLabel = computed(() => t(`keycap.source.${snapshot.value.source.kind}`))
const sourceName = computed(() => {
  const { kind, id } = snapshot.value.source
  if (kind === 'region') return t('capture.idle.regionName')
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
      <Wordmark />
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
    <div class="kr-idle__rule" aria-hidden="true" />

    <div class="kr-idle__body kr-veilable">
      <button
        type="button"
        class="kr-idle__source"
        :aria-label="t('capture.idle.sourceButton', { kind: kindLabel, name: sourceName })"
        :disabled="blocked"
        @click="send('selectSource')"
      >
        <span class="kr-view__label">{{ kindLabel }}</span>
        <span class="kr-idle__dot" aria-hidden="true">·</span>
        <b>{{ sourceName }}</b>
        <Icon name="chevron-down" />
      </button>

      <div class="kr-idle__row">
        <PinSwitch
          :model-value="micOn"
          size="sm"
          :label="t('capture.idle.micName')"
          :disabled="blocked"
          @update:model-value="setMic"
        />
        <span class="kr-view__label kr-idle__tag">{{ t('capture.idle.mic') }}</span>
        <span class="kr-idle__device">{{ t('capture.idle.defaultMic') }}</span>
        <span class="kr-idle__pair">
          <LevelMeter
            :level="levels.mic.level.value"
            :peak="levels.mic.peak.value"
            :muted="!micOn || blocked"
            :label="t('capture.pill.level')"
          />
        </span>
      </div>

      <div class="kr-idle__row" :class="{ 'is-unavailable': sysReason !== null }">
        <PinSwitch
          :model-value="sysOn"
          size="sm"
          :label="t('capture.idle.sysName')"
          :disabled="blocked || sysReason !== null"
          @update:model-value="setSys"
        />
        <span class="kr-view__label kr-idle__tag">{{ t('capture.idle.sys') }}</span>
        <span class="kr-idle__device" :class="{ 'is-reason': sysReason !== null }">{{
          sysReason ?? t('capture.idle.systemAudio')
        }}</span>
        <span class="kr-idle__pair">
          <span class="kr-idle__meter" :class="{ 'is-cut': sysReason !== null }">
            <LevelMeter
              :level="levels.system.level.value"
              :peak="levels.system.peak.value"
              :muted="!sysOn || blocked"
              :label="sysReason === null ? t('capture.pill.level') : t('capture.unavailable.label')"
            />
            <svg
              v-if="sysReason !== null"
              class="kr-idle__cut"
              viewBox="0 0 58 16"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path class="kr-idle__cut-gap" d="M-1 15 59 1" />
              <path class="kr-idle__cut-line" d="M-1 15 59 1" />
            </svg>
          </span>
        </span>
      </div>
    </div>

    <div class="kr-idle__foot">
      <Keycap
        class="kr-veilable"
        variant="red-rec"
        size="lg"
        :disabled="blocked"
        :aria-label="t('capture.idle.startName')"
        @click="send('toggleRecording')"
        >{{ t('capture.idle.rec') }}</Keycap
      >
      <b class="kr-idle__start">{{
        blocked ? t('capture.idle.noSpace') : t('capture.idle.start')
      }}</b>
      <span class="kr-view__mono kr-veilable">{{ shortcut }}</span>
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

.kr-idle__rule {
  flex: none;
  block-size: 1px;
  margin-inline: calc(-1 * var(--space-6));
  background: var(--border-hairline);
}

/* The source sits in a well (prototype .sel): the kind as a label, a dot, the name and a chevron. */
.kr-idle__source {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  block-size: 26px;
  margin: 0;
  padding: 0 var(--space-3);
  border: 0;
  border-radius: var(--radius-sm);
  background:
    linear-gradient(var(--surface-sunken), var(--surface-sunken)), var(--surface-well-base);
  color: var(--text-secondary);
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.kr-idle__dot {
  color: var(--text-tertiary);
}

.kr-idle__source b {
  flex: 1;
  min-inline-size: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kr-idle__source:focus-visible {
  border-radius: var(--radius-xs);
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.kr-idle__row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-block-size: 28px;
}

.kr-idle__tag {
  inline-size: 28px;
  flex: none;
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

.kr-idle__meter {
  position: relative;
  display: inline-flex;
}

.kr-idle__cut {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  overflow: visible;
}

.kr-idle__cut path {
  fill: none;
}

.kr-idle__cut-gap {
  stroke: var(--surface-popup-solid);
  stroke-width: 4.5;
}

.kr-idle__cut-line {
  stroke: var(--text-secondary);
  stroke-width: 1.5;
  stroke-linecap: round;
}

.kr-idle__foot {
  display: flex;
  align-items: center;
  gap: var(--space-5);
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
