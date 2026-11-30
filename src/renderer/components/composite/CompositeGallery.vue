<!--
  Test support (UI-12): the story page of the composite components. Nothing in the app imports it.

  tests/visual/composite/index.html loads it through gallery.testkit.ts, and the Playwright spec of
  tests/visual/composite takes the visual baselines and the axe scan from it. Both themes sit side by
  side (tokens.css lets any element carry data-theme), so every cell exists twice. The open states of
  the menu and the select are drawn by the spec, with a real click and a real key; the rest are props.

  The strings are demo text in English and in Brazilian Portuguese (?lang=pt-BR), kept here and not
  in locales/: they are not part of the product, and the real text comes from the views that use
  the components. The transcript is in Portuguese in both, as the design's is.
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { useLocale } from '../../i18n'
import type { Segment } from '../../../shared/transcription/types.ts'
import IconButton from '../primitives/IconButton.vue'
import Icon from './Icon.vue'
import { ICON_NAMES } from './icons.ts'
import Menu from './Menu.vue'
import Select from './Select.vue'
import SourcePicker from './SourcePicker.vue'
import SourceRow from './SourceRow.vue'
import Toast from './Toast.vue'
import ToastHost from './ToastHost.vue'
import TranscriptView from './TranscriptView.vue'
import {
  TOAST_TONES,
  type AudioChannel,
  type MenuEntry,
  type SelectOption,
  type SourceTile,
} from './types.ts'
import { useToasts } from './useToasts.ts'
import type { SourceKind } from '../keycap/types.ts'

const THEMES = ['light', 'dark'] as const
type Theme = (typeof THEMES)[number]

interface Copy {
  readonly menuLabel: string
  readonly more: string
  readonly entries: Readonly<Record<'muteMic' | 'muteSystem' | 'marker' | 'discard', string>>
  readonly devicesLabel: string
  readonly channels: Readonly<Record<'mic' | 'system', { label: string; name: string }>>
  readonly language: string
  readonly format: string
  readonly auto: string
  readonly toasts: Readonly<
    Record<(typeof TOAST_TONES)[number], { title: string; message: string }>
  >
  readonly show: string
  readonly sources: {
    readonly display: (index: number) => string
    readonly systemUnavailable: string
    readonly windows: readonly string[]
  }
  readonly device: Readonly<Record<'mic' | 'builtIn' | 'usb' | 'system', string>>
}

const COPY: Readonly<Record<'en' | 'pt-BR', Copy>> = {
  en: {
    menuLabel: 'Recording options',
    more: 'More',
    entries: {
      muteMic: 'Mute mic',
      muteSystem: 'Mute system',
      marker: 'Add marker',
      discard: 'Discard',
    },
    devicesLabel: 'Microphone devices',
    channels: {
      mic: { label: 'Mic', name: 'Microphone' },
      system: { label: 'Sys', name: 'System audio' },
    },
    language: 'Language',
    format: 'Format',
    auto: 'Auto-detect',
    toasts: {
      info: { title: 'Saved to Movies/KEYREC', message: 'meeting-2026-11-27.srt' },
      success: { title: 'Copied 1,842 words', message: 'The transcript is on the clipboard.' },
      warning: { title: 'Hotkey in use', message: '⌘⇧R is taken by another app.' },
      danger: { title: 'Recording failed', message: 'Screen permission was revoked.' },
    },
    show: 'Show',
    sources: {
      display: (index) => `Display ${String(index)}`,
      systemUnavailable: 'System audio is not available on Linux in this version.',
      windows: ['Figma: KEYREC', 'Terminal', 'Meeting notes', 'Browser'],
    },
    device: {
      mic: 'MacBook Pro Microphone',
      builtIn: 'Built-in microphone',
      usb: 'USB headset',
      system: 'System Audio',
    },
  },
  'pt-BR': {
    menuLabel: 'Opções da gravação',
    more: 'Mais',
    entries: {
      muteMic: 'Silenciar mic',
      muteSystem: 'Silenciar sistema',
      marker: 'Adicionar marcador',
      discard: 'Descartar',
    },
    devicesLabel: 'Dispositivos de microfone',
    channels: {
      mic: { label: 'Mic', name: 'Microfone' },
      system: { label: 'Sis', name: 'Áudio do sistema' },
    },
    language: 'Idioma',
    format: 'Formato',
    auto: 'Detectar automaticamente',
    toasts: {
      info: { title: 'Salvo em Movies/KEYREC', message: 'reuniao-2026-11-27.srt' },
      success: {
        title: '1.842 palavras copiadas',
        message: 'A transcrição está na área de transferência.',
      },
      warning: { title: 'Atalho em uso', message: '⌘⇧R já é usado por outro app.' },
      danger: { title: 'A gravação falhou', message: 'A permissão de tela foi revogada.' },
    },
    show: 'Mostrar',
    sources: {
      display: (index) => `Tela ${String(index)}`,
      systemUnavailable: 'O áudio do sistema não está disponível no Linux nesta versão.',
      windows: ['Figma: KEYREC', 'Terminal', 'Notas da reunião', 'Navegador'],
    },
    device: {
      mic: 'Microfone do MacBook Pro',
      builtIn: 'Microfone embutido',
      usb: 'Fone USB',
      system: 'Áudio do sistema',
    },
  },
}

const { locale } = useLocale()
const copy = computed(() => COPY[locale.value === 'pt-BR' ? 'pt-BR' : 'en'])

// ---------------------------------------------------------------------------------------------
// the transcript: the design's own sample, with one word that whisper was not sure of
// ---------------------------------------------------------------------------------------------

function segment(
  id: number,
  startMs: number,
  text: string,
  unsure: readonly string[] = [],
): Segment {
  return {
    id,
    startMs,
    endMs: startMs + 6000,
    text,
    words: text.split(' ').map((word, index) => ({
      text: word,
      startMs: startMs + index * 300,
      endMs: startMs + index * 300 + 280,
      p: unsure.includes(word) ? 0.31 : 0.96,
    })),
  }
}

const SEGMENTS: readonly Segment[] = [
  segment(0, 2000, 'Bom dia a todos, vamos começar a reunião de planejamento do trimestre.'),
  segment(1, 9000, 'O primeiro ponto é o lançamento da versão beta.', ['lançamento']),
  segment(
    2,
    21000,
    'A equipe de design já fechou as telas principais, falta revisar os estados de erro.',
  ),
  segment(
    3,
    34000,
    'Sobre o áudio do sistema, vamos usar o ScreenCaptureKit no macOS 13 ou superior.',
  ),
  segment(
    4,
    48000,
    'Alguém tem dúvidas sobre o cronograma? Podemos ajustar a data se for necessário.',
  ),
  segment(5, 63000, 'Então decidimos mover o lançamento para a semana seguinte.', ['lançamento']),
  segment(6, 75000, 'Próximo ponto: modelos do whisper e o tamanho do download.'),
  segment(7, 3_683_000, 'Fechamos a reunião, obrigado a todos pela participação.'),
]

// ---------------------------------------------------------------------------------------------
// the source picker: two displays, four windows, drawn thumbnails
// ---------------------------------------------------------------------------------------------

// A thumbnail is the contract's data URL in the app; here it is a small SVG, which a data URL can
// carry as well and which is the same bytes on every machine.
function thumbnail(from: string, to: string, windows: number): string {
  const boxes = Array.from({ length: windows }, (_, index) => {
    const x = 14 + index * 26
    return `<rect x="${String(x)}" y="${String(10 + index * 6)}" width="64" height="36" rx="3" fill="white" fill-opacity="0.85"/>`
  }).join('')
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="148" height="84" viewBox="0 0 148 84">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/>` +
    `<stop offset="1" stop-color="${to}"/></linearGradient></defs>` +
    `<rect width="148" height="84" fill="url(#g)"/>${boxes}</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const THUMBNAILS = [
  thumbnail('#6d86a8', '#3e5272', 2),
  thumbnail('#b98a74', '#6a4a52', 1),
  thumbnail('#e9edf3', '#c6cfdc', 2),
  thumbnail('#1f2430', '#11141b', 3),
] as const

const sources = computed<SourceTile[]>(() => [
  {
    id: 'screen:1:0',
    kind: 'screen',
    name: copy.value.sources.display(1),
    thumbnail: THUMBNAILS[0],
  },
  {
    id: 'screen:2:0',
    kind: 'screen',
    name: copy.value.sources.display(2),
    thumbnail: THUMBNAILS[1],
  },
  ...copy.value.sources.windows.map((name, index): SourceTile => ({
    id: `window:${String(100 + index)}:0`,
    kind: 'window',
    name,
    // The last one has no picture yet: the listing without thumbnails came first.
    thumbnail: index === 3 ? null : (THUMBNAILS[index % THUMBNAILS.length] ?? null),
  })),
])

function channels(): { mic: AudioChannel; system: AudioChannel } {
  return {
    mic: {
      enabled: true,
      deviceId: 'mic-1',
      devices: [
        { id: 'mic-1', label: copy.value.device.mic },
        { id: 'mic-2', label: copy.value.device.builtIn },
        { id: 'mic-3', label: copy.value.device.usb },
      ],
      reading: { rms: -24, peak: -12 },
    },
    system: {
      enabled: true,
      deviceId: null,
      devices: [],
      deviceName: copy.value.device.system,
      reading: { rms: -34, peak: -20 },
    },
  }
}

// ---------------------------------------------------------------------------------------------
// the state of every cell
// ---------------------------------------------------------------------------------------------

function initial() {
  const base = channels()
  return {
    language: 'pt' as string | null,
    languageEmpty: null as string | null,
    languageMany: 'es' as string | null,
    format: 'mp4' as string | null,
    device: 'mic-1',
    query: '',
    searchQuery: 'lancamento',
    active: 2 as number | null,
    source: 'screen' as SourceKind,
    sourceId: 'screen:1:0' as string | null,
    windowSource: 'window' as SourceKind,
    windowId: 'window:101:0' as string | null,
    regionSource: 'region' as SourceKind,
    portalSource: 'screen' as SourceKind,
    mic: base.mic,
    system: base.system,
    // The same two channels in the states that the meter and the platform can put them in.
    hotMic: { ...base.mic, reading: { rms: -9, peak: -0.4 } },
    quietMic: { ...base.mic, reading: { rms: -80, peak: -72 } },
    offSystem: { ...base.system, enabled: false, reading: null },
    unavailableSystem: {
      ...base.system,
      enabled: false,
      reading: null,
      unavailable: copy.value.sources.systemUnavailable,
    },
    rowMic: base.mic.enabled,
    rowSystem: base.system.enabled,
  }
}

const state = reactive<Record<Theme, ReturnType<typeof initial>>>({
  light: initial(),
  dark: initial(),
})

const recordingMenu = computed<MenuEntry[]>(() => [
  { id: 'mute-mic', label: copy.value.entries.muteMic },
  { id: 'mute-system', label: copy.value.entries.muteSystem },
  {
    id: 'marker',
    label: copy.value.entries.marker,
    shortcut: '⌘⇧M',
    keyshortcuts: 'Meta+Shift+M',
  },
  { type: 'separator' },
  { id: 'discard', label: copy.value.entries.discard, disabled: true },
])

function deviceMenu(theme: Theme): MenuEntry[] {
  return [
    ...[
      ['mic-1', copy.value.device.mic],
      ['mic-2', copy.value.device.builtIn],
      ['mic-3', copy.value.device.usb],
    ].map(([id, label]): MenuEntry => ({
      type: 'radio',
      id: id ?? '',
      label: label ?? '',
      checked: state[theme].device === id,
    })),
  ]
}

const iconMenu = computed<MenuEntry[]>(() => [
  { id: 'mute-mic', label: copy.value.entries.muteMic, icon: 'mic-off' },
  { id: 'mute-system', label: copy.value.entries.muteSystem, icon: 'volume' },
  { id: 'marker', label: copy.value.entries.marker, icon: 'info', shortcut: '⌘⇧M' },
  { type: 'separator' },
  { id: 'discard', label: copy.value.entries.discard, icon: 'x' },
])

const languages = computed<SelectOption<string>[]>(() => [
  { value: 'auto', label: copy.value.auto },
  { value: 'en', label: 'English' },
  { value: 'pt', label: 'Português' },
  { value: 'es', label: 'Español' },
  { value: 'fr', label: 'Français' },
  // One option that cannot be chosen: the keys skip it and the pointer does not light it.
  { value: 'de', label: 'Deutsch', disabled: true },
  { value: 'it', label: 'Italiano' },
])

const manyLanguages = computed<SelectOption<string>[]>(() => [
  ...languages.value,
  ...[
    'Nederlands',
    'Polski',
    'Русский',
    'Türkçe',
    'العربية',
    '日本語',
    '한국어',
    '中文',
    'Svenska',
    'Dansk',
    'Suomi',
    'Norsk',
    'Čeština',
    'Magyar',
    'Română',
    'Ελληνικά',
    'עברית',
    'हिन्दी',
  ].map((label, index) => ({ value: `lang-${String(index)}`, label, disabled: index === 2 })),
])

const formats: readonly SelectOption<string>[] = [
  { value: 'mp4', label: 'MP4' },
  { value: 'webm', label: 'WebM' },
]

// A toast that the host shows: one, kept until the page goes (the spec has the host in view).
const { show, clear } = useToasts()

// The capture meter sends a reading up to 20 times a second. The loud channel gets one every half
// second, so that its clip LED, which holds for 1.5 s after the last clipping reading, stays lit the
// way it does under a real signal. The quiet channel needs none: its 5 s count from the first.
let meter: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  clear()
  show({ tone: 'success', title: copy.value.toasts.success.title, duration: 0 })
  meter = setInterval(() => {
    for (const theme of THEMES) {
      const channel = state[theme].hotMic
      const reading = channel.reading
      if (reading !== undefined && reading !== null) {
        state[theme].hotMic = { ...channel, reading: { ...reading } }
      }
    }
  }, 500)
})
onBeforeUnmount(() => {
  if (meter !== undefined) clearInterval(meter)
})
</script>

<template>
  <main class="gallery">
    <h1 class="gallery__title">Composite components</h1>

    <div class="gallery__panels">
      <section
        v-for="theme in THEMES"
        :key="theme"
        class="gallery__panel"
        :data-theme="theme"
        :data-testid="`panel-${theme}`"
      >
        <h2 class="gallery__heading">{{ theme }}</h2>

        <h3 class="gallery__subheading">Icons</h3>
        <ul class="gallery__icons" :data-testid="`icons-${theme}`">
          <li
            v-for="name in ICON_NAMES"
            :key="name"
            class="gallery__icon"
            :data-testid="`icon-${theme}-${name}`"
          >
            <Icon :name="name" />
            <span>{{ name }}</span>
          </li>
        </ul>
        <div class="gallery__row" :data-testid="`icon-sizes-${theme}`">
          <Icon name="search" />
          <Icon name="search" :size="24" />
          <Icon name="circle-check" :size="24" label="Ready" />
          <IconButton :label="copy.more"><Icon name="more" /></IconButton>
        </div>

        <h3 class="gallery__subheading">Menu</h3>
        <div class="gallery__menus">
          <div class="gallery__menu-cell" :data-testid="`menu-${theme}`">
            <Menu :items="recordingMenu" :label="copy.menuLabel">
              <template #trigger="{ attrs }">
                <IconButton
                  v-bind="attrs"
                  :label="copy.more"
                  :data-testid="`menu-trigger-${theme}`"
                >
                  <Icon name="more" />
                </IconButton>
              </template>
            </Menu>
          </div>
          <div class="gallery__menu-cell" :data-testid="`menu-icons-${theme}`">
            <Menu :items="iconMenu" :label="copy.menuLabel" align="end">
              <template #trigger="{ attrs }">
                <IconButton
                  v-bind="attrs"
                  :label="copy.more"
                  :data-testid="`menu-icons-trigger-${theme}`"
                >
                  <Icon name="more" />
                </IconButton>
              </template>
            </Menu>
          </div>
          <div class="gallery__menu-cell" :data-testid="`menu-radio-${theme}`">
            <Menu
              :items="deviceMenu(theme)"
              :label="copy.devicesLabel"
              @select="state[theme].device = $event"
            >
              <template #trigger="{ attrs }">
                <IconButton
                  v-bind="attrs"
                  :label="copy.devicesLabel"
                  :data-testid="`menu-radio-trigger-${theme}`"
                >
                  <Icon name="chevron-down" />
                </IconButton>
              </template>
            </Menu>
          </div>
        </div>

        <h3 class="gallery__subheading">Select</h3>
        <div class="gallery__selects">
          <div class="gallery__select" :data-testid="`select-${theme}`">
            <Select v-model="state[theme].language" :options="languages" :label="copy.language" />
          </div>
          <div
            class="gallery__select gallery__select--narrow"
            :data-testid="`select-format-${theme}`"
          >
            <Select v-model="state[theme].format" :options="formats" :label="copy.format" />
          </div>
          <div class="gallery__select" :data-testid="`select-empty-${theme}`">
            <Select
              v-model="state[theme].languageEmpty"
              :options="languages"
              :label="copy.language"
            />
          </div>
          <div class="gallery__select" :data-testid="`select-disabled-${theme}`">
            <Select
              v-model="state[theme].language"
              :options="languages"
              :label="copy.language"
              disabled
            />
          </div>
          <div class="gallery__select" :data-testid="`select-many-${theme}`">
            <Select
              v-model="state[theme].languageMany"
              :options="manyLanguages"
              :label="copy.language"
            />
          </div>
        </div>

        <h3 class="gallery__subheading">Toast</h3>
        <div class="gallery__toasts" :data-testid="`toasts-${theme}`">
          <div v-for="tone in TOAST_TONES" :key="tone" :data-testid="`toast-${theme}-${tone}`">
            <Toast
              :tone="tone"
              :title="copy.toasts[tone].title"
              :message="copy.toasts[tone].message"
              :action-label="tone === 'info' ? copy.show : undefined"
              :duration="0"
            />
          </div>
          <div :data-testid="`toast-title-${theme}`">
            <Toast :title="copy.toasts.success.title" :duration="0" tone="success" />
          </div>
        </div>
        <div class="gallery__frame" :data-testid="`toast-host-${theme}`">
          <ToastHost />
        </div>

        <h3 class="gallery__subheading">Transcript</h3>
        <div class="gallery__transcripts">
          <div class="gallery__done" :data-testid="`transcript-${theme}`">
            <TranscriptView
              v-model:active-id="state[theme].active"
              v-model:query="state[theme].query"
              :segments="SEGMENTS"
              class="gallery__transcript--done"
            />
          </div>
          <div class="gallery__done" :data-testid="`transcript-search-${theme}`">
            <TranscriptView
              v-model:query="state[theme].searchQuery"
              :segments="SEGMENTS"
              class="gallery__transcript--done"
            />
          </div>
          <div class="gallery__done" :data-testid="`transcript-tall-${theme}`">
            <TranscriptView :segments="SEGMENTS" />
          </div>
          <div class="gallery__done" :data-testid="`transcript-empty-${theme}`">
            <TranscriptView :segments="[]" class="gallery__transcript--done" />
          </div>
        </div>

        <h3 class="gallery__subheading">Source picker</h3>
        <div class="gallery__popup" :data-testid="`sources-${theme}`">
          <SourcePicker
            v-model:source="state[theme].source"
            v-model:source-id="state[theme].sourceId"
            v-model:mic="state[theme].mic"
            v-model:system="state[theme].system"
            :sources="sources"
          />
        </div>
        <div class="gallery__popup" :data-testid="`sources-window-${theme}`">
          <SourcePicker
            v-model:source="state[theme].windowSource"
            v-model:source-id="state[theme].windowId"
            v-model:mic="state[theme].hotMic"
            v-model:system="state[theme].offSystem"
            :sources="sources"
            class="gallery__sources--short"
          />
        </div>
        <div class="gallery__popup" :data-testid="`sources-state-${theme}`">
          <SourcePicker
            v-model:source="state[theme].regionSource"
            v-model:mic="state[theme].quietMic"
            v-model:system="state[theme].unavailableSystem"
            :sources="sources"
          />
        </div>
        <div class="gallery__popup" :data-testid="`sources-portal-${theme}`">
          <SourcePicker
            v-model:source="state[theme].portalSource"
            v-model:mic="state[theme].mic"
            v-model:system="state[theme].system"
            picker="portal"
          />
        </div>
        <div class="gallery__popup gallery__rows" :data-testid="`source-rows-${theme}`">
          <SourceRow
            v-model:enabled="state[theme].rowMic"
            layout="row"
            :label="copy.channels.mic.label"
            :name="copy.channels.mic.name"
            :device-name="copy.device.mic"
            :reading="{ rms: -24, peak: -12 }"
          />
          <SourceRow
            v-model:enabled="state[theme].rowSystem"
            layout="row"
            :label="copy.channels.system.label"
            :name="copy.channels.system.name"
            :device-name="copy.device.system"
            :reading="{ rms: -34, peak: -20 }"
          />
        </div>
      </section>
    </div>
  </main>
</template>

<style>
.gallery {
  padding: var(--space-8);
  background: var(--bg-canvas);
  color: var(--text-primary);
}

.gallery__title {
  margin: 0 0 var(--space-6);
  font: var(--type-title);
}

.gallery__panels {
  display: grid;
  grid-template-columns: repeat(2, max-content);
  gap: var(--space-8);
  align-items: start;
}

.gallery__panel {
  display: flex;
  flex-direction: column;
  align-items: start;
  padding: var(--space-8);
  border-radius: var(--radius-popup);
  background: var(--surface-popup-solid);
  color: var(--text-primary);
  box-shadow: var(--shadow-popup);
}

.gallery__heading {
  margin: 0 0 var(--space-6);
  font: var(--type-display);
  letter-spacing: var(--type-display-tracking);
}

.gallery__subheading {
  margin: var(--space-6) 0 var(--space-3);
  font: var(--type-label);
  letter-spacing: var(--type-label-tracking);
  text-transform: var(--type-label-transform);
  color: var(--text-secondary);
}

.gallery__icons {
  display: grid;
  grid-template-columns: repeat(7, 88px);
  gap: var(--space-4) 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.gallery__icon {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
  color: var(--text-secondary);
  font: var(--type-caption);
}

.gallery__row {
  display: flex;
  align-items: center;
  gap: var(--space-6);
  margin-block-start: var(--space-5);
  color: var(--text-secondary);
}

.gallery__menus {
  display: flex;
  gap: var(--space-6);
}

/* Room under the button for the menu that the spec opens. */
.gallery__menu-cell {
  box-sizing: border-box;
  inline-size: 220px;
  block-size: 190px;
  padding: var(--space-4);
}

.gallery__selects {
  display: grid;
  grid-template-columns: repeat(2, 220px);
  gap: var(--space-4) var(--space-6);
}

.gallery__select--narrow {
  inline-size: 120px;
}

.gallery__toasts {
  display: grid;
  grid-template-columns: repeat(2, 280px);
  gap: var(--space-4) var(--space-6);
}

/* A pop-up frame, 360px wide with the 16px padding, for what lives inside the panel. */
.gallery__popup {
  position: relative;
  box-sizing: border-box;
  inline-size: 360px;
  margin-block-end: var(--space-6);
  padding: var(--space-6);
  border-radius: var(--radius-popup);
  background: var(--surface-popup-solid);
  box-shadow: var(--shadow-popup);
  overflow: hidden;
}

.gallery__frame {
  position: relative;
  box-sizing: border-box;
  inline-size: 360px;
  block-size: 112px;
  margin-block-start: var(--space-6);
  border-radius: var(--radius-popup);
  background: var(--surface-popup-solid);
  box-shadow: var(--shadow-popup);
  overflow: hidden;
}

.gallery__transcripts {
  display: grid;
  grid-template-columns: repeat(2, 360px);
  gap: var(--space-6);
}

.gallery__done {
  box-sizing: border-box;
  inline-size: 360px;
  padding: var(--space-6);
  border-radius: var(--radius-popup);
  background: var(--surface-popup-solid);
  box-shadow: var(--shadow-popup);
}

/* The 150px well of Done (DESIGN_SPEC 4.7). */
.gallery__transcript--done {
  --kr-transcript-block-size: 150px;
}

/* A Sources screen short enough that the grid of windows has to scroll. */
.gallery__sources--short {
  block-size: 300px;
}

.gallery__rows {
  display: flex;
  flex-direction: column;
}
</style>
