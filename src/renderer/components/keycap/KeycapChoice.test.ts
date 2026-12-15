import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import KeycapChoice from './KeycapChoice.vue'

// The choice by keycaps of Settings › Output (DESIGN_SPEC 4.8, point 12): a radio group of latched
// caps, as SegmentedSource, for any short list of values.

const OPTIONS = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
] as const
type Quality = (typeof OPTIONS)[number]['value']

function mountChoice(initial: Quality | 'other' = 'high') {
  const value = ref<string>(initial)
  const Host = defineComponent({
    setup: () => () =>
      h(KeycapChoice, {
        modelValue: value.value,
        'onUpdate:modelValue': (next: string) => {
          value.value = next
        },
        options: OPTIONS,
        label: 'Quality',
      }),
  })
  const app = mountWithApp(Host, { attachTo: document.body })
  return { ...app, value }
}

function arrow(key: string): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
}

describe('KeycapChoice', () => {
  it('is a named radio group of sm wide caps, the chosen one latched with its LED', () => {
    const { wrapper } = mountChoice()
    const group = wrapper.get('[role="radiogroup"]')
    expect(group.attributes('aria-label')).toBe('Quality')
    const caps = wrapper.findAll('[role="radio"]')
    expect(caps.map((cap) => cap.text())).toEqual(['High', 'Medium', 'Low'])
    expect(caps.map((cap) => cap.attributes('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(caps.map((cap) => cap.attributes('tabindex'))).toEqual(['0', '-1', '-1'])
    expect(caps[0]?.classes()).toEqual(expect.arrayContaining(['keycap--sm', 'keycap--wide']))
    expect(caps[0]?.find('.keycap__led').exists()).toBe(true)
    expect(caps[1]?.find('.keycap__led').exists()).toBe(false)
  })

  it('chooses with a click', async () => {
    const { wrapper, value } = mountChoice()
    await wrapper.get('[data-value="low"]').trigger('click')
    expect(value.value).toBe('low')
    expect(wrapper.get('[data-value="low"]').attributes('aria-checked')).toBe('true')
  })

  it('moves the choice and the focus with the arrow keys, round the ends', async () => {
    const { wrapper, value } = mountChoice()
    const group = wrapper.get('[role="radiogroup"]').element
    group.dispatchEvent(arrow('ArrowLeft'))
    await nextTick()
    await nextTick()
    expect(value.value).toBe('low')
    expect(document.activeElement).toBe(wrapper.get('[data-value="low"]').element)
    group.dispatchEvent(arrow('ArrowRight'))
    await nextTick()
    expect(value.value).toBe('high')
  })

  it('keeps the first cap in the tab order when the value is none of the options', () => {
    const { wrapper } = mountChoice('other')
    const caps = wrapper.findAll('[role="radio"]')
    expect(caps.map((cap) => cap.attributes('tabindex'))).toEqual(['0', '-1', '-1'])
    expect(caps.every((cap) => cap.attributes('aria-checked') === 'false')).toBe(true)
  })
})
