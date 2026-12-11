import { vi } from 'vitest'
import type { Box, Size } from './placement.ts'

// Support for the tests of the composite components (UI-12). Test support only: the app never
// imports this file.
//
// jsdom lays nothing out: every `getBoundingClientRect()` is all zeros and the window has no size.
// A pop-up is placed from rectangles, so a test that wants to see where it went tells jsdom what
// the rectangles are:
//
//   const layout = stubLayout({
//     viewport: { width: 360, height: 428 },
//     rects: (element) => (element.classList.contains('kr-menu-anchor') ? ANCHOR : MENU),
//   })
//   ...
//   layout.restore()

export interface LayoutStub {
  /** Puts back what was on `Element.prototype` and on the root element. */
  restore(): void
}

export interface StubLayoutOptions {
  /** The size of the window. Default 360x428, the Sources pop-up. */
  readonly viewport?: Size
  /** The box of an element. Elements it answers `undefined` for are 0x0 at the origin. */
  readonly rects?: (element: Element) => Box | undefined
}

const ZERO: Box = { left: 0, top: 0, width: 0, height: 0 }

function toRect(box: Box): DOMRect {
  return {
    x: box.left,
    y: box.top,
    left: box.left,
    top: box.top,
    width: box.width,
    height: box.height,
    right: box.left + box.width,
    bottom: box.top + box.height,
    toJSON: () => box,
  }
}

export function stubLayout(options: StubLayoutOptions = {}): LayoutStub {
  const viewport = options.viewport ?? { width: 360, height: 428 }
  const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ): DOMRect {
    return toRect(options.rects?.(this) ?? ZERO)
  })
  const root = document.documentElement
  const previous = {
    width: Object.getOwnPropertyDescriptor(root, 'clientWidth'),
    height: Object.getOwnPropertyDescriptor(root, 'clientHeight'),
  }
  Object.defineProperty(root, 'clientWidth', { configurable: true, value: viewport.width })
  Object.defineProperty(root, 'clientHeight', { configurable: true, value: viewport.height })
  return {
    restore() {
      spy.mockRestore()
      if (previous.width === undefined) Reflect.deleteProperty(root, 'clientWidth')
      else Object.defineProperty(root, 'clientWidth', previous.width)
      if (previous.height === undefined) Reflect.deleteProperty(root, 'clientHeight')
      else Object.defineProperty(root, 'clientHeight', previous.height)
    },
  }
}

/** A key event that bubbles and can be cancelled, which is what a real key press is. */
export function keyEvent(
  type: 'keydown' | 'keyup',
  key: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  return new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...init })
}

/** A press of the pointer on `target`, as `usePopup` listens for it on the document. */
export function pointerDown(target: Element): void {
  target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
}

export interface PopoverStub {
  readonly showPopover: ReturnType<typeof vi.fn<() => void>>
  /** Puts back what was on `HTMLElement.prototype`. */
  restore(): void
}

/** jsdom has no Popover API. This gives elements `showPopover`, so that a test can see it called. */
export function stubPopover(): PopoverStub {
  const showPopover = vi.fn(function (this: HTMLElement) {
    this.style.display = 'block'
  })
  const previous = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover')
  Object.defineProperty(HTMLElement.prototype, 'showPopover', {
    configurable: true,
    writable: true,
    value: showPopover,
  })
  return {
    showPopover,
    restore() {
      if (previous === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
      else Object.defineProperty(HTMLElement.prototype, 'showPopover', previous)
    },
  }
}
