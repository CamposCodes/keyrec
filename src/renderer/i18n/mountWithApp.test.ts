import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../../tests/component/helpers/mountWithApp'
import LocaleProbe from './LocaleProbe.vue'

// Feature tests mount their components with mountWithApp (TEST-01), which brings its own vue-i18n
// instance filled from locales/. useT, useFormat and useLocale only ask for "the installed vue-i18n",
// so they have to work under it as well as under the instance of src/renderer/plugins/i18n.ts.

describe('the i18n composables under mountWithApp', () => {
  it('render the catalogs of locales/ in English', () => {
    const { wrapper } = mountWithApp(LocaleProbe)

    expect(wrapper.get('h1').text()).toBe('Transcription & recording')
    expect(wrapper.get('button').text()).toBe('Cancel')
    expect(wrapper.get('[data-testid="words"]').text()).toBe('1,842 words')
    expect(wrapper.get('[data-testid="size"]').text()).toBe('1.5 GB')
  })

  it('render them in Portuguese, and follow setLocale', async () => {
    const { wrapper, setLocale } = mountWithApp(LocaleProbe, { locale: 'pt-BR' })

    expect(wrapper.get('button').text()).toBe('Cancelar')
    expect(wrapper.get('[data-testid="words"]').text()).toBe('1.842 palavras')
    expect(wrapper.get('[data-testid="size"]').text()).toBe('1,5 GB')

    setLocale('en')
    await nextTick()

    expect(wrapper.get('button').text()).toBe('Cancel')
    expect(wrapper.get('section').attributes('lang')).toBe('en')
  })
})
