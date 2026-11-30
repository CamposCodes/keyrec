import { vi, type Mock } from 'vitest'

// Support for the tests of the hardware controls (UI-03b). Test support only: the app never imports
// this file.
//
// jsdom has `PointerEvent` but no pointer capture: `setPointerCapture` is not a function there.
// The PinSwitch and the Knob take the pointer when it goes down on them, so a test installs this
// stub first and can assert which pointer was captured:
//
//   const capture = installPointerCapture()
//   await dial.trigger('pointerdown', { pointerId: 1, clientX: 40, clientY: 40, button: 0 })
//   expect(capture.setPointerCapture).toHaveBeenCalledWith(1)
//   capture.restore()

export interface PointerCaptureStub {
  readonly setPointerCapture: Mock<(pointerId: number) => void>
  readonly releasePointerCapture: Mock<(pointerId: number) => void>
  /** Puts back what was on `HTMLElement.prototype` before `installPointerCapture`. */
  restore(): void
}

const METHODS = ['setPointerCapture', 'releasePointerCapture'] as const

export function installPointerCapture(): PointerCaptureStub {
  const stub = {
    setPointerCapture: vi.fn<(pointerId: number) => void>(),
    releasePointerCapture: vi.fn<(pointerId: number) => void>(),
  }
  const previous = METHODS.map(
    (name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const,
  )
  for (const name of METHODS) {
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      writable: true,
      value: stub[name],
    })
  }
  return {
    ...stub,
    restore() {
      for (const [name, descriptor] of previous) {
        if (descriptor === undefined) Reflect.deleteProperty(HTMLElement.prototype, name)
        else Object.defineProperty(HTMLElement.prototype, name, descriptor)
      }
    },
  }
}

/**
 * An answer of `getComputedStyle` that carries the given custom properties, which is all that the
 * controls read from it. jsdom loads no stylesheet, so without this every token reads empty and the
 * defaults of tokens.ts apply.
 */
export function stubTokens(values: Readonly<Record<string, string>>): void {
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    () => ({ getPropertyValue: (name: string) => values[name] ?? '' }) as CSSStyleDeclaration,
  )
}
