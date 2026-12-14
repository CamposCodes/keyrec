<!--
  Processing / Transcribing (UI-07, DESIGN_SPEC 4.6, Jornada 14): 360×200. Compact Wordmark and ✕;
  the step label (SAVING VIDEO → EXTRACTING AUDIO → TRANSCRIBING) in the focus colour; the file and
  its length; the progress bar (indeterminate until whisper gives a percent) with the percent; the
  model and language, the time left; the last recognised sentence and CANCEL. Progress comes from
  `trx.onProgress`, filtered by the recording of the snapshot; CANCEL calls `trx.cancel`.

  An imported video (spec v1.6.14) has two steps before and one after: IMPORTING VIDEO (the copy) and
  EXTRACTING AUDIO in `importing`, COMPACTING VIDEO in `compressing`, with the progress of
  `videoImport.onProgress` (and `videoImport.current` for a view that loads while they run). There the
  caption says what is kept in place of the quote, COMPACTING shows `WebM · VP9 + Opus` in place of the
  model, and CANCEL calls `videoImport.cancel`, with the accessible name of its effect.
-->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, toRef } from 'vue'
import type { ImportProgressInfo } from '../../shared/ipc/video-import'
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
const importProgress = shallowRef<ImportProgressInfo | null>(null)
let jobId: string | null = null
let stop: (() => void) | undefined
let stopImport: (() => void) | undefined

onMounted(() => {
  stopImport = window.keyrec.videoImport.onProgress((next) => {
    importProgress.value = next
  })
  window.keyrec.videoImport
    .current()
    .then((current) => {
      // A fake or an old main may answer nothing at all: only a progress counts.
      if (current?.importId !== undefined && importProgress.value === null) {
        importProgress.value = current
      }
    })
    .catch(() => undefined)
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
onUnmounted(() => {
  stop?.()
  stopImport?.()
})

const transcribing = computed(() => snapshot.value.state === 'transcribing')
const importing = computed(() => snapshot.value.state === 'importing')
const compressing = computed(() => snapshot.value.state === 'compressing')
/** The progress of the import of this state: the copy and the audio, or the compact copy. */
const importStep = computed(() => {
  const current = importProgress.value
  if (current === null) return null
  if (importing.value && current.stage !== 'compressing') return current
  if (compressing.value && current.stage === 'compressing') return current
  return null
})
const step = computed(() => {
  if (importing.value) {
    return importStep.value?.stage === 'extracting'
      ? t('views.processing.extracting')
      : t('views.processing.importing')
  }
  if (compressing.value) return t('views.processing.compressing')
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
const pct = computed(() => {
  if (importing.value || compressing.value) return importStep.value?.pct ?? null
  return transcribing.value && progress.value?.stage === 'transcribing' ? progress.value.pct : null
})
const title = computed(() => {
  const imported = importStep.value
  if (imported !== null && (importing.value || info.value === null)) {
    const length = imported.durationMs
    return length !== null && length > 0
      ? `${imported.fileName} · ${format.clock(length)}`
      : imported.fileName
  }
  const row = info.value
  if (!row) return t('views.processing.untitled')
  const name = row.fileName || row.title
  return row.durationMs > 0 ? `${name} · ${format.clock(row.durationMs)}` : name
})
const model = computed(() => {
  if (compressing.value) return t('views.processing.compressMeta')
  const trx = settings.value?.transcription
  return trx ? `whisper · ${trx.model} · ${trx.language}` : 'whisper'
})
const eta = computed(() => {
  const ms = compressing.value ? importStep.value?.etaMs : progress.value?.etaMs
  return pct.value === null || ms === undefined
    ? ''
    : t('views.processing.left', { time: format.clock(ms) })
})
const quote = computed(() => progress.value?.lastText ?? '')
/** What the caption says in place of the quote while a video is imported or compacted. */
const note = computed(() => {
  if (importing.value) return t('views.processing.importNote')
  if (compressing.value) return t('views.processing.compressNote')
  return null
})
const barLabel = computed(() => {
  if (importing.value) return t('views.processing.importProgress')
  if (compressing.value) return t('views.processing.compressProgress')
  return t('views.processing.progress')
})
const cancelLabel = computed(() => {
  if (importing.value) return t('views.processing.cancelImport')
  if (compressing.value) return t('views.processing.cancelCompress')
  return undefined
})
const cancellable = computed(() => transcribing.value || importing.value || compressing.value)

async function cancel(): Promise<void> {
  if (importing.value || compressing.value) {
    await window.keyrec.videoImport.cancel().catch(() => undefined)
    return
  }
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
      <ProgressBar :value="pct" :label="barLabel" />
      <span class="kr-processing__pct">{{ pct === null ? '' : format.percent(pct / 100) }}</span>
    </div>
    <div class="kr-processing__meta kr-view__caption">
      <span>{{ model }}</span>
      <span>{{ eta }}</span>
    </div>
    <div class="kr-view__foot kr-processing__foot">
      <span v-if="note !== null" class="kr-view__caption kr-processing__quote">{{ note }}</span>
      <i v-else-if="pct !== null && quote" class="kr-processing__quote">“{{ quote }}”</i>
      <span v-else class="kr-view__caption kr-processing__quote">{{
        t('views.processing.soon')
      }}</span>
      <Keycap size="act" :disabled="!cancellable" :aria-label="cancelLabel" @click="cancel">{{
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
