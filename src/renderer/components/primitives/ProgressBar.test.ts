import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import ProgressBar from './ProgressBar.vue'

// ProgressBar (UI-04). The 4px bar, the colours and the motion are CSS (styles.test.ts).

const fill = (wrapper: VueWrapper): HTMLElement => {
  const element = wrapper.get('.kr-progress__fill').element
  if (!(element instanceof HTMLElement)) throw new Error('the fill is not an HTMLElement')
  return element
}
const width = (wrapper: VueWrapper): string => fill(wrapper).style.getPropertyValue('--kr-progress')

describe('determinate', () => {
  it('is a progress bar from 0 to 100 that is named and shows its value', () => {
    const { wrapper } = mountWithApp(ProgressBar, {
      props: { value: 64, label: 'Transcription progress' },
    })

    expect(wrapper.attributes('role')).toBe('progressbar')
    expect(wrapper.attributes('aria-label')).toBe('Transcription progress')
    expect(wrapper.attributes('aria-valuemin')).toBe('0')
    expect(wrapper.attributes('aria-valuemax')).toBe('100')
    expect(wrapper.attributes('aria-valuenow')).toBe('64')
    expect(wrapper.classes()).not.toContain('kr-progress--indeterminate')
    expect(width(wrapper)).toBe('64%')
  })

  it.each([0, 25, 50, 75, 100])('fills %s%%', (value) => {
    const { wrapper } = mountWithApp(ProgressBar, { props: { value, label: 'Progress' } })

    expect(width(wrapper)).toBe(`${String(value)}%`)
    expect(wrapper.attributes('aria-valuenow')).toBe(String(value))
  })

  it('draws the exact width and says the nearest whole percent', () => {
    const { wrapper } = mountWithApp(ProgressBar, { props: { value: 63.6, label: 'Progress' } })

    expect(width(wrapper)).toBe('63.6%')
    expect(wrapper.attributes('aria-valuenow')).toBe('64')
  })

  it('holds a value out of range to 0..100', async () => {
    const { wrapper } = mountWithApp(ProgressBar, { props: { value: -10, label: 'Progress' } })
    expect(width(wrapper)).toBe('0%')
    expect(wrapper.attributes('aria-valuenow')).toBe('0')

    await wrapper.setProps({ value: 150 })
    expect(width(wrapper)).toBe('100%')
    expect(wrapper.attributes('aria-valuenow')).toBe('100')
  })

  it('follows the value as it changes', async () => {
    const { wrapper } = mountWithApp(ProgressBar, { props: { value: 10, label: 'Download' } })

    await wrapper.setProps({ value: 61 })

    expect(width(wrapper)).toBe('61%')
    expect(wrapper.attributes('aria-valuenow')).toBe('61')
  })
})

describe('indeterminate', () => {
  it.each([
    ['null', null],
    ['no value', undefined],
    ['NaN', Number.NaN],
    ['Infinity', Infinity],
  ])('is indeterminate with %s: it has no value to give', (_name, value) => {
    const { wrapper } = mountWithApp(ProgressBar, { props: { value, label: 'Extracting audio' } })

    expect(wrapper.classes()).toContain('kr-progress--indeterminate')
    expect(wrapper.attributes('aria-valuenow')).toBeUndefined()
    expect(wrapper.attributes('aria-valuemin')).toBe('0')
    expect(wrapper.attributes('aria-valuemax')).toBe('100')
    expect(wrapper.attributes('aria-label')).toBe('Extracting audio')
    expect(width(wrapper)).toBe('')
  })

  it('goes from indeterminate to a value and back (the steps of the processing view)', async () => {
    const { wrapper } = mountWithApp(ProgressBar, { props: { value: null, label: 'Processing' } })
    expect(wrapper.classes()).toContain('kr-progress--indeterminate')

    await wrapper.setProps({ value: 5 })
    expect(wrapper.classes()).not.toContain('kr-progress--indeterminate')
    expect(width(wrapper)).toBe('5%')
    expect(wrapper.attributes('aria-valuenow')).toBe('5')

    await wrapper.setProps({ value: null })
    expect(wrapper.classes()).toContain('kr-progress--indeterminate')
    expect(wrapper.attributes('aria-valuenow')).toBeUndefined()
    expect(width(wrapper)).toBe('')
  })
})

describe('in a layout', () => {
  it('lets a class of its owner through, to take room in a row', () => {
    const { wrapper } = mountWithApp(ProgressBar, {
      props: { value: 20, label: 'Progress' },
      attrs: { class: 'grow' },
    })

    expect(wrapper.classes()).toEqual(expect.arrayContaining(['kr-progress', 'grow']))
  })
})
