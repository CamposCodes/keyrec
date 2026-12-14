<!--
  Sources (UI-06, DESIGN_SPEC 4.2, Jornada 07): 360×428. "‹ Back  Sources"; the SourcePicker (mode
  caps, the grid of displays or windows, the two audio channels); DONE. No Save: every choice holds
  at once. REGION hides the pop-up and opens the crosshair overlay (CAP-08). The system-audio channel
  is disabled with the reason when capture.caps says it is unavailable. After Enter in the overlay
  the machine is back here with the area kept (Jornada 08): REGION stays latched, the grid reads
  Region and draws the area on its display's tile (preview P1), and the footer has the caption and
  DONE only (2026-12-09): there is no REC here, DONE goes back to Idle with the area kept and the REC
  of Idle records it, as for every source. The area holds through DONE, Back and Idle until another
  source is chosen (another display's tile is one: it goes to SCREEN).

  The MIC meter is live while Sources is shown and the microphone is on (2026-12-14, point 6): the
  pop-up measures the chosen microphone with no button (useMicMonitor), and stops when the view goes
  (Back, DONE, a countdown, Settings, REGION) or the pop-up hides, and opens only a microphone the
  OS already lets the app use, so it never prompts. Nothing is recorded. The SYSTEM
  meter stays still: the system audio only comes with a screen capture, which main grants to the
  capture window alone.

  What the snapshot gives of the area is its rectangle in physical pixels of its display, and not
  which display or how big it is (they stay in main, recording-snapshot.ts). Until it carries them,
  the area is drawn on the first display, against the size of the display this window is on: right
  on one display, an estimate on several.
-->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import type { CaptureSource } from '../../shared/ipc/capture-sources'
import type { PermissionsSnapshot } from '../../shared/ipc/permissions'
import Icon from '../components/composite/Icon.vue'
import SourcePicker from '../components/composite/SourcePicker.vue'
import type { AudioChannel, AudioDevice, SourceRegionPreview } from '../components/composite/types'
import Keycap from '../components/keycap/Keycap.vue'
import type { SourceKind } from '../components/keycap/types'
import { useMicMonitor } from '../composables/useMicMonitor'
import { useRecording } from '../composables/useRecording'
import { usePopupContext } from '../composables/usePopupContext'
import { unavailableReason } from '../composables/unavailable'
import { useT } from '../i18n'
import { regionPreviewOf } from './regionPreview'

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
// The display the kept area is drawn on: the one it was chosen on, else the first one listed
// (a region from before it named its display; see `regionPreviewOf`).
const region = computed<SourceRegionPreview | null>(() => {
  const area = snapshot.value.region
  if (snapshot.value.source.kind !== 'region' || area === null) return null
  return regionPreviewOf(area, sources.value, {
    width: window.screen.width,
    height: window.screen.height,
    ratio: window.devicePixelRatio,
  })
})

const sourceId = computed<string | null>({
  get: () => {
    if (snapshot.value.source.kind === 'region') return region.value?.tileId ?? null
    return (
      snapshot.value.source.id ??
      sources.value.find((item) => item.kind === snapshot.value.source.kind)?.id ??
      null
    )
  },
  set: (id) => {
    // Under REGION the grid lists the displays: another one is a choice of SCREEN.
    const kind = snapshot.value.source.kind === 'window' ? 'window' : 'screen'
    void chooseSource({ kind, id })
  },
})

function onSelect(kind: SourceKind): void {
  void chooseSource({ kind, id: null })
}

const sysReason = computed(() => unavailableReason(t, caps.value))
// The microphone test (point 6): the device the capture would open, measured while it is on. The
// OS consent comes first (docs/plan/01 section 5): the test only opens a microphone the OS already
// lets the app use (`unknown` where it cannot say, Linux), so it never brings up a consent dialog.
const micConsent = ref(false)
function readConsent(permissions: PermissionsSnapshot): void {
  const { status } = permissions.microphone
  micConsent.value = status === 'granted' || status === 'unknown'
}
let stopConsent: (() => void) | undefined
onMounted(() => {
  stopConsent = window.keyrec.permissions.onChanged(readConsent)
  window.keyrec.permissions
    .status()
    .then(readConsent)
    .catch(() => undefined)
})
onUnmounted(() => {
  stopConsent?.()
})
const micReading = useMicMonitor({
  active: computed(
    () =>
      snapshot.value.state === 'sourceSelect' &&
      settings.value?.capture.micEnabled === true &&
      micConsent.value,
  ),
  deviceId: computed(() => settings.value?.capture.micDeviceId ?? null),
})
const mic = computed<AudioChannel>({
  get: () => ({
    enabled: settings.value?.capture.micEnabled ?? true,
    deviceId: settings.value?.capture.micDeviceId ?? microphones.value[0]?.id ?? null,
    devices: microphones.value,
    deviceName: t('capture.idle.defaultMic'),
    reading: micReading.value,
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
      :region="region"
      @select="onSelect"
    />

    <div class="kr-view__foot">
      <p v-if="source === 'region'" class="kr-sources__region">
        {{ t('capture.sources.regionKept') }}
      </p>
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

/* The footer sits 16 px under the channels, the section gap: the view's 8 px gap and 8 more
   (DESIGN_SPEC 4.2, 2026-12-09). The window grew by those 8 px, so the grid keeps its height. */
.kr-sources > .kr-view__foot {
  padding-block-start: var(--space-4);
}

/* The caption of a kept area sits in the footer, at the left of DONE (DESIGN_SPEC 4.2, P1). */
.kr-sources__region {
  flex: 1 1 auto;
  min-inline-size: 0;
  margin: 0;
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  color: var(--text-secondary);
}

.kr-sources__picker {
  flex: 1 1 auto;
}
</style>
