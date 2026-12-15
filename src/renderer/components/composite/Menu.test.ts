import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import {
  keyEvent,
  pointerDown,
  stubLayout,
  stubPopover,
  type LayoutStub,
  type PopoverStub,
} from './composite.testkit'
import Menu from './Menu.vue'
import type { Box } from './placement.ts'
import { TYPEAHEAD_RESET_MS } from './typeahead.ts'
import type { MenuEntry } from './types.ts'

// UI-12: the Menu. Everything that jsdom can know: the markup and the ARIA of the menu button
// pattern, the keyboard, the focus, the pointer, and the open and closed states. Where the menu
// lands (the rectangles) is told to jsdom with stubLayout; how it looks is measured in Chromium by
// tests/visual/composite/composite.spec.ts.

const ITEMS: MenuEntry[] = [
  { id: 'mute-mic', label: 'Mute mic' },
  { id: 'mute-system', label: 'Mute system' },
  { id: 'marker', label: 'Add marker', shortcut: '⌘⇧M', keyshortcuts: 'Meta+Shift+M' },
  { type: 'separator' },
  { id: 'discard', label: 'Discard', disabled: true },
]

interface MenuOptions {
  items?: readonly MenuEntry[]
  open?: boolean
  side?: 'bottom' | 'top'
  align?: 'start' | 'end'
  locale?: 'en' | 'pt-BR'
  /** Runs the real <Transition>, which @vue/test-utils stubs by default. */
  animate?: boolean
}

function mountMenu(options: MenuOptions = {}) {
  const selects: string[] = []
  const opens: boolean[] = []
  const app = mountWithApp(Menu, {
    attachTo: document.body,
    locale: options.locale,
    ...(options.animate === true ? { global: { stubs: { transition: false } } } : {}),
    props: {
      items: options.items ?? ITEMS,
      label: 'Recording options',
      side: options.side,
      align: options.align,
      ...(options.open === undefined ? {} : { open: options.open }),
      onSelect: (id: string) => selects.push(id),
      'onUpdate:open': (open: boolean) => opens.push(open),
    },
    slots: {
      trigger: ({ attrs }: { attrs: Record<string, unknown> }) =>
        h('button', { ...attrs, type: 'button', id: 'trigger' }, 'More'),
    },
  })
  return { ...app, selects, opens }
}

const trigger = (wrapper: VueWrapper) => wrapper.get<HTMLButtonElement>('#trigger')
const menu = (wrapper: VueWrapper) => wrapper.find('[role="menu"]')
const entries = (wrapper: VueWrapper) => wrapper.findAll<HTMLButtonElement>('.kr-menu__item')
const names = (wrapper: VueWrapper) =>
  entries(wrapper).map((item) => item.find('.kr-menu__label').text())
const focused = (): string => {
  const active = document.activeElement
  return (
    (active?.matches('.kr-menu__item')
      ? active.querySelector('.kr-menu__label')
      : active
    )?.textContent.trim() ?? ''
  )
}

/** Opens the menu with a pointer click (it has a position), or with the keyboard (it has none). */
async function open(wrapper: VueWrapper, how: 'pointer' | 'keyboard' = 'pointer'): Promise<void> {
  await trigger(wrapper).trigger('click', { detail: how === 'pointer' ? 1 : 0 })
}

let layout: LayoutStub | undefined
let popover: PopoverStub | undefined

beforeEach(() => {
  popover = stubPopover()
})

afterEach(() => {
  layout?.restore()
  layout = undefined
  popover?.restore()
  popover = undefined
})

describe('Menu: the button', () => {
  it('shows only the button while it is closed, and says what it opens', () => {
    const { wrapper } = mountMenu()

    expect(menu(wrapper).exists()).toBe(false)
    expect(trigger(wrapper).attributes()).toMatchObject({
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
    })
    expect(trigger(wrapper).attributes('aria-controls')).toBeUndefined()
  })

  it('opens on a click and says so: aria-expanded, and aria-controls names the menu', async () => {
    const { wrapper, opens } = mountMenu()

    await open(wrapper)

    expect(menu(wrapper).exists()).toBe(true)
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('true')
    expect(trigger(wrapper).attributes('aria-controls')).toBe(menu(wrapper).attributes('id'))
    expect(opens).toEqual([true])
  })

  it('closes on a second click', async () => {
    const { wrapper, opens } = mountMenu()
    await open(wrapper)

    await open(wrapper)

    expect(menu(wrapper).exists()).toBe(false)
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('false')
    expect(opens).toEqual([true, false])
  })

  it('hands the slot the attributes of the button and whether the menu is open', async () => {
    const seen: boolean[] = []
    const { wrapper } = mountWithApp(Menu, {
      props: { items: ITEMS, label: 'Recording options' },
      slots: {
        trigger: ({ attrs, open: isOpen }: { attrs: Record<string, unknown>; open: boolean }) => {
          seen.push(isOpen)
          return h('button', { ...attrs, id: 'trigger' }, 'More')
        },
      },
    })

    await trigger(wrapper).trigger('click')

    expect(seen).toContain(false)
    expect(seen.at(-1)).toBe(true)
  })
})

describe('Menu: the entries', () => {
  it('is a menu named by its label, with the entries in order', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    expect(menu(wrapper).attributes('aria-label')).toBe('Recording options')
    expect(names(wrapper)).toEqual(['Mute mic', 'Mute system', 'Add marker', 'Discard'])
    for (const item of entries(wrapper)) {
      expect(item.element.tagName).toBe('BUTTON')
      expect(item.attributes('role')).toBe('menuitem')
      expect(item.attributes('tabindex')).toBe('-1')
    }
  })

  it('is a popover of the top layer, so that nothing clips it', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    expect(menu(wrapper).attributes('popover')).toBe('manual')
  })

  it('draws a separator that is a role="separator", not an item', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    const separator = wrapper.get('[role="separator"]')
    expect(separator.classes()).toContain('kr-menu__separator')
    expect(entries(wrapper)).toHaveLength(4)
  })

  it('shows the shortcut as a hint for the eyes, and says it to assistive technology another way', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    const marker = entries(wrapper)[2]
    const hint = marker?.get('.kr-menu__shortcut')
    expect(hint?.text()).toBe('⌘⇧M')
    expect(hint?.attributes('aria-hidden')).toBe('true')
    expect(marker?.attributes('aria-keyshortcuts')).toBe('Meta+Shift+M')
    expect(entries(wrapper)[0]?.find('.kr-menu__shortcut').exists()).toBe(false)
    expect(entries(wrapper)[0]?.attributes('aria-keyshortcuts')).toBeUndefined()
  })

  it('marks a disabled entry aria-disabled, and leaves it where it is', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    const discard = entries(wrapper)[3]
    expect(discard?.attributes('aria-disabled')).toBe('true')
    expect(entries(wrapper)[0]?.attributes('aria-disabled')).toBeUndefined()
  })

  it('draws the icon of an entry, 14px, as decoration', async () => {
    const { wrapper } = mountMenu({
      items: [
        { id: 'marker', label: 'Add marker', icon: 'info' },
        { id: 'plain', label: 'Plain' },
      ],
    })
    await open(wrapper)

    const icon = entries(wrapper)[0]?.get('svg.kr-icon')
    expect(icon?.attributes('width')).toBe('14')
    expect(icon?.attributes('aria-hidden')).toBe('true')
    expect(entries(wrapper)[1]?.find('svg').exists()).toBe(false)
  })

  it('has on-off and radio entries with aria-checked and a check mark, and a column for it everywhere', async () => {
    const { wrapper } = mountMenu({
      items: [
        { type: 'checkbox', id: 'a', label: 'Mute mic', checked: true },
        { type: 'radio', id: 'b', label: 'Built-in', checked: false },
        { id: 'c', label: 'Plain' },
      ],
    })
    await open(wrapper)

    const [first, second, third] = entries(wrapper)
    expect(first?.attributes('role')).toBe('menuitemcheckbox')
    expect(first?.attributes('aria-checked')).toBe('true')
    expect(first?.find('.kr-menu__check svg').exists()).toBe(true)
    expect(second?.attributes('role')).toBe('menuitemradio')
    expect(second?.attributes('aria-checked')).toBe('false')
    expect(second?.find('.kr-menu__check svg').exists()).toBe(false)
    // The plain entry has the column too, empty, so that its label lines up with the others.
    expect(third?.attributes('role')).toBe('menuitem')
    expect(third?.attributes('aria-checked')).toBeUndefined()
    expect(third?.find('.kr-menu__check').exists()).toBe(true)
    expect(third?.find('.kr-menu__check svg').exists()).toBe(false)
  })

  it('puts the ✓ of a checkAt "end" entry at the right, only while checked, with no column (3.6)', async () => {
    const { wrapper } = mountMenu({
      items: [
        { id: 'a', label: 'Mute mic', shortcut: 'Ctrl+Shift+U' },
        {
          type: 'checkbox',
          id: 'keep',
          label: 'Keep controls open',
          checked: true,
          checkAt: 'end',
        },
      ],
    })
    await open(wrapper)

    const [plain, keep] = entries(wrapper)
    expect(keep?.attributes('role')).toBe('menuitemcheckbox')
    expect(keep?.attributes('aria-checked')).toBe('true')
    expect(keep?.find('.kr-menu__check-end svg').attributes('width')).toBe('13')
    expect(wrapper.find('.kr-menu__check').exists()).toBe(false)
    expect(plain?.find('.kr-menu__check-end').exists()).toBe(false)

    await wrapper.setProps({
      items: [
        {
          type: 'checkbox',
          id: 'keep',
          label: 'Keep controls open',
          checked: false,
          checkAt: 'end',
        },
      ],
    })
    expect(entries(wrapper)[0]?.find('.kr-menu__check-end').exists()).toBe(true)
    expect(entries(wrapper)[0]?.find('.kr-menu__check-end svg').exists()).toBe(false)
  })

  it('has no check column when nothing in the menu can be checked', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    expect(wrapper.find('.kr-menu__check').exists()).toBe(false)
  })

  it('follows a change of its entries while it is open', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    await wrapper.setProps({ items: [{ id: 'only', label: 'Only one' }] })

    expect(names(wrapper)).toEqual(['Only one'])
  })
})

describe('Menu: the keyboard on the button', () => {
  it('opens on Down with the first entry focused', async () => {
    const { wrapper } = mountMenu()
    const event = keyEvent('keydown', 'ArrowDown')

    trigger(wrapper).element.dispatchEvent(event)
    await nextTick()

    expect(event.defaultPrevented).toBe(true)
    expect(menu(wrapper).exists()).toBe(true)
    expect(focused()).toBe('Mute mic')
  })

  it('opens on Up with the last entry that can be chosen focused', async () => {
    const { wrapper } = mountMenu()

    trigger(wrapper).element.dispatchEvent(keyEvent('keydown', 'ArrowUp'))
    await nextTick()

    // Discard is disabled: Add marker is the last one that the focus can reach.
    expect(focused()).toBe('Add marker')
  })

  it.each(['Enter', 'Space'])(
    'opens on %s, which the browser turns into a click with no position',
    async () => {
      const { wrapper } = mountMenu()

      await open(wrapper, 'keyboard')

      expect(focused()).toBe('Mute mic')
    },
  )

  it('opens on a pointer click with nothing chosen: the focus is on the menu, not an entry', async () => {
    const { wrapper } = mountMenu()

    await open(wrapper, 'pointer')

    expect(document.activeElement).toBe(menu(wrapper).element)
  })

  it('does not take other keys', async () => {
    const { wrapper } = mountMenu()
    const event = keyEvent('keydown', 'ArrowLeft')

    trigger(wrapper).element.dispatchEvent(event)
    await nextTick()

    expect(event.defaultPrevented).toBe(false)
    expect(menu(wrapper).exists()).toBe(false)
  })

  it('closes on Escape and keeps the key to itself, so that the pop-up does not hear it', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)
    trigger(wrapper).element.focus()
    const event = keyEvent('keydown', 'Escape')

    trigger(wrapper).element.dispatchEvent(event)
    await nextTick()

    expect(menu(wrapper).exists()).toBe(false)
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(trigger(wrapper).element)
  })

  it('leaves Escape alone while the menu is closed', () => {
    const { wrapper } = mountMenu()
    const event = keyEvent('keydown', 'Escape')

    trigger(wrapper).element.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
  })
})

describe('Menu: the keyboard in the menu', () => {
  async function opened(options: MenuOptions = {}) {
    const mounted = mountMenu(options)
    await open(mounted.wrapper, 'keyboard')
    return mounted
  }

  const press = async (wrapper: VueWrapper, key: string, init: KeyboardEventInit = {}) => {
    const event = keyEvent('keydown', key, init)
    ;(document.activeElement ?? menu(wrapper).element).dispatchEvent(event)
    await nextTick()
    return event
  }

  it('moves down and up, and wraps at both ends', async () => {
    const { wrapper } = await opened()

    await press(wrapper, 'ArrowDown')
    expect(focused()).toBe('Mute system')
    await press(wrapper, 'ArrowDown')
    expect(focused()).toBe('Add marker')
    // Discard is disabled: the next one is the first again.
    await press(wrapper, 'ArrowDown')
    expect(focused()).toBe('Mute mic')
    await press(wrapper, 'ArrowUp')
    expect(focused()).toBe('Add marker')
  })

  it('starts from the end with Up when the focus is on the menu itself', async () => {
    const mounted = mountMenu()
    await open(mounted.wrapper, 'pointer')

    await press(mounted.wrapper, 'ArrowUp')

    expect(focused()).toBe('Add marker')
  })

  it('stops the page from scrolling with the arrow keys', async () => {
    const { wrapper } = await opened()

    expect((await press(wrapper, 'ArrowDown')).defaultPrevented).toBe(true)
    expect((await press(wrapper, 'ArrowUp')).defaultPrevented).toBe(true)
  })

  it('jumps to the first and to the last entry with Home and End', async () => {
    const { wrapper } = await opened()

    await press(wrapper, 'End')
    expect(focused()).toBe('Add marker')
    await press(wrapper, 'Home')
    expect(focused()).toBe('Mute mic')
  })

  it('goes to the next entry that starts with the letter, ignoring case', async () => {
    vi.useFakeTimers()
    try {
      const { wrapper } = await opened()

      await press(wrapper, 'a')
      expect(focused()).toBe('Add marker')
      // Half a second later it is a new word: M goes to the next entry that starts with it.
      vi.advanceTimersByTime(TYPEAHEAD_RESET_MS)
      await press(wrapper, 'M')
      expect(focused()).toBe('Mute mic')
    } finally {
      vi.useRealTimers()
    }
  })

  it('narrows down with several letters typed in a row, a space included', async () => {
    vi.useFakeTimers()
    try {
      const { wrapper } = await opened()

      let space: KeyboardEvent | undefined
      for (const key of ['m', 'u', 't', 'e', ' ', 's']) {
        const event = await press(wrapper, key)
        if (key === ' ') space = event
      }

      expect(focused()).toBe('Mute system')
      // The space belonged to the word: it did not press the entry.
      expect(space?.defaultPrevented).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not go to a disabled entry', async () => {
    const { wrapper } = await opened()

    await press(wrapper, 'd')

    expect(focused()).toBe('Mute mic')
  })

  it('leaves the keys with a modifier to the browser', async () => {
    const { wrapper } = await opened()

    const event = await press(wrapper, 'ArrowDown', { altKey: true })

    expect(event.defaultPrevented).toBe(false)
    expect(focused()).toBe('Mute mic')
  })

  it('closes on Escape and gives the focus back to the button', async () => {
    const { wrapper, opens } = await opened()

    const event = await press(wrapper, 'Escape')

    expect(menu(wrapper).exists()).toBe(false)
    expect(event.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(trigger(wrapper).element)
    expect(opens).toEqual([true, false])
  })

  it('closes on Tab and puts the focus on the button, so that Tab moves on from there', async () => {
    const { wrapper } = await opened()

    const event = await press(wrapper, 'Tab')

    expect(menu(wrapper).exists()).toBe(false)
    expect(document.activeElement).toBe(trigger(wrapper).element)
    expect(event.defaultPrevented).toBe(false)
  })
})

describe('Menu: choosing', () => {
  it('says which entry was chosen, closes, and gives the focus back to the button', async () => {
    const { wrapper, selects, opens } = mountMenu()
    await open(wrapper, 'keyboard')

    await entries(wrapper)[1]?.trigger('click')

    expect(selects).toEqual(['mute-system'])
    expect(menu(wrapper).exists()).toBe(false)
    expect(document.activeElement).toBe(trigger(wrapper).element)
    expect(opens).toEqual([true, false])
  })

  it('chooses with Enter or Space on the entry that has the focus (a click with no position)', async () => {
    const { wrapper, selects } = mountMenu()
    await open(wrapper, 'keyboard')
    entries(wrapper)[2]?.element.focus()

    await entries(wrapper)[2]?.trigger('click', { detail: 0 })

    expect(selects).toEqual(['marker'])
  })

  it('does nothing for a disabled entry, and the menu stays open', async () => {
    const { wrapper, selects } = mountMenu()
    await open(wrapper)

    await entries(wrapper)[3]?.trigger('click')

    expect(selects).toEqual([])
    expect(menu(wrapper).exists()).toBe(true)
  })

  it('can be opened again after a choice', async () => {
    const { wrapper, selects } = mountMenu()
    await open(wrapper)
    await entries(wrapper)[0]?.trigger('click')

    await open(wrapper)
    await entries(wrapper)[2]?.trigger('click')

    expect(selects).toEqual(['mute-mic', 'marker'])
  })

  it('lands on the first entry when its owner reopens it right after a choice from the keys', async () => {
    const { wrapper } = mountMenu({ open: false })
    await wrapper.setProps({ open: true })
    await entries(wrapper)[1]?.trigger('click', { detail: 0 })
    await wrapper.setProps({ open: false })

    await wrapper.setProps({ open: true })

    expect(focused()).toBe('Mute mic')
  })

  it('lands on the menu itself when the choice before the reopening came from the pointer', async () => {
    const { wrapper } = mountMenu({ open: false })
    await wrapper.setProps({ open: true })
    await entries(wrapper)[1]?.trigger('click', { detail: 1 })
    await wrapper.setProps({ open: false })

    await wrapper.setProps({ open: true })

    expect(document.activeElement).toBe(menu(wrapper).element)
  })

  it('chooses an on-off entry and a radio entry with the id, leaving the flipping to its owner', async () => {
    const { wrapper, selects } = mountMenu({
      items: [
        { type: 'checkbox', id: 'mute', label: 'Mute mic', checked: false },
        { type: 'radio', id: 'usb', label: 'USB headset', checked: false },
      ],
    })
    await open(wrapper)

    await entries(wrapper)[0]?.trigger('click')
    await open(wrapper)
    await entries(wrapper)[1]?.trigger('click')

    expect(selects).toEqual(['mute', 'usb'])
  })
})

describe('Menu: the pointer', () => {
  it('moves the focus to the entry that the pointer is over, so that one entry is lit at a time', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    await entries(wrapper)[1]?.trigger('pointermove')
    expect(focused()).toBe('Mute system')
    await entries(wrapper)[0]?.trigger('pointermove')
    expect(focused()).toBe('Mute mic')
  })

  it('does not light a disabled entry: the focus goes to the menu instead', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)
    await entries(wrapper)[0]?.trigger('pointermove')

    await entries(wrapper)[3]?.trigger('pointermove')

    expect(document.activeElement).toBe(menu(wrapper).element)
  })

  it('clears the highlight when the pointer leaves the menu', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)
    await entries(wrapper)[1]?.trigger('pointermove')

    await menu(wrapper).trigger('pointerleave')

    expect(document.activeElement).toBe(menu(wrapper).element)
  })

  it('closes on a press outside the menu and its button, and does not take the focus', async () => {
    const { wrapper, opens } = mountMenu()
    await open(wrapper)
    const elsewhere = document.createElement('div')
    document.body.append(elsewhere)

    pointerDown(elsewhere)
    await nextTick()

    expect(menu(wrapper).exists()).toBe(false)
    expect(opens).toEqual([true, false])
    expect(document.activeElement).not.toBe(trigger(wrapper).element)
    elsewhere.remove()
  })

  it('stays open for a press inside the menu, on an entry or on its padding', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    pointerDown(entries(wrapper)[0]?.element ?? document.body)
    pointerDown(menu(wrapper).element)
    await nextTick()

    expect(menu(wrapper).exists()).toBe(true)
  })

  it('leaves a press on its own button to the click that comes with it, which toggles', async () => {
    const { wrapper } = mountMenu()
    await open(wrapper)

    pointerDown(trigger(wrapper).element)
    await nextTick()

    expect(menu(wrapper).exists()).toBe(true)
  })

  it('stops listening to the document when it closes and when it goes away', async () => {
    const remove = vi.spyOn(document, 'removeEventListener')
    const { wrapper } = mountMenu()
    await open(wrapper)
    await open(wrapper)
    expect(remove).toHaveBeenCalledWith('pointerdown', expect.any(Function), true)
    expect(remove).toHaveBeenCalledWith('scroll', expect.any(Function), true)

    remove.mockClear()
    await open(wrapper)
    wrapper.unmount()
    expect(remove).toHaveBeenCalledWith('pointerdown', expect.any(Function), true)
    remove.mockRestore()
  })
})

describe('Menu: v-model:open', () => {
  it('is open from the start when its owner says so, with the menu focused', async () => {
    const { wrapper } = mountMenu({ open: true })
    await nextTick()

    expect(menu(wrapper).exists()).toBe(true)
    expect(document.activeElement).toBe(menu(wrapper).element)
  })

  it('follows its owner: closed by the prop, open again by the prop', async () => {
    const { wrapper } = mountMenu({ open: true })

    await wrapper.setProps({ open: false })
    expect(menu(wrapper).exists()).toBe(false)
    await wrapper.setProps({ open: true })
    expect(menu(wrapper).exists()).toBe(true)
  })

  it('keeps its own state when nobody binds it', async () => {
    const { wrapper } = mountMenu()

    await open(wrapper)
    expect(menu(wrapper).exists()).toBe(true)
  })
})

describe('Menu: it comes out of its button (DESIGN_SPEC 2.8, 3.6, 2026-12-14)', () => {
  const ANCHOR: Box = { left: 56, top: 100, width: 28, height: 28 }
  const MENU: Box = { left: 0, top: 0, width: 180, height: 121 }
  let restoreOffsets: (() => void) | undefined

  afterEach(() => {
    restoreOffsets?.()
    restoreOffsets = undefined
  })

  /**
   * jsdom lays nothing out: the layout box of the menu is where `place` says, by default where
   * usePopup wrote it (its inline left and top), as a browser would put a fixed box.
   */
  function stubOffsets(place?: (menu: HTMLElement) => { left: number; top: number }): void {
    const where = (element: HTMLElement) =>
      place?.(element) ?? {
        left: Number.parseFloat(element.style.left) || 0,
        top: Number.parseFloat(element.style.top) || 0,
      }
    const left = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetLeft')
    const top = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')
    Object.defineProperty(HTMLElement.prototype, 'offsetLeft', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('kr-menu') ? where(this).left : 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('kr-menu') ? where(this).top : 0
      },
    })
    restoreOffsets = () => {
      if (left !== undefined) Object.defineProperty(HTMLElement.prototype, 'offsetLeft', left)
      if (top !== undefined) Object.defineProperty(HTMLElement.prototype, 'offsetTop', top)
    }
  }

  function placed(options: MenuOptions = {}, anchor: Box = ANCHOR) {
    layout = stubLayout({
      viewport: { width: 360, height: 400 },
      rects: (element) => {
        if (element.classList.contains('kr-menu-anchor')) return anchor
        if (element.classList.contains('kr-menu')) return MENU
        return undefined
      },
    })
    return mountMenu(options)
  }

  const origin = (wrapper: VueWrapper) =>
    (menu(wrapper).element as HTMLElement).style.getPropertyValue('--kr-menu-origin')

  it('scales from the centre of its button, which is above the menu when it opens under it', async () => {
    stubOffsets()
    const { wrapper } = placed()

    await open(wrapper)

    // The button's centre (70, 114) less the menu's corner (56, 132).
    expect(menu(wrapper).classes()).toContain('kr-menu--pop')
    expect(origin(wrapper)).toBe('14px -18px')
  })

  it('aims at the button under the menu when it opens above it', async () => {
    stubOffsets()
    const { wrapper } = placed({}, { left: 56, top: 340, width: 28, height: 28 })

    await open(wrapper)

    // The menu ends 4px over the button: 340 - 4 - 121 = 215; the centre is at 354.
    expect(origin(wrapper)).toBe(`14px ${String(354 - 215)}px`)
  })

  it('aims at the button wherever a host puts the menu: the pill’s ⋯, under it or over it', async () => {
    // App.vue puts the pill's menu 44px in and 8px under the pill (or 8px over it), whatever usePopup
    // wrote. The ⋯ of the 280 pill: 16 + 30 + 6 = 52 from the pill's left edge, 28 wide.
    const button: Box = { left: 52, top: 10, width: 28, height: 28 }
    stubOffsets(() => ({ left: 44, top: 56 }))
    const under = placed({}, button)
    await open(under.wrapper)
    expect(origin(under.wrapper)).toBe('22px -32px')
    under.wrapper.unmount()
    restoreOffsets?.()
    layout?.restore()

    // Growing up: the pill at the bottom of a 48px window, the menu ending 8px over it.
    stubOffsets(() => ({ left: 44, top: -8 - 121 }))
    const over = placed({}, button)
    await open(over.wrapper)
    expect(origin(over.wrapper)).toBe(`22px ${String(24 + 8 + 121)}px`)
  })

  it('aims again when it is placed again, after a resize', async () => {
    stubOffsets()
    const { wrapper } = placed()
    await open(wrapper)
    layout?.restore()
    layout = stubLayout({
      viewport: { width: 360, height: 400 },
      rects: (element) => {
        if (element.classList.contains('kr-menu-anchor'))
          return { left: 100, top: 200, width: 28, height: 28 }
        if (element.classList.contains('kr-menu')) return MENU
        return undefined
      },
    })

    window.dispatchEvent(new Event('resize'))

    // Placed at (100, 232), the button's centre at (114, 214).
    expect(origin(wrapper)).toBe('14px -18px')
  })
})

describe('Menu: where it goes', () => {
  const ANCHOR: Box = { left: 56, top: 100, width: 28, height: 28 }
  const MENU: Box = { left: 0, top: 0, width: 180, height: 121 }

  function placed(options: MenuOptions = {}, anchor: Box = ANCHOR) {
    layout = stubLayout({
      viewport: { width: 360, height: 400 },
      rects: (element) => {
        if (element.classList.contains('kr-menu-anchor')) return anchor
        if (element.classList.contains('kr-menu')) return MENU
        return undefined
      },
    })
    return mountMenu(options)
  }

  it('goes to the top layer when the browser has one', async () => {
    const { wrapper } = placed()

    await open(wrapper)

    expect(popover?.showPopover).toHaveBeenCalledTimes(1)
  })

  it('is placed under its button, lined up with its start, and says so', async () => {
    const { wrapper } = placed()

    await open(wrapper)

    const style = menu(wrapper).element as HTMLElement
    expect(style.style.left).toBe('56px')
    expect(style.style.top).toBe(`${100 + 28 + 4}px`)
    expect(style.dataset.side).toBe('bottom')
    expect(style.dataset.align).toBe('start')
  })

  it('opens above when it does not fit below', async () => {
    const { wrapper } = placed({}, { left: 56, top: 340, width: 28, height: 28 })

    await open(wrapper)

    const element = menu(wrapper).element as HTMLElement
    expect(element.dataset.side).toBe('top')
    expect(element.style.top).toBe(`${340 - 4 - 121}px`)
  })

  it('opens above first with side="top", and lines up with the end with align="end"', async () => {
    const { wrapper } = placed(
      { side: 'top', align: 'end' },
      { left: 200, top: 300, width: 28, height: 28 },
    )

    await open(wrapper)

    const element = menu(wrapper).element as HTMLElement
    expect(element.dataset.side).toBe('top')
    expect(element.dataset.align).toBe('end')
    expect(element.style.left).toBe(`${200 + 28 - 180}px`)
  })

  it('flips to the end of its button at the right edge of the window', async () => {
    const { wrapper } = placed({}, { left: 320, top: 100, width: 28, height: 28 })

    await open(wrapper)

    const element = menu(wrapper).element as HTMLElement
    expect(element.dataset.align).toBe('end')
    expect(element.style.left).toBe(`${320 + 28 - 180}px`)
  })

  it('caps its height and scrolls when the window leaves it less room than it needs', async () => {
    layout = stubLayout({
      viewport: { width: 360, height: 120 },
      rects: (element) => {
        if (element.classList.contains('kr-menu-anchor'))
          return { left: 56, top: 40, width: 28, height: 28 }
        if (element.classList.contains('kr-menu')) return MENU
        return undefined
      },
    })
    const { wrapper } = mountMenu()

    await open(wrapper)

    const element = menu(wrapper).element as HTMLElement
    // 120 - 68 - 4 - 8 below (40 px) against 40 - 4 - 8 above (28 px): below, and capped.
    expect(element.style.maxHeight).toBe('40px')
  })

  it('is placed by its size on the page, not by its box in the first frame of its scale', async () => {
    // The menu comes in at scale(0.9): its box on screen is 162x108.9 in that frame, and the
    // computed width and height are the 180x121 it ends at. Placed by the box, it would end 18px
    // past the end of its button and 12.1px into the button it opens over.
    layout = stubLayout({
      viewport: { width: 360, height: 400 },
      rects: (element) => {
        if (element.classList.contains('kr-menu-anchor'))
          return { left: 200, top: 340, width: 28, height: 28 }
        if (element.classList.contains('kr-menu'))
          return { left: 0, top: 0, width: 162, height: 108.9 }
        return undefined
      },
    })
    const realComputedStyle = window.getComputedStyle.bind(window)
    const computed = vi
      .spyOn(window, 'getComputedStyle')
      .mockImplementation((element: Element, pseudo?: string | null) => {
        const style = realComputedStyle(element, pseudo)
        if (!element.classList.contains('kr-menu')) return style
        return new Proxy(style, {
          get(target, property) {
            if (property === 'width') return '180px'
            if (property === 'height') return '121px'
            const value: unknown = Reflect.get(target, property, target)
            return typeof value === 'function' ? (value as () => unknown).bind(target) : value
          },
        })
      })
    const { wrapper } = mountMenu({ align: 'end' })

    await open(wrapper)
    computed.mockRestore()

    const element = menu(wrapper).element as HTMLElement
    expect(element.dataset.side).toBe('top')
    expect(element.style.left).toBe(`${200 + 28 - 180}px`)
    expect(element.style.top).toBe(`${340 - 4 - 121}px`)
  })

  it('is placed again when the window is resized', async () => {
    const { wrapper } = placed()
    await open(wrapper)
    layout?.restore()
    layout = stubLayout({
      viewport: { width: 360, height: 400 },
      rects: (element) => {
        if (element.classList.contains('kr-menu-anchor'))
          return { left: 100, top: 200, width: 28, height: 28 }
        if (element.classList.contains('kr-menu')) return MENU
        return undefined
      },
    })

    window.dispatchEvent(new Event('resize'))

    const element = menu(wrapper).element as HTMLElement
    expect(element.style.left).toBe('100px')
    expect(element.style.top).toBe(`${200 + 28 + 4}px`)
  })

  it('is placed again when the page scrolls, but not when the menu itself does', async () => {
    const { wrapper } = placed()
    await open(wrapper)
    const element = menu(wrapper).element as HTMLElement
    element.style.left = '999px'

    entries(wrapper)[0]?.element.dispatchEvent(new Event('scroll', { bubbles: true }))
    expect(element.style.left).toBe('999px')

    document.body.dispatchEvent(new Event('scroll'))
    expect(element.style.left).toBe('56px')
  })
})

describe('Menu: going back into its button', () => {
  it('is closed at once: out of the accessibility tree and inert while it fades', async () => {
    const { wrapper } = mountMenu({ animate: true })
    await open(wrapper)
    const element = menu(wrapper).element as HTMLElement
    expect(element.hasAttribute('aria-hidden')).toBe(false)
    expect(element.hasAttribute('inert')).toBe(false)

    await menu(wrapper).trigger('keydown', { key: 'Escape' })

    // Still in the page, on its way back (duration.instant), but no longer a menu to anyone.
    expect(element.isConnected).toBe(true)
    expect(element.getAttribute('aria-hidden')).toBe('true')
    expect(element.hasAttribute('inert')).toBe(true)
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('false')
  })

  it('opens again as a menu, not as the one that was leaving', async () => {
    const { wrapper } = mountMenu({ animate: true })
    await open(wrapper)
    await menu(wrapper).trigger('keydown', { key: 'Escape' })

    await open(wrapper)

    const element = menu(wrapper).element as HTMLElement
    expect(wrapper.findAll('[role="menu"]:not([aria-hidden="true"])')).toHaveLength(1)
    expect(element.hasAttribute('aria-hidden')).toBe(false)
    expect(element.hasAttribute('inert')).toBe(false)
  })
})

describe('Menu: language', () => {
  it('has nothing to translate: the labels come from the caller', async () => {
    const { wrapper } = mountMenu({
      locale: 'pt-BR',
      items: [{ id: 'marker', label: 'Adicionar marcador' }],
    })
    await open(wrapper)

    expect(names(wrapper)).toEqual(['Adicionar marcador'])
  })
})
