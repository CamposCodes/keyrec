<!--
  First-run model (DESIGN_SPEC 4.9, Jornada 04, built on 2026-12-11): Windows and Linux, 360×368.
  The sibling of the permissions screen of macOS, with its header and rhythm: the compact Wordmark
  at the left of the 40px header; "Pick a transcription model" and the local-only line; a sunken
  panel with the crista Knob (tiny · base · small, resting on base, 52px, in a 148px box) and, beside
  it, the chosen model: name, size in DM Mono, "Recommended" on base, a one-line description; the
  footer caption and CONTINUE (the blue act cap).

    choose        "Downloads N once."; CONTINUE downloads the chosen model.
    downloading   the knob dims and stops turning; the panel shows the progress bar, the percent and
                  the ✕ that cancels; the header caps play the Loading loop (2.8); CONTINUE waits.
                  When the model is installed it becomes the transcription model and the machine
                  goes to Idle, which greets with "You're all set".
    no space      the space is read before (`models.space`: the model plus 10 %); the panel warns
                  "Needs N. Only M free on C:."; the footer says to turn to tiny; CONTINUE waits.
    failed        the panel says the download stopped; CONTINUE tries again.
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ModelSpace } from '../../shared/transcription/types'
import Icon from '../components/composite/Icon.vue'
import Knob from '../components/hardware/Knob.vue'
import type { KnobOption } from '../components/hardware/types'
import Keycap from '../components/keycap/Keycap.vue'
import Wordmark from '../components/keycap/Wordmark.vue'
import IconButton from '../components/primitives/IconButton.vue'
import ProgressBar from '../components/primitives/ProgressBar.vue'
import { useRecording } from '../composables/useRecording'
import { useModels } from '../features/transcription/useModels'
import { useFormat, useT } from '../i18n'
import { useSettings } from './settings/useSettings'

type Choice = 'tiny' | 'base' | 'small'

const CHOICES: readonly Choice[] = ['tiny', 'base', 'small']
const RECOMMENDED: Choice = 'base'

const t = useT()
const format = useFormat()
const { send } = useRecording()
const modelsApi = useModels()
const { models, progress, actionFailed } = modelsApi
const settings = useSettings()

const choice = ref<Choice>(RECOMMENDED)
const options = computed<readonly KnobOption<Choice>[]>(() =>
  CHOICES.map((value) => ({ value, label: value })),
)

const info = (name: string) => models.value.find((model) => model.name === name)
const chosen = computed(() => info(choice.value))
const size = (name: string): string => {
  const bytes = info(name)?.bytes
  return bytes === undefined ? '' : format.bytes(bytes, { up: true })
}

// The model that downloads, whichever it is: the knob is frozen on it while it runs.
const busy = computed(() => CHOICES.find((name) => info(name)?.status === 'downloading'))
watch(busy, (name) => {
  if (name !== undefined) choice.value = name
})

const percent = computed(() => {
  const name = busy.value
  if (name === undefined) return 0
  const moving = progress.value[name]
  const total = moving?.total ?? info(name)?.bytes ?? 0
  const done = moving?.bytes ?? info(name)?.downloadedBytes ?? 0
  return total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0
})
const doneBytes = computed(() => {
  const name = busy.value
  if (name === undefined) return 0
  return progress.value[name]?.bytes ?? info(name)?.downloadedBytes ?? 0
})

// The space for the chosen model, read again when the knob turns.
const space = ref<ModelSpace | null>(null)
let spaceRead = 0
async function readSpace(name: Choice): Promise<void> {
  const read = ++spaceRead
  try {
    const next = await window.keyrec.models.space({ name })
    if (read === spaceRead) space.value = next
  } catch {
    if (read === spaceRead) space.value = null
  }
}
watch(choice, (name) => void readSpace(name), { immediate: true })

const noSpace = computed(() => {
  const s = space.value
  if (busy.value !== undefined || s === null || s.freeBytes === null) return false
  if (chosen.value?.status === 'installed') return false
  return s.freeBytes < s.requiredBytes
})
const failed = computed(
  () =>
    busy.value === undefined &&
    (chosen.value?.status === 'failed' || actionFailed.value[choice.value] === true),
)

const spaceNote = computed(() => {
  const s = space.value
  if (s === null || s.freeBytes === null) return ''
  const values = {
    required: format.bytes(s.requiredBytes, { up: true }),
    free: format.bytes(s.freeBytes),
  }
  return s.drive === null
    ? t('views.firstModel.noSpaceHere', values)
    : t('views.firstModel.noSpace', { ...values, drive: s.drive })
})

const footer = computed(() => {
  const name = busy.value
  if (name !== undefined)
    return t('views.firstModel.downloading', {
      name,
      done: format.bytes(doneBytes.value),
      total: size(name),
    })
  if (noSpace.value) return t('views.firstModel.noSpaceFoot', { size: size('tiny') })
  return t('views.firstModel.pick', { size: size(choice.value) })
})

// The model this screen asked for: once it is installed it is the transcription model, and the
// machine leaves for Idle.
const asked = ref<Choice | null>(null)
let leaving = false
async function finish(name: Choice): Promise<void> {
  if (leaving) return
  leaving = true
  await settings.save({ transcription: { model: name } })
  await send('continue')
}
watch(
  () => (asked.value === null ? undefined : info(asked.value)?.status),
  (status) => {
    if (status === 'installed' && asked.value !== null) void finish(asked.value)
  },
)

const canContinue = computed(
  () => busy.value === undefined && !noSpace.value && chosen.value !== undefined,
)

async function onContinue(): Promise<void> {
  if (!canContinue.value) return
  const name = choice.value
  asked.value = name
  if (chosen.value?.status === 'installed') {
    await finish(name)
    return
  }
  await modelsApi.download(name)
}
</script>

<template>
  <section class="kr-view kr-first-model">
    <header class="kr-view__hdr kr-first-model__hdr">
      <Wordmark compact :loading="busy !== undefined" />
    </header>
    <div>
      <h1 class="kr-first-model__title">{{ t('views.firstModel.title') }}</h1>
      <p class="kr-first-model__body">{{ t('views.firstModel.body') }}</p>
    </div>
    <div class="kr-view__well kr-first-model__panel">
      <div class="kr-first-model__dial">
        <Knob
          v-model="choice"
          :options="options"
          :label="t('views.firstModel.knob')"
          :disabled="busy !== undefined"
        />
      </div>
      <div class="kr-first-model__detail" aria-live="polite">
        <span class="kr-first-model__name">
          <b>{{ choice }}</b>
          <span class="kr-first-model__size">{{ size(choice) }}</span>
        </span>
        <span v-if="busy === undefined && choice === RECOMMENDED" class="kr-first-model__badge">{{
          t('views.firstModel.recommended')
        }}</span>
        <span class="kr-first-model__desc">{{ t(`views.firstModel.${choice}`) }}</span>
        <span v-if="busy !== undefined" class="kr-first-model__status">
          <ProgressBar
            class="kr-first-model__bar"
            :value="percent"
            :label="t('views.firstModel.progress', { name: busy })"
          />
          <span class="kr-first-model__pct">{{ percent }}%</span>
          <IconButton :label="t('views.firstModel.cancel')" @click="modelsApi.cancel(busy)">
            <Icon name="x" />
          </IconButton>
        </span>
        <span v-else-if="noSpace" class="kr-first-model__note" role="alert">
          <i class="kr-first-model__lamp kr-first-model__lamp--warning" aria-hidden="true" />
          <span>{{ spaceNote }}</span>
        </span>
        <span v-else-if="failed" class="kr-first-model__note" role="alert">
          <i class="kr-first-model__lamp kr-first-model__lamp--danger" aria-hidden="true" />
          <span>{{ t('views.firstModel.failed') }}</span>
        </span>
      </div>
    </div>
    <div class="kr-view__foot kr-first-model__foot">
      <span class="kr-first-model__caption">{{ footer }}</span>
      <Keycap size="act" variant="blue-glass" :disabled="!canContinue" @click="onContinue">{{
        t('views.firstModel.continue')
      }}</Keycap>
    </div>
  </section>
</template>

<style>
/* The rhythm of 4.9 (the permissions screen): header 40, 16 to the title, 4 to the lead, 16 to the
   panel, at least 24 above the footer cap. */
.kr-first-model {
  gap: var(--space-6);
}

.kr-first-model .kr-first-model__hdr {
  margin-block: 0;
}

.kr-first-model .kr-view__foot {
  margin-block-start: auto;
  padding-block-start: var(--space-4);
}

.kr-first-model__title {
  margin: 0;
  font: var(--type-display);
  letter-spacing: var(--type-display-tracking);
}

.kr-first-model__body {
  margin: var(--space-2) 0 0;
  color: var(--text-secondary);
}

/* The sunken panel: 8 / 12 padding, radius 10, the knob and the detail 12 apart. */
.kr-first-model__panel {
  display: flex;
  align-items: center;
  gap: var(--space-5);
  padding: var(--space-4) var(--space-5);
}

.kr-first-model__dial {
  flex: none;
  inline-size: 148px;
}

.kr-first-model__detail {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-inline-size: 0;
}

.kr-first-model__name {
  display: flex;
  align-items: baseline;
  gap: var(--space-4);
}

.kr-first-model__name b {
  font: 500 15px/20px var(--font-display);
}

.kr-first-model__size {
  font: 400 12px/18px var(--font-mono);
  color: var(--text-secondary);
}

.kr-first-model__badge {
  font-weight: 500;
  color: var(--text-secondary);
}

.kr-first-model__desc {
  line-height: 18px;
  color: var(--text-secondary);
}

.kr-first-model__status {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-block-start: var(--space-4);
}

.kr-first-model__bar {
  flex: 1;
  min-inline-size: 0;
}

.kr-first-model__pct {
  font: 400 11px/14px var(--font-mono);
  color: var(--text-secondary);
}

/* The inline note of the design (note_line): a 6px state light carries the tone, the words stay in
   text-secondary. */
.kr-first-model__note {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-block-start: var(--space-4);
  font: 400 11px/14px var(--font-ui);
  color: var(--text-secondary);
}

.kr-first-model__lamp {
  display: block;
  flex: none;
  box-sizing: border-box;
  inline-size: 6px;
  block-size: 6px;
  border-radius: 50%;
}

.kr-first-model__lamp--warning {
  border: 1px solid color-mix(in srgb, var(--meter-mid) 45%, var(--text-on-light));
  background: var(--meter-mid);
  box-shadow: 0 0 6px 1px color-mix(in srgb, var(--meter-mid) 80%, transparent);
}

.kr-first-model__lamp--danger {
  border: 1px solid color-mix(in srgb, var(--meter-high) 60%, var(--text-on-light));
  background: var(--meter-high);
  box-shadow: 0 0 6px 1px color-mix(in srgb, var(--meter-high) 70%, transparent);
}

:where([data-theme='dark']) .kr-first-model__lamp--warning {
  border-color: var(--meter-mid);
}

:where([data-theme='dark']) .kr-first-model__lamp--danger {
  border-color: var(--meter-high);
}

@media (prefers-color-scheme: dark) {
  :where(:root:not([data-theme='light'])) .kr-first-model__lamp--warning {
    border-color: var(--meter-mid);
  }

  :where(:root:not([data-theme='light'])) .kr-first-model__lamp--danger {
    border-color: var(--meter-high);
  }
}

.kr-first-model__foot {
  align-items: center;
  justify-content: space-between;
  gap: var(--space-5);
}

.kr-first-model__caption {
  flex: 1;
  min-inline-size: 0;
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  color: var(--text-secondary);
}
</style>
