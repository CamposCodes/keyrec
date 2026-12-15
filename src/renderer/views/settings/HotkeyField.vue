<!--
  HotkeyField (UI-10): one hotkey row of Settings (DESIGN_SPEC 3.9 KeyComboField, 4.8, journey
  screen 18). The label, then the combination as small neutral keycaps. A click records a new one:
  the field says "Press keys…" with a blinking caret, the global hotkeys are suspended while it
  listens (`hotkeys.suspend`), Esc cancels and keeps the old one, and a valid combination is
  emitted as `change`. A caption in warning sits under the row when the combination clashes.

  <HotkeyField :label="t('settings.hotkeys.pause')" accelerator="CommandOrControl+Shift+P"
    platform="darwin" :caption="conflictText" @change="save" />
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId } from 'vue'
import { useT } from '../../i18n'
import Icon from '../../components/composite/Icon.vue'
import Keycap from '../../components/keycap/Keycap.vue'
import type { KeyrecApi } from '../../../shared/ipc/core'
import { acceleratorFromEvent, acceleratorKeys, type KeyPlatform } from './hotkeys'
import '../../features/transcription/messages'

const props = withDefaults(
  defineProps<{
    label: string
    accelerator: string
    platform: KeyPlatform
    caption?: string
    disabled?: boolean
    api?: Pick<KeyrecApi['hotkeys'], 'suspend' | 'resume'>
  }>(),
  { caption: undefined, disabled: false, api: undefined },
)
const emit = defineEmits<{ change: [accelerator: string] }>()

const t = useT()
const captionId = useId()
const recording = ref(false)
const invalid = ref(false)
const field = ref<HTMLButtonElement | null>(null)
const keys = computed(() => acceleratorKeys(props.accelerator, props.platform))
const hotkeys = (): Pick<KeyrecApi['hotkeys'], 'suspend' | 'resume'> =>
  props.api ?? window.keyrec.hotkeys

function onKey(event: KeyboardEvent): void {
  if (!recording.value) return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat) return
  const result = acceleratorFromEvent(event, props.platform)
  if (result.kind === 'pending') return
  if (result.kind === 'invalid') {
    invalid.value = true
    return
  }
  stop()
  if (result.kind === 'combo') emit('change', result.accelerator)
}

function start(): void {
  if (props.disabled || recording.value) return
  recording.value = true
  invalid.value = false
  window.addEventListener('keydown', onKey, true)
  void hotkeys()
    .suspend()
    .catch(() => undefined)
}

function stop(): void {
  if (!recording.value) return
  recording.value = false
  window.removeEventListener('keydown', onKey, true)
  void hotkeys()
    .resume()
    .catch(() => undefined)
}

onBeforeUnmount(stop)

const caption = computed(() => (invalid.value ? t('settings.hotkeys.invalid') : props.caption))
</script>

<template>
  <div class="kr-hotkey">
    <div class="kr-hotkey__row">
      <span class="kr-hotkey__label">{{ label }}</span>
      <!-- The combo in the name is the visible caps, word by word: the name contains what is seen
           (WCAG 2.5.3). -->
      <button
        ref="field"
        type="button"
        class="kr-hotkey__field"
        :class="{ 'is-recording': recording }"
        :disabled="disabled"
        :aria-label="
          recording
            ? t('settings.hotkeys.press')
            : t('settings.hotkeys.change', {
                action: label,
                combo: keys.join(' '),
              })
        "
        :aria-describedby="caption ? captionId : undefined"
        @click="recording ? stop() : start()"
        @blur="stop"
      >
        <span v-if="recording" class="kr-hotkey__press">
          {{ t('settings.hotkeys.press') }}<span class="kr-hotkey__caret" aria-hidden="true" />
        </span>
        <span v-else class="kr-hotkey__keys" aria-hidden="true">
          <!-- A space between the caps (not drawn in the flex row) keeps the words apart in the text
               that the accessible name must contain. -->
          <template v-for="(key, index) in keys" :key="index"
            >{{ index > 0 ? ' ' : '' }}<Keycap size="sm" decorative>{{ key }}</Keycap></template
          >
        </span>
      </button>
    </div>
    <p v-if="caption" :id="captionId" class="kr-hotkey__caption" role="status">
      <Icon name="alert" :size="12" class="kr-hotkey__caption-icon" />
      <span>{{ caption }}</span>
    </p>
  </div>
</template>

<style>
.kr-hotkey__row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-block-size: 36px;
}
.kr-hotkey__label {
  flex: 1;
  min-inline-size: 0;
}
.kr-hotkey__field {
  display: flex;
  align-items: center;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font: var(--type-body);
  cursor: pointer;
}
.kr-hotkey__field:disabled {
  opacity: 0.4;
  cursor: default;
}
.kr-hotkey__keys {
  display: flex;
  gap: var(--space-2);
  pointer-events: none;
}
.kr-hotkey__press {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  box-sizing: border-box;
  block-size: 32px;
  padding: 0 var(--space-5);
  border-radius: var(--radius-sm);
  background: var(--surface-sunken);
  box-shadow: inset 0 0 0 1px var(--focus);
  color: var(--text-secondary);
}
.kr-hotkey__caret {
  inline-size: 2px;
  block-size: 14px;
  background: var(--focus);
  animation: kr-hotkey-caret 1s steps(1) infinite;
}
@keyframes kr-hotkey-caret {
  50% {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .kr-hotkey__caret {
    animation: none;
  }
}
.kr-hotkey__caption {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  margin: calc(-1 * var(--space-1)) 0 0;
  color: var(--text-secondary);
  font: var(--type-caption);
}
.kr-hotkey__caption-icon {
  flex: none;
  margin-block-start: 1px;
  color: var(--ink-warning);
}
</style>
