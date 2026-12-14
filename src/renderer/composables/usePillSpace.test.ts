import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { PillGrowthAnswer } from '../../shared/ipc/recording'
import { usePillSpace } from './usePillSpace'

// The room under the pill (Jornadas 10 and 12): the heights of the open ⋯ menu and of the toasts go
// to main, which grows the pill's window. jsdom has no ResizeObserver and lays nothing out, so both
// are stood in for. Main answers with the way the window grows; when something opens, the composable
// first asks with zeros, then sends the height once the answer is in.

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

type Answer = { growth: PillGrowthAnswer }

function fakeBridge(way: { growth: PillGrowthAnswer } = { growth: 'down' }) {
  return {
    setPillSpace: vi.fn<(request: { menu: number; toasts: number }) => Promise<Answer>>(() =>
      Promise.resolve({ growth: way.growth }),
    ),
  }
}

function mountSpace(way?: { growth: PillGrowthAnswer }) {
  const bridge = fakeBridge(way)
  const toasts = shallowRef<HTMLElement | undefined>()
  const menuScope = shallowRef<HTMLElement | undefined>()
  let state: ReturnType<typeof usePillSpace> | undefined
  const wrapper = mount(
    defineComponent({
      setup() {
        state = usePillSpace({ toasts, menuScope }, bridge)
        return () => h('div')
      },
    }),
  )
  if (state === undefined) throw new Error('the composable did not run')
  return { bridge, toasts, menuScope, wrapper, growth: state.growth }
}

const ZERO = { menu: 0, toasts: 0 }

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
  // The way first, with zeros; the height once the answer is in.
  expect(bridge.setPillSpace.mock.calls).toEqual([[ZERO]])
  await flushPromises()
  expect(bridge.setPillSpace.mock.calls).toEqual([[ZERO], [{ menu: 0, toasts: 62 }]])

  height.value = 0
  resize()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 0, toasts: 0 })
  expect(bridge.setPillSpace).toHaveBeenCalledTimes(3)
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
  await flushPromises()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 95, toasts: 0 })

  // Something else of the pill changes: the same menu, nothing new to say.
  scope.append(document.createElement('i'))
  await mutationsRun()
  expect(bridge.setPillSpace).toHaveBeenCalledTimes(2)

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
  await flushPromises()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 96, toasts: 40 })

  menuScope.value = undefined
  await nextTick()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 0, toasts: 40 })
  // The old scope is no longer watched.
  scope.append(element({ value: 50 }, 'kr-menu'))
  await mutationsRun()
  // The question, the menu and the toasts together once it was answered, then the menu gone.
  expect(bridge.setPillSpace).toHaveBeenCalledTimes(3)
})

it('sends 0 when the hosts go, and when the component unmounts', async () => {
  const { bridge, toasts, wrapper } = mountSpace()
  toasts.value = element({ value: 72 })
  await nextTick()
  await flushPromises()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 0, toasts: 72 })

  toasts.value = undefined
  await nextTick()
  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 0, toasts: 0 })

  toasts.value = element({ value: 40 })
  await nextTick()
  await flushPromises()
  wrapper.unmount()
  // Each opening is a question with zeros, then the height.
  expect(bridge.setPillSpace.mock.calls.map(([call]) => call.toasts)).toEqual([0, 72, 0, 0, 40, 0])
  expect(observers[0]?.disconnected).toBe(true)
})

it('keeps going when main cannot be told, and without a ResizeObserver', async () => {
  vi.stubGlobal('ResizeObserver', undefined)
  const { bridge, toasts } = mountSpace()
  bridge.setPillSpace.mockRejectedValue(new Error('gone'))
  toasts.value = element({ value: 20 })
  await nextTick()
  await flushPromises()
  // The question failed, and the height is sent all the same (the way stays what it was).
  expect(bridge.setPillSpace.mock.calls).toEqual([[ZERO], [{ menu: 0, toasts: 20 }]])
})

it('works outside a component, without the unmount hook', async () => {
  const bridge = fakeBridge()
  const toasts = shallowRef<HTMLElement | undefined>(element({ value: 30 }))
  usePillSpace({ toasts, menuScope: shallowRef() }, bridge)
  await nextTick()
  await flushPromises()
  expect(bridge.setPillSpace).toHaveBeenCalledWith({ menu: 0, toasts: 30 })
})

it('knows the way the window grows before it sends the height, and keeps what main last said', async () => {
  const way = { growth: 'up' as PillGrowthAnswer }
  const { bridge, toasts, growth } = mountSpace(way)
  expect(growth.value).toBe('down')
  const height = { value: 0 }
  toasts.value = element(height)
  await nextTick()

  height.value = 40
  resize()
  // Only the question is out: nothing has grown yet.
  expect(bridge.setPillSpace.mock.calls).toEqual([[ZERO]])
  await flushPromises()
  // The way was known before the height went: App.vue draws the toasts above the pill.
  expect(growth.value).toBe('up')
  expect(bridge.setPillSpace.mock.calls).toEqual([[ZERO], [{ menu: 0, toasts: 40 }]])

  // The pill was dragged to the upper half: the next opening asks again and learns it.
  height.value = 0
  resize()
  await flushPromises()
  way.growth = 'down'
  height.value = 30
  resize()
  await flushPromises()
  expect(growth.value).toBe('down')
})

it('sends nothing more when what opened closes before the answer is in', async () => {
  const { bridge, toasts } = mountSpace()
  const height = { value: 0 }
  toasts.value = element(height)
  await nextTick()

  height.value = 40
  resize()
  height.value = 0
  resize()
  await flushPromises()

  // Main never heard of the 40, so there is no 0 to send either.
  expect(bridge.setPillSpace.mock.calls).toEqual([[ZERO]])
})

it('sends the latest height once the answer is in, not the first', async () => {
  const { bridge, toasts } = mountSpace()
  const height = { value: 0 }
  toasts.value = element(height)
  await nextTick()

  height.value = 40
  resize()
  height.value = 88
  resize()
  await flushPromises()

  expect(bridge.setPillSpace.mock.calls).toEqual([[ZERO], [{ menu: 0, toasts: 88 }]])
})

it('measures the menu without its opening scale: the layout height, not the scaled box (2026-12-14)', async () => {
  const { bridge, menuScope } = mountSpace()
  const scope = document.createElement('div')
  // The first frame of the menu: scaled to 0.9, its box on screen is 108 of its 120px.
  const menu = element({ value: 108 }, 'kr-menu')
  Object.defineProperty(menu, 'offsetHeight', { configurable: true, value: 120 })
  scope.append(menu)
  menuScope.value = scope
  await flushPromises()

  expect(bridge.setPillSpace).toHaveBeenLastCalledWith({ menu: 120, toasts: 0 })
})
