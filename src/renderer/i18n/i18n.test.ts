import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'
import type { Catalogs } from '../../shared/i18n/catalog.ts'
import { createFormatter, type Formatter } from '../../shared/i18n/format.ts'
import installI18n from '../plugins/i18n.ts'
import { createAppI18n, getAppI18n, useFormat, useLocale, useT } from './index.ts'
import LocaleProbe from './LocaleProbe.vue'

function languages(...tags: string[]): void {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(tags)
}

beforeEach(() => {
  languages('en-US', 'en')
})

afterEach(() => {
  vi.restoreAllMocks()
  document.documentElement.lang = ''
})

describe('createAppI18n', () => {
  it('starts in the first supported language of the browser, English when none is', () => {
    languages('fr-CA', 'pt-BR', 'en-US')
    expect(createAppI18n().locale.value).toBe('pt-BR')
    languages('fr-CA', 'de')
    expect(createAppI18n().locale.value).toBe('en')
  })

  it('asks for the one language of the browser when it lists none', () => {
    languages()
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('pt-PT')
    expect(createAppI18n().locale.value).toBe('pt-BR')
  })

  it('starts in the locale it is given', () => {
    expect(createAppI18n({ locale: 'pt-BR' }).locale.value).toBe('pt-BR')
  })

  it('keeps <html lang> in step with the locale', async () => {
    const app = createAppI18n({ locale: 'pt-BR' })
    expect(document.documentElement.lang).toBe('pt-BR')
    app.setLocale('en')
    await nextTick()
    expect(document.documentElement.lang).toBe('en')
  })

  it('serves one shared instance to the plugin', () => {
    expect(getAppI18n()).toBe(getAppI18n())
  })

  it('uses the catalogs it is given', () => {
    const catalogs: Catalogs = {
      en: { common: { hello: 'Hello' } },
      'pt-BR': { common: { hello: 'Olá' } },
    }
    const { i18n } = createAppI18n({ catalogs })
    expect(i18n.global.t('common.hello')).toBe('Hello')
    i18n.global.locale.value = 'pt-BR'
    expect(i18n.global.t('common.hello')).toBe('Olá')
  })

  it('falls back to English for a key the locale lacks, and to the key for one nobody has', () => {
    const catalogs: Catalogs = {
      en: { common: { onlyEnglish: 'Only in English' } },
      'pt-BR': { common: {} },
    }
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { i18n } = createAppI18n({ locale: 'pt-BR', catalogs })
    expect(i18n.global.t('common.onlyEnglish')).toBe('Only in English')
    expect(i18n.global.t('common.nobody')).toBe('common.nobody')
  })
})

describe('switching the locale at runtime', () => {
  it('re-renders a mounted component: text, plural forms, sizes and the lang attribute', async () => {
    const app = createAppI18n({ locale: 'en' })
    const wrapper = mount(LocaleProbe, { global: { plugins: [app.i18n] } })
    expect(wrapper.get('h1').text()).toBe('Transcription & recording')
    expect(wrapper.get('button').text()).toBe('Cancel')
    expect(wrapper.get('[data-testid="words"]').text()).toBe('1,842 words')
    expect(wrapper.get('[data-testid="size"]').text()).toBe('1.5 GB')
    expect(wrapper.get('section').attributes('lang')).toBe('en')

    app.setLocale('pt-BR')
    await nextTick()

    expect(wrapper.get('h1').text()).toBe('Transcrição e gravação')
    expect(wrapper.get('button').text()).toBe('Cancelar')
    expect(wrapper.get('[data-testid="words"]').text()).toBe('1.842 palavras')
    expect(wrapper.get('[data-testid="size"]').text()).toBe('1,5 GB')
    expect(wrapper.get('section').attributes('lang')).toBe('pt-BR')

    app.setLocale('en')
    await nextTick()
    expect(wrapper.get('button').text()).toBe('Cancel')
  })

  it('switches every mounted component of the instance at once', async () => {
    const app = createAppI18n({ locale: 'en' })
    const one = mount(LocaleProbe, { global: { plugins: [app.i18n] } })
    const two = mount(LocaleProbe, { global: { plugins: [app.i18n] } })
    app.setLocale('pt-BR')
    await nextTick()
    expect(one.get('button').text()).toBe('Cancelar')
    expect(two.get('button').text()).toBe('Cancelar')
  })

  it('also switches when a component calls setLocale from useLocale', async () => {
    const app = createAppI18n({ locale: 'en' })
    const Picker = defineComponent({
      setup() {
        const { locale, setLocale, locales, localeNames } = useLocale()
        const t = useT()
        return () =>
          h('div', [
            h('p', { 'data-testid': 'current' }, locale.value),
            h('p', { 'data-testid': 'label' }, t('common.language.label')),
            h(
              'ul',
              locales.map((code) =>
                h(
                  'li',
                  {
                    key: code,
                    onClick: () => {
                      setLocale(code)
                    },
                  },
                  localeNames[code],
                ),
              ),
            ),
          ])
      },
    })
    const wrapper = mount(Picker, { global: { plugins: [app.i18n] } })
    expect(wrapper.get('[data-testid="current"]').text()).toBe('en')
    expect(wrapper.get('[data-testid="label"]').text()).toBe('Language')
    expect(wrapper.findAll('li').map((item) => item.text())).toEqual([
      'English',
      'Português (Brasil)',
    ])

    await wrapper.findAll('li')[1]?.trigger('click')

    expect(wrapper.get('[data-testid="current"]').text()).toBe('pt-BR')
    expect(wrapper.get('[data-testid="label"]').text()).toBe('Idioma')
    expect(app.locale.value).toBe('pt-BR')
  })
})

describe('useT', () => {
  it('forwards every call shape to vue-i18n', async () => {
    const app = createAppI18n({ locale: 'en' })
    const Calls = defineComponent({
      setup() {
        const t = useT()
        return () =>
          h(
            'p',
            [
              t('common.actions.cancel'),
              t('common.counts.words', 1),
              t('common.counts.words', 5),
              t('common.counts.words', { count: 'many' }, 5),
              t('common.counts.words', { count: 2 }),
            ].join(' | '),
          )
      },
    })
    const wrapper = mount(Calls, { global: { plugins: [app.i18n] } })
    expect(wrapper.text()).toBe('Cancel | 1 word | 5 words | many words | 2 words')
    app.setLocale('pt-BR')
    await nextTick()
    expect(wrapper.text()).toBe('Cancelar | 1 palavra | 5 palavras | many palavras | 2 palavras')
  })

  it('has checked keys: only keys of locales/en compile', () => {
    const rejected = (): string[] => {
      const t = useT()
      return [
        // @ts-expect-error not a key of locales/en
        t('common.actions.nope'),
        // @ts-expect-error a namespace is not a message
        t('common'),
        // @ts-expect-error a namespace nobody registered
        t('nonexistentNamespace.title'),
      ]
    }
    // Never called (useT needs a component): it only has to fail to compile, `npm run typecheck`.
    expect(rejected).toBeTypeOf('function')
  })
})

describe('useFormat', () => {
  it('formats in the active locale and follows a switch', async () => {
    const app = createAppI18n({ locale: 'en' })
    const Numbers = defineComponent({
      setup() {
        const format = useFormat()
        return () =>
          h(
            'p',
            [
              format.locale,
              format.number(1842),
              format.bytes(1.5 * 1024 ** 3),
              format.clock(767_000),
              format.percent(0.64),
              format.languageName('pt'),
            ].join(' | '),
          )
      },
    })
    const wrapper = mount(Numbers, { global: { plugins: [app.i18n] } })
    expect(wrapper.text()).toBe('en | 1,842 | 1.5 GB | 12:47 | 64% | Portuguese')
    app.setLocale('pt-BR')
    await nextTick()
    expect(wrapper.text()).toBe('pt-BR | 1.842 | 1,5 GB | 12:47 | 64% | português')
  })

  it('gives the same answers as the shared formatter of the active locale, for every method', async () => {
    const app = createAppI18n({ locale: 'en' })
    const moment = Date.UTC(2026, 10, 27, 21, 41)
    const answers = (format: Formatter): string[] => [
      format.timestamp(83_000),
      format.date(moment, { dateStyle: 'medium', timeZone: 'UTC' }),
      format.dateTime(moment, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }),
      format.relativeTime(moment - 300_000, moment),
    ]
    let seen: string[] = []
    const Dates = defineComponent({
      setup() {
        const format = useFormat()
        return () => {
          seen = answers(format)
          return h('p', seen.join(' | '))
        }
      },
    })
    mount(Dates, { global: { plugins: [app.i18n] } })
    expect(seen).toEqual(answers(createFormatter('en')))
    app.setLocale('pt-BR')
    await nextTick()
    expect(seen).toEqual(answers(createFormatter('pt-BR')))
    expect(seen[3]).toBe('há 5 minutos')
  })
})

describe('the app plugin (src/renderer/plugins/i18n.ts)', () => {
  it('installs vue-i18n on the shared instance, so a real app renders translated text', async () => {
    const shared = getAppI18n()
    shared.setLocale('en')
    const app = createApp(LocaleProbe)
    installI18n(app)
    const host = document.createElement('div')
    app.mount(host)
    expect(host.querySelector('button')?.textContent).toBe('Cancel')

    shared.setLocale('pt-BR')
    await nextTick()
    expect(host.querySelector('button')?.textContent).toBe('Cancelar')

    app.unmount()
    shared.setLocale('en')
  })
})
