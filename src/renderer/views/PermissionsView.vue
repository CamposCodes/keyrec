<!--
  First-run permissions (UI-07, DESIGN_SPEC 4.9, Jornada 03): 360×368. The header of Idle: the
  compact Wordmark, no tagline, at the left of the 40px header; "Two quick permissions" and the
  promise; a sunken panel with the Screen Recording and Microphone rows (56px): ALLOW (sm cap) while
  `action` asks for one, "✓ Granted" after; the caption (ScreenCaptureKit, or the PipeWire note from
  `notes`); CONTINUE (the blue act cap, also while it waits: disabled until both are granted, the
  same blue at 45 %) or "Relaunch KEYREC" when `relaunchRequired`. Rhythm (4.9, 2026-12-06): header
  → title 16, title → lead 4, lead → panel 16, panel → caption 8, at least 24 above the footer cap.
  Status polling runs while the view is mounted (CHANGE-REQUESTS "From ARCH-14").
-->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef } from 'vue'
import type { PermissionKind, PermissionsSnapshot } from '../../shared/ipc/permissions'
import Icon from '../components/composite/Icon.vue'
import Keycap from '../components/keycap/Keycap.vue'
import Wordmark from '../components/keycap/Wordmark.vue'
import { useRecording } from '../composables/useRecording'
import { useT } from '../i18n'

const t = useT()
const { send } = useRecording()
const status = shallowRef<PermissionsSnapshot | null>(null)
let stop: (() => void) | undefined
const permissions = window.keyrec.permissions

onMounted(() => {
  stop = permissions.onChanged((next) => {
    status.value = next
  })
  permissions
    .startPolling()
    .then((next) => {
      status.value = next
    })
    .catch(() => undefined)
})
onUnmounted(() => {
  stop?.()
  void permissions.stopPolling().catch(() => undefined)
})

const rows = computed(() =>
  (
    [
      { kind: 'screen', icon: 'monitor', name: 'screen', hint: 'screenHint' },
      { kind: 'microphone', icon: 'mic', name: 'mic', hint: 'micHint' },
    ] as const
  ).map((row) => {
    const entry = status.value?.[row.kind]
    return { ...row, granted: entry?.status === 'granted', action: entry?.action ?? 'none' }
  }),
)
const allGranted = computed(() => rows.value.every((row) => row.granted))
const relaunch = computed(() => status.value?.relaunchRequired === true)
const pipewire = computed(() => status.value?.notes.includes('pipewire-portal') === true)

async function allow(kind: PermissionKind, action: string): Promise<void> {
  try {
    if (action === 'settings') await permissions.openSettings({ kind })
    else await permissions.request({ kind })
  } catch {
    // The row keeps its ALLOW; polling picks up a grant made by hand.
  }
}
</script>

<template>
  <section class="kr-view kr-permissions">
    <header class="kr-view__hdr kr-permissions__hdr">
      <Wordmark compact />
    </header>
    <div>
      <h1 class="kr-permissions__title">{{ t('views.permissions.title') }}</h1>
      <p class="kr-permissions__body">{{ t('views.permissions.body') }}</p>
    </div>
    <div class="kr-permissions__group">
      <ul class="kr-view__well kr-permissions__rows">
        <li v-for="row in rows" :key="row.kind" class="kr-permissions__row">
          <span class="kr-permissions__icon"><Icon :name="row.icon" /></span>
          <span class="kr-permissions__text">
            <b>{{ t(`views.permissions.${row.name}`) }}</b>
            <span class="kr-view__caption">{{ t(`views.permissions.${row.hint}`) }}</span>
          </span>
          <span class="kr-permissions__slot">
            <span v-if="row.granted" class="kr-view__caption kr-permissions__granted">
              <span class="kr-view__ok"><Icon name="check" :size="12" /></span
              >{{ t('views.permissions.granted') }}
            </span>
            <Keycap
              v-else
              size="sm"
              :aria-label="`${t('views.permissions.allow')}: ${t(`views.permissions.${row.name}`)}`"
              @click="allow(row.kind, row.action)"
              >{{ t('views.permissions.allow') }}</Keycap
            >
          </span>
        </li>
      </ul>
      <span class="kr-permissions__caption">{{
        pipewire ? t('views.permissions.pipewire') : t('views.permissions.systemAudio')
      }}</span>
    </div>
    <div class="kr-view__foot">
      <Keycap v-if="relaunch" size="act" variant="blue-glass" @click="permissions.relaunch()">{{
        t('views.permissions.relaunch')
      }}</Keycap>
      <Keycap
        v-else
        size="act"
        variant="blue-glass"
        :disabled="!allGranted"
        @click="send('continue')"
        >{{ t('views.permissions.continue') }}</Keycap
      >
    </div>
  </section>
</template>

<style>
.kr-permissions {
  gap: var(--space-6);
}

/* The 40px header of 4.9 with no pull: the Wordmark sits where Idle draws it. */
.kr-permissions .kr-permissions__hdr {
  margin-block: 0;
}

/* At least 24px above the footer cap: the 16px gap plus 8 (4.9). Taller states eat the free space
   first, then this. */
.kr-permissions .kr-view__foot {
  padding-block-start: var(--space-4);
}

.kr-permissions__title {
  margin: 0;
  font: var(--type-display);
  letter-spacing: var(--type-display-tracking);
}

.kr-permissions__body {
  margin: var(--space-2) 0 0;
  color: var(--text-secondary);
}

.kr-permissions__group {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.kr-permissions__rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.kr-permissions__row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  block-size: 56px;
  padding: 0 var(--space-5);
}

.kr-permissions__row + .kr-permissions__row {
  border-block-start: 1px solid var(--border-hairline);
}

.kr-permissions__icon {
  display: flex;
  color: var(--text-secondary);
}

.kr-permissions__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-inline-size: 0;
}

.kr-permissions__text b {
  font-weight: 500;
}

.kr-permissions__text .kr-view__caption {
  overflow: hidden;
  /* A fallback only: the copy must fit (the i18n check still flags a cut). */
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kr-permissions__slot {
  display: flex;
  justify-content: flex-end;
  min-inline-size: 56px;
}

.kr-permissions__granted {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.kr-permissions__caption {
  font: var(--type-caption);
  color: var(--text-secondary); /* essential text: tertiary is ~3:1 (DESIGN_SPEC 6) */
}
</style>
