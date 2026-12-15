import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { normalizeValue, parseRules, stripComments } from '../../styles/cssTokens.testkit'
import Wordmark from './Wordmark.vue'
import wordmarkSfc from './Wordmark.vue?raw'
import { OPENING_MS, openingPlayed, resetOpeningForTests } from './wordmarkOpening'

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

  it('makes only C red-rec, with no light at rest, and the rest neutral (MARCA, v1.6)', () => {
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
      'keycap--neutral',
      'keycap--neutral',
      'keycap--red-rec',
    ])
    expect(wrapper.findAll('.keycap__led')).toHaveLength(0)
  })

  it('has a compact form without the tagline for the panel header', () => {
    const { wrapper } = mountWithApp(Wordmark, { props: { compact: true } })
    expect(wrapper.classes()).toContain('wordmark--compact')
    expect(wrapper.find('.wordmark__tagline').exists()).toBe(false)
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

// The opening of the Idle header (2026-12-09, wordmarkOpening.ts): once per launch, the C white,
// then red at the bottom of its press, lit, and then lit and still (point 15, 2026-12-14).
describe('Wordmark opening', () => {
  beforeEach(() => {
    resetOpeningForTests()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    resetOpeningForTests()
  })

  function theC(wrapper: VueWrapper): string[] {
    return wrapper.findAll('.keycap')[5]?.classes() ?? []
  }

  async function advanceTo(ms: number, from: number): Promise<number> {
    vi.advanceTimersByTime(ms - from)
    await nextTick()
    return ms
  }

  it('runs the C from white to red, then lit, at the times of the prototype', async () => {
    const { wrapper } = mountWithApp(Wordmark, { props: { compact: true, opening: true } })

    expect(theC(wrapper)).toContain('keycap--neutral')
    expect(theC(wrapper)).not.toContain('keycap--lit')
    expect(openingPlayed()).toBe(true)

    let now = await advanceTo(OPENING_MS.cHit, 0)
    expect(theC(wrapper)).toContain('keycap--pressed')
    expect(theC(wrapper)).toContain('keycap--neutral')

    now = await advanceTo(OPENING_MS.cBottom, now)
    expect(theC(wrapper)).toContain('keycap--red-rec')
    expect(theC(wrapper)).not.toContain('keycap--pressed')
    expect(theC(wrapper)).not.toContain('keycap--lit')

    now = await advanceTo(OPENING_MS.lit, now)
    expect(theC(wrapper)).toContain('keycap--lit')
    expect(theC(wrapper)).toContain('wordmark__c--igniting')

    now = await advanceTo(OPENING_MS.settled, now)
    expect(theC(wrapper)).toContain('keycap--lit')
    expect(theC(wrapper)).not.toContain('wordmark__c--igniting')

    await advanceTo(OPENING_MS.total, now)
    expect(wrapper.classes()).not.toContain('wordmark--opening')
    // Only the C changes: the other caps stay neutral and unlit.
    for (const cap of wrapper.findAll('.keycap').slice(0, 5)) {
      expect(cap.classes()).toContain('keycap--neutral')
      expect(cap.classes()).not.toContain('keycap--lit')
    }
  })

  it('plays once per launch: a later mount shows the C red and lit at once', async () => {
    const first = mountWithApp(Wordmark, { props: { compact: true, opening: true } })
    vi.advanceTimersByTime(OPENING_MS.total)
    first.wrapper.unmount()

    const again = mountWithApp(Wordmark, { props: { compact: true, opening: true } })
    expect(theC(again.wrapper)).toEqual(expect.arrayContaining(['keycap--red-rec', 'keycap--lit']))
    expect(again.wrapper.classes()).not.toContain('wordmark--opening')
    vi.advanceTimersByTime(OPENING_MS.total)
    await nextTick()
    expect(theC(again.wrapper)).toEqual(expect.arrayContaining(['keycap--red-rec', 'keycap--lit']))
  })

  it('stopped half way (Idle left during it) does not play again', () => {
    const first = mountWithApp(Wordmark, { props: { compact: true, opening: true } })
    vi.advanceTimersByTime(OPENING_MS.cHit)
    first.wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)

    const again = mountWithApp(Wordmark, { props: { compact: true, opening: true } })
    expect(theC(again.wrapper)).toEqual(expect.arrayContaining(['keycap--red-rec', 'keycap--lit']))
  })

  it('does not play under reduced motion: the C is red and lit from the start, steady', () => {
    const { wrapper } = mountWithApp(Wordmark, {
      props: { compact: true, opening: true },
      reducedMotion: true,
    })

    expect(theC(wrapper)).toEqual(expect.arrayContaining(['keycap--red-rec', 'keycap--lit']))
    expect(theC(wrapper)).not.toContain('keycap--pressed')
    expect(wrapper.classes()).not.toContain('wordmark--opening')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits for a hidden window to be shown', async () => {
    let state: DocumentVisibilityState = 'hidden'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    try {
      const { wrapper } = mountWithApp(Wordmark, { props: { compact: true, opening: true } })
      vi.advanceTimersByTime(OPENING_MS.total)
      await nextTick()
      expect(theC(wrapper)).toContain('keycap--neutral')
      expect(openingPlayed()).toBe(false)

      state = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
      expect(openingPlayed()).toBe(true)
      vi.advanceTimersByTime(OPENING_MS.total)
      await nextTick()
      expect(theC(wrapper)).toEqual(expect.arrayContaining(['keycap--red-rec', 'keycap--lit']))
    } finally {
      Reflect.deleteProperty(document, 'visibilityState')
    }
  })

  it('moves every cap with the Web Animations API, transform and filter only', () => {
    // jsdom has no Web Animations API: the test gives the elements one.
    const animate = vi.fn<
      (frames: Keyframe[], options: KeyframeAnimationOptions) => { cancel: () => void }
    >(() => ({ cancel: vi.fn() }))
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: animate,
    })
    try {
      mountWithApp(Wordmark, { props: { compact: true, opening: true } })
      expect(animate).toHaveBeenCalledTimes(6)
      for (const [frames, options] of animate.mock.calls) {
        expect(options).toEqual({ duration: OPENING_MS.total, easing: 'linear' })
        for (const frame of frames) {
          for (const key of Object.keys(frame)) {
            expect(['offset', 'transform', 'filter']).toContain(key)
          }
        }
      }
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'animate')
    }
  })

  it('leaves the mark of the other screens alone: the C red, unlit, and no timers', () => {
    const { wrapper } = mountWithApp(Wordmark, { props: { compact: true } })
    expect(theC(wrapper)).toContain('keycap--red-rec')
    expect(theC(wrapper)).not.toContain('keycap--lit')
    expect(vi.getTimerCount()).toBe(0)
    expect(openingPlayed()).toBe(false)
  })
})

// Point 15 (2026-12-14, Gabriel): after the opening the C stays lit and still. Keycap's `lit` breathes
// (the recording light of the pill); the mark turns the breathing off on its C, in every state.
// jsdom applies no CSS, so the rule is read from the stylesheet.
describe('Wordmark light', () => {
  const css = stripComments(
    [...wordmarkSfc.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1] ?? '').join('\n'),
  )

  function declared(selector: string): Map<string, string> {
    const merged = new Map<string, string>()
    for (const rule of parseRules(css)) {
      if (rule.media.length > 0) continue
      if (rule.selectors.some((s) => normalizeValue(s) === normalizeValue(selector))) {
        for (const [name, value] of rule.declarations) merged.set(name, value)
      }
    }
    return merged
  }

  it('never breathes on the C: no animation on its cap, lit or not, outside any media query', () => {
    expect(declared('.wordmark .wordmark__c :deep(.keycap__cap)').get('animation')).toBe('none')
  })

  it('still lights the C up over 120ms during the opening', () => {
    expect(
      normalizeValue(
        declared('.wordmark .wordmark__c--igniting :deep(.keycap__cap)').get('transition') ?? '',
      ),
    ).toBe(normalizeValue('filter var(--duration-fade) linear'))
  })

  it('ends the opening lit, with no later change: nothing is scheduled after the light is up', async () => {
    resetOpeningForTests()
    vi.useFakeTimers()
    try {
      const { wrapper } = mountWithApp(Wordmark, { props: { compact: true, opening: true } })
      vi.advanceTimersByTime(OPENING_MS.total)
      await nextTick()
      const c = wrapper.findAll('.keycap')[5]
      expect(c?.classes()).toEqual(expect.arrayContaining(['keycap--red-rec', 'keycap--lit']))
      expect(c?.classes()).not.toContain('wordmark__c--igniting')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
      resetOpeningForTests()
    }
  })
})

// The Loading loop (DESIGN_SPEC 2.8, wordmarkLoading.ts): the first-run model download.
describe('Wordmark loading', () => {
  type Animate = (frames: Keyframe[], options: KeyframeAnimationOptions) => { cancel: () => void }
  let animate: ReturnType<typeof vi.fn<Animate>>
  let cancels: ReturnType<typeof vi.fn>[]

  beforeEach(() => {
    cancels = []
    animate = vi.fn<Animate>(() => {
      const cancel = vi.fn()
      cancels.push(cancel)
      return { cancel }
    })
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: animate,
    })
  })
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  })

  function theC(wrapper: VueWrapper): string[] {
    return wrapper.findAll('.keycap')[5]?.classes() ?? []
  }

  it('loops the six caps every 1.4 s with transform only, the C red and never lit', async () => {
    const { wrapper } = mountWithApp(Wordmark, { props: { compact: true, loading: true } })
    expect(animate).toHaveBeenCalledTimes(6)
    for (const [frames, options] of animate.mock.calls) {
      expect(options).toEqual({ duration: 1400, easing: 'linear', iterations: Infinity })
      for (const frame of frames) expect(Object.keys(frame).sort()).toEqual(['offset', 'transform'])
    }
    expect(theC(wrapper)).toContain('keycap--red-rec')
    expect(theC(wrapper)).not.toContain('keycap--lit')

    await wrapper.setProps({ loading: false })
    expect(cancels).toHaveLength(6)
    for (const cancel of cancels) expect(cancel).toHaveBeenCalledOnce()
    await wrapper.setProps({ loading: true })
    expect(animate).toHaveBeenCalledTimes(12)
    wrapper.unmount()
    for (const cancel of cancels.slice(6)) expect(cancel).toHaveBeenCalledOnce()
  })

  it('under reduced motion dips the five white caps in opacity and leaves the C still', () => {
    mountWithApp(Wordmark, { props: { compact: true, loading: true }, reducedMotion: true })
    expect(animate).toHaveBeenCalledTimes(5)
    for (const [frames] of animate.mock.calls) {
      for (const frame of frames) expect(Object.keys(frame).sort()).toEqual(['offset', 'opacity'])
    }
  })
})
