<!--
  Test support (UI-03b): the story page of the hardware controls. Nothing in the app imports it.

  tests/visual/hardware/index.html loads it through gallery.testkit.ts, and the Playwright spec of
  tests/visual/hardware takes the visual baselines and the axe scan from it. Both themes sit side by
  side (tokens.css lets any element carry data-theme), so every cell exists twice. `focus` and the
  press are drawn by the spec with a real Tab and a real pointer; the other states are props.

  The strings are demo text in English and in Brazilian Portuguese (?lang=pt-BR), kept here and not
  in locales/: they are not part of the product, and the real labels come from the views that use
  the controls. Every switch is named by the text of its row, the way a view names it.
-->
<script setup lang="ts">
import { computed, reactive } from 'vue'
import { useLocale } from '../../i18n'
import Knob from './Knob.vue'
import PinSwitch from './PinSwitch.vue'
import { PIN_SIZES, type KnobOption } from './types.ts'

const THEMES = ['light', 'dark'] as const
type Theme = (typeof THEMES)[number]

const PIN_STATES = ['off', 'on', 'disabled-off', 'disabled-on', 'focus'] as const

type ThemeChoice = 'system' | 'light' | 'dark'
type FormatChoice = 'txt' | 'srt' | 'vtt' | 'md'
type CountdownChoice = 0 | 3 | 5 | 10

interface Copy {
  readonly states: Readonly<Record<(typeof PIN_STATES)[number], string>>
  readonly mic: string
  readonly micDevice: string
  readonly system: string
  readonly systemDevice: string
  readonly countdown: string
  readonly theme: string
  readonly format: string
  readonly off: string
  readonly seconds: (count: number) => string
  readonly themes: Readonly<Record<ThemeChoice, string>>
}

const COPY: Readonly<Record<'en' | 'pt-BR', Copy>> = {
  en: {
    states: {
      off: 'Example off',
      on: 'Example on',
      'disabled-off': 'Unavailable off',
      'disabled-on': 'Unavailable on',
      focus: 'Example focus',
    },
    mic: 'Microphone',
    micDevice: 'MacBook Pro Microphone',
    system: 'System audio',
    systemDevice: 'System Audio',
    countdown: 'Countdown',
    theme: 'Theme',
    format: 'Export format',
    off: 'off',
    seconds: (count) => `${String(count)} s`,
    themes: { system: 'Auto', light: 'Light', dark: 'Dark' },
  },
  'pt-BR': {
    states: {
      off: 'Exemplo desligado',
      on: 'Exemplo ligado',
      'disabled-off': 'Indisponível desligado',
      'disabled-on': 'Indisponível ligado',
      focus: 'Exemplo com foco',
    },
    mic: 'Microfone',
    micDevice: 'Microfone do MacBook Pro',
    system: 'Áudio do sistema',
    systemDevice: 'Áudio do sistema',
    countdown: 'Contagem regressiva',
    theme: 'Tema',
    format: 'Formato de exportação',
    off: 'desl.',
    seconds: (count) => `${String(count)} s`,
    // The longest word that the real label may become: it stresses the left side of the dial.
    themes: { system: 'Automático', light: 'Claro', dark: 'Escuro' },
  },
}

const { locale } = useLocale()
const copy = computed(() => COPY[locale.value === 'pt-BR' ? 'pt-BR' : 'en'])

const countdownOptions = computed<KnobOption<CountdownChoice>[]>(() => [
  { value: 0, label: copy.value.off },
  { value: 3, label: copy.value.seconds(3) },
  { value: 5, label: copy.value.seconds(5) },
  { value: 10, label: copy.value.seconds(10) },
])
const themeOptions = computed<KnobOption<ThemeChoice>[]>(() => [
  { value: 'system', label: copy.value.themes.system },
  { value: 'light', label: copy.value.themes.light },
  { value: 'dark', label: copy.value.themes.dark },
])
const formatOptions: KnobOption<FormatChoice>[] = [
  { value: 'txt', label: 'TXT' },
  { value: 'srt', label: 'SRT' },
  { value: 'vtt', label: 'VTT' },
  { value: 'md', label: 'MD' },
]

function initialState() {
  return {
    pins: {
      'sm-off': false,
      'sm-on': true,
      'sm-disabled-off': false,
      'sm-disabled-on': true,
      'sm-focus': false,
      'md-off': false,
      'md-on': true,
      'md-disabled-off': false,
      'md-disabled-on': true,
      'md-focus': false,
    } as Record<string, boolean>,
    mic: true,
    system: false,
    micChannel: true,
    systemChannel: true,
    countdown: 3 as CountdownChoice,
    theme: 'system' as ThemeChoice,
    format: 'srt' as FormatChoice,
    // One knob for every detent, in the order of the options: the baselines of each position.
    detents3: (['system', 'light', 'dark'] as const).map((value) => ({ value })),
    detents4: (['txt', 'srt', 'vtt', 'md'] as const).map((value) => ({ value })),
    locked: 'light' as ThemeChoice,
  }
}

const state = reactive<Record<Theme, ReturnType<typeof initialState>>>({
  light: initialState(),
  dark: initialState(),
})
</script>

<template>
  <main class="gallery">
    <h1 class="gallery__title">Hardware controls</h1>

    <div class="gallery__panels">
      <section
        v-for="theme in THEMES"
        :key="theme"
        class="gallery__panel"
        :data-theme="theme"
        :data-testid="`panel-${theme}`"
      >
        <h2 class="gallery__heading">{{ theme }}</h2>

        <h3 class="gallery__subheading">Pin switch, sizes and states</h3>
        <div class="gallery__grid">
          <template v-for="size in PIN_SIZES" :key="size">
            <span class="gallery__rowhead">{{ size }}</span>
            <div
              v-for="pinState in PIN_STATES"
              :key="pinState"
              class="gallery__cell"
              :data-testid="`pin-${theme}-${size}-${pinState}`"
            >
              <PinSwitch
                v-model="state[theme].pins[`${size}-${pinState}`]"
                :size="size"
                :label="copy.states[pinState]"
                :disabled="pinState.startsWith('disabled')"
                :data-size="size"
                :data-state="pinState"
              />
            </div>
          </template>
        </div>

        <h3 class="gallery__subheading">Pin switch, in the rows of Idle</h3>
        <div class="gallery__rows" :data-testid="`rows-${theme}`">
          <div class="gallery__line">
            <PinSwitch v-model="state[theme].mic" :label="copy.mic" />
            <span class="gallery__name">{{ copy.mic }}</span>
            <span class="gallery__device">{{ copy.micDevice }}</span>
          </div>
          <div class="gallery__line">
            <PinSwitch v-model="state[theme].system" :label="copy.system" />
            <span class="gallery__name">{{ copy.system }}</span>
            <span class="gallery__device">{{ copy.systemDevice }}</span>
          </div>
        </div>

        <h3 class="gallery__subheading">Pin switch, the channels of Sources</h3>
        <div class="gallery__channels" :data-testid="`channels-${theme}`">
          <div class="gallery__channel">
            <span class="gallery__name">{{ copy.mic }}</span>
            <PinSwitch v-model="state[theme].micChannel" size="md" :label="copy.mic" />
            <span class="gallery__device">{{ copy.micDevice }}</span>
          </div>
          <div class="gallery__channel">
            <span class="gallery__name">{{ copy.system }}</span>
            <PinSwitch v-model="state[theme].systemChannel" size="md" :label="copy.system" />
            <span class="gallery__device">{{ copy.systemDevice }}</span>
          </div>
        </div>

        <h3 class="gallery__subheading">Knob, the two of Settings (52)</h3>
        <div class="gallery__units" :data-testid="`settings-${theme}`">
          <div class="gallery__unit" :data-testid="`unit-countdown-${theme}`">
            <span class="gallery__name">{{ copy.countdown }}</span>
            <Knob
              v-model="state[theme].countdown"
              :options="countdownOptions"
              :label="copy.countdown"
            />
          </div>
          <div class="gallery__unit" :data-testid="`unit-theme-${theme}`">
            <span class="gallery__name">{{ copy.theme }}</span>
            <Knob v-model="state[theme].theme" :options="themeOptions" :label="copy.theme" />
          </div>
        </div>

        <h3 class="gallery__subheading">Knob, the export format of Done (56)</h3>
        <div class="gallery__units gallery__units--single" :data-testid="`export-${theme}`">
          <div class="gallery__unit gallery__unit--wide" :data-testid="`unit-format-${theme}`">
            <span class="gallery__name">{{ copy.format }}</span>
            <Knob
              v-model="state[theme].format"
              :options="formatOptions"
              size="lg"
              :label="copy.format"
            />
          </div>
        </div>

        <h3 class="gallery__subheading">Knob, every detent of three values</h3>
        <div class="gallery__detents gallery__detents--three" :data-testid="`detents3-${theme}`">
          <div
            v-for="(detent, index) in state[theme].detents3"
            :key="index"
            class="gallery__unit"
            :data-testid="`detent3-${theme}-${String(index)}`"
          >
            <Knob
              v-model="detent.value"
              :options="themeOptions"
              :label="`${copy.theme} ${String(index + 1)}`"
            />
          </div>
        </div>

        <h3 class="gallery__subheading">Knob, every detent of four values</h3>
        <div class="gallery__detents gallery__detents--four" :data-testid="`detents4-${theme}`">
          <div
            v-for="(detent, index) in state[theme].detents4"
            :key="index"
            class="gallery__unit"
            :data-testid="`detent4-${theme}-${String(index)}`"
          >
            <Knob
              v-model="detent.value"
              :options="formatOptions"
              :label="`${copy.format} ${String(index + 1)}`"
            />
          </div>
        </div>

        <h3 class="gallery__subheading">Knob, disabled</h3>
        <div class="gallery__units gallery__units--single" :data-testid="`locked-${theme}`">
          <div class="gallery__unit">
            <Knob
              v-model="state[theme].locked"
              :options="themeOptions"
              disabled
              :label="`${copy.theme} (${copy.off})`"
            />
          </div>
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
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

.gallery__grid {
  display: grid;
  grid-template-columns: 40px repeat(5, 88px);
  align-items: center;
}

.gallery__rowhead {
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  color: var(--text-secondary);
}

.gallery__cell {
  display: grid;
  place-items: center;
  inline-size: 88px;
  block-size: 88px;
}

/* The compact rows of Idle: the lever at the left, the label, the device name. A row is 32px, the
   height of the lever's hit box (DESIGN_SPEC 3.5, 4.1). */
.gallery__rows {
  display: flex;
  flex-direction: column;
  inline-size: 328px;
}

.gallery__line {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  block-size: 32px;
}

.gallery__name {
  font: var(--type-label);
  letter-spacing: var(--type-label-tracking);
  text-transform: var(--type-label-transform);
  color: var(--text-secondary);
  white-space: nowrap;
}

.gallery__device {
  overflow: hidden;
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  color: var(--text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The two channel columns of Sources, with the 64px pins. */
.gallery__channels {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--space-4);
  inline-size: 328px;
}

.gallery__channel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  min-inline-size: 0;
}

/* The knobs of Settings, two in the 328px of a panel; the one of Done is 180px wide. */
.gallery__units {
  display: grid;
  grid-template-columns: repeat(2, 150px);
  gap: var(--space-4) 28px;
  inline-size: 328px;
}

.gallery__units--single {
  grid-template-columns: 1fr;
}

.gallery__unit {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  inline-size: 150px;
  min-inline-size: 0;
}

.gallery__unit--wide {
  inline-size: 180px;
}

/* The knobs of every detent. Three values come with the longest labels (Automático), which reach
   30px beyond the 150px of their unit, so those units stand further apart. */
.gallery__detents {
  display: grid;
  gap: var(--space-2) var(--space-4);
}

.gallery__detents--three {
  grid-template-columns: repeat(3, 150px);
  column-gap: 44px;
}

.gallery__detents--four {
  grid-template-columns: repeat(4, 150px);
}
</style>
