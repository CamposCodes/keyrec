import type { VueWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mountWithApp, type Locale } from '../../../../tests/component/helpers/mountWithApp'
import SegmentedSource from './SegmentedSource.vue'
import { SOURCE_KINDS, type SourceKind } from './types.ts'

// UI-03. The group is a radio group of three Keycaps: one choice, arrow keys that move the choice
// and the focus, and a `select` event for every activation. The real browser run of the same
// behaviour, with the press travel and the focus ring, is tests/visual/keycap/keycap.spec.ts.

interface GroupOptions {
  initial?: SourceKind
  disabled?: boolean
  locale?: Locale
}

/** Mounts the group the way a view does: a parent that owns the model with v-model. */
function mountGroup(options: GroupOptions = {}) {
  const source = ref<SourceKind>(options.initial ?? 'screen')
  const selects: SourceKind[] = []
  const Host = defineComponent({
    setup: () => () =>
      h(SegmentedSource, {
        modelValue: source.value,
        'onUpdate:modelValue': (value: SourceKind) => {
          source.value = value
        },
        onSelect: (value: SourceKind) => selects.push(value),
        disabled: options.disabled,
      }),
  })
  const app = mountWithApp(Host, { attachTo: document.body, locale: options.locale })
  return { ...app, source, selects }
}

function radios(wrapper: VueWrapper) {
  return wrapper.findAll('[role="radio"]')
}

function checked(wrapper: VueWrapper): (string | undefined)[] {
  return radios(wrapper).map((radio) => radio.attributes('aria-checked'))
}

function arrow(key: string): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
}

describe('SegmentedSource: markup', () => {
  it('is a radio group named in English with SCREEN, WINDOW and REGION in that order', () => {
    const { wrapper } = mountGroup()

    const group = wrapper.get('[role="radiogroup"]')
    expect(group.attributes('aria-label')).toBe('Capture source')
    expect(radios(wrapper).map((radio) => radio.text())).toEqual(['Screen', 'Window', 'Region'])
    expect(radios(wrapper).map((radio) => radio.attributes('data-source'))).toEqual([
      ...SOURCE_KINDS,
    ])
  })

  it('speaks Brazilian Portuguese, and follows a language switch', async () => {
    const { wrapper, setLocale } = mountGroup({ locale: 'pt-BR' })

    expect(wrapper.get('[role="radiogroup"]').attributes('aria-label')).toBe('Origem da captura')
    expect(radios(wrapper).map((radio) => radio.text())).toEqual(['Tela', 'Janela', 'Região'])

    setLocale('en')
    await nextTick()

    expect(radios(wrapper).map((radio) => radio.text())).toEqual(['Screen', 'Window', 'Region'])
  })

  it('draws every option as an act-size neutral cap (DESIGN_SPEC v1.6.1)', () => {
    const { wrapper } = mountGroup()

    for (const radio of radios(wrapper)) {
      expect(radio.classes()).toEqual(
        expect.arrayContaining(['keycap', 'keycap--act', 'keycap--neutral']),
      )
    }
  })

  it('latches the chosen cap with its LED and says aria-checked, never aria-pressed', () => {
    const { wrapper } = mountGroup({ initial: 'window' })

    expect(checked(wrapper)).toEqual(['false', 'true', 'false'])
    expect(radios(wrapper).map((radio) => radio.classes('keycap--active'))).toEqual([
      false,
      true,
      false,
    ])
    expect(radios(wrapper).map((radio) => radio.find('.keycap__led').exists())).toEqual([
      false,
      true,
      false,
    ])
    for (const radio of radios(wrapper)) expect(radio.attributes('aria-pressed')).toBeUndefined()
  })

  it('keeps only the chosen cap in the tab order', () => {
    const { wrapper } = mountGroup({ initial: 'region' })

    expect(radios(wrapper).map((radio) => radio.attributes('tabindex'))).toEqual(['-1', '-1', '0'])
  })

  it('stays reachable when the model is none of the three', () => {
    const { wrapper } = mountGroup({ initial: 'monitor' as SourceKind })

    expect(radios(wrapper).map((radio) => radio.attributes('tabindex'))).toEqual(['0', '-1', '-1'])
    expect(checked(wrapper)).toEqual(['false', 'false', 'false'])
  })
})

describe('SegmentedSource: choosing', () => {
  it('moves the choice on click and says so with update and select', async () => {
    const { wrapper, source, selects } = mountGroup()

    await radios(wrapper)[1]?.trigger('click')

    expect(source.value).toBe('window')
    expect(selects).toEqual(['window'])
    expect(checked(wrapper)).toEqual(['false', 'true', 'false'])
  })

  it('fires select again for the cap that is already chosen, with no change of the model', async () => {
    const { wrapper, source, selects } = mountGroup({ initial: 'region' })

    await radios(wrapper)[2]?.trigger('click')
    await radios(wrapper)[2]?.trigger('click')

    expect(source.value).toBe('region')
    expect(selects).toEqual(['region', 'region'])
  })
})

describe('SegmentedSource: arrow keys', () => {
  it.each([
    ['ArrowRight', 'screen', 'window'],
    ['ArrowDown', 'screen', 'window'],
    ['ArrowRight', 'window', 'region'],
    ['ArrowLeft', 'region', 'window'],
    ['ArrowUp', 'window', 'screen'],
    ['ArrowRight', 'region', 'screen'],
    ['ArrowLeft', 'screen', 'region'],
  ] as const)('%s moves the choice from %s to %s', async (key, from, to) => {
    const { wrapper, source } = mountGroup({ initial: from })
    const start = radios(wrapper).find((radio) => radio.attributes('data-source') === from)

    start?.element.dispatchEvent(arrow(key))
    await nextTick()
    await nextTick()

    expect(source.value).toBe(to)
    expect(checked(wrapper)[SOURCE_KINDS.indexOf(to)]).toBe('true')
  })

  it('moves the focus with the choice', async () => {
    const { wrapper } = mountGroup()
    const [first] = radios(wrapper)

    first?.element.dispatchEvent(arrow('ArrowRight'))
    await nextTick()
    await nextTick()

    expect(document.activeElement).toBe(radios(wrapper)[1]?.element)
  })

  it('stops the page from scrolling, and does not fire select', async () => {
    const { wrapper, selects } = mountGroup()
    const event = arrow('ArrowDown')

    radios(wrapper)[0]?.element.dispatchEvent(event)
    await nextTick()

    expect(event.defaultPrevented).toBe(true)
    // Walking over REGION must not open the region overlay: only an activation selects.
    expect(selects).toEqual([])
  })

  it('leaves every other key alone', async () => {
    const { wrapper, source } = mountGroup()
    const event = arrow('Home')

    radios(wrapper)[0]?.element.dispatchEvent(event)
    await nextTick()

    expect(event.defaultPrevented).toBe(false)
    expect(source.value).toBe('screen')
  })
})

describe('SegmentedSource: disabled', () => {
  it('disables the three caps and ignores clicks and arrow keys', async () => {
    const { wrapper, source, selects } = mountGroup({ disabled: true })

    for (const radio of radios(wrapper)) expect(radio.attributes('disabled')).toBeDefined()
    await radios(wrapper)[1]?.trigger('click')
    const event = arrow('ArrowRight')
    radios(wrapper)[0]?.element.dispatchEvent(event)
    await nextTick()

    expect(source.value).toBe('screen')
    expect(selects).toEqual([])
    expect(event.defaultPrevented).toBe(false)
  })
})
