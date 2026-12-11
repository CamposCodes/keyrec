import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { disposeTheme } from '../../composables/useTheme'
import CompositeGallery from './CompositeGallery.vue'
import { ICON_NAMES } from './icons.ts'
import { TOAST_TONES } from './types.ts'
import { useToasts } from './useToasts.ts'

// UI-12. The story page that tests/visual/composite/composite.spec.ts photographs and scans is a
// component too, so it is mounted here: it must hold every cell that the spec looks for, in both
// themes, and nothing on it may be a mystery to a screen reader.

const THEMES = ['light', 'dark'] as const

const cell = (wrapper: VueWrapper, id: string) => wrapper.get(`[data-testid="${id}"]`)

afterEach(() => {
  useToasts().clear()
  disposeTheme()
})

describe('CompositeGallery', () => {
  it('holds a light and a dark panel', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    const panels = wrapper.findAll('[data-theme]')
    expect(panels.map((panel) => panel.attributes('data-theme'))).toEqual(['light', 'dark'])
  })

  it('shows every icon of the registry in both themes, with its name under it', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    for (const theme of THEMES) {
      for (const name of ICON_NAMES) {
        const icon = cell(wrapper, `icon-${theme}-${name}`)
        expect(icon.find('svg.kr-icon').exists(), `${theme} ${name}`).toBe(true)
        expect(icon.text()).toBe(name)
      }
    }
  })

  it('shows the icon in two sizes and one with a label, as an image', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    const sizes = cell(wrapper, 'icon-sizes-light')
    expect(sizes.findAll('svg').map((svg) => svg.attributes('width'))).toEqual([
      '16',
      '24',
      '24',
      '16',
    ])
    expect(sizes.get('svg[role="img"]').attributes('aria-label')).toBe('Ready')
  })

  it('has a closed menu with its button for each of the three menus, in both themes', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    for (const theme of THEMES) {
      for (const id of [
        `menu-trigger-${theme}`,
        `menu-icons-trigger-${theme}`,
        `menu-radio-trigger-${theme}`,
      ]) {
        const trigger = wrapper.get(`[data-testid="${id}"]`)
        expect(trigger.attributes('aria-haspopup')).toBe('menu')
        expect(trigger.attributes('aria-expanded')).toBe('false')
        expect(trigger.attributes('aria-label')).toBeTruthy()
      }
      expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    }
  })

  it('shows the selects: a value, the placeholder, disabled, and a long list', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    for (const theme of THEMES) {
      expect(cell(wrapper, `select-${theme}`).get('.kr-select__value').text()).toBe('Português')
      expect(cell(wrapper, `select-format-${theme}`).get('.kr-select__value').text()).toBe('MP4')
      expect(cell(wrapper, `select-empty-${theme}`).get('.kr-select__value').text()).toBe('Select…')
      expect(
        cell(wrapper, `select-disabled-${theme}`).get('button').attributes('disabled'),
      ).toBeDefined()
      expect(cell(wrapper, `select-many-${theme}`).get('.kr-select__value').text()).toBe('Español')
    }
  })

  it('shows a toast of every tone in both themes, one with its action, and the host with one inside', async () => {
    const { wrapper } = mountWithApp(CompositeGallery)
    // The toast of the host is raised once the page is mounted.
    await nextTick()

    for (const theme of THEMES) {
      for (const tone of TOAST_TONES) {
        expect(cell(wrapper, `toast-${theme}-${tone}`).get('.kr-toast').classes()).toContain(
          `kr-toast--${tone}`,
        )
      }
      expect(cell(wrapper, `toast-${theme}-info`).find('.kr-toast__text').exists()).toBe(true)
      expect(cell(wrapper, `toast-${theme}-success`).find('.kr-toast__text').exists()).toBe(false)
      // The decision: one key, the text, and the ✕ in the corner (DESIGN_SPEC 3.7).
      const decision = cell(wrapper, `toast-${theme}-decision`)
      expect(decision.findAll('.kr-toast__primary')).toHaveLength(1)
      expect(decision.find('.kr-toast__text').exists()).toBe(true)
      expect(decision.find('.kr-toast__close').exists()).toBe(true)
      expect(cell(wrapper, `toast-host-${theme}`).findAll('.kr-toast')).toHaveLength(1)
    }
  })

  it('keeps its toasts on the page: none of them has a time', async () => {
    const { wrapper } = mountWithApp(CompositeGallery)
    await nextTick()

    expect(wrapper.findAll('.kr-toast').length).toBeGreaterThan(0)
    expect(useToasts().toasts.value.every((item) => item.duration === 0)).toBe(true)
  })

  it('shows the transcript four ways in both themes: with a current segment, searched, tall and empty', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    for (const theme of THEMES) {
      const current = cell(wrapper, `transcript-${theme}`)
      expect(current.findAll('[role="option"]')).toHaveLength(8)
      expect(current.findAll('.is-active')).toHaveLength(1)
      expect(current.findAll('.kr-transcript__uncertain').length).toBeGreaterThan(0)

      const searched = cell(wrapper, `transcript-search-${theme}`)
      expect(searched.findAll('mark.kr-transcript__hit')).toHaveLength(2)
      expect(searched.findAll('[role="option"]')).toHaveLength(2)

      expect(cell(wrapper, `transcript-tall-${theme}`).find('[role="listbox"]').exists()).toBe(true)
      expect(cell(wrapper, `transcript-empty-${theme}`).find('[role="listbox"]').exists()).toBe(
        false,
      )
    }
  })

  it('shows the source picker in its states: screens, windows, region with the hints, portal', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    for (const theme of THEMES) {
      const screens = cell(wrapper, `sources-${theme}`)
      expect(screens.findAll('.kr-thumb')).toHaveLength(2)
      expect(screens.find('.kr-thumb.is-selected').exists()).toBe(true)

      const windows = cell(wrapper, `sources-window-${theme}`)
      expect(windows.findAll('.kr-thumb')).toHaveLength(4)

      const state = cell(wrapper, `sources-state-${theme}`)
      // A region kept (preview P1): the displays, the area drawn on the first one.
      expect(state.findAll('.kr-thumb')).toHaveLength(2)
      expect(state.findAll('.kr-thumb__area')).toHaveLength(1)
      expect(state.find('.kr-source-row__clip').exists()).toBe(true)

      const portal = cell(wrapper, `sources-portal-${theme}`)
      expect(portal.find('.kr-source-picker__grid').exists()).toBe(false)
      expect(portal.find('.kr-source-picker__note').exists()).toBe(true)

      expect(cell(wrapper, `source-rows-${theme}`).findAll('.kr-source-row--row')).toHaveLength(2)
    }
  })

  it('draws one tile without a thumbnail, and the others with an image', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    const windows = cell(wrapper, 'sources-window-light').findAll('.kr-thumb')
    expect(windows.map((tile) => tile.find('img').exists())).toEqual([true, true, true, false])
  })

  it('gives every button and every control a name', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    for (const button of wrapper.findAll('button')) {
      const name = button.attributes('aria-label') ?? button.text()
      expect(name.trim(), button.html()).not.toBe('')
    }
    for (const control of wrapper.findAll(
      '[role="combobox"], [role="listbox"], input, [role="switch"]',
    )) {
      const name = control.attributes('aria-label') ?? control.attributes('aria-labelledby')
      expect(name?.trim(), control.html()).toBeTruthy()
    }
  })

  it('carries no static style attribute of its own', () => {
    const { wrapper } = mountWithApp(CompositeGallery)

    // The controls of UI-03b set bound styles from script, which is fine. What is checked is the
    // page's own markup: its frames and cells.
    for (const element of wrapper.findAll(
      '.gallery__panel, .gallery__popup, .gallery__done, .gallery__frame',
    )) {
      expect(element.attributes('style')).toBeUndefined()
    }
  })

  it('follows the language of the app', () => {
    const { wrapper } = mountWithApp(CompositeGallery, { locale: 'pt-BR' })

    expect(cell(wrapper, 'select-empty-light').get('.kr-select__value').text()).toBe('Selecionar…')
    expect(cell(wrapper, 'menu-trigger-light').attributes('aria-label')).toBe('Mais')
    expect(cell(wrapper, 'toast-light-success').get('.kr-toast__title').text()).toBe(
      '1.842 palavras copiadas',
    )
    expect(cell(wrapper, 'sources-light').get('.kr-source-picker__label').text()).toBe('Modo')
  })
})
