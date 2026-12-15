<!--
  LibraryPanel (UI-10): the recordings library (journey screen 19, 360x520), a sub-screen of
  Settings opened by "Recordings" (the spec keeps Settings one screen; the plan's Library tab
  became this panel with its own Back). Header: Back, "Recordings" and the count and size. A search
  field over the names and the transcripts (`library.search`, the FTS index of STO-02), then the
  recordings grouped by date (Today, This week, Earlier), 48px rows: a thumbnail well with the
  duration, the name, and words · language, or what is missing. A click on a row (or on a search
  hit) opens the Done view of that recording (`recording.openRecording`, Jornada 19: "linha: abre 15
  Concluído"), which loads its transcript. ⋯ opens the actions (Jornada 19): open the transcript
  (the same Done), open the video, copy the transcript (`trx.get` then `clipboard.writeText`), show it in its folder, transcribe again, move to the Trash (never a delete). At the foot,
  "Open recordings folder". Before the first recording, an empty state.

  The header (Back, the title and the count) is a drag region, as in Settings (`kr-drag`, the rules
  of DragRegion.vue; DESIGN_SPEC 4.8 and 5): Back stays clickable. The search field sits under the
  header, outside the region, so it is never a handle.
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useFormat, useT } from '../../i18n'
import Icon from '../../components/composite/Icon.vue'
import Menu from '../../components/composite/Menu.vue'
import IconButton from '../../components/primitives/IconButton.vue'
// The header is a drag region: its rules (.kr-drag) are the stylesheet of DragRegion.vue.
import '../../components/primitives/DragRegion.vue'
import { useToasts } from '../../components/composite/useToasts'
import type { MenuEntry } from '../../components/composite/types'
import type { KeyrecApi } from '../../../shared/ipc/core'
import type { LibraryRecording, LibrarySearchHit } from '../../../shared/ipc/library'
import type { Settings } from '../../../shared/settingsSchema'
import { exportTxt } from '../../../shared/transcription/export/txt'
import { groupRecordings } from './groups'
import { useLanguageMenu } from '../../features/transcription/languageMenu'
import { useKeyboardFocus } from '../../composables/useKeyboardFocus'
import '../../features/transcription/messages'

export type LibraryApi = {
  library: Pick<KeyrecApi['library'], 'list' | 'search' | 'open' | 'reveal' | 'trash'>
  paths: Pick<KeyrecApi['paths'], 'openOutputDir'>
  trx: Pick<KeyrecApi['trx'], 'start' | 'get'>
  clipboard: Pick<KeyrecApi['clipboard'], 'writeText'>
  recording: Pick<KeyrecApi['recording'], 'openRecording'>
  videoImport: Pick<KeyrecApi['videoImport'], 'chooseFile'>
}

const props = withDefaults(
  defineProps<{
    /** The start/stop combination as text (`⌘⇧R`), for the empty state. */
    shortcut: string
    /** For "Re-transcribe": the model and language of the settings. */
    transcription?: Settings['transcription']
    api?: LibraryApi
  }>(),
  { transcription: undefined, api: undefined },
)
const emit = defineEmits<{ back: [] }>()

const t = useT()
// The search field marks a focus that came from the keyboard (DESIGN_SPEC 6, point 14).
const {
  keyboardFocus: searchKeyboardFocus,
  onFocus: onSearchFocus,
  onBlur: onSearchBlur,
} = useKeyboardFocus()
const format = useFormat()
const { show } = useToasts()
const api = (): LibraryApi => props.api ?? window.keyrec

const items = ref<readonly LibraryRecording[]>([])
const total = ref(0)
const loaded = ref(false)
/** The list could not be read: an error with a retry, never the empty state (DESIGN_SPEC 4.8). */
const loadError = ref(false)
/** The last search failed: an error line, never "no results". */
const searchError = ref(false)
const query = ref('')
const hits = ref<readonly LibrarySearchHit[] | null>(null)
const openMenu = ref<string | null>(null)
/** The row whose menu shows the languages, after "Re-transcribe" was chosen. */
const languageFor = ref<string | null>(null)
const languages = useLanguageMenu(() => props.transcription?.language)

const totalBytes = ref(0)
const groups = computed(() => groupRecordings(items.value))
const searching = computed(() => query.value.trim() !== '')

async function load(): Promise<void> {
  loadError.value = false
  try {
    const page = await api().library.list({ limit: 200 })
    items.value = page.items
    total.value = page.totalCount
    totalBytes.value = page.totalBytes
  } catch {
    items.value = []
    loadError.value = true
  } finally {
    loaded.value = true
  }
}
void load()

let timer: ReturnType<typeof setTimeout> | undefined
let searchSeq = 0
watch(query, (text) => {
  if (timer !== undefined) clearTimeout(timer)
  searchError.value = false
  if (text.trim() === '') {
    hits.value = null
    return
  }
  timer = setTimeout(() => {
    const seq = ++searchSeq
    void api()
      .library.search({ query: text.trim(), limit: 50 })
      .then((page) => {
        if (seq === searchSeq) hits.value = page.hits
      })
      .catch(() => {
        if (seq !== searchSeq) return
        hits.value = null
        searchError.value = true
      })
  }, 150)
})
onBeforeUnmount(() => {
  if (timer !== undefined) clearTimeout(timer)
})

function subtitle(item: LibraryRecording): { text: string; tone: 'ok' | 'info' | 'warning' } {
  if (item.status === 'missing') return { text: t('settings.library.fileMissing'), tone: 'warning' }
  if (item.status === 'recording') return { text: t('settings.library.inProgress'), tone: 'info' }
  const transcript = item.transcript
  if (!transcript || transcript.status !== 'done')
    return { text: t('settings.library.notTranscribed'), tone: 'info' }
  const words = t(
    'settings.library.words',
    { count: format.number(transcript.wordCount) },
    transcript.wordCount,
  )
  return {
    text: transcript.language
      ? t('settings.library.details', { words, language: transcript.language })
      : words,
    tone: 'ok',
  }
}

function menuItems(item: LibraryRecording): MenuEntry[] {
  if (languageFor.value === item.id) return languages.items.value
  const missing = item.status !== 'finalized'
  const noText = item.transcript?.status !== 'done'
  return [
    { id: 'transcript', label: t('settings.library.openTranscript'), disabled: missing || noText },
    { id: 'open', label: t('settings.library.openVideo'), icon: 'play', disabled: missing },
    { id: 'reveal', label: t('settings.library.showInFolder'), icon: 'folder', disabled: missing },
    { id: 'copy', label: t('settings.library.copyTranscript'), icon: 'copy', disabled: noText },
    {
      id: 'retranscribe',
      label: t('settings.library.retranscribe'),
      disabled: missing || props.transcription === undefined,
    },
    { type: 'separator' },
    { id: 'trash', label: t('settings.library.trash') },
  ]
}

async function run(item: LibraryRecording, action: string): Promise<void> {
  try {
    if (action === 'transcript') {
      await openDone(item)
    } else if (action === 'copy') {
      const transcript = await api().trx.get({ recordingId: item.id })
      if (!transcript) throw new Error('no transcript')
      await api().clipboard.writeText(
        exportTxt(transcript, {
          speakerLabels: { me: t('views.done.me'), others: t('views.done.others') },
        }),
      )
      const count = item.transcript?.wordCount ?? 0
      show({
        tone: 'success',
        title: t('settings.library.copied', {
          words: t('settings.library.words', { count: format.number(count) }, count),
        }),
      })
    } else if (action === 'open') {
      const { opened } = await api().library.open({ id: item.id })
      if (!opened) throw new Error('not opened')
    } else if (action === 'reveal') {
      await api().library.reveal({ id: item.id })
    } else if (action === 'trash') {
      await api().library.trash({ id: item.id })
      items.value = items.value.filter((other) => other.id !== item.id)
      total.value = Math.max(0, total.value - 1)
      totalBytes.value = Math.max(0, totalBytes.value - item.fileSize)
      if (hits.value) hits.value = hits.value.filter((hit) => hit.recording.id !== item.id)
    } else if (action === 'retranscribe') {
      // The menu closes after a choice: open it again on the languages (as Done's "Re-run as…").
      languageFor.value = item.id
      await nextTick()
      openMenu.value = item.id
    } else if (languageFor.value === item.id && props.transcription) {
      const language = languages.toLanguage(action)
      if (!language) return
      languageFor.value = null
      const settings = props.transcription
      await api().trx.start({
        recordingId: item.id,
        model: settings.model,
        language,
        translate: settings.translate,
        vad: true,
        speakers: false,
      })
      show({ title: t('settings.library.retranscribing'), message: item.title })
    }
  } catch {
    show({ tone: 'danger', title: t('settings.library.actionFailed') })
  }
}

/** Done for this recording: main moves the machine there, and Done loads the transcript. */
async function openDone(item: LibraryRecording): Promise<void> {
  try {
    await api().recording.openRecording({ recordingId: item.id })
  } catch {
    show({ tone: 'danger', title: t('settings.library.actionFailed') })
  }
}

/**
 * "Import video…" (spec v1.6.14): the file dialog opens in main and the page never gets a path. A
 * refusal, a failure and the end of the import come as alerts (useVideoImportNotice).
 */
async function importVideo(): Promise<void> {
  try {
    await api().videoImport.chooseFile()
  } catch {
    show({ tone: 'danger', title: t('settings.library.actionFailed') })
  }
}

async function openFolder(): Promise<void> {
  try {
    await api().paths.openOutputDir()
  } catch {
    show({ tone: 'danger', title: t('settings.library.actionFailed') })
  }
}

function setMenu(id: string, open: boolean): void {
  if (open) languageFor.value = null
  openMenu.value = open ? id : openMenu.value === id ? null : openMenu.value
}
</script>

<template>
  <section class="kr-library" data-testid="library-panel">
    <header class="kr-library__header kr-drag">
      <div class="kr-library__title-row">
        <button type="button" class="kr-back" @click="emit('back')">
          <Icon name="chevron-left" />{{ t('settings.back') }}
        </button>
        <h2 class="t-title kr-library__title">{{ t('settings.library.title') }}</h2>
      </div>
      <span class="t-mono kr-library__summary">{{
        total === 0
          ? '0'
          : t('settings.library.summary', {
              count: format.number(total),
              size: format.bytes(totalBytes),
            })
      }}</span>
    </header>
    <label class="kr-library__search" :class="{ 'is-keyboard-focus': searchKeyboardFocus }">
      <Icon name="search" class="kr-library__search-icon" />
      <input
        v-model="query"
        type="search"
        :placeholder="t('settings.library.search')"
        :aria-label="t('settings.library.search')"
        data-testid="library-search"
        @focus="onSearchFocus"
        @blur="onSearchBlur"
      />
    </label>

    <div class="kr-library__body">
      <template v-if="searching">
        <ul v-if="hits && hits.length > 0" class="kr-library__list" data-testid="library-hits">
          <li v-for="hit in hits" :key="hit.recording.id" class="kr-library__hit">
            <button type="button" class="kr-library__hit-main" @click="openDone(hit.recording)">
              <b class="kr-library__name">{{ hit.recording.title }}</b>
              <span class="kr-library__snippet"
                ><template v-for="(part, index) in hit.snippet" :key="index"
                  ><mark v-if="part.match">{{ part.text }}</mark
                  ><template v-else>{{ part.text }}</template></template
                ></span
              >
            </button>
          </li>
        </ul>
        <p v-else-if="searchError" class="kr-library__none" role="alert">
          {{ t('settings.library.searchError') }}
        </p>
        <p v-else-if="hits" class="kr-library__none">
          {{ t('settings.library.noResults', { query: query.trim() }) }}
        </p>
      </template>

      <div v-else-if="loaded && loadError" class="kr-library__empty" role="alert">
        <Icon name="alert" :size="20" class="kr-library__error-icon" />
        <b class="kr-library__empty-title">{{ t('settings.library.loadErrorTitle') }}</b>
        <span class="t-caption kr-library__empty-body">{{
          t('settings.library.loadErrorBody')
        }}</span>
        <button type="button" class="kr-link" @click="load">
          {{ t('settings.library.retry') }}
        </button>
      </div>

      <div v-else-if="loaded && items.length === 0" class="kr-library__empty">
        <Icon name="folder" :size="20" class="kr-library__empty-icon" />
        <b class="kr-library__empty-title">{{ t('settings.library.emptyTitle') }}</b>
        <span class="t-caption kr-library__empty-body">{{
          t('settings.library.emptyBody', { shortcut })
        }}</span>
      </div>

      <template v-else>
        <section v-for="group in groups" :key="group.group" class="kr-library__group">
          <h3 class="t-label kr-library__group-label">
            {{ t(`settings.library.groups.${group.group}`) }}
          </h3>
          <ul class="kr-library__list">
            <li
              v-for="item in group.items"
              :key="item.id"
              class="kr-library__row"
              :class="{
                'is-active': openMenu === item.id,
                'is-missing': item.status === 'missing',
              }"
              :data-recording="item.id"
            >
              <button
                type="button"
                class="kr-library__row-main"
                :disabled="item.status !== 'finalized'"
                @click="openDone(item)"
              >
                <span class="kr-library__thumb" aria-hidden="true">
                  <span class="kr-library__duration">{{ format.clock(item.durationMs) }}</span>
                </span>
                <span class="kr-library__text">
                  <b class="kr-library__name">{{ item.title }}</b>
                  <span class="kr-library__sub" :class="`is-${subtitle(item).tone}`">
                    <Icon
                      v-if="subtitle(item).tone === 'info'"
                      name="info"
                      :size="12"
                      class="kr-library__sub-icon is-info"
                    />
                    <Icon
                      v-else-if="subtitle(item).tone === 'warning'"
                      name="alert"
                      :size="12"
                      class="kr-library__sub-icon is-warning"
                    />
                    {{ subtitle(item).text }}
                  </span>
                </span>
              </button>
              <Menu
                :open="openMenu === item.id"
                :items="menuItems(item)"
                :label="t('settings.library.actions', { name: item.title })"
                align="end"
                @update:open="(open: boolean) => setMenu(item.id, open)"
                @select="(action: string) => run(item, action)"
              >
                <template #trigger="{ attrs }">
                  <IconButton
                    v-bind="attrs"
                    :label="t('settings.library.actions', { name: item.title })"
                  >
                    <Icon name="more" />
                  </IconButton>
                </template>
              </Menu>
            </li>
          </ul>
        </section>
      </template>
    </div>

    <footer class="kr-library__footer">
      <button type="button" class="kr-link" @click="openFolder">
        <Icon name="folder" />{{ t('settings.library.openFolder') }}
      </button>
      <button type="button" class="kr-link" @click="importVideo">
        <Icon name="file-video-camera" />{{ t('settings.library.importVideo') }}
      </button>
    </footer>
  </section>
</template>

<style>
.kr-library {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  block-size: 100%;
  min-block-size: 0;
}
.kr-library__header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-block-size: 40px;
}
.kr-library__title-row {
  display: flex;
  align-items: center;
  gap: var(--space-5);
}
.kr-library__title {
  margin: 0;
}
.kr-library__summary {
  color: var(--text-secondary);
}
.kr-library__search {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-3);
  block-size: 28px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-sm);
  background: var(--surface-sunken);
  /* The 3:1 outline of a field in light (border-control, v1.6.15; none in dark). */
  box-shadow: inset 0 0 0 1px var(--border-control);
}
/* No ring on the field (DESIGN_SPEC 6, point 14): a focus from the keyboard darkens the fill one
   step of surface.sunken; a click shows the caret only. Windows High Contrast keeps the system's
   outline, which a fill in Canvas could not replace. */
.kr-library__search.is-keyboard-focus {
  background-image: linear-gradient(var(--surface-sunken), var(--surface-sunken));
}
@media (forced-colors: active) {
  .kr-library__search:focus-within {
    outline: 2px solid Highlight;
    outline-offset: 2px;
  }
}
.kr-library__search-icon {
  flex: none;
  color: var(--text-secondary);
}
.kr-library__search input {
  flex: 1;
  min-inline-size: 0;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font: var(--type-body);
}
.kr-library__search input::placeholder {
  color: var(--text-tertiary);
}
.kr-library__body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1);
  overflow-y: auto;
  min-block-size: 0;
  margin-inline: calc(-1 * var(--space-2));
  padding-inline: var(--space-2);
}
.kr-library__group-label {
  margin: var(--space-4) 0 var(--space-1);
  color: var(--text-secondary);
}
.kr-library__list {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}
.kr-library__row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  block-size: 48px;
  padding: 0 var(--space-2) 0 var(--space-4);
  border-radius: var(--radius-sm);
}
.kr-library__row.is-active,
.kr-library__row:hover {
  background: var(--surface-segment-active);
}
.kr-library__row-main,
.kr-library__hit-main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: var(--space-5);
  min-inline-size: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font: var(--type-body);
  text-align: start;
  cursor: pointer;
}
.kr-library__row-main:disabled {
  cursor: default;
}
.kr-library__thumb {
  position: relative;
  flex: none;
  inline-size: 56px;
  block-size: 32px;
  border-radius: var(--radius-xs);
  background: var(--surface-sunken);
  box-shadow: inset 0 0 0 1px var(--border-hairline);
}
.kr-library__duration {
  position: absolute;
  inset-inline-end: var(--space-2);
  inset-block-end: var(--space-1);
  /* Secondary falls under 4.5:1 on the sunken thumb of a hovered or active row (UI-11). */
  color: var(--text-primary);
  font: 400 10px/12px var(--font-mono);
}
.kr-library__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1);
  min-inline-size: 0;
}
.kr-library__name {
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kr-library__row.is-missing .kr-library__name {
  color: var(--text-secondary);
}
.kr-library__sub {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--text-secondary);
  font: var(--type-caption);
}
.kr-library__sub-icon.is-info {
  color: var(--info);
}
.kr-library__sub-icon.is-warning {
  color: var(--ink-warning);
}
.kr-library__hit {
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-sm);
}
.kr-library__hit:hover {
  background: var(--surface-segment-active);
}
.kr-library__hit-main {
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
}
.kr-library__snippet {
  display: -webkit-box;
  overflow: hidden;
  color: var(--text-secondary);
  font: var(--type-caption);
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.kr-library__snippet mark {
  border-radius: 2px;
  background: var(--surface-search-hit);
  color: inherit;
}
.kr-library__none {
  margin: var(--space-6) 0;
  color: var(--text-secondary);
  font: var(--type-caption);
  text-align: center;
}
.kr-library__empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: var(--space-2);
  text-align: center;
}
.kr-library__error-icon {
  color: var(--ink-warning);
}
.kr-library__empty-icon {
  color: var(--text-secondary);
}
.kr-library__empty-title {
  margin-block-start: var(--space-2);
  font-weight: 500;
}
.kr-library__empty-body {
  color: var(--text-secondary);
}
.kr-library__footer {
  display: flex;
  justify-content: space-between;
  padding-block-start: var(--space-2);
}
</style>
