import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import Wordmark from './Wordmark.vue'

// UI-03. DESIGN_SPEC 3.9: K E Y R E C as six sm keycaps, R blue-glass, C red-rec with its light, and
// the tagline below. For assistive technology it is one image.

describe('Wordmark', () => {
  it('is one image named after the product and its tagline', () => {
    const { wrapper } = mountWithApp(Wordmark)

    expect(wrapper.attributes('role')).toBe('img')
    expect(wrapper.attributes('aria-label')).toBe('KEYREC, Transcription & recording')
  })

  it('is named in Brazilian Portuguese, and follows a language switch', async () => {
    const { wrapper, setLocale } = mountWithApp(Wordmark, { locale: 'pt-BR' })

    expect(wrapper.attributes('aria-label')).toBe('KEYREC, Transcrição e gravação')
    expect(wrapper.get('.wordmark__tagline').text()).toBe('Transcrição e gravação')

    setLocale('en')
    await nextTick()

    expect(wrapper.attributes('aria-label')).toBe('KEYREC, Transcription & recording')
    expect(wrapper.get('.wordmark__tagline').text()).toBe('Transcription & recording')
  })

  it('spells KEYREC on six sm caps', () => {
    const { wrapper } = mountWithApp(Wordmark)

    const caps = wrapper.findAll('.keycap')
    expect(caps.map((cap) => cap.text())).toEqual(['K', 'E', 'Y', 'R', 'E', 'C'])
    for (const cap of caps) expect(cap.classes()).toContain('keycap--sm')
  })

  it('makes R blue-glass and C red-rec with its light, and the rest neutral', () => {
    const { wrapper } = mountWithApp(Wordmark)

    const variants = wrapper
      .findAll('.keycap')
      .map((cap) =>
        cap.classes().find((name) => /^keycap--(neutral|red-rec|blue-glass)$/.test(name)),
      )
    expect(variants).toEqual([
      'keycap--neutral',
      'keycap--neutral',
      'keycap--neutral',
      'keycap--blue-glass',
      'keycap--neutral',
      'keycap--red-rec',
    ])
    expect(wrapper.findAll('.keycap__led')).toHaveLength(1)
    expect(wrapper.findAll('.keycap')[5]?.find('.keycap__led').exists()).toBe(true)
  })

  it('has nothing in it that can take the focus or be clicked', () => {
    const { wrapper } = mountWithApp(Wordmark)

    expect(wrapper.findAll('button')).toHaveLength(0)
    for (const cap of wrapper.findAll('.keycap')) {
      expect(cap.element.tagName).toBe('SPAN')
      expect(cap.attributes('aria-hidden')).toBe('true')
      expect(cap.classes()).toContain('keycap--static')
    }
  })

  it('shows the tagline, or the caps alone', async () => {
    const { wrapper } = mountWithApp(Wordmark)

    expect(wrapper.get('.wordmark__tagline').text()).toBe('Transcription & recording')

    await wrapper.setProps({ tagline: false })

    expect(wrapper.find('.wordmark__tagline').exists()).toBe(false)
    expect(wrapper.findAll('.keycap')).toHaveLength(6)
    expect(wrapper.attributes('aria-label')).toBe('KEYREC, Transcription & recording')
  })
})
