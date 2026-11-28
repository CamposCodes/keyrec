// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { computed, defineComponent, h, ref } from 'vue'

// Harness smoke test: jsdom, Vue Test Utils and Testing Library work together, and the `globals`
// setting gives Testing Library its automatic DOM cleanup. Feature tests live next to their code.

// Render function instead of a template, so the test needs no runtime template compiler.
const Counter = defineComponent({
  name: 'SmokeCounter',
  props: { label: { type: String, default: 'Clicks' } },
  emits: { change: (count: number) => Number.isInteger(count) },
  setup(props, { emit }) {
    const count = ref(0)
    const text = computed(() => `${props.label}: ${String(count.value)}`)
    const increment = (): void => {
      count.value += 1
      emit('change', count.value)
    }
    return () => h('button', { type: 'button', onClick: increment }, text.value)
  },
})

describe('test harness smoke', () => {
  it('provides a DOM', () => {
    expect(document.body).toBeInstanceOf(HTMLElement)
  })

  it('mounts a component with @vue/test-utils', async () => {
    const wrapper = mount(Counter, { props: { label: 'Taps' } })
    expect(wrapper.text()).toBe('Taps: 0')

    await wrapper.trigger('click')

    expect(wrapper.text()).toBe('Taps: 1')
    expect(wrapper.emitted('change')).toEqual([[1]])
  })

  it('renders a component with @testing-library/vue', async () => {
    render(Counter)

    await fireEvent.click(screen.getByRole('button', { name: 'Clicks: 0' }))

    expect(screen.getByRole('button', { name: 'Clicks: 1' })).toBeInstanceOf(HTMLButtonElement)
  })

  it('finds no DOM left over from the previous test (automatic cleanup)', () => {
    expect(screen.queryByRole('button')).toBeNull()
  })
})
