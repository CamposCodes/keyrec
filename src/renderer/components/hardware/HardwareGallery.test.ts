import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { disposeTheme } from '../../composables/useTheme'
import HardwareGallery from './HardwareGallery.vue'
import { installPointerCapture, type PointerCaptureStub } from './hardware.testkit'
import { PIN_SIZES } from './types.ts'

// UI-03b. The story page that tests/visual/hardware/hardware.spec.ts photographs and scans is a
// component too, so it is mounted here: it must hold every cell that the spec looks for, in both
// themes, and nothing on it may be a mystery to a screen reader.

let capture: PointerCaptureStub

beforeEach(() => {
  capture = installPointerCapture()
})

afterEach(() => {
  capture.restore()
  disposeTheme()
})

const THEMES = ['light', 'dark'] as const
const PIN_STATES = ['off', 'on', 'disabled-off', 'disabled-on', 'focus'] as const

const cell = (wrapper: VueWrapper, id: string) => wrapper.get(`[data-testid="${id}"]`)

describe('HardwareGallery', () => {
  it('holds a light and a dark panel', () => {
    const { wrapper } = mountWithApp(HardwareGallery)

    const panels = wrapper.findAll('[data-theme]')
    expect(panels.map((panel) => panel.attributes('data-theme'))).toEqual(['light', 'dark'])
  })

  it('shows the pin switch in both sizes and every state, in both themes', () => {
    const { wrapper } = mountWithApp(HardwareGallery)

    for (const theme of THEMES) {
      for (const size of PIN_SIZES) {
        for (const state of PIN_STATES) {
          const pin = cell(wrapper, `pin-${theme}-${size}-${state}`).get('[role="switch"]')
          expect(pin.classes(), `${theme} ${size} ${state}`).toContain(`pin-switch--${size}`)
          expect(pin.attributes('aria-checked')).toBe(state.endsWith('on') ? 'true' : 'false')
          expect(pin.attributes('disabled') !== undefined).toBe(state.startsWith('disabled'))
          expect(pin.attributes('data-frame')).toBe(state.endsWith('on') ? '4' : '0')
        }
      }
    }
  })

  it('names every switch by the text of its row, the way a view names it', () => {
    const { wrapper } = mountWithApp(HardwareGallery)

    for (const theme of THEMES) {
      const rows = cell(wrapper, `rows-${theme}`)
      const lines = rows.findAll('.gallery__line')
      expect(lines).toHaveLength(2)
      for (const line of lines) {
        expect(line.get('[role="switch"]').attributes('aria-label')).toBe(
          line.get('.gallery__name').text(),
        )
      }
      const channels = cell(wrapper, `channels-${theme}`).findAll('.gallery__channel')
      expect(channels).toHaveLength(2)
      for (const channel of channels) {
        const pin = channel.get('[role="switch"]')
        expect(pin.classes()).toContain('pin-switch--md')
        expect(pin.attributes('aria-label')).toBe(channel.get('.gallery__name').text())
      }
    }
  })

  it('shows the two knobs of Settings (52) and the one of Done (56)', () => {
    const { wrapper } = mountWithApp(HardwareGallery)

    for (const theme of THEMES) {
      const countdown = cell(wrapper, `unit-countdown-${theme}`)
      expect(countdown.get('.knob').classes()).toContain('knob--md')
      expect(countdown.get('[role="slider"]').attributes('aria-valuemax')).toBe('3')
      expect(countdown.findAll('.knob__label').map((label) => label.text())).toEqual([
        'off',
        '3 s',
        '5 s',
        '10 s',
      ])

      const themeKnob = cell(wrapper, `unit-theme-${theme}`)
      expect(themeKnob.get('[role="slider"]').attributes('aria-valuemax')).toBe('2')
      expect(themeKnob.findAll('.knob__label').map((label) => label.text())).toEqual([
        'Auto',
        'Light',
        'Dark',
      ])

      const format = cell(wrapper, `unit-format-${theme}`)
      expect(format.get('.knob').classes()).toContain('knob--lg')
      expect(format.get('[role="slider"]').attributes('aria-valuetext')).toBe('SRT')
    }
  })

  it('shows a knob at every detent, of three values and of four', () => {
    const { wrapper } = mountWithApp(HardwareGallery)

    for (const theme of THEMES) {
      for (const index of [0, 1, 2]) {
        const dial = cell(wrapper, `detent3-${theme}-${String(index)}`).get('[role="slider"]')
        expect(dial.attributes('aria-valuenow')).toBe(String(index))
        expect(dial.attributes('aria-valuemax')).toBe('2')
      }
      for (const index of [0, 1, 2, 3]) {
        const dial = cell(wrapper, `detent4-${theme}-${String(index)}`).get('[role="slider"]')
        expect(dial.attributes('aria-valuenow')).toBe(String(index))
        expect(dial.attributes('aria-valuemax')).toBe('3')
      }
    }
  })

  it('shows a knob that is disabled', () => {
    const { wrapper } = mountWithApp(HardwareGallery)

    for (const theme of THEMES) {
      const locked = cell(wrapper, `locked-${theme}`).get('.knob')
      expect(locked.classes()).toContain('knob--disabled')
      expect(locked.get('[role="slider"]').attributes('aria-disabled')).toBe('true')
    }
  })

  it('gives every control an accessible name', () => {
    const { wrapper } = mountWithApp(HardwareGallery)

    const controls = wrapper.findAll('[role="switch"], [role="slider"]')
    expect(controls.length).toBeGreaterThan(30)
    for (const control of controls) {
      expect(control.attributes('aria-label')?.trim(), control.html()).toBeTruthy()
    }
    for (const label of wrapper.findAll('.knob__label')) {
      expect(label.text().trim()).not.toBe('')
    }
  })

  it('moves with the controls: a pin that is clicked changes, in the panel of its own theme only', async () => {
    const { wrapper } = mountWithApp(HardwareGallery)
    const pin = (theme: string) =>
      cell(wrapper, `pin-${theme}-sm-off`).get<HTMLButtonElement>('[role="switch"]')

    await pin('light').trigger('click', { detail: 0 })

    expect(pin('light').attributes('aria-checked')).toBe('true')
    expect(pin('dark').attributes('aria-checked')).toBe('false')
  })

  it('carries no static style attribute: only the knob sets styles, from script', () => {
    const { wrapper } = mountWithApp(HardwareGallery)

    const styled = wrapper.findAll('[style]')
    expect(styled.length).toBeGreaterThan(0)
    for (const element of styled) {
      expect(element.classes().some((name) => name.startsWith('knob__'))).toBe(true)
    }
  })

  it('follows the language of the app', () => {
    const { wrapper } = mountWithApp(HardwareGallery, { locale: 'pt-BR' })

    expect(
      cell(wrapper, 'rows-light')
        .findAll('.gallery__name')
        .map((name) => name.text()),
    ).toEqual(['Microfone', 'Áudio do sistema'])
    expect(
      cell(wrapper, 'unit-theme-light')
        .findAll('.knob__label')
        .map((label) => label.text()),
    ).toEqual(['Automático', 'Claro', 'Escuro'])
    expect(
      cell(wrapper, 'unit-countdown-light').get('[role="slider"]').attributes('aria-label'),
    ).toBe('Contagem regressiva')
  })
})
