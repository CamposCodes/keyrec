import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import { mount } from '@vue/test-utils'
import { usePillSpace } from './usePillSpace'

// The room under the pill (Jornadas 10 and 12): the heights of the open ⋯ menu and of the toasts go
// to main, which grows the pill's window. jsdom has no ResizeObserver and lays nothing out, so both
// are stood in for.

let observers: { callback: () => void; targets: Set<Element>; disconnected: boolean }[] = []

class FakeResizeObserver {
  private readonly entry: (typeof observers)[number]
  constructor(callback: () => void) {
    this.entry = { callback, targets: new Set(), disconnected: false }
    observers.push(this.entry)
  }
  observe(target: Element): void {
    this.entry.targets.add(target)
  }
  unobserve(target: Element): void {
    this.entry.targets.delete(target)
  }
  disconnect(): void {
    this.entry.disconnected = true
    this.entry.targets.clear()
  }
}

beforeEach(() => {
  observers = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function sized<T extends HTMLElement>(el: T, height: { value: number }): T {
  el.getBoundingClientRect = () => ({ height: height.value }) as DOMRect
  return el
}

function element(height: { value: number }, className = ''): HTMLElement {
  const el = document.createElement('div')
  el.className = className
  return sized(el, height)
}

function mountSpace() {
  const bridge = {
    setPillSpace: vi.fn<(request: { menu: number; toasts: number }) => Promise<void>>(() =>
      Promise.resolve(),
    ),
  }
  const toasts = shallowRef<HTMLElement | undefined>()
  const menuScope = shallowRef<HTMLElement | undefined>()
  const wrapper = mount(
    defineComponent({
      setup() {
        usePillSpace({ toasts, menuScope }, bridge)
        return () => h('div')
      },
    }),
  )
  return { bridge, toasts, menuScope, wrapper }
}

const resize = () => {
  for (const observer of observers) if (!observer.disconnected) observer.callback()
}

/** Lets the MutationObserver of the menu scope run. */
const mutationsRun = () => new Promise((resolve) => setTimeout(resolve, 0))

it('says nothing while there is no host, or an empty one', async () => {
  const { bridge, toasts, menuScope } = mountSpace()
  toasts.value = element({ value: 0 })
  menuScope.value = element({ value: 48 })
  await nextTick()
  await mutationsRun()
  expect(bridge.setPillSpace).not.toHaveBeenCalled()
})

it('sends the height of the toasts as it changes, rounded up, and only when it changes', async () => {
  const { bridge, toasts } = mountSpace()
  const height = { value: 0 }
  toasts.value = element(height)
  await nextTick()
  expect(observers[0]?.targets.has(toasts.value)).toBe(true)

  height.value = 61.5
  resize()
  resize()
  expect(bridge.setPillSpace.mock.calls).toEqual([[{ menu: 0, toasts: 62 }]])

  height.value = 0
  resize()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 0, toasts: 0 })
  expect(bridge.setPillSpace).toHaveBeenCalledTimes(2)
})

it('finds the ⋯ menu when the pill opens it, sends its height, and 0 when it closes', async () => {
  const { bridge, menuScope } = mountSpace()
  const scope = document.createElement('div')
  menuScope.value = scope
  await nextTick()

  const height = { value: 0 }
  const menu = element(height, 'kr-menu')
  scope.append(document.createElement('span'), menu)
  await mutationsRun()
  // Not shown yet (a popover before showPopover): nothing to make room for.
  expect(bridge.setPillSpace).not.toHaveBeenCalled()
  expect(observers[0]?.targets.has(menu)).toBe(true)

  height.value = 94.5
  resize()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 95, toasts: 0 })

  // Something else of the pill changes: the same menu, nothing new to say.
  scope.append(document.createElement('i'))
  await mutationsRun()
  expect(bridge.setPillSpace).toHaveBeenCalledTimes(1)

  menu.remove()
  await mutationsRun()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 0, toasts: 0 })
  expect(observers[0]?.targets.has(menu)).toBe(false)
})

it('measures a menu that is already open, and forgets it with its scope', async () => {
  const { bridge, menuScope, toasts } = mountSpace()
  const scope = document.createElement('div')
  scope.append(element({ value: 96 }, 'kr-menu'))
  toasts.value = element({ value: 40 })
  menuScope.value = scope
  await nextTick()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 96, toasts: 40 })

  menuScope.value = undefined
  await nextTick()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 0, toasts: 40 })
  // The old scope is no longer watched.
  scope.append(element({ value: 50 }, 'kr-menu'))
  await mutationsRun()
  expect(bridge.setPillSpace).toHaveBeenCalledTimes(3)
})

it('sends 0 when the hosts go, and when the component unmounts', async () => {
  const { bridge, toasts, wrapper } = mountSpace()
  toasts.value = element({ value: 72 })
  await nextTick()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 0, toasts: 72 })

  toasts.value = undefined
  await nextTick()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 0, toasts: 0 })

  toasts.value = element({ value: 40 })
  await nextTick()
  wrapper.unmount()
  expect(bridge.setPillSpace.mock.calls.map(([call]) => call.toasts)).toEqual([72, 0, 40, 0])
  expect(observers[0]?.disconnected).toBe(true)
})

it('keeps going when main cannot be told, and without a ResizeObserver', async () => {
  vi.stubGlobal('ResizeObserver', undefined)
  const { bridge, toasts } = mountSpace()
  bridge.setPillSpace.mockRejectedValue(new Error('gone'))
  toasts.value = element({ value: 20 })
  await nextTick()
  await Promise.resolve()
  expect(bridge.setPillSpace).toHaveBeenCalledOnce()
})

it('works outside a component, without the unmount hook', async () => {
  const bridge = { setPillSpace: vi.fn(() => Promise.resolve()) }
  const toasts = shallowRef<HTMLElement | undefined>(element({ value: 30 }))
  usePillSpace({ toasts, menuScope: shallowRef() }, bridge)
  await nextTick()
  expect(bridge.setPillSpace).toHaveBeenCalledWith({ menu: 0, toasts: 30 })
})
