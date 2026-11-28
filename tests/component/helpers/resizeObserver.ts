import { vi } from 'vitest'

// jsdom has no `ResizeObserver`. This stub records what is observed and lets a test report a size:
//
//   const resize = installResizeObserver()
//   const { wrapper } = mountWithApp(TranscriptView)
//   resize.resize(wrapper.element, { width: 320, height: 260 })   // calls the component's callback
//   resize.restore()                                              // mountWithApp does this too

export interface Size {
  width: number
  height: number
}

export interface ResizeObserverStub {
  /** Every observer created since the stub was installed, in order. */
  readonly observers: readonly FakeResizeObserver[]
  /** Reports `size` for `target` to every observer that watches it. */
  resize(target: Element, size: Size): void
  /** Puts back what was on `window` before `installResizeObserver`. */
  restore(): void
}

function entryFor(target: Element, { width, height }: Size): ResizeObserverEntry {
  const box = [{ inlineSize: width, blockSize: height }]
  const contentRect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    width,
    height,
    right: width,
    bottom: height,
    toJSON: () => ({ x: 0, y: 0, width, height }),
  }
  return {
    target,
    contentRect,
    borderBoxSize: box,
    contentBoxSize: box,
    devicePixelContentBoxSize: box,
  }
}

export class FakeResizeObserver {
  readonly targets = new Set<Element>()

  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: Element): void {
    this.targets.add(target)
  }

  unobserve(target: Element): void {
    this.targets.delete(target)
  }

  disconnect(): void {
    this.targets.clear()
  }

  /** Delivers one entry, the way the browser does after a layout change. */
  notify(target: Element, size: Size): void {
    if (!this.targets.has(target)) return
    this.callback([entryFor(target, size)], this)
  }
}

export function installResizeObserver(): ResizeObserverStub {
  const observers: FakeResizeObserver[] = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
  // A mock class, so that `new ResizeObserver(callback)` works and a test can still assert on it.
  const Stub = vi.fn(function (callback: ResizeObserverCallback) {
    const observer = new FakeResizeObserver(callback)
    observers.push(observer)
    return observer
  })
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: Stub,
  })

  return {
    observers,
    resize(target, size) {
      for (const observer of observers) observer.notify(target, size)
    },
    restore() {
      if (previous === undefined) Reflect.deleteProperty(globalThis, 'ResizeObserver')
      else Object.defineProperty(globalThis, 'ResizeObserver', previous)
    },
  }
}
