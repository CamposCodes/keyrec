import { afterEach, describe, expect, it } from 'vitest'
import { mountWithApp } from '../../../tests/component/helpers/mountWithApp'
import { styleOf } from '../components/primitives/primitives.testkit'
import TranscriptView from '../components/composite/TranscriptView.vue'
import transcriptSfc from '../components/composite/TranscriptView.vue?raw'
import languagePickerSfc from '../features/transcription/LanguagePicker.vue?raw'
import libraryPanelSfc from '../views/library/LibraryPanel.vue?raw'
import { normalizeValue, parseRules, stripComments } from '../styles/cssTokens.testkit'
import { useKeyboardFocus } from './useKeyboardFocus'

// Point 14 (2026-12-14, Gabriel): a search field draws no ring on the focus. Reached from the
// keyboard its fill darkens one step of surface.sunken; clicked, only the caret shows. Windows High
// Contrast keeps the system's outline (DESIGN_SPEC 6).

const pressKey = (): void => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
}
const pressPointer = (): void => {
  document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
}

describe('useKeyboardFocus', () => {
  it('says keyboard for a focus that follows a key, and nothing once the field loses it', () => {
    const focus = useKeyboardFocus()
    pressKey()
    focus.onFocus()
    expect(focus.keyboardFocus.value).toBe(true)
    focus.onBlur()
    expect(focus.keyboardFocus.value).toBe(false)
  })

  it('says pointer for a focus that follows a click, even when the person types after it', () => {
    const focus = useKeyboardFocus()
    pressPointer()
    focus.onFocus()
    expect(focus.keyboardFocus.value).toBe(false)
    pressKey()
    expect(focus.keyboardFocus.value).toBe(false)
  })

  it('also hears a pointerdown', () => {
    const focus = useKeyboardFocus()
    pressKey()
    document.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    focus.onFocus()
    expect(focus.keyboardFocus.value).toBe(false)
  })
})

describe('the search field of the TranscriptView', () => {
  let unmount: (() => void) | undefined

  afterEach(() => {
    unmount?.()
    unmount = undefined
  })

  function mountView() {
    const { wrapper } = mountWithApp(TranscriptView, {
      attachTo: document.body,
      props: { segments: [], searchable: true },
    })
    unmount = () => {
      wrapper.unmount()
    }
    return wrapper
  }

  it('is marked while the keyboard brought the focus, and only then', async () => {
    const wrapper = mountView()
    const field = wrapper.get('.kr-transcript__search')
    const input = wrapper.get('input[type="search"]')

    pressKey()
    await input.trigger('focus')
    expect(field.classes()).toContain('is-keyboard-focus')
    await input.trigger('blur')
    expect(field.classes()).not.toContain('is-keyboard-focus')

    pressPointer()
    await input.trigger('focus')
    expect(field.classes()).not.toContain('is-keyboard-focus')
  })
})

describe('the stylesheets of the search fields', () => {
  const FORCED_COLORS = '(forced-colors: active)'
  const fields: readonly [string, string, string][] = [
    ['TranscriptView.vue', transcriptSfc, '.kr-transcript__search'],
    ['LanguagePicker.vue', languagePickerSfc, '.kr-lang__search'],
    ['LibraryPanel.vue', libraryPanelSfc, '.kr-library__search'],
  ]

  function declared(css: string, selector: string, media?: string): Map<string, string> {
    const merged = new Map<string, string>()
    for (const rule of parseRules(stripComments(css))) {
      const sameMedia =
        media === undefined
          ? rule.media.length === 0
          : rule.media.length === 1 && normalizeValue(rule.media[0] ?? '') === normalizeValue(media)
      if (sameMedia && rule.selectors.some((s) => normalizeValue(s) === normalizeValue(selector))) {
        for (const [name, value] of rule.declarations) merged.set(name, value)
      }
    }
    return merged
  }

  it.each(fields)('%s draws no ring or blue line around the focused field', (_name, sfc, field) => {
    const css = styleOf(sfc)
    expect(declared(css, `${field}:focus-within`).size).toBe(0)
    for (const selector of [field, `${field}.is-keyboard-focus`]) {
      const rules = declared(css, selector)
      expect(rules.get('outline') ?? 'none', selector).not.toMatch(/--focus/)
      expect(rules.get('box-shadow') ?? 'none', selector).not.toMatch(/--focus/)
    }
  })

  it.each(fields)(
    '%s darkens the fill one surface.sunken step on a focus from the keyboard',
    (_name, sfc, field) => {
      const value = declared(styleOf(sfc), `${field}.is-keyboard-focus`).get('background-image')
      expect(normalizeValue(value ?? '')).toBe(
        normalizeValue('linear-gradient(var(--surface-sunken), var(--surface-sunken))'),
      )
    },
  )

  it.each(fields)('%s keeps the system outline under forced colors', (_name, sfc, field) => {
    const rules = declared(styleOf(sfc), `${field}:focus-within`, FORCED_COLORS)
    expect(normalizeValue(rules.get('outline') ?? '')).toBe(normalizeValue('2px solid Highlight'))
  })

  it.each(fields)('%s binds the focus and the mark in its template', (_name, sfc) => {
    expect(sfc).toMatch(/'is-keyboard-focus': searchKeyboardFocus/)
    expect(sfc).toMatch(/@focus="onSearchFocus"/)
    expect(sfc).toMatch(/@blur="onSearchBlur"/)
  })
})
