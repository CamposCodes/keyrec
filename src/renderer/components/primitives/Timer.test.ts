import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import Timer from './Timer.vue'

// Timer (UI-04). Fake timers drive the clock; `performance.now` moves with them. The clock itself
// is tested in elapsed.test.ts, here it is the component that counts, pauses and reads out.

const seconds = (value: number): number => value * 1000
const minutes = (value: number): number => seconds(value * 60)

const shown = (wrapper: VueWrapper): string => wrapper.text()

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('what Timer shows', () => {
  it('writes the elapsed time as HH:MM:SS, with the colons in their own spans', () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: minutes(12) + seconds(47) } })

    expect(shown(wrapper)).toBe('00:12:47')
    const colons = wrapper.findAll('.kr-timer__colon')
    expect(colons.map((colon) => colon.text())).toEqual([':', ':'])
    expect(wrapper.findAll('.kr-timer__digits').map((part) => part.text())).toEqual([
      '00',
      '12',
      '47',
    ])
  })

  it('starts at zero without an elapsed time', () => {
    const { wrapper } = mountWithApp(Timer)
    expect(shown(wrapper)).toBe('00:00:00')
  })

  it('is the large timer by default and the pill timer with size="sm"', () => {
    const large = mountWithApp(Timer).wrapper
    const small = mountWithApp(Timer, { props: { size: 'sm' } }).wrapper

    expect(large.classes()).toContain('kr-timer--lg')
    expect(large.classes()).not.toContain('kr-timer--sm')
    expect(small.classes()).toContain('kr-timer--sm')
  })

  it('writes the hours only from 1:00:00 with format="auto" (DESIGN_SPEC 3.2)', async () => {
    const { wrapper } = mountWithApp(Timer, {
      props: { elapsedMs: minutes(12) + seconds(47), format: 'auto', state: 'paused' },
    })
    expect(shown(wrapper)).toBe('12:47')
    expect(wrapper.findAll('.kr-timer__colon')).toHaveLength(1)

    await wrapper.setProps({ elapsedMs: minutes(59) + seconds(59) })
    expect(shown(wrapper)).toBe('59:59')

    await wrapper.setProps({ elapsedMs: minutes(62) + seconds(3) })
    expect(shown(wrapper)).toBe('1:02:03')
    expect(wrapper.findAll('.kr-timer__colon')).toHaveLength(2)
  })

  it('always writes the hours with format="hms", and grows past 99 hours', async () => {
    const { wrapper } = mountWithApp(Timer, {
      props: { elapsedMs: minutes(62) + seconds(3), state: 'paused' },
    })
    expect(shown(wrapper)).toBe('01:02:03')

    await wrapper.setProps({ elapsedMs: 100 * 3600 * 1000 })
    expect(shown(wrapper)).toBe('100:00:00')
  })

  it('reads a negative or a broken elapsed time as zero', async () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: -5000, state: 'paused' } })
    expect(shown(wrapper)).toBe('00:00:00')

    await wrapper.setProps({ elapsedMs: Number.NaN })
    expect(shown(wrapper)).toBe('00:00:00')
  })
})

describe('counting', () => {
  it('counts up once per second while it runs', async () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: 0 } })
    expect(shown(wrapper)).toBe('00:00:00')

    vi.advanceTimersByTime(1500)
    await nextTick()
    expect(shown(wrapper)).toBe('00:00:01')

    vi.advanceTimersByTime(seconds(60))
    await nextTick()
    expect(shown(wrapper)).toBe('00:01:01')
    expect(vi.getTimerCount()).toBe(1)
  })

  it('counts on from the elapsed time it is given', async () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: minutes(12) + seconds(47) } })

    // The digits change 1 ms after each whole second (elapsed.ts), so 15 s and a millisecond.
    vi.advanceTimersByTime(seconds(15) + 1)
    await nextTick()

    expect(shown(wrapper)).toBe('00:13:02')
  })

  it('takes a corrected elapsed time at once and counts on from it', async () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: 0 } })
    vi.advanceTimersByTime(2500)
    await nextTick()

    await wrapper.setProps({ elapsedMs: minutes(1) })
    expect(shown(wrapper)).toBe('00:01:00')

    vi.advanceTimersByTime(1500)
    await nextTick()
    expect(shown(wrapper)).toBe('00:01:01')
  })
})

describe('across a pause', () => {
  it('stands still while paused, wakes nothing up, and does not count the pause when it resumes', async () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: 0 } })

    // Records 5.3 s ...
    vi.advanceTimersByTime(5300)
    await nextTick()
    expect(shown(wrapper)).toBe('00:00:05')

    // ... pauses for 10 s: the digits stay, and no timer is left running.
    await wrapper.setProps({ state: 'paused' })
    expect(shown(wrapper)).toBe('00:00:05')
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(seconds(10))
    await nextTick()
    expect(shown(wrapper)).toBe('00:00:05')

    // Resumes: it continues from 5.3 s, so it reaches 6 s after 0.7 s ...
    await wrapper.setProps({ state: 'running' })
    expect(shown(wrapper)).toBe('00:00:05')
    vi.advanceTimersByTime(750)
    await nextTick()
    expect(shown(wrapper)).toBe('00:00:06')

    // ... and 16 s after another 10 s. The pause is not in it.
    vi.advanceTimersByTime(seconds(10))
    await nextTick()
    expect(shown(wrapper)).toBe('00:00:16')
  })

  it('freezes at the exact moment of the pause, not at the last whole second', async () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: 0 } })
    vi.advanceTimersByTime(5900)
    await nextTick()
    await wrapper.setProps({ state: 'paused' })
    vi.advanceTimersByTime(seconds(30))
    await wrapper.setProps({ state: 'running' })

    // 5.9 s were recorded: the next second is 0.1 s away, not 1 s.
    vi.advanceTimersByTime(150)
    await nextTick()

    expect(shown(wrapper)).toBe('00:00:06')
  })

  it('shows the time it is given while paused, and takes a new one', async () => {
    const { wrapper } = mountWithApp(Timer, {
      props: { elapsedMs: minutes(1) + seconds(30), state: 'paused' },
    })
    expect(shown(wrapper)).toBe('00:01:30')
    expect(vi.getTimerCount()).toBe(0)

    await wrapper.setProps({ elapsedMs: minutes(2) })
    expect(shown(wrapper)).toBe('00:02:00')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('marks the paused state: a class, and the accessible name says so', async () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: 0 } })
    expect(wrapper.classes()).not.toContain('kr-timer--paused')
    expect(wrapper.attributes('aria-label')).toBe('Elapsed time')

    await wrapper.setProps({ state: 'paused' })
    expect(wrapper.classes()).toContain('kr-timer--paused')
    expect(wrapper.attributes('aria-label')).toBe('Elapsed time, paused')
  })
})

describe('accessibility', () => {
  it('is a timer that is not read out each second', () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: seconds(5) } })

    expect(wrapper.attributes('role')).toBe('timer')
    expect(wrapper.attributes('aria-live')).toBe('off')
  })

  it('takes its name from the catalog, in the language of the app', async () => {
    const { wrapper, setLocale } = mountWithApp(Timer, { locale: 'pt-BR' })
    expect(wrapper.attributes('aria-label')).toBe('Tempo decorrido')

    await wrapper.setProps({ state: 'paused' })
    expect(wrapper.attributes('aria-label')).toBe('Tempo decorrido, pausado')

    setLocale('en')
    await nextTick()
    expect(wrapper.attributes('aria-label')).toBe('Elapsed time, paused')
  })

  it('takes the name of its owner when it has one', async () => {
    const { wrapper } = mountWithApp(Timer, { props: { label: 'Recording length' } })
    expect(wrapper.attributes('aria-label')).toBe('Recording length')

    await wrapper.setProps({ state: 'paused' })
    expect(wrapper.attributes('aria-label')).toBe('Recording length')
  })
})

describe('cleaning up', () => {
  it('leaves no timer behind when it is unmounted', () => {
    const { wrapper } = mountWithApp(Timer, { props: { elapsedMs: 0 } })
    expect(vi.getTimerCount()).toBe(1)

    wrapper.unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})
