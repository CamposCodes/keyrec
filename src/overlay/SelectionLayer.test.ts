import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../tests/component/helpers/mountWithApp'
import { MIN_REGION_PX } from '../shared/capture/region'
import {
  installObjectUrls,
  installPointerCapture,
  selectSetup,
  setViewport,
  stillSetup,
  type ObjectUrlStub,
  type PointerCaptureStub,
  type ViewportStub,
} from './overlay.testkit'
import SelectionLayer from './SelectionLayer.vue'

// The selection page (CAP-08): what a person sees and can do on one display. The geometry itself is
// tested in selection.test.ts and src/shared/capture/region.test.ts; here it is the component that is
// driven, with the pointer and the keyboard, and what it tells main (`overlay.begin`, `confirm`,
// `cancel`) is read from the fake bridge. jsdom applies no stylesheet, so what is asserted of the look
// is the markup and the inline positions that the component binds.

let viewport: ViewportStub
let capture: PointerCaptureStub

beforeEach(() => {
  viewport = setViewport(1920, 1080)
  capture = installPointerCapture()
})

afterEach(() => {
  capture.restore()
  viewport.restore()
})

type Setup = ReturnType<typeof selectSetup> | ReturnType<typeof stillSetup>

/** Mounts the page and lets it settle: the box that it starts with is made in `onMounted`. */
async function open(setup: Setup = selectSetup(), locale: 'en' | 'pt-BR' = 'en') {
  const app = mountWithApp(SelectionLayer, { props: { setup }, attachTo: document.body, locale })
  await nextTick()
  return { ...app, overlay: app.keyrec.keyrec.overlay }
}

async function pointer(
  wrapper: VueWrapper,
  type: string,
  x: number,
  y: number,
  init: PointerEventInit = {},
): Promise<void> {
  ;(wrapper.element as HTMLElement).dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      button: 0,
      clientX: x,
      clientY: y,
      ...init,
    }),
  )
  await nextTick()
}

async function drag(
  wrapper: VueWrapper,
  from: [number, number],
  to: [number, number],
): Promise<void> {
  await pointer(wrapper, 'pointerdown', ...from)
  await pointer(wrapper, 'pointermove', ...to)
  await pointer(wrapper, 'pointerup', ...to)
}

async function press(key: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  window.dispatchEvent(event)
  await nextTick()
  return event
}

/** The box as the page placed it: its position and size in DIP, from the style that the component binds. */
function boxOf(
  wrapper: VueWrapper,
): { x: number; y: number; width: number; height: number } | null {
  const element = wrapper.find<HTMLElement>('.kr-region__box')
  if (!element.exists()) return null
  const { style } = element.element
  return {
    x: parseFloat(style.left),
    y: parseFloat(style.top),
    width: parseFloat(style.width),
    height: parseFloat(style.height),
  }
}

const chip = (wrapper: VueWrapper): string => wrapper.find('.kr-region__chip').text()
const status = (wrapper: VueWrapper): string => wrapper.find('[role="status"]').text()

describe('opening', () => {
  it('starts with a box of 640x360 in the middle, on the display that the setup says', async () => {
    const { wrapper } = await open()
    expect(boxOf(wrapper)).toEqual({ x: 640, y: 360, width: 640, height: 360 })
    expect(chip(wrapper)).toBe('640 × 360')
  })

  it('starts with no box on a display that is not the one with the pointer', async () => {
    const { wrapper } = await open(selectSetup({ initialBox: false }))
    expect(boxOf(wrapper)).toBeNull()
    expect(wrapper.find('.kr-region__chip').exists()).toBe(false)
  })

  it('has a box of a size that fits on a small display', async () => {
    viewport.resize(800, 600)
    const { wrapper } = await open()
    expect(boxOf(wrapper)).toEqual({ x: 80, y: 120, width: 640, height: 360 })
  })

  it('asks nothing of main by itself, and listens for its commands', async () => {
    const { overlay, keyrec } = await open()
    expect(overlay.begin).not.toHaveBeenCalled()
    expect(overlay.confirm).not.toHaveBeenCalled()
    expect(overlay.cancel).not.toHaveBeenCalled()
    expect(keyrec.listenerCount('overlay.onCommand')).toBe(1)
  })

  it('takes the keyboard focus, and says what to do to a screen reader', async () => {
    const { wrapper } = await open()
    expect(document.activeElement).toBe(wrapper.element)
    expect(status(wrapper)).toMatch(/Region selection\. Drag to select an area/u)
    expect(status(wrapper)).toMatch(/Press Enter to confirm, or Escape to cancel/u)
  })

  it('is a landmark with a name, and keeps the visible hint out of the reading order', async () => {
    const { wrapper } = await open()
    expect((wrapper.element as HTMLElement).tagName).toBe('MAIN')
    expect(wrapper.attributes('aria-label')).toBe('Region selection')
    const hint = wrapper.find('.kr-region__hint')
    expect(hint.attributes('aria-hidden')).toBe('true')
    // The spaces between the parts are the gap of the flex row, and not text.
    expect(hint.findAll('span, kbd').map((part) => part.text())).toEqual([
      'Drag to select',
      '·',
      'Enter',
      'confirm',
      '·',
      'Esc',
      'cancel',
    ])
    expect(wrapper.find('[role="status"]').attributes('aria-live')).toBe('polite')
    expect(wrapper.find('.kr-region__box').attributes('aria-hidden')).toBe('true')
  })

  it('speaks Portuguese when the app does', async () => {
    const { wrapper } = await open(selectSetup({ locale: 'pt-BR' }), 'pt-BR')
    expect(wrapper.attributes('aria-label')).toBe('Seleção de região')
    expect(
      wrapper
        .find('.kr-region__hint')
        .findAll('span, kbd')
        .map((part) => part.text()),
    ).toEqual(['Arraste para selecionar', '·', 'Enter', 'confirmar', '·', 'Esc', 'cancelar'])
    expect(status(wrapper)).toMatch(/^Seleção de região\./u)
  })
})

describe('the size chip', () => {
  it('shows the physical pixels of what will be recorded, on even numbers: 1.25 times the DIP', async () => {
    viewport.resize(2048, 1152)
    const { wrapper } = await open(selectSetup({ scaleFactor: 1.25 }))
    // 640x360 DIP at 125% is 800x450 pixels, and the box is at 704,396 DIP (880,495 -> 880,496 px).
    expect(boxOf(wrapper)).toEqual({ x: 704, y: 396, width: 640, height: 360 })
    expect(chip(wrapper)).toBe('800 × 450')
  })

  it('follows the box as it is dragged out', async () => {
    const { wrapper } = await open(selectSetup({ initialBox: false }))
    await pointer(wrapper, 'pointerdown', 100, 100)
    expect(chip(wrapper)).toBe('2 × 2')
    await pointer(wrapper, 'pointermove', 500, 400)
    expect(chip(wrapper)).toBe('400 × 300')
  })

  it('goes above the box, and inside it when the box is at the top of the display', async () => {
    const { wrapper } = await open(selectSetup({ initialBox: false }))
    await drag(wrapper, [300, 300], [600, 500])
    expect(wrapper.find('.kr-region__chip').classes()).not.toContain('kr-region__chip--inside')
    await drag(wrapper, [300, 5], [600, 200])
    expect(wrapper.find('.kr-region__chip').classes()).toContain('kr-region__chip--inside')
  })

  it('ends at the right edge of the box when the box is at the right of the display', async () => {
    const { wrapper } = await open(selectSetup({ initialBox: false }))
    await drag(wrapper, [1850, 300], [1900, 500])
    expect(wrapper.find('.kr-region__chip').classes()).toContain('kr-region__chip--end')
  })

  it('is marked when the box is too small to record, and not when it is big enough', async () => {
    const { wrapper } = await open(selectSetup({ initialBox: false }))
    await drag(wrapper, [100, 100], [110, 110])
    expect(wrapper.find('.kr-region__chip').classes()).toContain('kr-region__chip--invalid')
    // Away from the first box: a pointer that goes down on it would take one of its handles.
    await drag(wrapper, [300, 300], [300 + MIN_REGION_PX, 300 + MIN_REGION_PX])
    expect(wrapper.find('.kr-region__chip').classes()).not.toContain('kr-region__chip--invalid')
  })

  it('draws the eight handles on the box', async () => {
    const { wrapper } = await open()
    expect(
      wrapper.findAll('.kr-region__handle').map((handle) => handle.classes().join(' ')),
    ).toEqual(
      ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(
        (name) => `kr-region__handle kr-region__handle--${name}`,
      ),
    )
  })
})

describe('the pointer', () => {
  it('drags out a new box, and tells main that this display has the selection', async () => {
    const { wrapper, overlay } = await open(selectSetup({ initialBox: false }))
    await pointer(wrapper, 'pointerdown', 100, 100)
    expect(overlay.begin).toHaveBeenCalledTimes(1)
    expect(capture.setPointerCapture).toHaveBeenCalledWith(1)
    await pointer(wrapper, 'pointermove', 500, 400)
    await pointer(wrapper, 'pointerup', 500, 400)
    expect(boxOf(wrapper)).toEqual({ x: 100, y: 100, width: 400, height: 300 })
    expect(capture.releasePointerCapture).toHaveBeenCalledWith(1)
    // Nothing is confirmed by a drag.
    expect(overlay.confirm).not.toHaveBeenCalled()
  })

  it('makes a box of 320x180 with its corner at a click that did not drag', async () => {
    const { wrapper } = await open(selectSetup({ initialBox: false }))
    await pointer(wrapper, 'pointerdown', 300, 200)
    await pointer(wrapper, 'pointerup', 300, 200)
    expect(boxOf(wrapper)).toEqual({ x: 300, y: 200, width: 320, height: 180 })
  })

  it('moves the box when it is dragged from inside, and keeps its size', async () => {
    const { wrapper, overlay } = await open()
    await drag(wrapper, [960, 540], [1010, 560])
    expect(boxOf(wrapper)).toEqual({ x: 690, y: 380, width: 640, height: 360 })
    expect(overlay.begin).toHaveBeenCalledTimes(1)
  })

  it('resizes the box from a handle: the south-east corner takes the pointer', async () => {
    const { wrapper } = await open()
    await drag(wrapper, [1280, 720], [1380, 820])
    expect(boxOf(wrapper)).toEqual({ x: 640, y: 360, width: 740, height: 460 })
    expect(chip(wrapper)).toBe('740 × 460')
  })

  it('starts a new box when the pointer goes down outside the existing one', async () => {
    const { wrapper } = await open()
    await drag(wrapper, [100, 100], [300, 250])
    expect(boxOf(wrapper)).toEqual({ x: 100, y: 100, width: 200, height: 150 })
  })

  it('stays inside the display when the pointer goes past its edge', async () => {
    const { wrapper } = await open(selectSetup({ initialBox: false }))
    await drag(wrapper, [1800, 1000], [5000, 5000])
    expect(boxOf(wrapper)).toEqual({ x: 1800, y: 1000, width: 120, height: 80 })
  })

  it('ignores a button that is not the main one', async () => {
    const { wrapper, overlay } = await open(selectSetup({ initialBox: false }))
    await pointer(wrapper, 'pointerdown', 100, 100, { button: 1 })
    expect(overlay.begin).not.toHaveBeenCalled()
    expect(boxOf(wrapper)).toBeNull()
  })

  it('drops a box that was being made when the system cancels the pointer', async () => {
    const { wrapper } = await open(selectSetup({ initialBox: false }))
    await pointer(wrapper, 'pointerdown', 100, 100)
    await pointer(wrapper, 'pointermove', 400, 300)
    await pointer(wrapper, 'pointercancel', 400, 300)
    expect(boxOf(wrapper)).toBeNull()
  })

  it('keeps the box that it had when a move is cancelled', async () => {
    const { wrapper } = await open()
    await pointer(wrapper, 'pointerdown', 960, 540)
    await pointer(wrapper, 'pointermove', 1100, 600)
    await pointer(wrapper, 'pointercancel', 1100, 600)
    expect(boxOf(wrapper)?.width).toBe(640)
  })

  it('draws the crosshair where the pointer is, while it is over the page', async () => {
    const { wrapper } = await open()
    expect(wrapper.find('.kr-region__line').exists()).toBe(false)
    await pointer(wrapper, 'pointermove', 700, 300)
    expect(wrapper.find<HTMLElement>('.kr-region__line--h').element.style.top).toBe('300px')
    expect(wrapper.find<HTMLElement>('.kr-region__line--v').element.style.left).toBe('700px')
    await pointer(wrapper, 'pointerleave', 700, 300)
    expect(wrapper.find('.kr-region__line').exists()).toBe(false)
  })

  it('picks the cursor from what is under the pointer', async () => {
    const { wrapper } = await open()
    await pointer(wrapper, 'pointermove', 100, 100)
    expect(wrapper.classes()).toContain('kr-region--crosshair')
    await pointer(wrapper, 'pointermove', 960, 540)
    expect(wrapper.classes()).toContain('kr-region--move')
    await pointer(wrapper, 'pointermove', 1280, 720)
    expect(wrapper.classes()).toContain('kr-region--nwse')
    await pointer(wrapper, 'pointermove', 960, 360)
    expect(wrapper.classes()).toContain('kr-region--ns')
    await pointer(wrapper, 'pointermove', 1280, 540)
    expect(wrapper.classes()).toContain('kr-region--ew')
    await pointer(wrapper, 'pointermove', 1280, 360)
    expect(wrapper.classes()).toContain('kr-region--nesw')
  })
})

describe('confirming and cancelling', () => {
  it('confirms the box with Enter: its rectangle in DIP, and the size of the window', async () => {
    const { overlay } = await open()
    const event = await press('Enter')
    expect(event.defaultPrevented).toBe(true)
    expect(overlay.confirm).toHaveBeenCalledTimes(1)
    expect(overlay.confirm).toHaveBeenCalledWith({
      rect: { x: 640, y: 360, width: 640, height: 360 },
      viewport: { width: 1920, height: 1080 },
    })
  })

  it('sends plain objects, which can cross the bridge', async () => {
    const { overlay } = await open()
    await press('Enter')
    const payload = overlay.confirm.mock.calls[0]?.[0]
    expect(Object.getPrototypeOf(payload?.rect)).toBe(Object.prototype)
    expect(Object.getPrototypeOf(payload?.viewport)).toBe(Object.prototype)
  })

  it('confirms with a double click', async () => {
    const { wrapper, overlay } = await open()
    ;(wrapper.element as HTMLElement).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await nextTick()
    expect(overlay.confirm).toHaveBeenCalledTimes(1)
  })

  it('does not confirm twice for a key that is held down', async () => {
    const { overlay } = await open()
    await press('Enter', { repeat: true })
    expect(overlay.confirm).not.toHaveBeenCalled()
  })

  it('confirms the box that was dragged out, not the one it started with', async () => {
    const { wrapper, overlay } = await open(selectSetup({ initialBox: false }))
    await drag(wrapper, [100, 100], [500, 400])
    await press('Enter')
    expect(overlay.confirm).toHaveBeenCalledWith({
      rect: { x: 100, y: 100, width: 400, height: 300 },
      viewport: { width: 1920, height: 1080 },
    })
  })

  it('does nothing with Enter when there is no box, and says what to do', async () => {
    const { wrapper, overlay } = await open(selectSetup({ initialBox: false }))
    await press('Enter')
    expect(overlay.confirm).not.toHaveBeenCalled()
    expect(status(wrapper)).toMatch(/Drag to select an area/u)
  })

  it('does nothing with Enter when the box is too small to record, and says so', async () => {
    const { wrapper, overlay } = await open(selectSetup({ initialBox: false }))
    await drag(wrapper, [100, 100], [112, 112])
    await press('Enter')
    expect(overlay.confirm).not.toHaveBeenCalled()
    expect(status(wrapper)).toBe(
      `Too small. The area must be at least ${MIN_REGION_PX} by ${MIN_REGION_PX} pixels.`,
    )
  })

  it('cancels with Escape', async () => {
    const { overlay } = await open()
    const event = await press('Escape')
    expect(event.defaultPrevented).toBe(true)
    expect(overlay.cancel).toHaveBeenCalledWith({ reason: 'escape' })
  })

  it('cancels with a right click, and keeps the system menu from opening', async () => {
    const { wrapper, overlay } = await open()
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    ;(wrapper.element as HTMLElement).dispatchEvent(event)
    await nextTick()
    expect(event.defaultPrevented).toBe(true)
    expect(overlay.cancel).toHaveBeenCalledWith({ reason: 'pointer' })
  })

  it('leaves the other keys alone', async () => {
    const { overlay } = await open()
    const event = await press('a')
    expect(event.defaultPrevented).toBe(false)
    expect(overlay.confirm).not.toHaveBeenCalled()
    expect(overlay.cancel).not.toHaveBeenCalled()
  })
})

describe('the arrow keys', () => {
  it('move the box by a DIP, or ten with Shift, and say how big it is', async () => {
    const { wrapper } = await open()
    await press('ArrowRight')
    expect(boxOf(wrapper)).toMatchObject({ x: 641, y: 360 })
    await press('ArrowDown', { shiftKey: true })
    expect(boxOf(wrapper)).toMatchObject({ x: 641, y: 370 })
    expect(status(wrapper)).toBe('640 by 360 pixels')
  })

  it('resize the box on its right and bottom edges with Alt', async () => {
    const { wrapper } = await open()
    await press('ArrowRight', { altKey: true })
    expect(boxOf(wrapper)).toEqual({ x: 640, y: 360, width: 641, height: 360 })
    // 641 DIP is 1281 px at the right edge (640 + 641 = 1281, which goes up to 1282): 642 wide.
    expect(chip(wrapper)).toBe('642 × 360')
    await press('ArrowDown', { altKey: true, shiftKey: true })
    expect(boxOf(wrapper)).toEqual({ x: 640, y: 360, width: 641, height: 370 })
  })

  it('do nothing when there is no box', async () => {
    const { wrapper } = await open(selectSetup({ initialBox: false }))
    const event = await press('ArrowLeft')
    expect(event.defaultPrevented).toBe(false)
    expect(boxOf(wrapper)).toBeNull()
  })
})

describe('what main tells the page', () => {
  it('drops the box when another display began a selection', async () => {
    const { wrapper, keyrec } = await open()
    expect(boxOf(wrapper)).not.toBeNull()
    keyrec.emit('overlay.onCommand', { type: 'clear' })
    await nextTick()
    expect(boxOf(wrapper)).toBeNull()
  })

  it('drops a drag that was under way too', async () => {
    const { wrapper, keyrec } = await open(selectSetup({ initialBox: false }))
    await pointer(wrapper, 'pointerdown', 100, 100)
    keyrec.emit('overlay.onCommand', { type: 'clear' })
    await nextTick()
    await pointer(wrapper, 'pointermove', 400, 300)
    expect(boxOf(wrapper)).toBeNull()
  })

  it('keeps the box inside the display when the window is made smaller', async () => {
    const { wrapper } = await open()
    viewport.resize(900, 500)
    await nextTick()
    expect(boxOf(wrapper)).toEqual({ x: 260, y: 140, width: 640, height: 360 })
    expect(chip(wrapper)).toBe('640 × 360')
  })
})

describe('going away', () => {
  it('stops listening to the keyboard and to main', async () => {
    const { wrapper, overlay, keyrec } = await open()
    wrapper.unmount()
    expect(keyrec.listenerCount('overlay.onCommand')).toBe(0)
    await press('Enter')
    await press('Escape')
    expect(overlay.confirm).not.toHaveBeenCalled()
    expect(overlay.cancel).not.toHaveBeenCalled()
  })
})

describe('a still frame (a Wayland session)', () => {
  let urls: ObjectUrlStub

  beforeEach(() => {
    urls = installObjectUrls()
  })

  afterEach(() => {
    urls.restore()
  })

  it('shows the picture through an object URL, in the biggest copy that fits the window', async () => {
    viewport.resize(1280, 800)
    const { wrapper } = await open(stillSetup())
    expect(urls.createObjectURL).toHaveBeenCalledTimes(1)
    const blob = urls.createObjectURL.mock.calls[0]?.[0]
    expect(blob?.type).toBe('image/png')
    expect(blob?.size).toBe(4)
    const image = wrapper.find<HTMLImageElement>('img.kr-region__still')
    expect(image.attributes('src')).toBe('blob:keyrec-test/1')
    expect(image.attributes('alt')).toBe('')
    expect(image.element.style.left).toBe('0px')
    expect(image.element.style.top).toBe('40px')
    expect(image.element.style.width).toBe('1280px')
    expect(image.element.style.height).toBe('720px')
    expect(wrapper.classes()).toContain('kr-region--still')
  })

  it('starts with the box in the middle of the picture, and the chip counts the pixels of the screen', async () => {
    viewport.resize(1280, 800)
    const { wrapper } = await open(stillSetup())
    // 640x360 DIP in the middle of a picture that is 0.667 DIP per pixel: 960x540 pixels of the screen.
    expect(boxOf(wrapper)).toEqual({ x: 320, y: 220, width: 640, height: 360 })
    expect(chip(wrapper)).toBe('960 × 540')
  })

  it('keeps the box on the picture, and not on the bars around it', async () => {
    viewport.resize(1280, 800)
    const { wrapper } = await open(stillSetup({ initialBox: false }))
    await drag(wrapper, [100, 10], [300, 200])
    expect(boxOf(wrapper)).toEqual({ x: 100, y: 40, width: 200, height: 160 })
  })

  it('confirms in DIP of the window, with the size of the window, so that main can map it', async () => {
    viewport.resize(1280, 800)
    const { overlay } = await open(stillSetup())
    await press('Enter')
    expect(overlay.confirm).toHaveBeenCalledWith({
      rect: { x: 320, y: 220, width: 640, height: 360 },
      viewport: { width: 1280, height: 800 },
    })
  })

  it('lets the picture go when the page goes', async () => {
    const { wrapper } = await open(stillSetup())
    wrapper.unmount()
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:keyrec-test/1')
  })

  it('makes no object URL for a live selection', async () => {
    await open()
    expect(urls.createObjectURL).not.toHaveBeenCalled()
  })
})
