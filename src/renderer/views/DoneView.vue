<!--
  Done (UI-07, DESIGN_SPEC 4.7, Jornada 15/16): 360×480. "✓ Ready · 12:47 · 1,842 words" with ⚙ and
  ✕; the TranscriptView well (search, scrolling segments); EXPORT with the crista knob (TXT · SRT ·
  VTT · MD, size 56); SAVE (neutral) · COPY (orange) · NEW REC (red), all `act` caps; then the text
  buttons Open video · Show in folder · Move to trash. COPY goes through main (`clipboard.writeText`):
  the page's clipboard API is denied by policy.

  "Not transcribed" (Jornada 16): the recording has no transcript, SAVE and COPY are disabled, and the
  well says why, from `snapshot.transcriptError` (the session that just ended) or from the library's
  summary (an older recording), with the decision caps of the design (`act`, the neutral alternative
  first, the blue primary last):
    TRX_E_MODEL_MISSING   no model installed: SETTINGS · DOWNLOAD (gets the model of the settings,
                          then transcribes again by itself once it is installed)
    CAP_E_FFMPEG_*        the audio could not be extracted: RETRY
    any other code        whisper failed: USE A SMALLER MODEL (Settings) · RETRY
    no code               transcription was off: RETRY
  A run started here (RETRY, after a download) shows its percent in the well, and the transcript
  replaces it when `trx.done` arrives. Done can also be opened for a recording of the library
  (`recording.openRecording`: the tray, a row of the library); it loads the transcript with `trx.get`.
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, toRef, watch } from 'vue'
import type { ErrorCode } from '../../shared/errors-core'
import { isErrorCode } from '../../shared/errors-core'
import { decodeIpcError } from '../../shared/ipc-error'
import { exportTxt } from '../../shared/transcription/export/txt'
import type {
  ExportFormat,
  Transcript,
  TranscriptionLanguage,
} from '../../shared/transcription/types'
import Icon from '../components/composite/Icon.vue'
import TranscriptView from '../components/composite/TranscriptView.vue'
import LanguageBanner from '../features/transcription/LanguageBanner.vue'
import { useToasts } from '../components/composite/useToasts'
import Knob from '../components/hardware/Knob.vue'
import Keycap from '../components/keycap/Keycap.vue'
import IconButton from '../components/primitives/IconButton.vue'
import ProgressBar from '../components/primitives/ProgressBar.vue'
import { usePopupContext } from '../composables/usePopupContext'
import { useRecording } from '../composables/useRecording'
import { useRecordingInfo } from '../composables/useRecordingInfo'
import { useFormat, useT } from '../i18n'

const t = useT()
const format = useFormat()
const { show } = useToasts()
const { snapshot, send } = useRecording()
const { settings } = usePopupContext()
const recordingId = toRef(() => snapshot.value.recordingId)
const info = useRecordingInfo(recordingId)
const transcript = shallowRef<Transcript | null>(null)
const loaded = ref(false)
const exportFormat = ref<ExportFormat>('srt')
/** The percent of a run started from this view, or null when none runs. */
const running = ref<number | null>(null)
/** The code of a run started from this view that failed. */
const runError = ref<ErrorCode | null>(null)
/** A model download started by DOWNLOAD that has not ended yet. */
const downloading = ref(false)

function load(id: string): void {
  window.keyrec.trx
    .get({ recordingId: id })
    .then((value) => {
      if (recordingId.value === id) transcript.value = value
    })
    .catch(() => undefined)
    .finally(() => {
      if (recordingId.value === id) loaded.value = true
    })
}

watch(
  recordingId,
  (id) => {
    transcript.value = null
    loaded.value = false
    running.value = null
    runError.value = null
    if (id === null) {
      loaded.value = true
      return
    }
    load(id)
  },
  { immediate: true },
)

const modelName = computed(() => settings.value?.transcription.model ?? 'base')

const stops = [
  window.keyrec.trx.onProgress((progress) => {
    if (progress.recordingId === recordingId.value) running.value = progress.pct ?? 0
  }),
  window.keyrec.trx.onDone((done) => {
    if (done.recordingId !== recordingId.value) return
    running.value = null
    runError.value = null
    load(done.recordingId)
  }),
  window.keyrec.trx.onError((failure) => {
    if (failure.recordingId !== recordingId.value) return
    running.value = null
    runError.value = isErrorCode(failure.code) ? failure.code : 'TRX_E_WHISPER_FAILED'
  }),
  window.keyrec.models.onChanged((model) => {
    if (!downloading.value || model.name !== modelName.value) return
    if (model.status === 'installed') {
      downloading.value = false
      void retry()
    } else if (model.status === 'failed') {
      downloading.value = false
      show({ tone: 'danger', title: t('views.done.downloadFailed') })
    }
  }),
]
onBeforeUnmount(() => {
  for (const stop of stops) stop()
})

const FORMATS = [
  { value: 'txt', label: 'TXT' },
  { value: 'srt', label: 'SRT' },
  { value: 'vtt', label: 'VTT' },
  { value: 'md', label: 'MD' },
] as const satisfies readonly { value: ExportFormat; label: string }[]

const failedCode = computed<ErrorCode | null>(() => {
  if (runError.value !== null) return runError.value
  if (snapshot.value.transcriptError !== null) return snapshot.value.transcriptError
  const summary = info.value?.transcript
  return summary?.status === 'error' && isErrorCode(summary.error) ? summary.error : null
})
/** What the well of a recording without a transcript offers (see the comment at the top). */
const reason = computed<'model' | 'audio' | 'failed' | 'none'>(() => {
  const code = failedCode.value
  if (code === null) return 'none'
  if (code === 'TRX_E_MODEL_MISSING') return 'model'
  return code.startsWith('CAP_E_FFMPEG') ? 'audio' : 'failed'
})
const wellTitle = computed(() => {
  if (reason.value === 'model') return t('views.done.noModel')
  if (reason.value === 'audio') return t('views.done.noAudio')
  if (reason.value === 'failed') return t('views.done.failed')
  return t('views.done.noTranscript')
})
const wellBody = computed(() => {
  if (reason.value === 'model') {
    return downloading.value
      ? t('views.done.downloading', { model: modelName.value })
      : t('views.done.noModelBody', { model: modelName.value })
  }
  return failedCode.value === null ? null : t(`errors.${failedCode.value}`)
})
// A run started here (RETRY, Re-run as…) is not a failure: the well shows its percent.
const failed = computed(() => transcript.value === null && loaded.value && running.value === null)
const words = computed(() =>
  transcript.value
    ? transcript.value.segments.reduce(
        (sum, segment) => sum + segment.text.split(/\s+/u).filter(Boolean).length,
        0,
      )
    : 0,
)
const duration = computed(() =>
  format.clock(info.value?.durationMs ?? transcript.value?.durationMs ?? 0),
)
const wordsText = computed(() =>
  t('common.counts.words', { count: format.number(words.value) }, words.value),
)

function report(error: unknown): void {
  const code = decodeIpcError(error)?.code
  show({
    tone: 'danger',
    title: t('views.done.actionFailed'),
    ...(isErrorCode(code) ? { message: t(`errors.${code}`) } : {}),
  })
}

async function copy(): Promise<void> {
  if (!transcript.value) return
  const text = exportTxt(transcript.value, {
    speakerLabels: { me: t('views.done.me'), others: t('views.done.others') },
  })
  try {
    await window.keyrec.clipboard.writeText(text)
    show({
      tone: 'success',
      title: t('views.done.copied', { words: wordsText.value }),
      message: t('views.done.copiedBody'),
    })
  } catch (error) {
    report(error)
  }
}

async function save(): Promise<void> {
  const id = recordingId.value
  if (id === null) return
  try {
    await window.keyrec.trx.export({
      recordingId: id,
      formats: [exportFormat.value],
      destination: 'recording-folder',
    })
    show({
      tone: 'success',
      title: t('views.done.saved', { ext: exportFormat.value }),
      message: t('views.done.savedBody'),
      // Quiet text, not a key (DESIGN_SPEC 3.7): an "all set" with a text action stays 6 s.
      textLabel: t('common.actions.show'),
      onText: () => void reveal(),
    })
  } catch (error) {
    report(error)
  }
}

async function openVideo(): Promise<void> {
  const id = recordingId.value
  if (id !== null) await window.keyrec.library.open({ id }).catch(report)
}
async function reveal(): Promise<void> {
  const id = recordingId.value
  if (id !== null) await window.keyrec.library.reveal({ id }).catch(report)
}
async function trash(): Promise<void> {
  const id = recordingId.value
  if (id === null) return
  try {
    await window.keyrec.library.trash({ id })
    show({ tone: 'info', title: t('views.done.trashed') })
    await send('newRecording')
  } catch (error) {
    report(error)
  }
}
async function getModel(): Promise<void> {
  if (downloading.value) return
  downloading.value = true
  try {
    await window.keyrec.models.download({ name: modelName.value })
  } catch (error) {
    downloading.value = false
    report(error)
  }
}
/** Transcribes the recording again, with the settings or in the language picked in the banner. */
async function retry(language?: TranscriptionLanguage): Promise<void> {
  const id = recordingId.value
  const options = settings.value?.transcription
  if (id === null || !options) return
  running.value = 0
  runError.value = null
  // "Re-run as…": the well shows the percent until the new transcript replaces the old one.
  if (language !== undefined) transcript.value = null
  try {
    await window.keyrec.trx.start({
      recordingId: id,
      model: options.model,
      language: language ?? options.language,
      translate: options.translate,
      vad: true,
      speakers: false,
    })
  } catch (error) {
    running.value = null
    const code = decodeIpcError(error)?.code
    if (isErrorCode(code) && code.startsWith('TRX_E_')) runError.value = code
    else report(error)
  }
}
</script>

<template>
  <section class="kr-view kr-done">
    <header class="kr-view__hdr">
      <span class="kr-done__head">
        <template v-if="!failed">
          <span class="kr-view__ok"><Icon name="circle-check" /></span>
          <h1 class="kr-view__title">{{ t('views.done.ready') }}</h1>
          <span class="kr-view__caption">{{
            t('views.done.summary', { duration, words: wordsText })
          }}</span>
        </template>
        <template v-else>
          <span class="kr-done__bad"><Icon name="circle-x" /></span>
          <h1 class="kr-view__title">{{ t('views.done.notTranscribed') }}</h1>
          <span class="kr-view__caption">{{ t('views.done.videoSaved', { duration }) }}</span>
        </template>
      </span>
      <span class="kr-view__tools">
        <IconButton :label="t('views.done.settings')" @click="send('openSettings')">
          <Icon name="settings" />
        </IconButton>
        <IconButton :label="t('views.done.close')" @click="send('hide')">
          <Icon name="x" />
        </IconButton>
      </span>
    </header>

    <p v-if="snapshot.partial" class="kr-view__caption kr-done__partial" role="status">
      {{ t('views.done.partial') }}
    </p>

    <LanguageBanner
      v-if="transcript && (transcript.detectedLanguageProb ?? 1) < 0.5"
      :language="transcript.language"
      :probability="transcript.detectedLanguageProb ?? 0"
      @rerun="retry"
    />
    <TranscriptView v-if="transcript" class="kr-done__well" :segments="transcript.segments" />
    <div
      v-else-if="running !== null"
      class="kr-done__well kr-done__failed"
      role="status"
      aria-busy="true"
    >
      <b>{{ t('views.done.transcribing', { pct: format.percent(running / 100) }) }}</b>
      <ProgressBar
        class="kr-done__progress"
        :value="running"
        :label="t('views.processing.progress')"
      />
    </div>
    <div v-else-if="loaded" class="kr-done__well kr-done__failed" role="alert">
      <Icon name="alert" :size="20" class="kr-done__warn" />
      <b>{{ wellTitle }}</b>
      <span v-if="wellBody" class="kr-view__caption">{{ wellBody }}</span>
      <div v-if="recordingId !== null" class="kr-done__decide">
        <template v-if="reason === 'model'">
          <Keycap size="act" @click="send('openSettings')">{{ t('views.done.settings') }}</Keycap>
          <Keycap
            size="act"
            variant="blue-glass"
            :disabled="downloading || !settings"
            @click="getModel"
            >{{ t('views.done.getModel') }}</Keycap
          >
        </template>
        <template v-else>
          <Keycap v-if="reason === 'failed'" size="act" @click="send('openSettings')">{{
            t('views.done.smallerModel')
          }}</Keycap>
          <Keycap size="act" variant="blue-glass" @click="retry()">{{
            t('views.done.retry')
          }}</Keycap>
        </template>
      </div>
    </div>
    <div v-else class="kr-done__well" aria-busy="true" />

    <div class="kr-done__export">
      <span class="kr-view__label">{{ t('views.done.export') }}</span>
      <div class="kr-done__knob">
        <Knob
          v-model="exportFormat"
          :options="FORMATS"
          size="lg"
          :label="t('views.done.format')"
          :disabled="failed"
        />
      </div>
      <div class="kr-done__caps">
        <Keycap size="act" :disabled="failed" @click="save">{{ t('views.done.save') }}</Keycap>
        <Keycap
          size="act"
          :variant="failed ? 'neutral' : 'orange'"
          :disabled="failed"
          @click="copy"
          >{{ t('views.done.copy') }}</Keycap
        >
        <Keycap size="act" variant="red-rec" @click="send('newRecording')">{{
          t('views.done.newRec')
        }}</Keycap>
      </div>
    </div>

    <div class="kr-done__links">
      <button
        type="button"
        class="kr-view__link"
        :disabled="recordingId === null"
        @click="openVideo"
      >
        <Icon name="play" />{{ t('views.done.openVideo') }}
      </button>
      <button type="button" class="kr-view__link" :disabled="recordingId === null" @click="reveal">
        <Icon name="folder" />{{ t('views.done.showFolder') }}
      </button>
      <IconButton :label="t('views.done.trash')" :disabled="recordingId === null" @click="trash">
        <Icon name="x" />
      </IconButton>
    </div>
  </section>
</template>

<style>
.kr-done {
  gap: var(--space-5);
}

.kr-done__head {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-inline-size: 0;
}

.kr-done__head h1 {
  margin: 0;
}

.kr-done__bad {
  display: flex;
  color: var(--rec);
}

.kr-done__partial {
  margin: 0;
}

.kr-done__well {
  --kr-transcript-block-size: 168px;

  flex: none;
  block-size: 168px;
}

.kr-done__failed {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  box-sizing: border-box;
  padding: 0 var(--space-5);
  border-radius: var(--radius-sm);
  background: var(--surface-sunken);
  box-shadow: var(--shadow-well);
  text-align: center;
}

.kr-done__failed b {
  margin-block-start: var(--space-2);
  font-weight: 500;
}

.kr-done__decide {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  margin-block-start: var(--space-4);
}

.kr-done__progress {
  inline-size: 60%;
  margin-block-start: var(--space-3);
}

.kr-done__warn {
  color: var(--ink-warning);
}

.kr-done__export {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.kr-done__knob {
  display: flex;
  justify-content: center;
}

.kr-done__knob > * {
  inline-size: 140px;
}

.kr-done__caps {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
}

.kr-done__links {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-6);
  margin-block-start: auto;
}
</style>
