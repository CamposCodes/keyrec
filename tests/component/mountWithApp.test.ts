import { screen } from '@testing-library/vue'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, inject, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import enCommon from '../../locales/en/common.json'
import ptCommon from '../../locales/pt-BR/common.json'
import { flattenTree, type Catalogs } from '../../src/shared/i18n/catalog.ts'
import { expectedApiKeys, registry } from '../../src/shared/ipc/index.ts'
import { createFakeKeyrec } from './helpers/fakeKeyrec'
import { createTestApp, mergeCatalogs, mountWithApp, renderWithApp } from './helpers/mountWithApp'

interface Bridge {
  settings: { get(): Promise<{ theme: string }> }
}

// Messages of the real locales/ files, by dotted key, so that these tests keep working when
// somebody renames a key or rewords a message.
function messagesOf(tree: unknown): Map<string, string> {
  const flat = new Map<string, string>()
  flattenTree(tree, 'common', flat)
  return flat
}
const en = messagesOf(enCommon)
const pt = messagesOf(ptCommon)
const keys = [...en.keys()]
/** A message that pt-BR words differently from English, so that a wrong locale shows. */
const translatedKey = keys.find((key) => en.get(key) !== pt.get(key)) ?? ''
const otherKey = keys.find((key) => key !== translatedKey) ?? ''

const messages = {
  en: { greeting: { hello: 'Hello, {name}', only: 'Only in English' } },
  'pt-BR': { greeting: { hello: 'Olá, {name}' } },
}

const Greeting = defineComponent({
  setup() {
    const { t } = useI18n()
    return () =>
      h('div', [
        h('p', { 'data-testid': 'hello' }, t('greeting.hello', { name: 'Ana' })),
        h('p', { 'data-testid': 'only' }, t('greeting.only')),
        h('p', { 'data-testid': 'missing' }, t('greeting.nowhere')),
      ])
  },
})

/** Reads the media features the way UI-01's useTheme does, and follows changes. */
const SchemeProbe = defineComponent({
  setup() {
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const isDark = ref(dark.matches)
    const isReduced = ref(reduced.matches)
    dark.addEventListener('change', (event) => {
      isDark.value = event.matches
    })
    return () => h('p', `${isDark.value ? 'dark' : 'light'}${isReduced.value ? ' reduced' : ''}`)
  },
})

beforeEach(() => {
  // vue-i18n warns about a missing key and about a fallback; these tests look at the text instead.
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('mountWithApp: i18n', () => {
  it('renders English by default and shows a missing key as the key itself', () => {
    const { wrapper } = mountWithApp(Greeting, { messages })

    expect(wrapper.get('[data-testid=hello]').text()).toBe('Hello, Ana')
    expect(wrapper.get('[data-testid=missing]').text()).toBe('greeting.nowhere')
  })

  it('renders pt-BR, and falls back to English for a key that pt-BR lacks', () => {
    const { wrapper } = mountWithApp(Greeting, { locale: 'pt-BR', messages })

    expect(wrapper.get('[data-testid=hello]').text()).toBe('Olá, Ana')
    expect(wrapper.get('[data-testid=only]').text()).toBe('Only in English')
  })

  it('switches the language of the running app', async () => {
    const { wrapper, setLocale } = mountWithApp(Greeting, { messages })

    setLocale('pt-BR')
    await nextTick()

    expect(wrapper.get('[data-testid=hello]').text()).toBe('Olá, Ana')
  })

  it('serves the real catalogs of locales/ next to the messages of the test', () => {
    const app = createTestApp({ locale: 'pt-BR', messages })

    expect(translatedKey).not.toBe('')
    expect(app.i18n.global.t('greeting.hello', { name: 'Bia' })).toBe('Olá, Bia')
    expect(app.i18n.global.t(translatedKey)).toBe(pt.get(translatedKey))
    app.setLocale('en')
    expect(app.i18n.global.t(translatedKey)).toBe(en.get(translatedKey))
  })

  it('adds the messages of the test to a namespace of the catalogs and keeps the others', () => {
    const app = createTestApp({ messages: { en: { common: { onlyInThisTest: 'Never mind' } } } })

    expect(app.i18n.global.t('common.onlyInThisTest')).toBe('Never mind')
    expect(otherKey).not.toBe('')
    expect(app.i18n.global.t(otherKey)).toBe(en.get(otherKey))
  })

  it('keeps <html lang> in step with the locale, and puts it back afterwards', async () => {
    document.documentElement.lang = 'xx'
    const app = createTestApp({ locale: 'pt-BR' })
    expect(document.documentElement.lang).toBe('pt-BR')

    app.setLocale('en')
    await nextTick()
    expect(document.documentElement.lang).toBe('en')

    app.dispose()
    expect(document.documentElement.lang).toBe('xx')
    document.documentElement.lang = ''
  })
})

describe('mountWithApp: theme and media features', () => {
  it('answers prefers-color-scheme from the theme option and follows media.set', async () => {
    const { wrapper, media } = mountWithApp(SchemeProbe, { theme: 'dark' })
    expect(wrapper.text()).toBe('dark')

    media.set({ colorScheme: 'light' })
    await nextTick()

    expect(wrapper.text()).toBe('light')
  })

  it('passes the other media features through', () => {
    const { wrapper, media } = mountWithApp(SchemeProbe, {
      reducedMotion: true,
      forcedColors: true,
      reducedTransparency: true,
      highContrast: true,
    })

    expect(wrapper.text()).toBe('light reduced')
    expect(media.features).toMatchObject({
      forcedColors: true,
      reducedTransparency: true,
      highContrast: true,
    })
    expect(window.matchMedia('(prefers-contrast: more)').matches).toBe(true)
  })
})

describe('mountWithApp: the keyrec bridge', () => {
  const Settings = defineComponent({
    setup() {
      const theme = ref('…')
      const bridge = (window as unknown as { keyrec: Bridge }).keyrec
      void bridge.settings.get().then((settings) => {
        theme.value = settings.theme
      })
      return () => h('span', theme.value)
    },
  })

  it('installs the fake as window.keyrec for the component', async () => {
    const fake = createFakeKeyrec<Bridge>({
      settings: { get: () => Promise.resolve({ theme: 'dark' }) },
    })

    const { wrapper } = mountWithApp(Settings, { keyrec: fake })
    await flushPromises()

    expect(wrapper.text()).toBe('dark')
    expect(fake.keyrec.settings.get).toHaveBeenCalledOnce()
    expect((window as unknown as { keyrec: unknown }).keyrec).toBe(fake.keyrec)
  })

  it('has put window back by the next test: no bridge, no matchMedia, nothing mounted', () => {
    expect('keyrec' in window).toBe(false)
    expect(typeof window.matchMedia).toBe('undefined')
    expect(document.body.innerHTML).toBe('')
  })

  it('installs the contract fake, every key of the real bridge, when the test brings none', () => {
    const { keyrec } = mountWithApp(Greeting, { messages })

    expect(Object.keys(keyrec.keyrec).sort()).toEqual(Object.keys(expectedApiKeys(registry)).sort())
    expect((window as unknown as { keyrec: unknown }).keyrec).toBe(keyrec.keyrec)
  })

  it('unmounts wrappers after the test, even one attached to the document', () => {
    mountWithApp(Greeting, { messages, attachTo: document.body })

    expect(document.body.innerHTML).not.toBe('')
  })

  it('left nothing in the document after the attached wrapper above', () => {
    expect(document.body.innerHTML).toBe('')
  })

  it('puts back what dispose() was asked to, once', () => {
    const app = createTestApp()
    expect(typeof window.matchMedia).toBe('function')
    expect('keyrec' in window).toBe(true)

    app.dispose()
    app.dispose()

    expect(typeof window.matchMedia).toBe('undefined')
    expect('keyrec' in window).toBe(false)
  })

  it('restores a window.keyrec that was there before', () => {
    const before = { marker: true }
    Object.defineProperty(window, 'keyrec', { configurable: true, writable: true, value: before })

    const app = createTestApp()
    expect((window as unknown as { keyrec: unknown }).keyrec).not.toBe(before)
    app.dispose()

    expect((window as unknown as { keyrec: unknown }).keyrec).toBe(before)
    Reflect.deleteProperty(window, 'keyrec')
  })
})

describe('mountWithApp: mounting options', () => {
  it('passes props, and keeps the plugins and provides the test asks for next to its own', () => {
    const Panel = defineComponent({
      props: { title: { type: String, required: true } },
      setup(props) {
        const { t } = useI18n()
        const extra = inject<string>('extra', 'none')
        return () => h('p', `${props.title} ${t('greeting.hello', { name: extra })}`)
      },
    })

    const { wrapper } = mountWithApp(Panel, {
      props: { title: 'Panel' },
      messages,
      global: { provide: { extra: 'Caio' } },
    })

    expect(wrapper.text()).toBe('Panel Hello, Caio')
  })

  it('installs a plugin of the test as well as the i18n plugin', () => {
    const install = vi.fn()

    mountWithApp(Greeting, { messages, global: { plugins: [{ install }] } })

    expect(install).toHaveBeenCalledOnce()
  })
})

describe('renderWithApp', () => {
  it('renders with Testing Library inside the same app', () => {
    renderWithApp(Greeting, { locale: 'pt-BR', messages })

    expect(screen.getByText('Olá, Ana')).toBeInstanceOf(HTMLParagraphElement)
  })

  it('hands back the app next to the Testing Library queries', async () => {
    const result = renderWithApp(Greeting, { messages })

    result.setLocale('pt-BR')
    await nextTick()

    expect(result.getByText('Olá, Ana')).toBeInstanceOf(HTMLElement)
    expect(result.media.features.colorScheme).toBe('light')
  })
})

describe('mergeCatalogs', () => {
  const base: Catalogs = {
    en: { common: { a: { x: 'x', y: 'y' }, b: 'b' } },
    'pt-BR': { common: { a: { x: 'ex', y: 'ipsilon' }, b: 'bê' } },
  }

  it('merges by namespace and message, the extra one winning, without touching its inputs', () => {
    const extra = { en: { common: { a: { y: 'Y', z: 'Z' } }, demo: { hi: 'Hi' } } }

    const merged = mergeCatalogs(base, extra)

    expect(merged.en).toEqual({
      common: { a: { x: 'x', y: 'Y', z: 'Z' }, b: 'b' },
      demo: { hi: 'Hi' },
    })
    expect(merged['pt-BR']).toEqual(base['pt-BR'])
    expect(base.en).toEqual({ common: { a: { x: 'x', y: 'y' }, b: 'b' } })
    expect(extra.en.common).toEqual({ a: { y: 'Y', z: 'Z' } })
  })

  it('is the base itself, copied, when there is nothing to merge', () => {
    expect(mergeCatalogs(base)).toEqual(base)
    expect(mergeCatalogs(base, {})).toEqual(base)
  })
})
