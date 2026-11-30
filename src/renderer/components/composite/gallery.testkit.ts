import { createApp } from 'vue'
import { createAppI18n } from '../../i18n'
import '../../styles/tokens.css'
import '../../styles/global.css'
import CompositeGallery from './CompositeGallery.vue'

// Entry of the story page of the composite components (UI-12). tests/visual/composite/index.html
// loads it under a Vite dev server that the Playwright spec starts; the app never does. `?lang=pt-BR`
// switches the language. The page says it is ready once the fonts are in, so that a screenshot
// never catches the fallback face.

const lang = new URLSearchParams(window.location.search).get('lang')
const { i18n } = createAppI18n({ locale: lang === 'pt-BR' ? 'pt-BR' : 'en' })

createApp(CompositeGallery).use(i18n).mount('#app')

void document.fonts.ready.then(() => {
  document.documentElement.dataset.galleryReady = 'true'
})
