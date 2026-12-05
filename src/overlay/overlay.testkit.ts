import { vi, type Mock } from 'vitest'
import type { OverlaySetup } from '../shared/ipc/overlay'

// Support for the tests of the overlay page (CAP-08). Test support only: the app never imports this file.
//
// jsdom has `PointerEvent` but no pointer capture, no object URLs, and a window of 1024x768 that the
// page reads as the size of the display. A test installs what it needs and puts it back:
//
//   const viewport = setViewport(1920, 1080)
//   const capture = installPointerCapture()
//   ... mount ...
//   capture.restore()
//   viewport.restore()

export interface PointerCaptureStub {
  readonly setPointerCapture: Mock<(pointerId: number) => void>
  readonly releasePointerCapture: Mock<(pointerId: number) => void>
  /** Puts back what was on `HTMLElement.prototype` before `installPointerCapture`. */
  restore(): void
}

const CAPTURE_METHODS = ['setPointerCapture', 'releasePointerCapture'] as const

export function installPointerCapture(): PointerCaptureStub {
  const stub = {
    setPointerCapture: vi.fn<(pointerId: number) => void>(),
    releasePointerCapture: vi.fn<(pointerId: number) => void>(),
  }
  const previous = CAPTURE_METHODS.map(
    (name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const,
  )
  for (const name of CAPTURE_METHODS) {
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

export interface ViewportStub {
  /** Resizes the window of the test and fires `resize`. */
  resize(width: number, height: number): void
  restore(): void
}

/** The size of the window, which is what the page reads as the size of the display. */
export function setViewport(width: number, height: number): ViewportStub {
  const before = {
    width: Object.getOwnPropertyDescriptor(window, 'innerWidth'),
    height: Object.getOwnPropertyDescriptor(window, 'innerHeight'),
  }
  const set = (w: number, h: number): void => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w })
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: h })
  }
  set(width, height)
  return {
    resize(w, h) {
      set(w, h)
      window.dispatchEvent(new Event('resize'))
    },
    restore() {
      if (before.width !== undefined) Object.defineProperty(window, 'innerWidth', before.width)
      if (before.height !== undefined) Object.defineProperty(window, 'innerHeight', before.height)
    },
  }
}

export interface ObjectUrlStub {
  readonly createObjectURL: Mock<(blob: Blob) => string>
  readonly revokeObjectURL: Mock<(url: string) => void>
  restore(): void
}

/** jsdom has no `URL.createObjectURL`: the still frame of a Wayland session is shown through one. */
export function installObjectUrls(): ObjectUrlStub {
  const previous = {
    create: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
    revoke: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
  }
  let counter = 0
  const stub = {
    createObjectURL: vi.fn<(blob: Blob) => string>(() => {
      counter += 1
      return `blob:keyrec-test/${counter}`
    }),
    revokeObjectURL: vi.fn<(url: string) => void>(),
  }
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: stub.createObjectURL,
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: stub.revokeObjectURL,
  })
  return {
    ...stub,
    restore() {
      if (previous.create === undefined) Reflect.deleteProperty(URL, 'createObjectURL')
      else Object.defineProperty(URL, 'createObjectURL', previous.create)
      if (previous.revoke === undefined) Reflect.deleteProperty(URL, 'revokeObjectURL')
      else Object.defineProperty(URL, 'revokeObjectURL', previous.revoke)
    },
  }
}

type SelectSetup = Extract<OverlaySetup, { mode: 'select' }>
type StillSetup = Extract<OverlaySetup, { mode: 'still' }>
type FrameSetup = Extract<OverlaySetup, { mode: 'frame' }>

/** The setup of a live selection on a display at 100%, with the box. */
export function selectSetup(changes: Partial<Omit<SelectSetup, 'mode'>> = {}): SelectSetup {
  return { mode: 'select', locale: 'en', scaleFactor: 1, initialBox: true, ...changes }
}

/** The setup of a selection on a still frame of a 1920x1080 screen. */
export function stillSetup(changes: Partial<Omit<StillSetup, 'mode'>> = {}): StillSetup {
  return {
    mode: 'still',
    locale: 'en',
    still: {
      mimeType: 'image/png',
      width: 1920,
      height: 1080,
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    },
    initialBox: true,
    ...changes,
  }
}

/** The setup of the frame around a recording. */
export function frameSetup(changes: Partial<Omit<FrameSetup, 'mode'>> = {}): FrameSetup {
  return {
    mode: 'frame',
    locale: 'en',
    outline: { x: 100, y: 80, width: 500, height: 300 },
    ...changes,
  }
}
