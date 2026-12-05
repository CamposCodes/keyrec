<!--
  Sources (UI-06, DESIGN_SPEC 4.2, Jornada 07): 360×400. "‹ Back  Sources"; the SourcePicker
  (thumbnails, mode caps, the two audio channels); DONE. No Save: every choice holds at once. REGION
  hides the pop-up and opens the crosshair overlay (CAP-08). The system-audio channel is disabled
  with the reason when capture.caps says it is unavailable. After Enter in the overlay the machine is
  back here with the area kept (Jornada 08): REGION stays latched, and REC records that area without
  opening the overlay again. The area holds through DONE, Back and Idle until another source is
  chosen, and REC in Idle records it too.
-->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import type { CaptureSource } from '../../shared/ipc/capture-sources'
import Icon from '../components/composite/Icon.vue'
import SourcePicker from '../components/composite/SourcePicker.vue'
import type { AudioChannel, AudioDevice } from '../components/composite/types'
import Keycap from '../components/keycap/Keycap.vue'
import type { SourceKind } from '../components/keycap/types'
import { useRecording } from '../composables/useRecording'
import { usePopupContext } from '../composables/usePopupContext'
import { unavailableReason } from '../composables/unavailable'
import { useT } from '../i18n'

const t = useT()
const { snapshot, send, chooseSource } = useRecording()
const { settings, caps, update } = usePopupContext()
const sources = shallowRef<readonly CaptureSource[]>([])
const picker = ref<'app' | 'portal'>('app')
const loading = ref(true)
const microphones = shallowRef<readonly AudioDevice[]>([])

async function list(thumbnails: boolean): Promise<void> {
  const answer = await window.keyrec.sources.list({ thumbnails })
  picker.value = answer.picker
  sources.value = answer.sources
}

onMounted(() => {
  void list(false)
    .then(() => list(true))
    .catch(() => undefined)
    .finally(() => {
      loading.value = false
    })
  // Absent in some test environments and insecure contexts.
  const media = navigator.mediaDevices as MediaDevices | undefined
  void media
    ?.enumerateDevices()
    .then((devices) => {
      microphones.value = devices
        .filter((device) => device.kind === 'audioinput' && device.deviceId !== '')
        .map((device, index) => ({
          id: device.deviceId,
          label: device.label || `${t('capture.idle.micName')} ${String(index + 1)}`,
        }))
    })
    .catch(() => undefined)
})

const source = computed<SourceKind>({
  get: () => snapshot.value.source.kind,
  set: () => undefined,
})
const sourceId = computed<string | null>({
  get: () =>
    snapshot.value.source.id ??
    sources.value.find((item) => item.kind === snapshot.value.source.kind)?.id ??
    null,
  set: (id) => {
    const kind = snapshot.value.source.kind === 'window' ? 'window' : 'screen'
    void chooseSource({ kind, id })
  },
})

function onSelect(kind: SourceKind): void {
  void chooseSource({ kind, id: null })
}

const sysReason = computed(() => unavailableReason(t, caps.value))
const mic = computed<AudioChannel>({
  get: () => ({
    enabled: settings.value?.capture.micEnabled ?? true,
    deviceId: settings.value?.capture.micDeviceId ?? microphones.value[0]?.id ?? null,
    devices: microphones.value,
    deviceName: t('capture.idle.defaultMic'),
  }),
  set: (next) => {
    void update({ capture: { micEnabled: next.enabled, micDeviceId: next.deviceId } })
  },
})
const system = computed<AudioChannel>({
  get: () => ({
    enabled: sysReason.value === null && (settings.value?.capture.systemAudioEnabled ?? true),
    deviceId: null,
    devices: [],
    deviceName: t('capture.idle.systemAudio'),
    ...(sysReason.value === null ? {} : { unavailable: sysReason.value }),
  }),
  set: (next) => {
    void update({ capture: { systemAudioEnabled: next.enabled } })
  },
})

// Escape goes back to Idle, as the DONE cap does (SM-06, docs/plan/05-test-strategy.md). A control
// inside the view that uses Escape itself (an open menu) prevents the default, and keeps it.
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.repeat || event.defaultPrevented) return
  event.preventDefault()
  void send('back')
}
onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <section class="kr-view kr-sources">
    <header class="kr-view__hdr kr-sources__hdr">
      <button type="button" class="kr-view__link" @click="send('back')">
        <Icon name="chevron-left" />{{ t('capture.sources.back') }}
      </button>
      <h1 class="kr-view__title">{{ t('capture.sources.title') }}</h1>
    </header>

    <SourcePicker
      v-model:source="source"
      v-model:source-id="sourceId"
      v-model:mic="mic"
      v-model:system="system"
      class="kr-sources__picker"
      :sources="sources"
      :picker="picker"
      :loading="loading"
      @select="onSelect"
    />

    <p v-if="source === 'region'" class="kr-sources__region">
      {{ t('capture.sources.regionKept') }}
    </p>

    <div class="kr-view__foot">
      <Keycap
        v-if="source === 'region'"
        size="act"
        variant="red-rec"
        :aria-label="t('capture.sources.recName')"
        @click="send('toggleRecording')"
        >{{ t('capture.sources.rec') }}</Keycap
      >
      <Keycap size="act" @click="send('back')">{{ t('capture.sources.done') }}</Keycap>
    </div>
  </section>
</template>

<style>
.kr-sources {
  gap: var(--space-4);
}

.kr-view__hdr.kr-sources__hdr {
  justify-content: flex-start;
  gap: var(--space-5);
}

/* The title is centred on the pop-up, as in the prototype (.hdr__title), whatever width Back has. */
.kr-view__hdr.kr-sources__hdr {
  position: relative;
}

.kr-sources__hdr h1 {
  position: absolute;
  inset-inline: 0;
  margin: 0;
  text-align: center;
  pointer-events: none;
}

.kr-sources__region {
  margin: 0;
  font: var(--type-caption);
  color: var(--text-secondary);
}

.kr-sources__picker {
  flex: 1 1 auto;
}
</style>
