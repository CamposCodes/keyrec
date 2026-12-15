<!--
  SettingsView (UI-10): 08 Settings (DESIGN_SPEC 4.8, journey screens 17 and 18), 360x520, one
  screen that scrolls. No Save button: every control writes its own patch (`settings.set`) at once,
  and Back ends. Top to bottom, in the order of the spec ("Lista com hardware"):

    MODEL      the model manager (TRX-11): 32px rows, OK / GET / bar + % + ✕
    LANGUAGE   the transcription language (search, recent, all 99) and Translate to English (pin)
    HOTKEYS    Start / Stop, Pause / Resume, Marker, Mute mic, Show / Hide as small keycaps; a click
               records a new combination, and a clash shows a warning caption under its row. The
               section starts collapsed (2026-12-13): its label is a disclosure button
    OUTPUT     the output folder in a well, its name read first and the folder above it in DM Mono,
               with CHANGE inside (main shows the folder dialog: paths.chooseOutputDir); then the
               file format (WebM / MP4) and the video quality as latched keycaps (KeycapChoice), one
               row each (2026-12-14, point 12: they were selects)
    GENERAL    Launch at login and Hide pop-up in capture (pins at the right), App language, and
               the Countdown and Theme knobs side by side
    LIBRARY    Recordings, with the count and size: opens the library panel
    ABOUT      KEYREC and the version: opens the about panel

  Library and About are sub-screens with their own Back (journey screens 19 and 20), so Settings
  stays the single screen of the spec. Back from Settings itself is emitted as `back`: the app
  sends the machine back to the screen it came from.

  Launch at login is hidden on Linux, where Electron has no login item (src/main/modules/login-item.ts).

  The HOTKEYS disclosure (DESIGN_SPEC 4.8, 2.8 and 6): the section label is a <button> inside the
  <h2>, with aria-expanded and aria-controls pointing at the rows (a role="region" it labels), and
  the chevron of the selects turned 180° when open. The rows are `inert` while collapsed, so Tab
  skips them. The height animates with `grid-template-rows` 0fr to 1fr over --duration-base and
  --ease-out, and not at all under reduced motion. The state is not remembered: Settings opens with
  the section collapsed, unless a hotkey needs attention (a clash, a conflict, an invalid
  combination); then it opens by itself, so its warning caption is never out of sight.

  The header is a drag region (`kr-drag`, the rules of DragRegion.vue; DESIGN_SPEC 4.8 and 5), like
  the headers of Idle and Sources: the title and the empty space move the window, Back stays
  clickable. The Library and About panels do the same with their own headers.
-->
<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, useId, watch } from 'vue'
import { useFormat, useLocale, useT } from '../../i18n'
import Icon from '../../components/composite/Icon.vue'
import Select from '../../components/composite/Select.vue'
import Knob from '../../components/hardware/Knob.vue'
import PinSwitch from '../../components/hardware/PinSwitch.vue'
import Keycap from '../../components/keycap/Keycap.vue'
import KeycapChoice from '../../components/keycap/KeycapChoice.vue'
// The header is a drag region: its rules (.kr-drag) are the stylesheet of DragRegion.vue.
import '../../components/primitives/DragRegion.vue'
import type { SelectOption } from '../../components/composite/types'
import type { KnobOption } from '../../components/hardware/types'
import { useTheme } from '../../composables/useTheme'
import ModelManager from '../../features/transcription/ModelManager.vue'
import LanguagePicker from '../../features/transcription/LanguagePicker.vue'
import { canTranslate } from '../../features/transcription/models'
import LibraryPanel from '../library/LibraryPanel.vue'
import AboutPanel from './AboutPanel.vue'
import HotkeyField from './HotkeyField.vue'
import { acceleratorText, type KeyPlatform } from './hotkeys'
import { useSettings } from './useSettings'
import { decodeIpcError } from '../../../shared/ipc-error'
import type { HotkeysSnapshot } from '../../../shared/ipc/hotkeys'
import type { OutputDirInfo } from '../../../shared/ipc/paths'
import { splitFolder } from './outputFolder'
import { LOCALE_NAMES, resolveLocale, type LanguageSetting } from '../../../shared/i18n/locales'
import {
  COUNTDOWN_SECONDS,
  HOTKEY_ACTIONS,
  type CountdownSeconds,
  type HotkeyAction,
  type ThemeSetting,
} from '../../../shared/settingsVocabulary'
import type { RendererSettingsPatch } from '../../../shared/settingsSchema'
import type { OutputFormat, VideoQuality } from '../../../shared/capture/vocabulary'
import type { TranscriptionLanguage } from '../../../shared/transcription/types'
import { version } from '../../../../package.json'
import '../../features/transcription/messages'

const emit = defineEmits<{ back: [] }>()

const t = useT()
const format = useFormat()
const localeApi = useLocale()
const theme = useTheme()
const settingsStore = useSettings()
const settings = settingsStore.settings

const panel = ref<'main' | 'library' | 'about'>('main')
const status = shallowRef<HotkeysSnapshot>()
const outputDir = shallowRef<OutputDirInfo>()
const outputError = ref<string>()
const saveError = ref(false)
const duplicate = ref<Partial<Record<HotkeyAction, HotkeyAction>>>({})
const library = ref<{ count: number; bytes: number }>()

const platform = computed<KeyPlatform>(() => status.value?.platform ?? 'win32')
const loginItemSupported = computed(() => platform.value !== 'linux')

const stopHotkeys = window.keyrec.hotkeys.onChanged((next) => {
  status.value = next
})
onScopeDispose(stopHotkeys)
void window.keyrec.hotkeys
  .status()
  .then((next) => {
    status.value ??= next
  })
  .catch(() => undefined)
void window.keyrec.paths
  .outputDir()
  .then((info) => {
    outputDir.value = info
  })
  .catch(() => undefined)

async function loadLibrarySummary(): Promise<void> {
  try {
    const page = await window.keyrec.library.list({ limit: 200 })
    library.value = {
      count: page.total,
      bytes: page.items.reduce((sum, item) => sum + item.fileSize, 0),
    }
  } catch {
    library.value = undefined
  }
}
void loadLibrarySummary()
watch(panel, (next) => {
  if (next === 'main') void loadLibrarySummary()
})

// The settings that the page applies on its own side as well (STO-01: main applies them to the
// native theme and the tray).
watch(
  () => settings.value?.general.theme,
  (next) => {
    if (next) theme.setPreference(next)
  },
)
watch(
  () => settings.value?.general.language,
  (next) => {
    if (next) localeApi.setLocale(resolveLocale(next, navigator.languages))
  },
)

async function save(patch: RendererSettingsPatch): Promise<boolean> {
  const result = await settingsStore.save(patch)
  saveError.value = !result.ok && result.code !== 'STO_E_SETTINGS_INVALID'
  return result.ok
}

// ---- transcription
const model = computed({
  get: () => settings.value?.transcription.model ?? '',
  set: (value: string) => {
    const patch: RendererSettingsPatch = { transcription: { model: value } }
    if (!canTranslate(value) && settings.value?.transcription.translate)
      patch.transcription = { model: value, translate: false }
    void save(patch)
  },
})
const language = computed({
  get: (): TranscriptionLanguage => settings.value?.transcription.language ?? 'auto',
  set: (value: TranscriptionLanguage) => void save({ transcription: { language: value } }),
})
const translatable = computed(() => canTranslate(model.value))
const translate = computed({
  get: () => settings.value?.transcription.translate ?? false,
  set: (value: boolean) => void save({ transcription: { translate: value } }),
})

// ---- hotkeys
const HOTKEY_LABELS = {
  startStop: 'settings.hotkeys.startStop',
  pause: 'settings.hotkeys.pause',
  marker: 'settings.hotkeys.marker',
  micMute: 'settings.hotkeys.micMute',
  showHide: 'settings.hotkeys.showHide',
} as const

async function changeHotkey(action: HotkeyAction, accelerator: string): Promise<void> {
  const current = settings.value?.hotkeys
  if (!current) return
  duplicate.value = Object.fromEntries(
    Object.entries(duplicate.value).filter(([key]) => key !== action),
  )
  const ok = await save({ hotkeys: { [action]: accelerator } })
  if (!ok) {
    const owner = HOTKEY_ACTIONS.find(
      (other) => other !== action && current[other].toLowerCase() === accelerator.toLowerCase(),
    )
    if (owner) duplicate.value = { ...duplicate.value, [action]: owner }
  }
}

function hotkeyCaption(action: HotkeyAction): string | undefined {
  const owner = duplicate.value[action]
  if (owner) return t('settings.hotkeys.duplicate', { action: t(HOTKEY_LABELS[owner]) })
  const state = status.value?.hotkeys[action].state
  if (state === 'conflict') return t('settings.hotkeys.conflict')
  if (state === 'duplicate')
    return t('settings.hotkeys.duplicate', { action: t(HOTKEY_LABELS.startStop) })
  if (state === 'invalid') return t('settings.hotkeys.invalid')
  return undefined
}

// The disclosure: collapsed when Settings opens, open by itself when a hotkey has a warning. The
// region's `inert` is bound as `true` or nothing: a plain `false` would be written as the attribute
// inert="false" wherever the element has no `inert` property, and the attribute alone means inert.
const hotkeysOpen = ref(false)
const hotkeysToggleId = useId()
const hotkeysRegionId = useId()
const hotkeysNeedAttention = computed(() =>
  HOTKEY_ACTIONS.some((action) => hotkeyCaption(action) !== undefined),
)
watch(
  hotkeysNeedAttention,
  (needed) => {
    if (needed) hotkeysOpen.value = true
  },
  { immediate: true },
)

// ---- output
async function chooseOutputDir(): Promise<void> {
  outputError.value = undefined
  try {
    const result = await window.keyrec.paths.chooseOutputDir()
    outputDir.value = result.outputDir
  } catch (error) {
    const code = decodeIpcError(error)?.code
    outputError.value =
      code === 'STO_E_PATH_INVALID'
        ? t('settings.output.invalid')
        : t('settings.output.notWritable')
  }
}

const outputFolder = computed(() => splitFolder(outputDir.value?.path ?? ''))

// ---- capture: the file a recording ends as and its bit rate
const formatOptions: SelectOption<OutputFormat>[] = [
  { value: 'webm', label: 'WebM' },
  { value: 'mp4', label: 'MP4' },
]
const captureFormat = computed({
  get: (): OutputFormat => settings.value?.capture.format ?? 'webm',
  set: (value: OutputFormat) => {
    if (value !== settings.value?.capture.format) void save({ capture: { format: value } })
  },
})
const qualityOptions = computed<SelectOption<VideoQuality>[]>(() => [
  { value: 'high', label: t('settings.output.qualityHigh') },
  { value: 'medium', label: t('settings.output.qualityMedium') },
  { value: 'low', label: t('settings.output.qualityLow') },
])
const captureQuality = computed({
  get: (): VideoQuality => settings.value?.capture.quality ?? 'high',
  set: (value: VideoQuality) => {
    if (value !== settings.value?.capture.quality) void save({ capture: { quality: value } })
  },
})

// ---- general
const launchAtLogin = computed({
  get: () => settings.value?.general.launchAtLogin ?? false,
  set: (value: boolean) => void save({ general: { launchAtLogin: value } }),
})
const hidePopup = computed({
  get: () => !(settings.value?.capture.showPopupInRecording ?? false),
  set: (value: boolean) => void save({ capture: { showPopupInRecording: !value } }),
})
const appLanguages = computed<SelectOption<LanguageSetting>[]>(() => [
  { value: 'system', label: t('common.language.system') },
  { value: 'en', label: LOCALE_NAMES.en },
  { value: 'pt-BR', label: LOCALE_NAMES['pt-BR'] },
])
const appLanguage = computed({
  get: (): LanguageSetting => settings.value?.general.language ?? 'system',
  set: (value: LanguageSetting | null | undefined) => {
    if (value) void save({ general: { language: value } })
  },
})
const countdownOptions = computed<KnobOption<CountdownSeconds>[]>(() =>
  COUNTDOWN_SECONDS.map((value) => ({
    value,
    label:
      value === 0
        ? t('settings.general.countdownOff')
        : t('settings.general.countdownSeconds', { count: value }),
  })),
)
const countdown = computed({
  get: (): CountdownSeconds => settings.value?.general.countdownSec ?? 3,
  set: (value: CountdownSeconds) => void save({ general: { countdownSec: value } }),
})
const themeOptions = computed<KnobOption<ThemeSetting>[]>(() => [
  { value: 'system', label: t('settings.general.themeAuto') },
  { value: 'light', label: t('settings.general.themeLight') },
  { value: 'dark', label: t('settings.general.themeDark') },
])
const themeSetting = computed({
  get: (): ThemeSetting => settings.value?.general.theme ?? 'system',
  set: (value: ThemeSetting) => void save({ general: { theme: value } }),
})

const startStopText = computed(() =>
  acceleratorText(settings.value?.hotkeys.startStop ?? 'CommandOrControl+Shift+R', platform.value),
)
const librarySummary = computed(() =>
  library.value === undefined
    ? ''
    : library.value.count === 0
      ? '0'
      : t('settings.library.summary', {
          count: format.number(library.value.count),
          size: format.bytes(library.value.bytes),
        }),
)
</script>

<template>
  <div class="kr-settings" data-testid="settings-view">
    <LibraryPanel
      v-if="panel === 'library'"
      :shortcut="startStopText"
      :transcription="settings?.transcription"
      @back="panel = 'main'"
    />
    <AboutPanel
      v-else-if="panel === 'about' && settings"
      :settings="settings"
      @back="panel = 'main'"
      @save="save"
    />
    <template v-else>
      <header class="kr-settings__header kr-drag">
        <button type="button" class="kr-back" data-testid="settings-back" @click="emit('back')">
          <Icon name="chevron-left" />{{ t('settings.back') }}
        </button>
        <h1 class="t-title kr-settings__title">{{ t('settings.title') }}</h1>
      </header>
      <p v-if="saveError" class="kr-settings__alert" role="alert">
        <Icon name="alert" :size="12" class="kr-settings__alert-icon" />{{
          t('settings.saveFailed')
        }}
      </p>
      <div v-if="settings" class="kr-settings__scroll">
        <section class="kr-settings__section kr-settings__section--model">
          <h2 class="t-label kr-settings__label">{{ t('settings.sections.model') }}</h2>
          <ModelManager v-model="model" />
        </section>

        <section class="kr-settings__section">
          <div class="kr-settings__row">
            <h2 class="t-label kr-settings__label kr-settings__row-label">
              {{ t('settings.sections.language') }}
            </h2>
            <LanguagePicker v-model="language" />
          </div>
          <div class="kr-settings__row kr-settings__row--pin">
            <span class="kr-settings__row-label">{{ t('settings.translate') }}</span>
            <PinSwitch
              v-model="translate"
              :label="t('settings.translate')"
              :disabled="!translatable"
              :title="translatable ? undefined : t('settings.translateUnavailable')"
              data-setting="translate"
            />
          </div>
        </section>

        <section
          class="kr-settings__section kr-settings__section--hotkeys"
          :class="{ 'is-open': hotkeysOpen }"
        >
          <h2 class="t-label kr-settings__label">
            <button
              :id="hotkeysToggleId"
              type="button"
              class="kr-settings__disclosure"
              :aria-expanded="hotkeysOpen"
              :aria-controls="hotkeysRegionId"
              data-testid="hotkeys-toggle"
              @click="hotkeysOpen = !hotkeysOpen"
            >
              <span>{{ t('settings.sections.hotkeys') }}</span>
              <Icon name="chevron-down" :size="14" class="kr-settings__disclosure-chevron" />
            </button>
          </h2>
          <div
            :id="hotkeysRegionId"
            class="kr-settings__collapsible"
            role="region"
            :aria-labelledby="hotkeysToggleId"
            :inert="hotkeysOpen ? undefined : true"
            data-testid="hotkeys-region"
          >
            <div class="kr-settings__collapsible-content">
              <HotkeyField
                v-for="action in HOTKEY_ACTIONS"
                :key="action"
                :data-hotkey="action"
                :label="t(HOTKEY_LABELS[action])"
                :accelerator="settings.hotkeys[action]"
                :platform="platform"
                :caption="hotkeyCaption(action)"
                @change="(accelerator: string) => changeHotkey(action, accelerator)"
              />
              <p
                v-if="status?.notes.includes('wayland-portal')"
                class="t-caption kr-settings__note"
              >
                {{ t('settings.hotkeys.wayland') }}
              </p>
            </div>
          </div>
        </section>

        <section class="kr-settings__section">
          <h2 class="t-label kr-settings__label">{{ t('settings.sections.output') }}</h2>
          <div class="kr-settings__folder-well" data-testid="output-dir" :title="outputDir?.path">
            <Icon name="folder" :size="16" class="kr-settings__folder-icon" />
            <span class="kr-settings__folder-text">
              <span class="kr-settings__folder-name" data-testid="output-dir-name">{{
                outputFolder.name
              }}</span>
              <span
                v-if="outputFolder.parent"
                class="t-mono kr-settings__folder"
                data-testid="output-dir-parent"
                data-overflow="ellipsis"
                >{{ outputFolder.parent }}</span
              >
            </span>
            <Keycap
              size="sm"
              wide
              :aria-label="t('settings.output.chooseLabel')"
              data-testid="output-change"
              @click="chooseOutputDir"
              >{{ t('settings.output.change') }}</Keycap
            >
          </div>
          <p v-if="outputError" class="kr-settings__alert" role="alert">
            <Icon name="alert" :size="12" class="kr-settings__alert-icon" />{{ outputError }}
          </p>
          <div class="kr-settings__row kr-settings__row--tall">
            <span class="kr-settings__row-label">{{ t('settings.output.format') }}</span>
            <KeycapChoice
              v-model="captureFormat"
              :options="formatOptions"
              :label="t('settings.output.format')"
              data-setting="format"
            />
          </div>
          <div class="kr-settings__row kr-settings__row--tall">
            <span class="kr-settings__row-label">{{ t('settings.output.quality') }}</span>
            <KeycapChoice
              v-model="captureQuality"
              :options="qualityOptions"
              :label="t('settings.output.quality')"
              data-setting="quality"
            />
          </div>
        </section>

        <section class="kr-settings__section">
          <h2 class="t-label kr-settings__label">{{ t('settings.sections.general') }}</h2>
          <div v-if="loginItemSupported" class="kr-settings__row kr-settings__row--pin">
            <span class="kr-settings__row-label">{{ t('settings.general.launchAtLogin') }}</span>
            <PinSwitch
              v-model="launchAtLogin"
              :label="t('settings.general.launchAtLogin')"
              data-setting="launchAtLogin"
            />
          </div>
          <div class="kr-settings__row kr-settings__row--pin">
            <span class="kr-settings__row-label">{{ t('settings.general.hidePopup') }}</span>
            <PinSwitch
              v-model="hidePopup"
              :label="t('settings.general.hidePopup')"
              data-setting="hidePopup"
            />
          </div>
          <div class="kr-settings__row">
            <span class="kr-settings__row-label">{{ t('settings.general.appLanguage') }}</span>
            <div class="kr-settings__select">
              <Select
                v-model="appLanguage"
                :options="appLanguages"
                :label="t('settings.general.appLanguage')"
                align="end"
                data-setting="appLanguage"
              />
            </div>
          </div>
          <div class="kr-settings__knobs">
            <div class="kr-settings__knob">
              <span class="t-label kr-settings__knob-label">{{
                t('settings.general.countdown')
              }}</span>
              <Knob
                v-model="countdown"
                :options="countdownOptions"
                :label="t('settings.general.countdown')"
                data-setting="countdown"
              />
            </div>
            <div class="kr-settings__knob">
              <span class="t-label kr-settings__knob-label">{{ t('settings.general.theme') }}</span>
              <Knob
                v-model="themeSetting"
                :options="themeOptions"
                :label="t('settings.general.theme')"
                data-setting="theme"
              />
            </div>
          </div>
        </section>

        <section class="kr-settings__section">
          <h2 class="t-label kr-settings__label">{{ t('settings.sections.library') }}</h2>
          <button
            type="button"
            class="kr-settings__link"
            data-testid="open-library"
            @click="panel = 'library'"
          >
            <span class="kr-settings__row-label">{{ t('settings.library.recordings') }}</span>
            <span class="kr-settings__link-value">
              <span class="t-mono">{{ librarySummary }}</span>
              <Icon name="chevron-left" class="kr-settings__chevron-right" />
            </span>
          </button>
        </section>

        <section class="kr-settings__section">
          <h2 class="t-label kr-settings__label">{{ t('settings.sections.about') }}</h2>
          <button
            type="button"
            class="kr-settings__link"
            data-testid="open-about"
            @click="panel = 'about'"
          >
            <span class="kr-settings__row-label">{{ t('common.app.name') }}</span>
            <span class="kr-settings__link-value">
              <span class="t-mono">{{ version }}</span>
              <Icon name="chevron-left" class="kr-settings__chevron-right" />
            </span>
          </button>
        </section>
      </div>
    </template>
  </div>
</template>

<style>
.kr-settings {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  box-sizing: border-box;
  inline-size: 100%;
  block-size: 100%;
  min-block-size: 0;
  color: var(--text-primary);
  font: var(--type-body);
}
.kr-settings__header {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-5);
  min-block-size: 40px;
}
.kr-settings__title {
  margin: 0;
}
.kr-back,
.kr-link {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  box-sizing: border-box;
  min-block-size: 28px; /* the same 28px hit area as .kr-view__link, without moving the layout */
  margin-block: -5px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--text-secondary); /* the focus blue is 3.9:1 on the light surface (DESIGN_SPEC 6) */
  font: var(--type-body);
  cursor: pointer;
}
.kr-link {
  gap: var(--space-3);
}
.kr-settings__scroll {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-7);
  overflow-x: hidden;
  overflow-y: auto;
  min-block-size: 0;
  margin-inline: calc(-1 * var(--space-6));
  padding: 0 var(--space-7) var(--space-9) var(--space-6);
  scrollbar-width: thin;
}
.kr-settings__section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.kr-settings__section--model {
  gap: 0;
}
.kr-settings__section--model > .kr-settings__label {
  margin-block-end: var(--space-2);
}
.kr-settings__label {
  margin: 0;
  color: var(--text-secondary);
}
/* HOTKEYS, a disclosure (DESIGN_SPEC 4.8). The label is the button, the whole width of the row and
   28px tall (the hit area of DESIGN_SPEC 6); the focus ring is the global :focus-visible one. */
.kr-settings__section--hotkeys {
  gap: 0;
}
.kr-settings__disclosure {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-4);
  box-sizing: border-box;
  inline-size: 100%;
  min-block-size: 28px;
  /* 28px tall around the 12px line of the label, which stays where it was. */
  margin-block: calc(-1 * var(--space-4));
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-align: start;
  text-transform: inherit;
  cursor: pointer;
}
.kr-settings__disclosure:hover {
  color: var(--text-primary);
}
.kr-settings__disclosure-chevron {
  flex: none;
  color: var(--text-secondary);
  transition: transform var(--duration-base) var(--ease-out);
}
.kr-settings__section--hotkeys.is-open .kr-settings__disclosure-chevron {
  transform: rotate(180deg);
}
/* The rows: a one-row grid that goes from 0fr to 1fr, so the height animates to the height of the
   content, whatever it is. Hidden once closed (visibility waits for the end of the animation);
   inert in the markup, so Tab never lands in a closed section. */
.kr-settings__collapsible {
  display: grid;
  grid-template-rows: 0fr;
  visibility: hidden;
  transition:
    grid-template-rows var(--duration-base) var(--ease-out),
    visibility 0s linear var(--duration-base);
}
.kr-settings__section--hotkeys.is-open .kr-settings__collapsible {
  grid-template-rows: 1fr;
  visibility: visible;
  transition:
    grid-template-rows var(--duration-base) var(--ease-out),
    visibility 0s linear 0s;
}
.kr-settings__collapsible-content {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-block-size: 0;
  /* Clips the rows while the height moves, but not the 2px focus ring and its 2px offset. */
  overflow: clip;
  overflow-clip-margin: 4px;
}
/* The gap under the label, inside the part that collapses, so a closed section leaves none. */
.kr-settings__collapsible-content > :first-child {
  margin-block-start: var(--space-2);
}
@media (prefers-reduced-motion: reduce) {
  .kr-settings__collapsible,
  .kr-settings__section--hotkeys.is-open .kr-settings__collapsible,
  .kr-settings__disclosure-chevron {
    transition: none;
  }
}
.kr-settings__row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-block-size: 28px;
}
.kr-settings__row--tall {
  min-block-size: 40px;
}
/* A row with a pin is 36px and the lever's hit box 32px tall (its box is 36x30), so two pins, or a
   pin and the language select above it, never share a point (DESIGN_SPEC 3.5, 4.8). */
.kr-settings__row--pin {
  min-block-size: 36px;
}
.kr-settings__row-label {
  flex: 1;
  min-inline-size: 0;
}
/* The output folder (DESIGN_SPEC 4.8, 2026-12-14): a well, the surface.sunken of the transcript
   and of Permissions, with the folder icon, the name in Sora, the folder above it in DM Mono, cut at
   the start when it does not fit, and CHANGE inside at the right. */
.kr-settings__folder-well {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  box-sizing: border-box;
  min-block-size: 48px;
  padding: var(--space-3) var(--space-3) var(--space-3) var(--space-5);
  border-radius: var(--radius-sm);
  background:
    linear-gradient(var(--surface-sunken), var(--surface-sunken)), var(--surface-well-base);
  box-shadow: var(--shadow-well);
  outline: var(--outline-contrast);
  outline-offset: -1px;
}
.kr-settings__folder-icon {
  flex: none;
  color: var(--text-secondary);
}
.kr-settings__folder-text {
  display: grid;
  flex: 1;
  gap: 2px;
  min-inline-size: 0;
}
.kr-settings__folder-name {
  overflow: hidden;
  font: 500 13px/16px var(--font-ui);
  color: var(--text-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.kr-settings__folder {
  overflow: hidden;
  flex: 1;
  min-inline-size: 0;
  font-size: 11px;
  line-height: 14px;
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl;
  text-align: start;
}
.kr-settings__select {
  flex: none;
  min-inline-size: 104px;
}
.kr-settings__knobs {
  display: flex;
  justify-content: space-between;
  margin-block-start: var(--space-4);
}
.kr-settings__knob {
  display: flex;
  flex-direction: column;
  align-items: center;
  box-sizing: border-box;
  inline-size: 148px;
  padding-block-start: var(--space-2);
}
.kr-settings__knob-label {
  color: var(--text-secondary);
}
.kr-settings__link {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  min-block-size: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-primary);
  font: var(--type-body);
  text-align: start;
  cursor: pointer;
}
.kr-settings__link-value {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--text-secondary);
}
.kr-settings__chevron-right {
  transform: scaleX(-1);
}
.kr-settings__note {
  margin: 0;
  color: var(--text-secondary);
}
.kr-settings__alert {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin: 0;
  color: var(--text-secondary);
  font: var(--type-caption);
}
.kr-settings__alert-icon {
  flex: none;
  color: var(--ink-warning);
}
</style>
