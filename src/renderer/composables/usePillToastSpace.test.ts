import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import { mount } from '@vue/test-utils'
import { usePillToastSpace } from './usePillToastSpace'

// The toasts under the pill (Jornada 12): the height of their host goes to main, which grows the
// pill's window. jsdom has no ResizeObserver and lays nothing out, so both are stood in for.

let observers: { callback: () => void; target: Element | undefined; disconnected: boolean }[] = []

class FakeResizeObserver {
  private readonly entry: (typeof observers)[number]
  constructor(callback: () => void) {
    this.entry = { callback, target: undefined, disconnected: false }
    observers.push(this.entry)
  }
  observe(target: Element): void {
    this.entry.target = target
  }
  disconnect(): void {
    this.entry.disconnected = true
  }
}

beforeEach(() => {
  observers = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function element(height: { value: number }): HTMLElement {
  const el = document.createElement('div')
  el.getBoundingClientRect = () => ({ height: height.value }) as DOMRect
  return el
}

function mountSpace() {
  const bridge = {
    setToastSpace: vi.fn<(request: { height: number }) => Promise<void>>(() => Promise.resolve()),
  }
  const host = shallowRef<HTMLElement | undefined>()
  const wrapper = mount(
    defineComponent({
      setup() {
        usePillToastSpace(host, bridge)
        return () => h('div')
      },
    }),
  )
  return { bridge, host, wrapper }
}

const resize = () => {
  for (const observer of observers) if (!observer.disconnected) observer.callback()
}

it('says nothing while there is no host, or an empty one', async () => {
  const { bridge, host } = mountSpace()
  host.value = element({ value: 0 })
  await nextTick()
  expect(bridge.setToastSpace).not.toHaveBeenCalled()
})

it('sends the height of the toasts as it changes, rounded up, and only when it changes', async () => {
  const { bridge, host } = mountSpace()
  const height = ref(0)
  host.value = element(height)
  await nextTick()
  expect(observers[0]?.target).toBe(host.value)

  height.value = 61.5
  resize()
  resize()
  expect(bridge.setToastSpace.mock.calls).toEqual([[{ height: 62 }]])

  height.value = 0
  resize()
  expect(bridge.setToastSpace).toHaveBeenLastCalledWith({ height: 0 })
  expect(bridge.setToastSpace).toHaveBeenCalledTimes(2)
})

it('sends 0 when the host goes, and when the component unmounts', async () => {
  const { bridge, host, wrapper } = mountSpace()
  host.value = element({ value: 72 })
  await nextTick()
  expect(bridge.setToastSpace).toHaveBeenLastCalledWith({ height: 72 })

  host.value = undefined
  await nextTick()
  expect(bridge.setToastSpace).toHaveBeenLastCalledWith({ height: 0 })
  expect(observers[0]?.disconnected).toBe(true)

  host.value = element({ value: 40 })
  await nextTick()
  wrapper.unmount()
  expect(bridge.setToastSpace.mock.calls.map(([call]) => call.height)).toEqual([72, 0, 40, 0])
  expect(observers[1]?.disconnected).toBe(true)
})

it('keeps going when main cannot be told', async () => {
  const { bridge, host } = mountSpace()
  bridge.setToastSpace.mockRejectedValue(new Error('gone'))
  host.value = element({ value: 20 })
  await nextTick()
  await Promise.resolve()
  expect(bridge.setToastSpace).toHaveBeenCalledOnce()
})
