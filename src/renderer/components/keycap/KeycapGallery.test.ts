import { describe, expect, it } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import KeycapGallery from './KeycapGallery.vue'
import { KEYCAP_STATES, KEYCAP_VARIANTS } from './types.ts'

// UI-03. The story page that tests/visual/keycap/keycap.spec.ts photographs and scans is a component
// too, so it is mounted here: it must hold every variant x state cell in both themes, and nothing
// on it may be a mystery to a screen reader.

describe('KeycapGallery', () => {
  it('holds a light and a dark panel with every variant in every state', () => {
    const { wrapper } = mountWithApp(KeycapGallery)

    const panels = wrapper.findAll('[data-theme]')
    expect(panels.map((panel) => panel.attributes('data-theme'))).toEqual(['light', 'dark'])
    for (const theme of ['light', 'dark']) {
      for (const variant of KEYCAP_VARIANTS) {
        for (const state of KEYCAP_STATES) {
          const cell = wrapper.find(`[data-testid="cell-${theme}-${variant}-${state}"]`)
          expect(cell.exists(), `${theme} ${variant} ${state}`).toBe(true)
          expect(cell.find('button').exists()).toBe(true)
        }
      }
    }
  })

  it('draws each state with the prop that stands for it', () => {
    const { wrapper } = mountWithApp(KeycapGallery)

    const cell = (variant: string, state: string) =>
      wrapper.get(`[data-testid="cell-light-${variant}-${state}"] button`)
    expect(cell('neutral', 'rest').attributes('aria-pressed')).toBeUndefined()
    expect(cell('neutral', 'active').attributes('aria-pressed')).toBe('true')
    expect(cell('neutral', 'pressed').classes()).toContain('keycap--pressed')
    expect(cell('neutral', 'disabled').attributes('disabled')).toBeDefined()
    // Hover and focus are the spec's to draw, with a real pointer and a real Tab.
    expect(cell('neutral', 'hover').classes()).not.toContain('keycap--pressed')
    expect(cell('neutral', 'focus').attributes('disabled')).toBeUndefined()
  })

  it('shows the recording light lit and off, in the pill size too', () => {
    const { wrapper } = mountWithApp(KeycapGallery)

    const lit = (id: string) => wrapper.get(`[data-testid="${id}"] button`).classes('keycap--lit')
    expect(lit('lit-light-lg-on')).toBe(true)
    expect(lit('lit-light-lg-off')).toBe(false)
    expect(lit('lit-light-pill-on')).toBe(true)
    expect(lit('lit-dark-pill-off')).toBe(false)
  })

  it('shows the source picker and the wordmark in both themes', () => {
    const { wrapper } = mountWithApp(KeycapGallery)

    for (const theme of ['light', 'dark']) {
      expect(wrapper.find(`[data-testid="segmented-${theme}"] [role="radiogroup"]`).exists()).toBe(
        true,
      )
      expect(wrapper.find(`[data-testid="wordmark-${theme}"] [role="img"]`).exists()).toBe(true)
    }
  })

  it('gives every button an accessible name, and carries no static style attribute', () => {
    const { wrapper } = mountWithApp(KeycapGallery)

    for (const button of wrapper.findAll('button')) {
      const name = button.attributes('aria-label') ?? button.text()
      expect(name.trim(), button.html()).not.toBe('')
    }
    expect(wrapper.html()).not.toContain('style=')
  })

  it('follows the language of the app', () => {
    const { wrapper } = mountWithApp(KeycapGallery, { locale: 'pt-BR' })

    expect(
      wrapper.get('[data-testid="segmented-light"] [role="radiogroup"]').attributes('aria-label'),
    ).toBe('Origem da captura')
  })
})
