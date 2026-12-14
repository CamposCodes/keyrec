<!--
  AboutPanel (UI-10): "About" (journey screen 20), a sub-screen of Settings opened by "KEYREC 1.0.0".
  The compact wordmark with the version and the local-only promise, then how KEYREC is updated.

  Updates are manual (decision of 2026-12-04, docs/plan/00-decisions.md): the repository is private,
  there is no automatic update, and a new version is the newest GitHub Release, downloaded and
  installed by hand. So the panel has no CHECK NOW, no download and no "Restart to update" (the
  updater of main is off behind a flag): it says how to update and links to the Releases page.
  github.com is the one external host the app may open (EXTERNAL_LINK_HOSTS of
  src/main/security/navigation.ts); the link is a target="_blank" anchor, which main's window-open
  handler hands to `shell.openExternal` after checking the host.

  The header is a drag region, as in Settings (`kr-drag`, DESIGN_SPEC 4.8 and 5): Back and the link
  stay clickable, the title and the empty space move the window.
-->
<script setup lang="ts">
import { useT } from '../../i18n'
import Icon from '../../components/composite/Icon.vue'
import Wordmark from '../../components/keycap/Wordmark.vue'
// The header is a drag region: its rules (.kr-drag) are the stylesheet of DragRegion.vue.
import '../../components/primitives/DragRegion.vue'
import type { Settings } from '../../../shared/settingsSchema'
import { version } from '../../../../package.json'
import '../../features/transcription/messages'

/** Where a new version is downloaded from: the Releases page of the repository. */
const RELEASES_URL = 'https://github.com/CamposCodes/keyrec/releases'

defineProps<{ settings: Settings }>()
const emit = defineEmits<{
  back: []
  save: [patch: { updates: Partial<Settings['updates']> }]
}>()

const t = useT()
</script>

<template>
  <section class="kr-about" data-testid="about-panel">
    <header class="kr-settings__header kr-drag">
      <button type="button" class="kr-back" @click="emit('back')">
        <Icon name="chevron-left" />{{ t('settings.back') }}
      </button>
      <h2 class="t-title kr-settings__title">{{ t('settings.about.title') }}</h2>
    </header>
    <div class="kr-about__brand">
      <Wordmark compact :tagline="false" />
      <span class="kr-about__version">
        <b>{{ t('settings.about.version', { version }) }}</b>
        <span class="t-caption kr-about__local">{{ t('settings.about.local') }}</span>
      </span>
    </div>
    <div class="kr-settings__section">
      <h3 class="t-label kr-settings__label">{{ t('settings.about.updates') }}</h3>
      <p class="t-caption kr-about__manual">{{ t('settings.about.manual') }}</p>
      <a
        class="kr-link kr-about__release"
        data-testid="about-releases"
        :href="RELEASES_URL"
        target="_blank"
        rel="noopener noreferrer"
        ><Icon name="download" />{{ t('settings.about.downloadNew') }}</a
      >
    </div>
  </section>
</template>

<style>
.kr-about {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

.kr-about__brand {
  display: flex;
  align-items: center;
  gap: var(--space-5);
}

.kr-about__version {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.kr-about__version b {
  font-weight: 500;
}

.kr-about__local,
.kr-about__manual {
  color: var(--text-secondary);
}

.kr-about__manual {
  margin: 0;
}

.kr-about__release {
  align-self: flex-start;
}
</style>
