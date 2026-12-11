<!--
  Processing / Transcribing (UI-07, DESIGN_SPEC 4.6, Jornada 14): 360×200. Compact Wordmark and ✕;
  the step label (SAVING VIDEO → EXTRACTING AUDIO → TRANSCRIBING) in the focus colour; the file and
  its length; the progress bar (indeterminate until whisper gives a percent) with the percent; the
  model and language, the time left; the last recognised sentence and CANCEL. Progress comes from
  `trx.onProgress`, filtered by the recording of the snapshot; CANCEL calls `trx.cancel`.
-->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, toRef } from 'vue'
import type { TrxProgress } from '../../shared/transcription/types'
import Icon from '../components/composite/Icon.vue'
import Keycap from '../components/keycap/Keycap.vue'
import Wordmark from '../components/keycap/Wordmark.vue'
import IconButton from '../components/primitives/IconButton.vue'
import ProgressBar from '../components/primitives/ProgressBar.vue'
import { usePopupContext } from '../composables/usePopupContext'
import { useRecording } from '../composables/useRecording'
import { useRecordingInfo } from '../composables/useRecordingInfo'
import { useFormat, useT } from '../i18n'

const t = useT()
const format = useFormat()
const { snapshot, send } = useRecording()
const { settings } = usePopupContext()
const recordingId = toRef(() => snapshot.value.recordingId)
const info = useRecordingInfo(recordingId)
const progress = shallowRef<TrxProgress | null>(null)
let jobId: string | null = null
let stop: (() => void) | undefined

onMounted(() => {
  stop = window.keyrec.trx.onProgress((next) => {
    if (next.recordingId !== recordingId.value) return
    jobId = next.jobId
    progress.value = next
  })
  window.keyrec.trx
    .list()
    .then((jobs) => {
      const job = jobs.find(
        (item) =>
          item.recordingId === recordingId.value &&
          (item.state === 'running' || item.state === 'queued'),
      )
      if (!job) return
      jobId ??= job.jobId
      if (progress.value === null && job.stage !== null)
        progress.value = {
          jobId: job.jobId,
          recordingId: job.recordingId,
          stage: job.stage,
          pct: job.pct,
        }
    })
    .catch(() => undefined)
})
onUnmounted(() => stop?.())

const transcribing = computed(() => snapshot.value.state === 'transcribing')
const step = computed(() => {
  if (!transcribing.value) return t('views.processing.saving')
  switch (progress.value?.stage) {
    case 'loading-model':
      return t('views.processing.loading')
    case 'transcribing':
    case 'done':
      return t('views.processing.transcribing')
    case 'writing':
      return t('views.processing.writing')
    default:
      return t('views.processing.extracting')
  }
})
const pct = computed(() =>
  transcribing.value && progress.value?.stage === 'transcribing' ? progress.value.pct : null,
)
const title = computed(() => {
  const row = info.value
  if (!row) return t('views.processing.untitled')
  const name = row.fileName || row.title
  return row.durationMs > 0 ? `${name} · ${format.clock(row.durationMs)}` : name
})
const model = computed(() => {
  const trx = settings.value?.transcription
  return trx ? `whisper · ${trx.model} · ${trx.language}` : 'whisper'
})
const eta = computed(() => {
  const ms = progress.value?.etaMs
  return pct.value === null || ms === undefined
    ? ''
    : t('views.processing.left', { time: format.clock(ms) })
})
const quote = computed(() => progress.value?.lastText ?? '')

async function cancel(): Promise<void> {
  if (jobId !== null) await window.keyrec.trx.cancel({ jobId }).catch(() => undefined)
}
</script>

<template>
  <section class="kr-view kr-processing">
    <header class="kr-view__hdr">
      <Wordmark compact />
      <IconButton :label="t('views.processing.close')" @click="send('hide')">
        <Icon name="x" />
      </IconButton>
    </header>
    <div class="kr-processing__text">
      <span class="kr-view__label kr-processing__step" aria-live="polite">{{ step }}</span>
      <b class="kr-processing__title">{{ title }}</b>
    </div>
    <div class="kr-processing__bar">
      <ProgressBar :value="pct" :label="t('views.processing.progress')" />
      <span class="kr-processing__pct">{{ pct === null ? '' : format.percent(pct / 100) }}</span>
    </div>
    <div class="kr-processing__meta kr-view__caption">
      <span>{{ model }}</span>
      <span>{{ eta }}</span>
    </div>
    <div class="kr-view__foot kr-processing__foot">
      <i v-if="pct !== null && quote" class="kr-processing__quote">“{{ quote }}”</i>
      <span v-else class="kr-view__caption kr-processing__quote">{{
        t('views.processing.soon')
      }}</span>
      <Keycap size="act" :disabled="!transcribing" @click="cancel">{{
        t('views.processing.cancel')
      }}</Keycap>
    </div>
  </section>
</template>

<style>
.kr-processing {
  gap: var(--space-2);
}

.kr-processing__text {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.kr-processing__step {
  color: var(--text-secondary); /* a 10px label: the focus blue is 3.9:1 (DESIGN_SPEC 6) */
}

.kr-processing__title {
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kr-processing__bar {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  block-size: 16px;
}

.kr-processing__bar > :first-child {
  flex: 1;
}

.kr-processing__pct {
  inline-size: 32px;
  font: var(--type-mono);
  color: var(--text-secondary);
  text-align: end;
}

.kr-processing__meta {
  display: flex;
  justify-content: space-between;
}

.kr-processing__foot {
  justify-content: space-between;
  gap: var(--space-5);
}

.kr-processing__quote {
  flex: 1;
  min-inline-size: 0;
  font-size: 12px;
  line-height: 16px;
  color: var(--text-secondary);
}
</style>
