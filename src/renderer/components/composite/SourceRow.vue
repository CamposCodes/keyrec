<!--
  SourceRow (UI-12): one audio channel of the source picker: a tracked label (MIC, SYSTEM), the pin
  switch that turns it on or off, a level meter and the device that it records, with the menu that
  changes it (DESIGN_SPEC 3.4; the design system's SourceRow). Two of them side by side are the
  channel columns of Sources (4.2). The same channel is a compact row in Idle (4.1).

  <SourceRow v-model:enabled="mic.on" v-model:device-id="mic.device" label="Mic" name="Microphone"
             menu-label="Microphone devices" :devices="devices" :reading="mic.reading" />

  label         the tracked label ("Mic"). Written in natural case: the stylesheet makes it capitals
  name          what the channel is called by assistive technology ("Microphone"): the name of the
                group and of the switch, and the first word of the device button's name. It should
                contain the label, so that "click Mic" finds it
  layout        column (default): label, md pin, meter and device stacked and centered, the box of a
                column of Sources; row: sm pin, label, device and meter on one 28px line, the compact
                row of Idle (the device is plain text there: Idle does not change devices)
  v-model:enabled   the pin: on or off
  v-model:device-id the device that the channel records, the id of one of `devices`
  devices       `[{ id, label }]`. With more than one, the device is a button that opens a menu of
                them (column layout). With one or none it is plain text
  device-name   the text to show when `device-id` is none of `devices` (the system audio has one
                device, "System Audio")
  menu-label    the name of the device menu. Default: `name`
  reading       what the capture meter says: `{ rms, peak }` in dBFS, or null when it says nothing.
                The bars follow it, and see useChannelSignal.ts: a clip LED when the peak goes above
                -1 dBFS, and a "No signal" hint after 5 s below -55 dBFS
  disabled      the pin cannot be switched
  unavailable   why the channel cannot be used here, already translated (the system audio on Linux in
                v1): the pin is off and disabled, the meter is cut (empty bars crossed by a diagonal
                stroke in text.secondary, named "Unavailable", as in Idle: DESIGN_SPEC 3.3, 4.1, 4.2)
                and the word "Unavailable" takes the place of the device, with no menu, in both
                layouts (2026-12-14, point 8). The reason is its tooltip and describes the switch,
                so that the reason of capture.caps can still be told in full

  The label is the <label> of the pin (2026-12-14, point 17): a click on MIC or SYSTEM flips the
  channel as the pin does, through the pin itself, so there is one control for assistive technology
  (the switch, named by `name`) and the keyboard reaches it only on the switch. Its hit area is at
  least 24px, laid around the text without growing the layout box. A disabled pin leaves the label
  inert.

  Off means: the pin down, the meter empty and crossed by a grey stroke (text.tertiary, 2026-12-14,
  point 8), no clip and no hint. The meter is a role="meter" and the clip LED a role="img" named
  "Clipping" while it is lit.
-->
<script setup lang="ts">
import { computed, ref, toRef, useId } from 'vue'
import { useT } from '../../i18n'
import { PinSwitch } from '../hardware'
import LevelMeter from '../primitives/LevelMeter.vue'
import Icon from './Icon.vue'
import Menu from './Menu.vue'
import type { AudioDevice, AudioReading, MenuEntry } from './types.ts'
import { useChannelSignal } from './useChannelSignal.ts'

const props = withDefaults(
  defineProps<{
    label: string
    name: string
    layout?: 'column' | 'row'
    devices?: readonly AudioDevice[]
    deviceName?: string
    menuLabel?: string
    reading?: AudioReading | null
    disabled?: boolean
    unavailable?: string
  }>(),
  {
    layout: 'column',
    devices: () => [],
    deviceName: undefined,
    menuLabel: undefined,
    reading: null,
    disabled: false,
    unavailable: undefined,
  },
)
const enabled = defineModel<boolean>('enabled', { default: false })
const deviceId = defineModel<string | null>('deviceId', { default: null })

const t = useT()
const noteId = useId()
const switchId = useId()
const menuOpen = ref(false)

const isUnavailable = computed(() => props.unavailable !== undefined && props.unavailable !== '')
const on = computed(() => enabled.value && !isUnavailable.value)
const switchDisabled = computed(() => props.disabled || isUnavailable.value)

const { level, peak, clipping, noSignal } = useChannelSignal({
  reading: toRef(props, 'reading'),
  active: on,
})

const shownName = computed(
  () =>
    props.devices.find((device) => device.id === deviceId.value)?.label ??
    props.deviceName ??
    t('composite.sources.noDevice'),
)

const canChoose = computed(
  () => props.layout === 'column' && props.devices.length > 1 && !isUnavailable.value,
)

const menuItems = computed<MenuEntry[]>(() =>
  props.devices.map((device) => ({
    type: 'radio',
    id: device.id,
    label: device.label,
    checked: device.id === deviceId.value,
  })),
)

const note = computed(() => {
  if (isUnavailable.value) return props.unavailable
  return noSignal.value ? t('composite.sources.noSignal') : undefined
})

// The device slot: the word "Unavailable" when the channel cannot be used (its reason is the
// tooltip); in the compact row, also the hint. Only the device name is cut with an ellipsis: the
// word or a hint is read in full.
const replacesDevice = computed(
  () => isUnavailable.value || (props.layout === 'row' && note.value !== undefined),
)
const deviceSlot = computed(() => {
  if (isUnavailable.value) return t('composite.sources.unavailable')
  return replacesDevice.value ? note.value : shownName.value
})
const deviceTitle = computed(() => {
  if (isUnavailable.value) return props.unavailable
  return replacesDevice.value ? undefined : shownName.value
})
// The line under the device of a column, for the "No signal" hint only.
const columnHint = computed(() =>
  props.layout === 'column' && !isUnavailable.value ? note.value : undefined,
)

function chooseDevice(id: string): void {
  deviceId.value = id
}

function setEnabled(value: boolean): void {
  enabled.value = value
}
</script>

<template>
  <div class="kr-source-row" :class="`kr-source-row--${layout}`" role="group" :aria-label="name">
    <label
      class="kr-source-row__label"
      :class="{ 'is-disabled': switchDisabled }"
      :for="switchId"
      >{{ label }}</label
    >
    <span class="kr-source-row__pin">
      <PinSwitch
        :id="switchId"
        :model-value="on"
        :size="layout === 'column' ? 'md' : 'sm'"
        :label="name"
        :disabled="switchDisabled"
        :aria-describedby="isUnavailable ? noteId : undefined"
        @update:model-value="setEnabled"
      />
    </span>
    <span class="kr-source-row__meter">
      <LevelMeter
        :level="level"
        :peak="peak"
        :muted="!on"
        :off="!on && !isUnavailable"
        :cut="isUnavailable"
        :label="
          isUnavailable
            ? t('composite.sources.unavailable')
            : t('composite.sources.level', { channel: name })
        "
      />
      <span
        class="kr-source-row__clip"
        :class="{ 'is-lit': clipping }"
        :role="clipping ? 'img' : undefined"
        :aria-label="clipping ? t('composite.sources.clipping') : undefined"
        :aria-hidden="clipping ? undefined : 'true'"
      />
    </span>
    <Menu
      v-if="canChoose"
      v-model:open="menuOpen"
      class="kr-source-row__menu"
      :items="menuItems"
      :label="menuLabel ?? name"
      side="top"
      @select="chooseDevice"
    >
      <template #trigger="{ attrs }">
        <button
          v-bind="attrs"
          type="button"
          class="kr-source-row__device kr-source-row__device--button"
          :aria-label="t('composite.sources.deviceButton', { channel: name, device: shownName })"
        >
          <span class="kr-source-row__device-name" data-overflow="ellipsis" :title="shownName">{{
            shownName
          }}</span>
          <Icon name="chevron-down" :size="12" />
        </button>
      </template>
    </Menu>
    <span v-else class="kr-source-row__device" :class="{ 'is-unavailable': isUnavailable }">
      <span
        class="kr-source-row__device-name"
        :data-overflow="replacesDevice ? undefined : 'ellipsis'"
        :title="deviceTitle"
        >{{ deviceSlot }}</span
      >
    </span>
    <div v-if="columnHint !== undefined" class="kr-source-row__note" aria-hidden="true">
      <Icon name="alert" :size="12" />
      <span>{{ columnHint }}</span>
    </div>
    <!-- The same words for assistive technology, in a live region that is always there, so that a
         hint that appears is announced. It is also what describes the switch when the channel
         cannot be used. -->
    <span :id="noteId" class="sr-only" role="status">{{ note ?? '' }}</span>
  </div>
</template>

<style>
/* The column of Sources: label, pin, meter, device, stacked and centered (DESIGN_SPEC 3.4). */
.kr-source-row {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  min-inline-size: 0;
}

/* The tracked micro label, in the secondary color (DESIGN_SPEC 2.4 type.label, 6). */
.kr-source-row__label {
  color: var(--text-secondary);
  font: var(--type-label);
  letter-spacing: var(--type-label-tracking);
  text-align: center;
  text-transform: var(--type-label-transform);
}

/* The label flips the channel through its pin (point 17). Its hit area is 24px tall and 4px wider
   than the text on each side (DESIGN_SPEC 6), around the text, so the layout box stays the line of
   the label and the column does not grow. */
.kr-source-row__label {
  position: relative;
  cursor: pointer;
  user-select: none;
}

.kr-source-row__label::before {
  content: '';
  position: absolute;
  inset-block: calc(50% - 12px);
  inset-inline: calc(var(--space-2) * -1);
  min-inline-size: 24px;
}

.kr-source-row__label.is-disabled {
  cursor: default;
}

@media (hover: hover) and (pointer: fine) {
  .kr-source-row__label:not(.is-disabled):hover {
    color: var(--text-primary);
  }
}

.kr-source-row__pin {
  display: inline-flex;
  flex: none;
}

/* The meter, with the clip LED just outside its right edge so that the meter stays centered. */
.kr-source-row__meter {
  position: relative;
  display: inline-flex;
  flex: none;
}

.kr-source-row__clip {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: calc(100% + var(--space-2));
  inline-size: 5px;
  block-size: 5px;
  border-radius: 50%;
  transform: translateY(-50%);
  /* Unlit, it is a bar of the track; lit, it is the REC red, which carries meaning. */
  background: var(--surface-sunken);
  box-shadow: inset 0 0 0 100px var(--meter-track);
  forced-color-adjust: none;
}

.kr-source-row__clip.is-lit {
  background: var(--rec);
  box-shadow: 0 0 4px var(--rec);
}

/* The device: 11px, the secondary color, cut with an ellipsis (DESIGN_SPEC 3.4). */
.kr-source-row__device {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  box-sizing: border-box;
  max-inline-size: 100%;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-secondary);
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
}

/* A device name can be of any length: it is cut at its end with an ellipsis, so that its start is
   always read, which data-overflow="ellipsis" declares (05-test-strategy 4.3). The full name is in
   the button's label and in the tooltip of the name. */
.kr-source-row__device-name {
  min-inline-size: 0;
  overflow: hidden;
  text-align: start;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The anchor of the menu holds the device button. Capped at the width of the channel, so that a long
   name is cut at its end inside the column instead of widening the anchor past it: a nowrap name
   counts in full in the minimum width of whatever box sizes itself to its content. */
.kr-source-row__menu {
  min-inline-size: 0;
  max-inline-size: 100%;
}

/* The button that opens the menu of devices. Its hit area is 28px tall (DESIGN_SPEC 6) while its
   layout box stays 14px, through the padding and the margin that undoes it. The cap of the device
   is widened by the same padding, so that a long name fills the column, centered on it. */
.kr-source-row__device--button {
  max-inline-size: calc(100% + 2 * var(--space-3));
  padding: 7px var(--space-3);
  margin: -7px calc(var(--space-3) * -1);
  border-radius: var(--radius-xs);
  cursor: pointer;
  -webkit-app-region: no-drag;
}

.kr-source-row__device--button .kr-icon {
  flex: none;
}

@media (hover: hover) and (pointer: fine) {
  .kr-source-row__device--button:hover {
    background: var(--surface-sunken);
    color: var(--text-primary);
  }
}

/* The explanation or the hint under the device. It takes a line only while there is something to say. */
.kr-source-row__note {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  max-inline-size: 100%;
  margin: 0;
  color: var(--text-secondary);
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  text-align: center;
}

.kr-source-row__note .kr-icon {
  color: var(--ink-warning);
}

/* The compact row of Idle (DESIGN_SPEC 4.1): sm pin, label, device and meter on a 28px line. The
   order of the parts changes with CSS only: the pin is the one thing that can take the focus. */
.kr-source-row--row {
  flex-direction: row;
  gap: var(--space-4);
  block-size: 28px;
}

.kr-source-row--row .kr-source-row__pin {
  order: 0;
}

.kr-source-row--row .kr-source-row__label {
  order: 1;
  flex: none;
  inline-size: 28px;
  text-align: start;
}

.kr-source-row--row .kr-source-row__device {
  order: 2;
  flex: 1 1 auto;
}

.kr-source-row--row .kr-source-row__meter {
  order: 3;
}

/* In the row the LED sits before the meter, which is at the end of the line. */
.kr-source-row--row .kr-source-row__clip {
  inset-inline-start: auto;
  inset-inline-end: calc(100% + var(--space-2));
}
</style>
