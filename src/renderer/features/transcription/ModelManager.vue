<!--
  ModelManager (TRX-11): the model list of Settings (DESIGN_SPEC 4.8, journey screens 17 and 18).
  One 32px row per model: a radio, the name, the size (mono), a one-word note and, at the end, a ✓
  in success when the model is on disk, the GET cap when it is not (or a download stopped or
  failed: GET resumes it), or the bar, the percent and a cancel ✕ while it downloads. A failed
  download shows a caption under its row. A row with ✓ is chosen with a click; the radio marks the
  chosen one. A downloaded model that is not chosen shows a delete ✕ in place of its ✓ on hover and
  on focus.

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
          <span class="kr-model__size">{{ format.bytes(model.bytes) }}</span>
          <span class="kr-model__note">{{ note(model) }}</span>
        </button>
        <span class="kr-model__tail">
          <template v-if="rowState(model) === 'ok'">
            <span class="kr-model__check" :class="{ 'has-delete': model.name !== selected }">
              <Icon name="check" :label="t('transcription.models.downloaded')" />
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
                    size: format.bytes(model.bytes),
                  })
            "
            @click="store.download(model.name)"
            >{{ t('transcription.models.get') }}</Keycap
          >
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
  border: 1.5px solid var(--text-tertiary);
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
  display: flex;
  justify-content: flex-end;
  align-items: center;
  min-inline-size: 32px;
}
.kr-model__check {
  display: flex;
  color: var(--success);
}
.kr-model__delete {
  display: none;
}
.kr-model:hover .kr-model__check.has-delete,
.kr-model:focus-within .kr-model__check.has-delete {
  display: none;
}
.kr-model:hover .kr-model__delete,
.kr-model:focus-within .kr-model__delete {
  display: grid;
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
  color: var(--warning);
}
</style>
