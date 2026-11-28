import { render, type RenderOptions, type RenderResult } from '@testing-library/vue'
import {
  enableAutoUnmount,
  mount,
  type ComponentMountingOptions,
  type GlobalMountOptions,
  type MountingOptions,
  type VueWrapper,
} from '@vue/test-utils'
import { afterEach, onTestFinished } from 'vitest'
import type { Component } from 'vue'
import { createAppI18n, type AppI18n } from '../../../src/renderer/i18n/index.ts'
import { loadBundledCatalogs } from '../../../src/shared/i18n/bundled.ts'
import type { Catalog, Catalogs, MessageTree } from '../../../src/shared/i18n/catalog.ts'
import { SUPPORTED_LOCALES, type Locale } from '../../../src/shared/i18n/locales.ts'
import type { KeyrecApi } from '../../../src/shared/ipc/index.ts'
import { createContractKeyrec, type FakeKeyrec } from './fakeKeyrec'
import { installMatchMedia, type ColorScheme, type MatchMediaStub } from './matchMedia'

// Mounts a component the way the renderer runs it: the renderer's own vue-i18n (createAppI18n of
// PKG-03, with the real locales/ catalogs) in English or Brazilian Portuguese, a colour scheme and
// the other media features, and `window.keyrec` replaced by a fake. Use it in the `renderer`
// project (jsdom), for the shared component tests in tests/component/ and for the colocated ones
// next to renderer code:
//
//   const { wrapper, keyrec } = mountWithApp(Keycap, { props: { variant: 'red-rec' }, locale: 'pt-BR' })
//   keyrec.keyrec.settings.get.mockResolvedValue(...)
//
// `mountWithApp` is for @vue/test-utils and `renderWithApp` for @testing-library/vue. For a
// custom mount, `createTestApp()` does the setup alone and `app.global` goes into `mount`'s options.
// Everything it installs on `window` is put back when the test ends, and @vue/test-utils wrappers
// are unmounted after every test (Testing Library cleans up by itself).
//
// The theme option only drives `matchMedia`. Whatever sets `data-theme` (useTheme of UI-01) does
// that itself when the component calls it, and cleans up with its own `disposeTheme()`.

export type { Locale }

export interface AppOptions<B extends object = KeyrecApi> {
  /** Language of vue-i18n. Default `en`; a key missing in `pt-BR` falls back to `en`. */
  locale?: Locale
  /** What `(prefers-color-scheme)` answers. Default `light`. */
  theme?: ColorScheme
  /** What `(prefers-reduced-motion: reduce)` answers. Default false. */
  reducedMotion?: boolean
  /** What `(forced-colors: active)` answers. Default false. */
  forcedColors?: boolean
  /** What `(prefers-reduced-transparency: reduce)` answers. Default false. */
  reducedTransparency?: boolean
  /** What `(prefers-contrast: more)` answers. Default false. */
  highContrast?: boolean
  /** The fake bridge to install as `window.keyrec`. Default: `createContractKeyrec()`, the whole contract. */
  keyrec?: FakeKeyrec<B>
  /**
   * Messages merged over the bundled catalogs, per locale: namespace (the file name of
   * locales/<locale>/<namespace>.json) to its tree, such as `{ en: { demo: { hello: 'Hello' } } }`.
   */
  messages?: Partial<Record<Locale, Catalog>>
}

export interface TestApp<B extends object = KeyrecApi> {
  /** The vue-i18n instance of the renderer, installed as a plugin. */
  readonly i18n: AppI18n['i18n']
  /** The fake bridge installed as `window.keyrec`. */
  readonly keyrec: FakeKeyrec<B>
  /** The media stub behind `window.matchMedia`: `media.set({ colorScheme: 'dark' })` flips it. */
  readonly media: MatchMediaStub
  /** `mount` and `render` options that install the app's plugins. */
  readonly global: GlobalMountOptions
  /** Switches the language of the running app. */
  setLocale(locale: Locale): void
  /** Puts `window` back. Runs by itself when the test ends. */
  dispose(): void
}

function mergeTrees(base: MessageTree, extra: MessageTree): MessageTree {
  const out: Record<string, string | MessageTree> = { ...base }
  for (const [key, value] of Object.entries(extra)) {
    const current = out[key]
    out[key] =
      typeof current === 'object' && typeof value === 'object' ? mergeTrees(current, value) : value
  }
  return out
}

/** Merges `extra` over `base` namespace by namespace and message by message; `extra` wins. */
export function mergeCatalogs(
  base: Catalogs,
  extra: Partial<Record<Locale, Catalog>> = {},
): Catalogs {
  return Object.fromEntries(
    SUPPORTED_LOCALES.map((locale) => {
      const namespaces: Record<string, MessageTree> = { ...base[locale] }
      for (const [namespace, tree] of Object.entries(extra[locale] ?? {})) {
        namespaces[namespace] = mergeTrees(namespaces[namespace] ?? {}, tree)
      }
      return [locale, namespaces]
    }),
  ) as Catalogs
}

// What locales/ holds, read once: the files are bundled, they do not change during a run.
const bundled = loadBundledCatalogs()

/** Sets up `window` for one test and returns the pieces. It does not mount anything. */
export function createTestApp<B extends object = KeyrecApi>(
  options: AppOptions<B> = {},
): TestApp<B> {
  const media = installMatchMedia({
    colorScheme: options.theme ?? 'light',
    reducedMotion: options.reducedMotion ?? false,
    forcedColors: options.forcedColors ?? false,
    reducedTransparency: options.reducedTransparency ?? false,
    highContrast: options.highContrast ?? false,
  })
  // Without a bridge of its own the test gets the contract fake, which is a FakeKeyrec<KeyrecApi>.
  const keyrec = (options.keyrec ?? createContractKeyrec()) as FakeKeyrec<B>
  const previousKeyrec = Object.getOwnPropertyDescriptor(globalThis, 'keyrec')
  Object.defineProperty(globalThis, 'keyrec', {
    configurable: true,
    writable: true,
    value: keyrec.keyrec,
  })
  // createAppI18n keeps <html lang> in step with the locale; put it back afterwards.
  const previousLang = document.documentElement.lang
  const appI18n = createAppI18n({
    locale: options.locale ?? 'en',
    catalogs: mergeCatalogs(bundled, options.messages),
  })

  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    media.restore()
    if (previousKeyrec === undefined) Reflect.deleteProperty(globalThis, 'keyrec')
    else Object.defineProperty(globalThis, 'keyrec', previousKeyrec)
    document.documentElement.lang = previousLang
  }
  try {
    onTestFinished(dispose)
  } catch {
    // Called outside a test (while collecting): the caller disposes.
  }

  return {
    i18n: appI18n.i18n,
    keyrec,
    media,
    global: { plugins: [appI18n.i18n] },
    setLocale: appI18n.setLocale,
    dispose,
  }
}

function withPlugins(
  plugins: GlobalMountOptions['plugins'],
  global: GlobalMountOptions | undefined,
): GlobalMountOptions {
  return { ...global, plugins: [...(global?.plugins ?? []), ...(plugins ?? [])] }
}

// @vue/test-utils unmounts every wrapper after each test, so that nothing keeps listening to the
// stubs. This runs when a test file imports the helper.
enableAutoUnmount(afterEach)

export type MountWithAppOptions<T, B extends object = KeyrecApi> = ComponentMountingOptions<T> &
  AppOptions<B>

export type MountWithAppResult<B extends object = KeyrecApi> = TestApp<B> & { wrapper: VueWrapper }

/** `mount` from @vue/test-utils with the app of `createTestApp` around the component. */
export function mountWithApp<T, B extends object = KeyrecApi>(
  component: T,
  options: MountWithAppOptions<T, B> = {},
): MountWithAppResult<B> {
  const {
    locale,
    theme,
    reducedMotion,
    forcedColors,
    reducedTransparency,
    highContrast,
    keyrec,
    messages,
    ...rest
  } = options
  const app = createTestApp<B>({
    locale,
    theme,
    reducedMotion,
    forcedColors,
    reducedTransparency,
    highContrast,
    keyrec,
    messages,
  })
  const mountOptions = rest as MountingOptions<Record<string, unknown>>
  const loose = mount as unknown as (
    component: Component,
    options: MountingOptions<Record<string, unknown>>,
  ) => VueWrapper
  const wrapper = loose(component as Component, {
    ...mountOptions,
    global: withPlugins(app.global.plugins, mountOptions.global),
  })
  return { ...app, wrapper }
}

export type RenderWithAppOptions<C, B extends object = KeyrecApi> = RenderOptions<C> & AppOptions<B>

/** `render` from @testing-library/vue with the app of `createTestApp` around the component. */
export function renderWithApp<C, B extends object = KeyrecApi>(
  component: C,
  options: RenderWithAppOptions<C, B> = {},
): RenderResult & TestApp<B> {
  const {
    locale,
    theme,
    reducedMotion,
    forcedColors,
    reducedTransparency,
    highContrast,
    keyrec,
    messages,
    ...rest
  } = options
  const app = createTestApp<B>({
    locale,
    theme,
    reducedMotion,
    forcedColors,
    reducedTransparency,
    highContrast,
    keyrec,
    messages,
  })
  const renderOptions = rest as RenderOptions<C>
  const result = render(component, {
    ...renderOptions,
    global: withPlugins(app.global.plugins, renderOptions.global),
  })
  return { ...result, ...app }
}
