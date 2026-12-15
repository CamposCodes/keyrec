<!--
  ModelManager (TRX-11): the model list of Settings (DESIGN_SPEC 4.8, journey screens 17 and 18).
  One 32px row per model, 6px apart: a radio, the name, the size (mono), a one-word note and, at the
  end, the OK cap (green-glass, 2026-12-08) when the model is on disk, the GET cap when it is not (or
  a download stopped or failed: GET resumes it), or the bar, the percent and a cancel ✕ while it
  downloads. When a download finishes, GET becomes OK in the same place and size (sm wide). A failed
  download shows a caption under its row. A downloaded row is chosen with a click; the blue radio
  marks the chosen one, and the chosen row keeps its OK cap (DESIGN_SPEC 4.8). A downloaded model
  that is not chosen shows a delete ✕ in place of its OK on hover and on focus.

  The cap column lines up (2026-12-13, DESIGN_SPEC 4.8): OK and GET are one size, in every row and
  every language. A cap is as wide as its legend, and "ok" is narrower than "get" (much narrower
  than "baixar"), so each cap holds both legends in one grid cell and hides the other one: every
  cap is as wide as the wider legend, and the caps share both edges, not only the right one. The
  delete ✕ is centred on the place of the OK, which stays there, hidden, to keep the width.

  OK is a state, not an action: there is nothing to do with a model that is already on disk (the row
  chooses it, the ✕ deletes it). So the cap is decorative (no button, no focus stop, no press) and
  the span around it names the state for assistive tech ("tiny downloaded", role img).

  <ModelManager v-model="settings.transcription.model" />
-->
<script setup lang="ts">
import { computed, watch } from 'vue'
import { useFormat, useT } from '../../i18n'
import Keycap from '../../components/keycap/Keycap.vue'
import Icon from '../../components/composite/Icon.vue'
import IconButton from '../../components/primitives/IconButton.vue'
import ProgressBar from '../../components/primitives/ProgressBar.vue'
import { useToasts } from '../../components/composite/useToasts'
import type { ModelInfo } from '../../../shared/transcription/types'
import { downloadPercent, isSettingsModel, rowState, visibleModels } from './models'
import { useModels, type ModelsApi } from './useModels'
import './messages'

const props = withDefaults(defineProps<{ api?: ModelsApi; disabled?: boolean }>(), {
  api: undefined,
  disabled: false,
})
const selected = defineModel<string>({ required: true })

const t = useT()
const format = useFormat()
const { show } = useToasts()
const store = useModels(props.api)

const rows = computed(() => visibleModels(store.models.value, selected.value))

const NOTE_KEYS = {
  tiny: 'transcription.models.notes.tiny',
  base: 'transcription.models.notes.base',
  small: 'transcription.models.notes.small',
  medium: 'transcription.models.notes.medium',
  'large-v3': 'transcription.models.notes.largeV3',
} as const

function note(model: ModelInfo): string {
  return t(isSettingsModel(model.name) ? NOTE_KEYS[model.name] : 'transcription.models.notes.other')
}

function errorText(model: ModelInfo): string | undefined {
  if (model.status !== 'failed' && store.actionFailed.value[model.name] === undefined)
    return undefined
  const code = model.error?.code
  if (
    code === 'TRX_E_MODEL_DISK' ||
    code === 'TRX_E_MODEL_CHECKSUM' ||
    code === 'TRX_E_MODEL_DOWNLOAD'
  )
    return t(`transcription.models.errors.${code}`)
  return t('transcription.models.errors.other')
}

function choose(model: ModelInfo): void {
  if (props.disabled || model.status !== 'installed') return
  selected.value = model.name
}

// A download that finishes says so (journey screen 17: "Model ready · small · runs on this device").
watch(
  () => store.models.value.map((model) => [model.name, model.status] as const),
  (next, previous) => {
    const before = new Map(previous)
    for (const [name, status] of next) {
      if (status === 'installed' && before.get(name) === 'downloading') {
        show({
          tone: 'success',
          title: t('transcription.models.ready'),
          message: t('transcription.models.readyBody', { name }),
        })
      }
    }
  },
)
</script>

<template>
  <div class="kr-models" role="radiogroup" :aria-label="t('transcription.models.label')">
    <template v-for="model in rows" :key="model.name">
      <div
        class="kr-model"
        :class="{
          'is-selectable': model.status === 'installed' && !disabled,
          'is-selected': model.name === selected,
        }"
        :data-model="model.name"
        :data-state="rowState(model)"
      >
        <button
          type="button"
          role="radio"
          class="kr-model__pick"
          :aria-checked="model.name === selected"
          :aria-disabled="model.status !== 'installed' || disabled"
          @click="choose(model)"
        >
          <span class="kr-model__radio" aria-hidden="true" />
          <span class="kr-model__name">{{ model.name }}</span>
          <span class="kr-model__size">{{ format.bytes(model.bytes, { up: true }) }}</span>
          <span class="kr-model__note">{{ note(model) }}</span>
        </button>
        <span class="kr-model__tail">
          <template v-if="rowState(model) === 'ok'">
            <span
              class="kr-model__ok"
              :class="{ 'has-delete': model.name !== selected }"
              role="img"
              :aria-label="t('transcription.models.downloadedLabel', { name: model.name })"
            >
              <Keycap variant="green-glass" size="sm" wide decorative>
                <span class="kr-model__legend">
                  <span>{{ t('transcription.models.ok') }}</span>
                  <span class="kr-model__legend-spacer" aria-hidden="true">{{
                    t('transcription.models.get')
                  }}</span>
                </span>
              </Keycap>
            </span>
            <IconButton
              v-if="model.name !== selected"
              class="kr-model__delete"
              :label="t('transcription.models.delete', { name: model.name })"
              :disabled="disabled"
              @click="store.remove(model.name)"
            >
              <Icon name="x" />
            </IconButton>
          </template>
          <span v-else-if="rowState(model) === 'download'" class="kr-model__progress">
            <ProgressBar
              class="kr-model__bar"
              :value="downloadPercent(model, store.progress.value[model.name])"
              :label="t('transcription.models.progress', { name: model.name })"
            />
            <span class="kr-model__pct"
              >{{ downloadPercent(model, store.progress.value[model.name]) }}%</span
            >
            <IconButton :label="t('transcription.models.cancel')" @click="store.cancel(model.name)">
              <Icon name="x" />
            </IconButton>
          </span>
          <Keycap
            v-else
            size="sm"
            wide
            :disabled="disabled"
            :aria-label="
              model.status === 'resumable'
                ? t('transcription.models.resumeLabel', { name: model.name })
                : t('transcription.models.getLabel', {
                    name: model.name,
                    size: format.bytes(model.bytes, { up: true }),
                  })
            "
            @click="store.download(model.name)"
          >
            <span class="kr-model__legend">
              <span>{{ t('transcription.models.get') }}</span>
              <span class="kr-model__legend-spacer" aria-hidden="true">{{
                t('transcription.models.ok')
              }}</span>
            </span>
          </Keycap>
        </span>
      </div>
      <p v-if="errorText(model)" class="kr-model__error" role="status">
        <Icon name="alert" class="kr-model__error-icon" />
        <span>{{ errorText(model) }}</span>
      </p>
    </template>
    <p v-if="store.loadFailed.value" class="kr-model__error" role="alert">
      <Icon name="alert" class="kr-model__error-icon" />
      <span>{{ t('transcription.models.loadFailed') }}</span>
    </p>
  </div>
</template>

<style>
.kr-models {
  display: flex;
  flex-direction: column;
  /* 6px between rows (v21): the 32px GET caps would otherwise touch and read as one block. */
  gap: var(--space-3);
}
.kr-model {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  block-size: 32px;
}
.kr-model__pick {
  display: grid;
  flex: 1;
  grid-template-columns: 14px 72px 60px 1fr;
  gap: var(--space-4);
  align-items: center;
  min-inline-size: 0;
  block-size: 100%;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font: var(--type-body);
  text-align: start;
  cursor: default;
}
.kr-model.is-selectable .kr-model__pick {
  cursor: pointer;
}
.kr-model__radio {
  box-sizing: border-box;
  inline-size: 14px;
  block-size: 14px;
  border: 1.5px solid var(--text-secondary); /* tertiary is under 3:1 for a control (DESIGN_SPEC 6) */
  border-radius: 50%;
}
.kr-model.is-selected .kr-model__radio {
  border: 4px solid var(--focus);
}
.kr-model__name {
  font-weight: 500;
}
.kr-model__size {
  color: var(--text-secondary);
  font: var(--type-mono);
}
.kr-model__note {
  overflow: hidden;
  color: var(--text-secondary); /* essential text: tertiary is ~3:1 (DESIGN_SPEC 6) */
  font: var(--type-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kr-model__tail {
  /* One grid cell: the OK cap and the delete ✕ that replaces it on hover lie on top of each other,
     so the slot keeps the width of the cap and nothing in the row moves. */
  display: grid;
  justify-items: end;
  align-items: center;
}
.kr-model__tail > * {
  grid-area: 1 / 1;
}
.kr-model__ok {
  display: flex;
}
.kr-model__delete {
  display: none;
  justify-self: center;
}
.kr-model:hover .kr-model__ok.has-delete,
.kr-model:focus-within .kr-model__ok.has-delete {
  visibility: hidden;
}
.kr-model:hover .kr-model__delete,
.kr-model:focus-within .kr-model__delete {
  display: grid;
}
/* Both legends in one cell, the other one hidden: OK and GET take the width of the wider one. */
.kr-model__legend {
  display: inline-grid;
  justify-items: center;
}
.kr-model__legend > * {
  grid-area: 1 / 1;
}
.kr-model__legend-spacer {
  visibility: hidden;
}
.kr-model__progress {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.kr-model__bar {
  inline-size: 44px;
}
.kr-model__pct {
  color: var(--text-secondary);
  font: 400 11px/14px var(--font-mono);
}
.kr-model__error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  margin: calc(-1 * var(--space-1)) 0 var(--space-3);
  padding-inline-start: 22px;
  color: var(--text-secondary);
  font: var(--type-caption);
}
.kr-model__error-icon {
  flex: none;
  inline-size: 12px;
  block-size: 12px;
  margin-block-start: 1px;
  color: var(--ink-warning);
}
</style>
