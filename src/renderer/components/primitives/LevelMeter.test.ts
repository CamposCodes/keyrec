import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import LevelMeter from './LevelMeter.vue'
import { rootElement } from './primitives.testkit'

// LevelMeter (UI-04). Fake timers drive the peak-hold tick.

const bars = (wrapper: VueWrapper) => wrapper.findAll('.kr-level-meter__bar')
/** 1-based numbers of the bars that carry `state`. */
const barsWith = (wrapper: VueWrapper, state: 'is-lit' | 'is-peak'): number[] =>
  bars(wrapper).flatMap((bar, index) => (bar.classes().includes(state) ? [index + 1] : []))
const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index)

/**
 * Records the changes made to a subtree. A MutationObserver hands its records to the callback in a
 * microtask, which has run by the time `await setProps()` returns, so the recorder keeps what the
 * callback got and adds whatever is still queued.
 */
function recordMutations(target: Element, options: MutationObserverInit) {
  const delivered: MutationRecord[] = []
  const observer = new MutationObserver((records) => {
    delivered.push(...records)
  })
  observer.observe(target, options)
  return {
    changes: (): MutationRecord[] => {
      delivered.push(...observer.takeRecords())
      return [...delivered]
    },
    stop: (): void => {
      observer.disconnect()
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the bars', () => {
  it('has 12 bars, 16px high, by default', () => {
    const { wrapper } = mountWithApp(LevelMeter)

    expect(bars(wrapper)).toHaveLength(12)
    expect(wrapper.classes()).toContain('kr-level-meter--sm')
    expect(barsWith(wrapper, 'is-lit')).toEqual([])
  })

  it('has the 24px size, and the 8 bars of the recording pill', () => {
    const large = mountWithApp(LevelMeter, { props: { size: 'lg' } }).wrapper
    const pill = mountWithApp(LevelMeter, { props: { bars: 8 } }).wrapper

    expect(large.classes()).toContain('kr-level-meter--lg')
    expect(bars(pill)).toHaveLength(8)
  })

  it('colours the zones of the 12 bars: 1-8 green, 9-11 amber, 12 red', () => {
    const { wrapper } = mountWithApp(LevelMeter)
    const zones = bars(wrapper).map(
      (bar) => /kr-level-meter__bar--(low|mid|high)/.exec(bar.classes().join(' '))?.[1],
    )

    expect(zones).toEqual([
      ...Array<string>(8).fill('low'),
      ...Array<string>(3).fill('mid'),
      'high',
    ])
  })

  it('colours the zones of the 8 bars like the prototype: 1-5 green, 6-7 amber, 8 red', () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { bars: 8 } })
    const zones = bars(wrapper).map(
      (bar) => /kr-level-meter__bar--(low|mid|high)/.exec(bar.classes().join(' '))?.[1],
    )

    expect(zones).toEqual([
      ...Array<string>(5).fill('low'),
      ...Array<string>(2).fill('mid'),
      'high',
    ])
  })
})

describe('the level', () => {
  it.each([
    [0, 0],
    [0.04, 0],
    [0.05, 1],
    [0.5, 6],
    [2 / 3, 8],
    [0.93, 11],
    [1, 12],
  ])('lights bars 1 to n for a level (%s -> %s bars)', (level, lit) => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level } })

    expect(barsWith(wrapper, 'is-lit')).toEqual(range(1, lit))
  })

  it('lights bars of the 8-bar meter in proportion', () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { bars: 8, level: 0.5 } })

    expect(barsWith(wrapper, 'is-lit')).toEqual(range(1, 4))
  })

  it('holds a level outside 0..1 to the scale, and NaN to silence', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 7 } })
    expect(barsWith(wrapper, 'is-lit')).toHaveLength(12)

    await wrapper.setProps({ level: -3 })
    expect(barsWith(wrapper, 'is-lit')).toEqual([])

    await wrapper.setProps({ level: Number.NaN })
    expect(barsWith(wrapper, 'is-lit')).toEqual([])
  })

  it('follows the signal up and down', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.25 } })
    expect(barsWith(wrapper, 'is-lit')).toEqual(range(1, 3))

    await wrapper.setProps({ level: 0.75 })
    expect(barsWith(wrapper, 'is-lit')).toEqual(range(1, 9))

    await wrapper.setProps({ level: 0 })
    expect(barsWith(wrapper, 'is-lit')).toEqual([])
  })
})

describe('muted', () => {
  it('empties the bars, says so, and shows no peak', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 1 } })
    await wrapper.setProps({ level: 0.2 })
    expect(barsWith(wrapper, 'is-peak')).toEqual([12])

    await wrapper.setProps({ muted: true, level: 0.9 })

    expect(barsWith(wrapper, 'is-lit')).toEqual([])
    expect(barsWith(wrapper, 'is-peak')).toEqual([])
    expect(wrapper.classes()).toContain('kr-level-meter--muted')
    expect(wrapper.attributes('aria-valuetext')).toBe('Muted')
    expect(wrapper.attributes('aria-valuenow')).toBe('0')
    expect(vi.getTimerCount()).toBe(0)

    await wrapper.setProps({ muted: false })
    expect(barsWith(wrapper, 'is-lit')).toEqual(range(1, 11))
    expect(wrapper.attributes('aria-valuetext')).toBeUndefined()
  })

  it('says it in the language of the app', () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { muted: true }, locale: 'pt-BR' })

    expect(wrapper.attributes('aria-valuetext')).toBe('Silenciado')
  })
})

describe('cut (an unavailable input, DESIGN_SPEC 3.3)', () => {
  it('empties the bars and crosses them with a diagonal stroke, which a screen reader skips', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.9, label: 'Unavailable' } })
    expect(wrapper.find('.kr-level-meter__cut').exists()).toBe(false)

    await wrapper.setProps({ cut: true })

    expect(barsWith(wrapper, 'is-lit')).toEqual([])
    expect(barsWith(wrapper, 'is-peak')).toEqual([])
    expect(wrapper.classes()).toContain('kr-level-meter--cut')
    expect(wrapper.attributes('aria-label')).toBe('Unavailable')
    expect(wrapper.attributes('aria-valuenow')).toBe('0')
    const cut = wrapper.get('.kr-level-meter__cut')
    expect(cut.attributes('aria-hidden')).toBe('true')
    // Corner to corner over the 12 bars: 12 × 3px plus 11 gaps of 2px.
    expect(cut.attributes('viewBox')).toBe('0 0 58 16')
    expect(cut.findAll('path').map((path) => path.attributes('d'))).toEqual([
      'M-1 15 59 1',
      'M-1 15 59 1',
    ])
    expect(bars(wrapper)).toHaveLength(12)
  })
})

describe('off (a channel switched off, DESIGN_SPEC 3.3, 2026-12-14, point 8)', () => {
  it('empties the bars and crosses them with the grey stroke, and says "Off"', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.9 } })
    expect(wrapper.find('.kr-level-meter__cut').exists()).toBe(false)

    await wrapper.setProps({ off: true })

    expect(barsWith(wrapper, 'is-lit')).toEqual([])
    expect(barsWith(wrapper, 'is-peak')).toEqual([])
    expect(wrapper.classes()).toContain('kr-level-meter--off')
    expect(wrapper.classes()).not.toContain('kr-level-meter--cut')
    expect(wrapper.attributes('aria-valuetext')).toBe('Off')
    expect(wrapper.attributes('aria-valuenow')).toBe('0')
    const stroke = wrapper.get('.kr-level-meter__cut')
    expect(stroke.attributes('aria-hidden')).toBe('true')
    expect(stroke.findAll('path')).toHaveLength(2)

    await wrapper.setProps({ off: false })
    expect(wrapper.find('.kr-level-meter__cut').exists()).toBe(false)
    expect(wrapper.attributes('aria-valuetext')).toBeUndefined()
  })

  it('gives way to cut: an unavailable input keeps the stroke of unavailable', () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { off: true, cut: true, muted: true } })

    expect(wrapper.classes()).toContain('kr-level-meter--cut')
    expect(wrapper.classes()).not.toContain('kr-level-meter--off')
    expect(wrapper.findAll('.kr-level-meter__cut')).toHaveLength(1)
    expect(wrapper.attributes('aria-valuetext')).toBe('Muted')
  })

  it('says it in the language of the app', () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { off: true }, locale: 'pt-BR' })

    expect(wrapper.attributes('aria-valuetext')).toBe('Desligado')
  })
})

describe('the peak-hold tick', () => {
  it('stays on the highest bar for 800 ms, then falls one bar every 100 ms down to the signal', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0 } })

    await wrapper.setProps({ level: 1 })
    expect(barsWith(wrapper, 'is-peak')).toEqual([]) // lit, no separate tick

    await wrapper.setProps({ level: 0.25 }) // three bars: the tick stays on bar 12
    expect(barsWith(wrapper, 'is-lit')).toEqual([1, 2, 3])
    expect(barsWith(wrapper, 'is-peak')).toEqual([12])

    vi.advanceTimersByTime(799)
    await nextTick()
    expect(barsWith(wrapper, 'is-peak')).toEqual([12])

    vi.advanceTimersByTime(1)
    await nextTick()
    expect(barsWith(wrapper, 'is-peak')).toEqual([11])

    vi.advanceTimersByTime(100)
    await nextTick()
    expect(barsWith(wrapper, 'is-peak')).toEqual([10])

    // Down to bar 4, the first above the lit ones, then it meets the signal and is gone.
    vi.advanceTimersByTime(600)
    await nextTick()
    expect(barsWith(wrapper, 'is-peak')).toEqual([4])
    vi.advanceTimersByTime(100)
    await nextTick()
    expect(barsWith(wrapper, 'is-peak')).toEqual([])
    expect(barsWith(wrapper, 'is-lit')).toEqual([1, 2, 3])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('moves up with the signal, and the hold starts again from the new peak', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.75 } })
    await wrapper.setProps({ level: 0.25 })
    expect(barsWith(wrapper, 'is-peak')).toEqual([9])

    vi.advanceTimersByTime(700)
    await nextTick()
    await wrapper.setProps({ level: 0.5 }) // below the peak: the hold is not touched
    vi.advanceTimersByTime(100)
    await nextTick()
    expect(barsWith(wrapper, 'is-peak')).toEqual([8]) // fell, 800 ms after the signal dropped

    await wrapper.setProps({ level: 1 }) // above the tick: it joins the lit bars
    expect(barsWith(wrapper, 'is-lit')).toEqual(range(1, 12))
    expect(barsWith(wrapper, 'is-peak')).toEqual([])
    expect(vi.getTimerCount()).toBe(0)

    await wrapper.setProps({ level: 0 })
    expect(barsWith(wrapper, 'is-peak')).toEqual([12])
    vi.advanceTimersByTime(799)
    await nextTick()
    expect(barsWith(wrapper, 'is-peak')).toEqual([12])
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(barsWith(wrapper, 'is-peak')).toEqual([11])
  })

  it('does not start the hold while the signal sits at the peak', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.5 } })

    vi.advanceTimersByTime(5000)
    await nextTick()

    expect(vi.getTimerCount()).toBe(0)
    expect(barsWith(wrapper, 'is-peak')).toEqual([])
  })

  it('follows a peak reading of its own when it gets one', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.5, peak: 0.75 } })

    expect(barsWith(wrapper, 'is-lit')).toEqual(range(1, 6))
    expect(barsWith(wrapper, 'is-peak')).toEqual([9])

    // The hold is already running: after 800 ms the tick falls.
    vi.advanceTimersByTime(800)
    await nextTick()
    expect(barsWith(wrapper, 'is-peak')).toEqual([8])

    // A peak below the level is the level: the level wins.
    await wrapper.setProps({ level: 0.9, peak: 0.1 })
    expect(barsWith(wrapper, 'is-lit')).toEqual(range(1, 11))
    expect(barsWith(wrapper, 'is-peak')).toEqual([])
  })

  it('holds the tick to the bars of the meter when the meter gets smaller', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 1 } })
    await wrapper.setProps({ level: 0 })
    expect(barsWith(wrapper, 'is-peak')).toEqual([12])

    await wrapper.setProps({ bars: 8 })

    expect(bars(wrapper)).toHaveLength(8)
    expect(barsWith(wrapper, 'is-peak')).toEqual([8])
  })

  it('leaves no timer behind when it is unmounted while the tick falls', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 1 } })
    await wrapper.setProps({ level: 0 })
    expect(vi.getTimerCount()).toBe(1)

    wrapper.unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('accessibility', () => {
  it('is a meter from 0 to 100 whose value follows the lit bars', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.5 } })

    expect(wrapper.attributes('role')).toBe('meter')
    expect(wrapper.attributes('aria-valuemin')).toBe('0')
    expect(wrapper.attributes('aria-valuemax')).toBe('100')
    expect(wrapper.attributes('aria-valuenow')).toBe('50')

    await wrapper.setProps({ level: 0.25 })
    expect(wrapper.attributes('aria-valuenow')).toBe('25')

    await wrapper.setProps({ level: 1 })
    expect(wrapper.attributes('aria-valuenow')).toBe('100')
  })

  it('does not touch the accessible value for a reading that lights the same bars', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.5 } })
    const mutations = recordMutations(rootElement(wrapper), { attributes: true, subtree: true })

    await wrapper.setProps({ level: 0.52 })
    await wrapper.setProps({ level: 0.48 })

    expect(mutations.changes()).toEqual([])
    mutations.stop()
  })

  it('is named "Audio level" by default, in the language of the app', async () => {
    const { wrapper, setLocale } = mountWithApp(LevelMeter)
    expect(wrapper.attributes('aria-label')).toBe('Audio level')

    setLocale('pt-BR')
    await nextTick()
    expect(wrapper.attributes('aria-label')).toBe('Nível de áudio')
  })

  it('takes the name of its owner: one meter for the mic, one for the system audio', () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { label: 'Microphone level' } })

    expect(wrapper.attributes('aria-label')).toBe('Microphone level')
  })
})

describe('the cost of an update', () => {
  it('does not touch the DOM for a reading that lights the same bars', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.5 } })
    const mutations = recordMutations(rootElement(wrapper), {
      attributes: true,
      childList: true,
      subtree: true,
    })

    for (const level of [0.51, 0.53, 0.49, 0.5, 0.52]) {
      await wrapper.setProps({ level })
    }

    expect(mutations.changes()).toEqual([])
    mutations.stop()
  })

  it('touches only the bars that change', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0.5 } })
    const all = bars(wrapper)
    const mutations = recordMutations(rootElement(wrapper), {
      attributes: true,
      childList: true,
      subtree: true,
    })

    await wrapper.setProps({ level: 0.6 }) // 7 bars: bar 7 lights up
    const targets = mutations.changes().map((record) => record.target)

    // The 7th bar, and the meter itself for its accessible value. No other bar.
    const touchedBars = all.flatMap((bar, index) =>
      targets.includes(bar.element) ? [index + 1] : [],
    )
    expect(touchedBars).toEqual([7])
    expect(targets).toHaveLength(2)
    expect(targets).toContain(rootElement(wrapper))
    mutations.stop()
  })

  it('never adds or removes a bar while the level changes', async () => {
    const { wrapper } = mountWithApp(LevelMeter, { props: { level: 0 } })
    const before = bars(wrapper).map((bar) => bar.element)

    for (const level of [1, 0.3, 0.8, 0, 0.6, 1]) {
      await wrapper.setProps({ level })
    }

    expect(bars(wrapper).map((bar) => bar.element)).toEqual(before)
  })
})
