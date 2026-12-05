<!--
  ExportControl (TRX-11): the export of a transcript (journey screen 15, "Export"): the crista knob
  (size 56) with TXT · SRT · VTT · MD and the SAVE cap. SAVE asks main to write the chosen format
  (`trx.export`, destination `ask`): main shows the save-folder dialog, so the page never names a
  folder. Emits `exported` with the files written (none when the dialog was closed) and shows a toast.

  <ExportControl :recording-id="id" :disabled="failed" @exported="(paths) => ..." />
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useT } from '../../i18n'
import Knob from '../../components/hardware/Knob.vue'
import Keycap from '../../components/keycap/Keycap.vue'
import { useToasts } from '../../components/composite/useToasts'
import type { KnobOption } from '../../components/hardware/types'
import type { KeyrecApi } from '../../../shared/ipc/core'
import type { ExportFormat } from '../../../shared/transcription/types'
import './messages'

const props = withDefaults(
  defineProps<{
    recordingId: string
    disabled?: boolean
    api?: Pick<KeyrecApi['trx'], 'export'>
  }>(),
  { disabled: false, api: undefined },
)
const emit = defineEmits<{ exported: [paths: readonly string[]] }>()

const t = useT()
const { show } = useToasts()
const format = ref<ExportFormat>('srt')
const busy = ref(false)
const ORDER: readonly ExportFormat[] = ['txt', 'srt', 'vtt', 'md']
const options = computed<KnobOption<ExportFormat>[]>(() =>
  ORDER.map((value) => ({ value, label: value.toUpperCase() })),
)

async function save(): Promise<void> {
  if (busy.value || props.disabled) return
  busy.value = true
  try {
    const api = props.api ?? window.keyrec.trx
    const { paths } = await api.export({
      recordingId: props.recordingId,
      formats: [format.value],
      destination: 'ask',
    })
    if (paths.length > 0) {
      show({
        tone: 'success',
        title: t('transcription.export.saved', { count: paths.length }, paths.length),
        message: paths.map((path) => path.split(/[\\/]/).pop() ?? path).join(', '),
      })
    }
    emit('exported', paths)
  } catch {
    show({ tone: 'danger', title: t('transcription.export.failed') })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="kr-export">
    <span class="t-label kr-export__label">{{ t('transcription.export.label') }}</span>
    <div class="kr-export__knob">
      <Knob
        v-model="format"
        :options="options"
        :label="t('transcription.export.format')"
        size="lg"
        :disabled="disabled"
      />
    </div>
    <Keycap :disabled="disabled || busy" data-testid="export-save" @click="save">{{
      t('transcription.export.save')
    }}</Keycap>
  </div>
</template>

<style>
.kr-export {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-4);
}
.kr-export__label {
  align-self: flex-start;
  color: var(--text-secondary);
}
.kr-export__knob {
  inline-size: 140px;
}
</style>
