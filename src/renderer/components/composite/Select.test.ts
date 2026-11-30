import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, type Component } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import {
  keyEvent,
  pointerDown,
  stubLayout,
  stubPopover,
  type LayoutStub,
  type PopoverStub,
} from './composite.testkit'
import Select from './Select.vue'
import { TYPEAHEAD_RESET_MS } from './typeahead.ts'
import type { SelectOption } from './types.ts'

// UI-12: the Select, which is the select-only combobox of the WAI-ARIA authoring practices: the
// markup and the ARIA, the keyboard of the closed field and of the open list, the pointer, and what
// the model does. Where the list goes and how it looks are measured in Chromium by
// tests/visual/composite/composite.spec.ts.

const OPTIONS: SelectOption<string>[] = [
  { value: 'auto', label: 'Auto-detect' },
  { value: 'en', label: 'English' },
  { value: 'pt', label: 'Português' },
  { value: 'es', label: 'Español', disabled: true },
  { value: 'de', label: 'Deutsch' },
]

interface SelectOptions {
  value?: string | number | null
  options?: readonly SelectOption<string | number>[]
  placeholder?: string
  labelledby?: string
  disabled?: boolean
  side?: 'bottom' | 'top'
  align?: 'start' | 'end'
  locale?: 'en' | 'pt-BR'
}

/** Mounts the Select the way a view does: a parent that owns the model with v-model. */
function mountSelect(options: SelectOptions = {}) {
  const model = ref<string | number | null | undefined>(
    options.value === undefined ? 'pt' : options.value,
  )
  const changes: (string | number | null | undefined)[] = []
  const Host = defineComponent({
    setup: () => () =>
      h(Select as unknown as Component, {
        modelValue: model.value,
        'onUpdate:modelValue': (value: string | number | null | undefined) => {
          model.value = value
          changes.push(value)
        },
        options: options.options ?? OPTIONS,
        label: 'Language',
        placeholder: options.placeholder,
        labelledby: options.labelledby,
        disabled: options.disabled,
        side: options.side,
        align: options.align,
      }),
  })
  const app = mountWithApp(Host, { attachTo: document.body, locale: options.locale })
  return { ...app, model, changes }
}

const field = (wrapper: VueWrapper) => wrapper.get('[role="combobox"]')
const list = (wrapper: VueWrapper) => wrapper.find('[role="listbox"]')
const rows = (wrapper: VueWrapper) => wrapper.findAll('[role="option"]')
const labels = (wrapper: VueWrapper) => rows(wrapper).map((row) => row.text())
const active = (wrapper: VueWrapper): string | undefined => {
  const id = field(wrapper).attributes('aria-activedescendant')
  return rows(wrapper)
    .find((row) => row.attributes('id') === id)
    ?.text()
}

async function press(wrapper: VueWrapper, key: string, init: KeyboardEventInit = {}) {
  const event = keyEvent('keydown', key, init)
  field(wrapper).element.dispatchEvent(event)
  await nextTick()
  return event
}

let layout: LayoutStub | undefined
let popover: PopoverStub | undefined

afterEach(() => {
  layout?.restore()
  layout = undefined
  popover?.restore()
  popover = undefined
  vi.restoreAllMocks()
})

describe('Select: the field', () => {
  it('is a combobox button named by its label, showing the label of the chosen option', () => {
    const { wrapper } = mountSelect()

    expect(field(wrapper).element.tagName).toBe('BUTTON')
    expect(field(wrapper).attributes()).toMatchObject({
      role: 'combobox',
      type: 'button',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-label': 'Language',
    })
    expect(field(wrapper).get('.kr-select__value').text()).toBe('Português')
    expect(field(wrapper).attributes('aria-controls')).toBeUndefined()
    expect(field(wrapper).attributes('aria-activedescendant')).toBeUndefined()
    expect(list(wrapper).exists()).toBe(false)
  })

  it('has the chevron of the design on the right, as decoration', () => {
    const { wrapper } = mountSelect()

    const chevron = field(wrapper).get('svg.kr-select__chevron')
    expect(chevron.attributes('aria-hidden')).toBe('true')
  })

  it('shows the placeholder, in the tertiary class, when nothing is chosen', () => {
    const { wrapper } = mountSelect({ value: null })

    const value = field(wrapper).get('.kr-select__value')
    expect(value.text()).toBe('Select…')
    expect(value.classes()).toContain('kr-select__placeholder')
  })

  it('shows the placeholder too for a value that none of the options has', () => {
    const { wrapper } = mountSelect({ value: 'xx' })

    expect(field(wrapper).get('.kr-select__value').text()).toBe('Select…')
  })

  it('takes the placeholder of its owner, and speaks Brazilian Portuguese by default', () => {
    expect(
      mountSelect({ value: null, placeholder: 'Choose a language' })
        .wrapper.get('.kr-select__value')
        .text(),
    ).toBe('Choose a language')
    expect(
      mountSelect({ value: null, locale: 'pt-BR' }).wrapper.get('.kr-select__value').text(),
    ).toBe('Selecionar…')
  })

  it('is named by a visible label when it is given the id of one, which wins over aria-label', () => {
    const { wrapper } = mountSelect({ labelledby: 'language-label' })

    expect(field(wrapper).attributes('aria-labelledby')).toBe('language-label')
  })

  it('shows the chosen option again when the model changes from outside', async () => {
    const { wrapper, model } = mountSelect()

    model.value = 'en'
    await nextTick()

    expect(field(wrapper).get('.kr-select__value').text()).toBe('English')
  })

  it('works with numbers as the values', async () => {
    const { wrapper, changes } = mountSelect({
      value: 3,
      options: [
        { value: 0, label: 'Off' },
        { value: 3, label: '3 s' },
        { value: 5, label: '5 s' },
      ],
    })
    expect(field(wrapper).get('.kr-select__value').text()).toBe('3 s')

    await field(wrapper).trigger('click')
    await rows(wrapper)[2]?.trigger('click')

    expect(changes).toEqual([5])
    expect(field(wrapper).get('.kr-select__value').text()).toBe('5 s')
  })
})

describe('Select: the list', () => {
  it('opens on a click, under the field, as a listbox that the field owns', async () => {
    const { wrapper } = mountSelect()

    await field(wrapper).trigger('click')

    expect(list(wrapper).exists()).toBe(true)
    expect(list(wrapper).attributes('aria-label')).toBe('Language')
    expect(field(wrapper).attributes('aria-expanded')).toBe('true')
    expect(field(wrapper).attributes('aria-controls')).toBe(list(wrapper).attributes('id'))
    expect(list(wrapper).attributes('popover')).toBe('manual')
  })

  it('has an option for each of the options, in order, with ids that the field can point at', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')

    expect(labels(wrapper)).toEqual(['Auto-detect', 'English', 'Português', 'Español', 'Deutsch'])
    const ids = rows(wrapper).map((row) => row.attributes('id'))
    expect(new Set(ids).size).toBe(5)
    for (const id of ids) expect(id).toBeTruthy()
  })

  it('marks the chosen option aria-selected, with a check mark, and the others not', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')

    expect(rows(wrapper).map((row) => row.attributes('aria-selected'))).toEqual([
      'false',
      'false',
      'true',
      'false',
      'false',
    ])
    expect(rows(wrapper).map((row) => row.find('.kr-menu__check svg').exists())).toEqual([
      false,
      false,
      true,
      false,
      false,
    ])
  })

  it('starts on the chosen option: that is aria-activedescendant, and it is lit', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')

    expect(active(wrapper)).toBe('Português')
    expect(rows(wrapper)[2]?.classes()).toContain('is-active')
    expect(rows(wrapper).filter((row) => row.classes('is-active'))).toHaveLength(1)
  })

  it('starts on the first option that can be chosen when nothing is chosen', async () => {
    const { wrapper } = mountSelect({ value: null })
    await field(wrapper).trigger('click')

    expect(active(wrapper)).toBe('Auto-detect')
  })

  it('marks a disabled option aria-disabled', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')

    expect(rows(wrapper)[3]?.attributes('aria-disabled')).toBe('true')
    expect(rows(wrapper)[0]?.attributes('aria-disabled')).toBeUndefined()
  })

  it('draws the options with the look of a menu: the same surface and the same rows', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')

    expect(list(wrapper).classes()).toEqual(expect.arrayContaining(['kr-menu', 'kr-select__list']))
    for (const row of rows(wrapper)) {
      expect(row.classes()).toEqual(expect.arrayContaining(['kr-menu__item', 'kr-select__option']))
    }
  })

  it('opens nothing when there is nothing to choose from', async () => {
    const { wrapper } = mountSelect({ options: [] })

    await field(wrapper).trigger('click')

    expect(list(wrapper).exists()).toBe(false)
  })

  it('closes on a second click', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')

    await field(wrapper).trigger('click')

    expect(list(wrapper).exists()).toBe(false)
    expect(field(wrapper).attributes('aria-expanded')).toBe('false')
  })
})

describe('Select: choosing with the pointer', () => {
  it('sets the model to the option that is clicked, and closes', async () => {
    const { wrapper, changes } = mountSelect()
    await field(wrapper).trigger('click')

    await rows(wrapper)[1]?.trigger('click')

    expect(changes).toEqual(['en'])
    expect(list(wrapper).exists()).toBe(false)
    expect(field(wrapper).get('.kr-select__value').text()).toBe('English')
  })

  it('does nothing for a disabled option, and the list stays open', async () => {
    const { wrapper, changes } = mountSelect()
    await field(wrapper).trigger('click')

    await rows(wrapper)[3]?.trigger('click')

    expect(changes).toEqual([])
    expect(list(wrapper).exists()).toBe(true)
  })

  it('lights the option under the pointer, but not a disabled one', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')

    await rows(wrapper)[4]?.trigger('pointermove')
    expect(active(wrapper)).toBe('Deutsch')
    await rows(wrapper)[3]?.trigger('pointermove')
    expect(active(wrapper)).toBe('Deutsch')
  })

  it('keeps the focus on the field while an option is pressed: the press is not allowed to take it', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })

    list(wrapper).element.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  it('closes on a press outside the field and the list, and changes nothing', async () => {
    const { wrapper, changes } = mountSelect()
    await field(wrapper).trigger('click')
    const elsewhere = document.createElement('div')
    document.body.append(elsewhere)

    pointerDown(elsewhere)
    await nextTick()

    expect(list(wrapper).exists()).toBe(false)
    expect(changes).toEqual([])
    elsewhere.remove()
  })

  it('stays open for a press inside the list', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')

    pointerDown(rows(wrapper)[0]?.element ?? document.body)
    pointerDown(list(wrapper).element)
    await nextTick()

    expect(list(wrapper).exists()).toBe(true)
  })

  it('closes when the focus leaves the field, and stays open when it goes into the list', async () => {
    const { wrapper } = mountSelect()
    await field(wrapper).trigger('click')

    await field(wrapper).trigger('blur', { relatedTarget: rows(wrapper)[0]?.element })
    expect(list(wrapper).exists()).toBe(true)

    await field(wrapper).trigger('blur', { relatedTarget: document.body })
    expect(list(wrapper).exists()).toBe(false)
  })
})

describe('Select: the keyboard on the closed field', () => {
  it.each(['ArrowDown', 'ArrowUp', 'Enter', ' '])(
    'opens on %s, on the chosen option',
    async (key) => {
      const { wrapper } = mountSelect()

      const event = await press(wrapper, key)

      expect(event.defaultPrevented).toBe(true)
      expect(list(wrapper).exists()).toBe(true)
      expect(active(wrapper)).toBe('Português')
    },
  )

  it('opens on Home on the first option and on End on the last one', async () => {
    const first = mountSelect()
    await press(first.wrapper, 'Home')
    expect(active(first.wrapper)).toBe('Auto-detect')

    const last = mountSelect()
    await press(last.wrapper, 'End')
    expect(active(last.wrapper)).toBe('Deutsch')
  })

  it('opens on a letter, on the next option that starts with it', async () => {
    const { wrapper } = mountSelect({ value: 'auto' })

    await press(wrapper, 'e')

    expect(list(wrapper).exists()).toBe(true)
    expect(active(wrapper)).toBe('English')
  })

  it('ignores a letter that no option starts with', async () => {
    const { wrapper } = mountSelect()

    await press(wrapper, 'x')

    expect(list(wrapper).exists()).toBe(false)
  })

  it('leaves the keys with a modifier to the browser', async () => {
    const { wrapper } = mountSelect()

    const event = await press(wrapper, 'e', { ctrlKey: true })

    expect(event.defaultPrevented).toBe(false)
    expect(list(wrapper).exists()).toBe(false)
  })

  it('leaves Escape and Tab alone while closed', async () => {
    const { wrapper } = mountSelect()

    expect((await press(wrapper, 'Escape')).defaultPrevented).toBe(false)
    expect((await press(wrapper, 'Tab')).defaultPrevented).toBe(false)
  })
})

describe('Select: the keyboard on the open list', () => {
  async function opened(options: SelectOptions = {}) {
    const mounted = mountSelect(options)
    await mounted.wrapper.get('[role="combobox"]').trigger('click')
    return mounted
  }

  it('moves down and up one option at a time, skipping the disabled one, and does not wrap', async () => {
    const { wrapper } = await opened({ value: 'en' })

    await press(wrapper, 'ArrowDown')
    expect(active(wrapper)).toBe('Português')
    // Español is disabled: Deutsch is next.
    await press(wrapper, 'ArrowDown')
    expect(active(wrapper)).toBe('Deutsch')
    await press(wrapper, 'ArrowDown')
    expect(active(wrapper)).toBe('Deutsch')
    await press(wrapper, 'ArrowUp')
    await press(wrapper, 'ArrowUp')
    await press(wrapper, 'ArrowUp')
    await press(wrapper, 'ArrowUp')
    expect(active(wrapper)).toBe('Auto-detect')
  })

  it('jumps with Home and End, to the first and the last option that can be chosen', async () => {
    const { wrapper } = await opened()

    await press(wrapper, 'End')
    expect(active(wrapper)).toBe('Deutsch')
    await press(wrapper, 'Home')
    expect(active(wrapper)).toBe('Auto-detect')
  })

  it('jumps to the last option that can be chosen when the real last one is disabled', async () => {
    const { wrapper } = await opened({
      options: [
        { value: 'a', label: 'Alpha' },
        { value: 'b', label: 'Bravo' },
        { value: 'c', label: 'Charlie', disabled: true },
      ],
      value: 'a',
    })

    await press(wrapper, 'End')

    expect(active(wrapper)).toBe('Bravo')
  })

  it('stops the page from scrolling with the arrow keys and Home and End', async () => {
    const { wrapper } = await opened()

    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
      expect((await press(wrapper, key)).defaultPrevented, key).toBe(true)
    }
  })

  it.each(['Enter', ' '])('chooses the option that is lit with %s, and closes', async (key) => {
    const { wrapper, changes } = await opened()
    await press(wrapper, 'ArrowUp')

    await press(wrapper, key)

    expect(changes).toEqual(['en'])
    expect(list(wrapper).exists()).toBe(false)
  })

  it('chooses with Alt and Up (the authoring practices) and closes', async () => {
    const { wrapper, changes } = await opened()
    await press(wrapper, 'ArrowUp')

    await press(wrapper, 'ArrowUp', { altKey: true })

    expect(changes).toEqual(['en'])
    expect(list(wrapper).exists()).toBe(false)
  })

  it('chooses with Tab and closes, and does not stop the Tab', async () => {
    const { wrapper, changes } = await opened()
    await press(wrapper, 'ArrowDown')
    await press(wrapper, 'ArrowDown')

    const event = await press(wrapper, 'Tab')

    expect(changes).toEqual(['de'])
    expect(list(wrapper).exists()).toBe(false)
    expect(event.defaultPrevented).toBe(false)
  })

  it('closes on Escape without a change, and keeps the key to itself so that the pop-up does not hear it', async () => {
    const { wrapper, changes } = await opened()
    await press(wrapper, 'ArrowUp')

    const event = await press(wrapper, 'Escape')

    expect(list(wrapper).exists()).toBe(false)
    expect(changes).toEqual([])
    expect(event.defaultPrevented).toBe(true)
    expect(field(wrapper).get('.kr-select__value').text()).toBe('Português')
  })

  it('moves to the next option that starts with the letters typed, and does not move for the others', async () => {
    vi.useFakeTimers()
    try {
      const { wrapper } = await opened({ value: 'auto' })

      await press(wrapper, 'd')
      expect(active(wrapper)).toBe('Deutsch')
      await press(wrapper, 'x')
      expect(active(wrapper)).toBe('Deutsch')
      vi.advanceTimersByTime(TYPEAHEAD_RESET_MS)
      await press(wrapper, 'p')
      expect(active(wrapper)).toBe('Português')
      vi.advanceTimersByTime(TYPEAHEAD_RESET_MS)
      // The accent need not be typed, and the disabled option is passed over.
      await press(wrapper, 'e')
      expect(active(wrapper)).toBe('English')
      await press(wrapper, 's')
      expect(active(wrapper)).toBe('English')
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes a space inside a word that is being typed for a letter of the word', async () => {
    vi.useFakeTimers()
    try {
      const { wrapper } = await opened({
        value: 'a',
        options: [
          { value: 'a', label: 'Alpha' },
          { value: 'ct', label: 'Chinese (Traditional)' },
          { value: 'cs', label: 'Chinese (Simplified)' },
        ],
      })

      for (const key of ['c', 'h', 'i', 'n', 'e', 's', 'e', ' ', '(', 's'])
        await press(wrapper, key)

      expect(active(wrapper)).toBe('Chinese (Simplified)')
      expect(list(wrapper).exists()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('scrolls the option that is lit into view', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    try {
      const { wrapper } = await opened()
      scroll.mockClear()

      await press(wrapper, 'ArrowDown')
      await nextTick()

      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })
})

describe('Select: disabled', () => {
  it('is a disabled button: it cannot be opened by a click or a key', async () => {
    const { wrapper } = mountSelect({ disabled: true })

    expect(field(wrapper).attributes('disabled')).toBeDefined()
    await field(wrapper).trigger('click')
    await press(wrapper, 'ArrowDown')

    expect(list(wrapper).exists()).toBe(false)
  })

  it('opens no list through a key even where the event is delivered anyway', async () => {
    const { wrapper } = mountSelect({ disabled: true })
    const event = keyEvent('keydown', 'Enter')

    field(wrapper).element.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(list(wrapper).exists()).toBe(false)
  })
})

describe('Select: where the list goes', () => {
  const FIELD = { left: 16, top: 100, width: 220, height: 28 }
  const LIST = { left: 0, top: 0, width: 150, height: 200 }

  function placed(options: SelectOptions = {}, anchor = FIELD) {
    layout = stubLayout({
      viewport: { width: 360, height: 400 },
      rects: (element) => {
        if (element.classList.contains('kr-select-anchor')) return anchor
        if (element.classList.contains('kr-select__list')) return LIST
        return undefined
      },
    })
    return mountSelect(options)
  }

  it('goes to the top layer when the browser has one', async () => {
    popover = stubPopover()
    const { wrapper } = placed()

    await field(wrapper).trigger('click')

    expect(popover.showPopover).toHaveBeenCalledTimes(1)
  })

  it('is at least as wide as the field', async () => {
    const { wrapper } = placed()

    await field(wrapper).trigger('click')

    expect((list(wrapper).element as HTMLElement).style.minInlineSize).toBe('220px')
  })

  it('opens under the field, lined up with it, and flips above where there is no room below', async () => {
    const below = placed()
    await field(below.wrapper).trigger('click')
    const lower = list(below.wrapper).element as HTMLElement
    expect(lower.dataset.side).toBe('bottom')
    expect(lower.style.top).toBe(`${100 + 28 + 4}px`)
    expect(lower.style.left).toBe('16px')
    layout?.restore()

    const above = placed({}, { left: 16, top: 320, width: 220, height: 28 })
    await field(above.wrapper).trigger('click')
    const upper = list(above.wrapper).element as HTMLElement
    expect(upper.dataset.side).toBe('top')
    expect(upper.style.top).toBe(`${320 - 4 - 200}px`)
  })
})
