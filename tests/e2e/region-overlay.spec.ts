import type { ElectronApplication, Page } from '@playwright/test'
import { deflateSync } from 'node:zlib'
import { displayPixelSize, type CaptureRegion } from '../../src/shared/capture/region'
import { expect, test } from './fixtures/app'

// The region overlays (CAP-08) in the real app: one window per display at the bounds of its display,
// Enter and Escape (SM-07, SM-08, SM-09), what a drag with the mouse makes of a region, the frame that is
// drawn around a recording, and a selection on a still frame, which is what a Wayland session gets. The
// unit tests of src/main/capture/region.ts and src/shared/capture/region.ts cover every rule with fakes
// and with displays of other scales than this machine has; this spec shows that Electron does what the
// fakes assume, on the operating system it runs on.
//
// It drives the selector through the handle that a test build puts on `globalThis` of the main process
// (src/main/capture/region-test-handle.ts), because the recording machine that asks for a selection for
// real (CAP-09) does not exist yet, and it drives the page of each overlay with the keyboard and the
// mouse of Playwright, which reach the page whatever the operating system thinks has the focus. The
// pop-up is hidden through its own handle (src/main/windows/test-handle.ts), as the machine will do.
//
// A test build opens the overlays quietly (`quietRegionHost`, in the same file as the handle): shown in
// their place and on top like the real ones, but never given the keyboard, and with the mouse going
// through them. An overlay is a full-screen window that takes the keyboard, which a run of this spec must
// not do to a machine that a person is working on, and nothing here needs it to: Playwright's input does
// not go through the operating system.
//
// What it cannot show: a desk of displays of different scales, which a CI runner does not have (the unit
// tests do it), and what a capture of the screen sees of a window (CAP-14's manual cells). It does show
// the pixels that the frame window draws, which is what keeps the line out of a recording.

const REGION_HANDLE = '__keyrecTestRegion'
const POPUP_HANDLE = '__keyrecTestPopup'

const PLATFORM = process.platform
const WAYLAND = PLATFORM === 'linux' && (process.env.XDG_SESSION_TYPE ?? '').startsWith('wayland')

interface Rectangle {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

interface DisplayInfo {
  readonly id: number
  readonly bounds: Rectangle
  readonly scaleFactor: number
}

interface OverlayInfo {
  readonly id: number
  readonly visible: boolean
  readonly bounds: Rectangle
  readonly alwaysOnTop: boolean
  readonly fullscreen: boolean
  readonly focusable: boolean
}

type Selection =
  | { readonly status: 'confirmed'; readonly region: CaptureRegion }
  | { readonly status: 'cancelled'; readonly reason: string }

/** What the test build's handle of the region selector has, as far as this spec calls it. */
interface Handle {
  begin(options?: { still?: unknown }): void
  result(): Promise<Selection>
  cancel(): void
  showFrame(region: CaptureRegion): Promise<boolean>
  hideFrame(): void
  readonly isSelecting: boolean
  readonly hasFrame: boolean
}

function displays(app: ElectronApplication): Promise<DisplayInfo[]> {
  return app.evaluate(({ screen }) =>
    screen.getAllDisplays().map((display) => ({
      id: display.id,
      bounds: display.bounds,
      scaleFactor: display.scaleFactor,
    })),
  )
}

function overlayWindows(app: ElectronApplication): Promise<OverlayInfo[]> {
  return app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((win) => !win.isDestroyed() && win.webContents.getURL().endsWith('/overlay.html'))
      .map((win) => ({
        id: win.id,
        visible: win.isVisible(),
        bounds: win.getContentBounds(),
        alwaysOnTop: win.isAlwaysOnTop(),
        fullscreen: win.isFullScreen(),
        // `isFocusable` is documented for macOS and Windows: on another system the window can be focused.
        focusable:
          (Reflect.get(win, 'isFocusable') as (() => boolean) | undefined)?.call(win) ?? true,
      })),
  )
}

function overlayPages(app: ElectronApplication): Page[] {
  return app.windows().filter((page) => page.url().endsWith('/overlay.html'))
}

function begin(app: ElectronApplication, options?: { still?: { bytes: string } }): Promise<void> {
  return app.evaluate(
    (_electron, { handle, still }) => {
      const selector = Reflect.get(globalThis, handle) as Handle
      selector.begin(
        still === undefined
          ? undefined
          : {
              still: {
                mimeType: 'image/png',
                width: 1920,
                height: 1080,
                // A Buffer is a Uint8Array, which is what the contract asks for.
                bytes: Buffer.from(still.bytes, 'base64'),
              },
            },
      )
    },
    { handle: REGION_HANDLE, still: options?.still },
  )
}

/**
 * Presses a key on an overlay page. A key that ends the selection closes the window while the press
 * is still going (the keyup has no page to go to), which is the expected end and not a failure.
 */
async function pressKey(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key).catch((error: unknown) => {
    if (!page.isClosed()) throw error
  })
}

function result(app: ElectronApplication): Promise<Selection> {
  return app.evaluate(
    (_electron, handle) => (Reflect.get(globalThis, handle) as Handle).result(),
    REGION_HANDLE,
  )
}

function selecting(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(
    (_electron, handle) => (Reflect.get(globalThis, handle) as Handle).isSelecting,
    REGION_HANDLE,
  )
}

function setPopupState(app: ElectronApplication, state: string): Promise<void> {
  return app.evaluate(
    (_electron, { handle, next }) => {
      ;(Reflect.get(globalThis, handle) as { setState(state: string): void }).setState(next)
    },
    { handle: POPUP_HANDLE, next: state },
  )
}

function popupVisible(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(
    (_electron, handle) =>
      (Reflect.get(globalThis, handle) as { isVisible(): boolean }).isVisible(),
    POPUP_HANDLE,
  )
}

/**
 * What the pages of the overlays write to their console as errors, and the exceptions that they throw,
 * from the moment this is called: a violation of the content security policy (a picture that the
 * policy refuses, a style that it will not apply) shows up here, and nowhere else. Read the array when
 * the test is done.
 */
function watchPageErrors(app: ElectronApplication): string[] {
  const errors: string[] = []
  app.on('window', (page) => {
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`)
    })
    page.on('pageerror', (error) => {
      errors.push(`exception: ${error.message}`)
    })
  })
  return errors
}

/** Waits until every overlay window is up and shown, and returns them. */
async function waitForOverlays(app: ElectronApplication, count: number): Promise<OverlayInfo[]> {
  await expect
    .poll(
      async () => {
        const windows = await overlayWindows(app)
        return windows.length === count && windows.every((win) => win.visible)
      },
      { message: `${String(count)} overlay window(s) are shown` },
    )
    .toBe(true)
  await expect
    .poll(() => overlayPages(app).length, { message: 'the pages of the overlays are attached' })
    .toBe(count)
  return overlayWindows(app)
}

/** Waits until the pages have drawn: the selection has its hint and the box where there is one. */
async function waitForPages(app: ElectronApplication): Promise<Page[]> {
  const pages = overlayPages(app)
  for (const page of pages) await page.getByTestId('region-overlay').waitFor({ state: 'attached' })
  return pages
}

/** The page whose display has the box that a selection starts with. */
async function pageWithBox(pages: readonly Page[]): Promise<Page> {
  await expect
    .poll(
      async () => {
        let count = 0
        for (const page of pages) count += await page.getByTestId('region-box').count()
        return count
      },
      { message: 'exactly one display has a box to start with' },
    )
    .toBe(1)
  for (const page of pages) {
    if ((await page.getByTestId('region-box').count()) === 1) return page
  }
  throw new Error('no page has a box')
}

/** The display that a window is on: the one whose bounds it has. */
function displayOf(all: readonly DisplayInfo[], bounds: Rectangle): DisplayInfo {
  const found = all.find(
    (display) =>
      Math.abs(display.bounds.x - bounds.x) <= 1 &&
      Math.abs(display.bounds.y - bounds.y) <= 1 &&
      Math.abs(display.bounds.width - bounds.width) <= 1 &&
      Math.abs(display.bounds.height - bounds.height) <= 1,
  )
  if (found === undefined) throw new Error(`no display has the bounds ${JSON.stringify(bounds)}`)
  return found
}

const isEven = (value: number): boolean => Number.isInteger(value) && value % 2 === 0

function expectEvenRegion(region: CaptureRegion): void {
  for (const [name, value] of Object.entries({
    x: region.x,
    y: region.y,
    width: region.width,
    height: region.height,
  })) {
    expect(isEven(value), `${name} = ${String(value)} is an even whole number`).toBe(true)
  }
}

// Main takes its language from the OS (`app.getPreferredSystemLanguages()`), which `--lang` does not
// change, and hands it to the overlay. The texts below are the English ones, so the app is set to
// English whatever the machine speaks.
test.beforeEach(async ({ popup }) => {
  await popup.evaluate(() => window.keyrec.settings.set({ general: { language: 'en' } }))
})

test.describe('the overlays of a selection', () => {
  test.skip(
    WAYLAND,
    'a Wayland session cannot place a window: its selection is made on a still frame',
  )

  test('open one window per display, at its bounds, on top, and the pop-up is hidden (SM-07)', async ({
    app,
  }) => {
    const all = await displays(app)
    await setPopupState(app, 'sourceSelect')
    await setPopupState(app, 'regionSelect')
    await expect.poll(() => popupVisible(app), { message: 'the pop-up is hidden' }).toBe(false)

    await begin(app)
    const windows = await waitForOverlays(app, all.length)

    expect(windows).toHaveLength(all.length)
    // Each display has one window, at its bounds (±1: a rounding of the system).
    const used = new Set<number>()
    for (const win of windows) {
      const display = displayOf(all, win.bounds)
      expect(used.has(display.id), `display ${String(display.id)} has one window`).toBe(false)
      used.add(display.id)
      expect(win.alwaysOnTop, 'the overlay is on top').toBe(true)
      expect(win.fullscreen, 'a live overlay is not an ordinary full-screen window').toBe(false)
      expect(win.focusable).toBe(true)
    }
    expect(used.size).toBe(all.length)
    expect(await selecting(app)).toBe(true)

    await app.evaluate((_e, h) => {
      ;(Reflect.get(globalThis, h) as Handle).cancel()
    }, REGION_HANDLE)
    await result(app)
  })

  test('draw the crosshair page: a hint, a landmark, and a box on one display only', async ({
    app,
  }) => {
    const all = await displays(app)
    await begin(app)
    await waitForOverlays(app, all.length)
    const pages = await waitForPages(app)
    const withBox = await pageWithBox(pages)

    await expect(withBox.getByRole('main')).toHaveAttribute('aria-label', 'Region selection')
    await expect(withBox.getByTestId('region-hint')).toContainText('Drag to select')
    await expect(withBox.getByTestId('region-hint')).toContainText('Enter')
    await expect(withBox.getByTestId('region-chip')).toHaveText(/^\d+ × \d+$/u)
    // The bar of the box (point 10): the size, esc and DONE, as buttons.
    const bar = withBox.getByRole('group', { name: 'Selected area' })
    await expect(bar.getByRole('button', { name: 'Esc, cancel' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Done' })).toBeEnabled()
    expect(await withBox.title()).toBe('Select a region')
    expect(await withBox.locator('html').getAttribute('lang')).toBe('en')

    await pressKey(withBox, 'Escape')
    await result(app)
  })

  test('make a region of the box on Enter: physical pixels of its display, on even numbers (SM-08)', async ({
    app,
  }) => {
    const errors = watchPageErrors(app)
    const all = await displays(app)
    await begin(app)
    const windows = await waitForOverlays(app, all.length)
    const page = await pageWithBox(await waitForPages(app))

    const chip = (await page.getByTestId('region-chip').textContent()) ?? ''
    const inner = await page.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    }))
    await pressKey(page, 'Enter')
    const selection = await result(app)

    expect(selection.status).toBe('confirmed')
    if (selection.status !== 'confirmed') return
    const { region } = selection
    // The display that the box was on: the page is as big as the window, which is as big as its display.
    const display = all.find((candidate) => candidate.id === region.displayId)
    expect(display, 'the region names a display of this machine').toBeDefined()
    if (display === undefined) return
    expect(windows.some((win) => displayOf(all, win.bounds).id === display.id)).toBe(true)
    expect(Math.abs(inner.width - display.bounds.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(inner.height - display.bounds.height)).toBeLessThanOrEqual(1)

    const scale = display.scaleFactor
    const pixels = displayPixelSize({
      width: display.bounds.width,
      height: display.bounds.height,
      scaleFactor: scale,
    })
    expectEvenRegion(region)
    expect(region.scaleFactor).toBe(scale)
    expect({ width: region.displayWidth, height: region.displayHeight }).toEqual(pixels)
    // The box is 640x360 DIP, or 80% of a display that is smaller than that, in the middle of it.
    const width = Math.min(640, Math.round(display.bounds.width * 0.8))
    const height = Math.min(360, Math.round(display.bounds.height * 0.8))
    expect(Math.abs(region.width - width * scale)).toBeLessThanOrEqual(2)
    expect(Math.abs(region.height - height * scale)).toBeLessThanOrEqual(2)
    expect(
      Math.abs(region.x - Math.round((display.bounds.width - width) / 2) * scale),
    ).toBeLessThanOrEqual(2)
    expect(
      Math.abs(region.y - Math.round((display.bounds.height - height) / 2) * scale),
    ).toBeLessThanOrEqual(2)
    expect(region.x + region.width).toBeLessThanOrEqual(pixels.width)
    expect(region.y + region.height).toBeLessThanOrEqual(pixels.height)
    // The chip of the page said what main made of it.
    expect(chip).toBe(`${String(region.width)} × ${String(region.height)}`)

    // The overlays are gone.
    await expect.poll(() => overlayWindows(app), { message: 'the overlays are closed' }).toEqual([])
    expect(await selecting(app)).toBe(false)
    // And the pages did it all under the content security policy of the app, with nothing to say.
    expect(errors).toEqual([])
  })

  test('make a region of what the mouse drags out, and the chip says what is recorded', async ({
    app,
  }) => {
    const all = await displays(app)
    await begin(app)
    await waitForOverlays(app, all.length)
    const page = await pageWithBox(await waitForPages(app))

    // Away from the box that it starts with, which would take the pointer for a handle or a move.
    await page.mouse.move(60, 50)
    await page.mouse.down()
    await page.mouse.move(300, 200, { steps: 4 })
    await page.mouse.move(500, 380, { steps: 4 })
    await page.mouse.up()
    await expect(page.getByTestId('region-box')).toHaveCount(1)
    const chip = (await page.getByTestId('region-chip').textContent()) ?? ''
    await pressKey(page, 'Enter')

    const selection = await result(app)
    expect(selection.status).toBe('confirmed')
    if (selection.status !== 'confirmed') return
    const { region } = selection
    const display = all.find((candidate) => candidate.id === region.displayId)
    if (display === undefined) throw new Error('no display')
    const scale = display.scaleFactor
    expectEvenRegion(region)
    // 440 x 330 DIP from (60, 50), at the scale of the display.
    expect(Math.abs(region.x - 60 * scale)).toBeLessThanOrEqual(2)
    expect(Math.abs(region.y - 50 * scale)).toBeLessThanOrEqual(2)
    expect(Math.abs(region.width - 440 * scale)).toBeLessThanOrEqual(2)
    expect(Math.abs(region.height - 330 * scale)).toBeLessThanOrEqual(2)
    expect(chip).toBe(`${String(region.width)} × ${String(region.height)}`)
  })

  test('only the display of the pointer keeps a selection: a drag on another clears the box (SM-07)', async ({
    app,
  }) => {
    const all = await displays(app)
    test.skip(all.length < 2, 'needs two displays: the unit tests cover it with fakes')
    await begin(app)
    await waitForOverlays(app, all.length)
    const pages = await waitForPages(app)
    const withBox = await pageWithBox(pages)
    const other = pages.find((page) => page !== withBox)
    if (other === undefined) throw new Error('no other page')
    await other.mouse.move(100, 100)
    await other.mouse.down()
    await other.mouse.move(300, 300, { steps: 3 })
    await other.mouse.up()
    await expect(withBox.getByTestId('region-box')).toHaveCount(0)
    await expect(other.getByTestId('region-box')).toHaveCount(1)
    await pressKey(other, 'Escape')
    await result(app)
  })

  test('end on Escape without a region, and close every overlay (SM-09)', async ({ app }) => {
    const all = await displays(app)
    await setPopupState(app, 'sourceSelect')
    await setPopupState(app, 'regionSelect')
    await begin(app)
    await waitForOverlays(app, all.length)
    const page = await pageWithBox(await waitForPages(app))
    await pressKey(page, 'Escape')

    expect(await result(app)).toEqual({ status: 'cancelled', reason: 'escape' })
    await expect.poll(() => overlayWindows(app), { message: 'the overlays are closed' }).toEqual([])
    expect(await selecting(app)).toBe(false)

    // Back to where the machine goes: the pop-up comes back with the state that follows.
    await setPopupState(app, 'sourceSelect')
    await expect.poll(() => popupVisible(app), { message: 'the pop-up is back' }).toBe(true)
  })

  test('end on a right click, which is the way out for a person with no keyboard to hand', async ({
    app,
  }) => {
    const all = await displays(app)
    await begin(app)
    await waitForOverlays(app, all.length)
    const page = await pageWithBox(await waitForPages(app))
    await page.mouse.click(200, 200, { button: 'right' })
    expect(await result(app)).toEqual({ status: 'cancelled', reason: 'pointer' })
  })

  test('do nothing on Enter for a box that is too small to record, and keep the selection open', async ({
    app,
  }) => {
    const all = await displays(app)
    await begin(app)
    await waitForOverlays(app, all.length)
    const page = await pageWithBox(await waitForPages(app))
    await page.mouse.move(40, 40)
    await page.mouse.down()
    await page.mouse.move(48, 48, { steps: 2 })
    await page.mouse.up()
    await expect(page.getByTestId('region-chip')).toHaveClass(/kr-region__chip--invalid/u)
    await pressKey(page, 'Enter')
    await expect(page.getByRole('status')).toContainText('Too small')
    expect(await selecting(app)).toBe(true)
    await pressKey(page, 'Escape')
    await result(app)
  })

  test('are dimmed over the screen and transparent where the box is not: the page has no background', async ({
    app,
  }) => {
    const all = await displays(app)
    await begin(app)
    await waitForOverlays(app, all.length)
    const page = await pageWithBox(await waitForPages(app))
    const background = await page.evaluate(() => ({
      body: getComputedStyle(document.body).backgroundColor,
      html: getComputedStyle(document.documentElement).backgroundColor,
      scrim: getComputedStyle(document.querySelector('.kr-region__scrim') as Element)
        .backgroundColor,
      box: getComputedStyle(document.querySelector('.kr-region__box') as Element).boxShadow,
    }))
    expect(background.body).toBe('rgba(0, 0, 0, 0)')
    expect(background.html).toBe('rgba(0, 0, 0, 0)')
    expect(background.scrim).toBe('rgba(0, 0, 0, 0.18)')
    expect(background.box).toContain('9999px')
    await pressKey(page, 'Escape')
    await result(app)
  })
})

test.describe('the frame around a recording', () => {
  test.skip(WAYLAND, 'a Wayland session cannot place a window, and draws no frame')

  /** A region in the middle of the first display, made by hand so that it does not depend on a selection. */
  async function regionOnFirstDisplay(
    app: ElectronApplication,
  ): Promise<{ region: CaptureRegion; display: DisplayInfo }> {
    const [display] = await displays(app)
    if (display === undefined) throw new Error('no display')
    const scale = display.scaleFactor
    const pixels = displayPixelSize({
      width: display.bounds.width,
      height: display.bounds.height,
      scaleFactor: scale,
    })
    const width = Math.floor(pixels.width / 3 / 2) * 2
    const height = Math.floor(pixels.height / 3 / 2) * 2
    return {
      display,
      region: {
        displayId: display.id,
        x: Math.floor(pixels.width / 3 / 2) * 2,
        y: Math.floor(pixels.height / 3 / 2) * 2,
        width,
        height,
        displayWidth: pixels.width,
        displayHeight: pixels.height,
        scaleFactor: scale,
      },
    }
  }

  function showFrame(app: ElectronApplication, region: CaptureRegion): Promise<boolean> {
    return app.evaluate(
      (_electron, { handle, wanted }) =>
        (Reflect.get(globalThis, handle) as Handle).showFrame(wanted),
      { handle: REGION_HANDLE, wanted: region },
    )
  }

  test('is one window over the display, that takes no focus, and is gone when it is taken down', async ({
    app,
  }) => {
    const { region, display } = await regionOnFirstDisplay(app)
    expect(await showFrame(app, region)).toBe(true)
    const [frame] = await waitForOverlays(app, 1)
    expect(frame).toBeDefined()
    if (frame === undefined) return
    expect(displayOf([display], frame.bounds).id).toBe(display.id)
    // Where the window system can say so (macOS and Windows): the frame cannot take the focus.
    if (PLATFORM !== 'linux') expect(frame.focusable, 'the frame cannot take the focus').toBe(false)
    expect(frame.alwaysOnTop).toBe(true)

    await app.evaluate((_e, h) => {
      ;(Reflect.get(globalThis, h) as Handle).hideFrame()
    }, REGION_HANDLE)
    await expect.poll(() => overlayWindows(app), { message: 'the frame is gone' }).toEqual([])
  })

  test('draws its line outside the region, by at least two physical pixels on every side', async ({
    app,
  }) => {
    const { region, display } = await regionOnFirstDisplay(app)
    expect(await showFrame(app, region)).toBe(true)
    await waitForOverlays(app, 1)
    const [page] = overlayPages(app)
    if (page === undefined) throw new Error('no frame page')
    await expect(page.getByTestId('region-frame')).toHaveCount(1)

    const box = await page.getByTestId('region-frame').boundingBox()
    if (box === null) throw new Error('the frame has no box')
    const scale = display.scaleFactor
    // The inner edge of the 1 DIP line, in physical pixels of the display.
    const innerLeft = (box.x + 1) * scale
    const innerTop = (box.y + 1) * scale
    const innerRight = (box.x + box.width - 1) * scale
    const innerBottom = (box.y + box.height - 1) * scale
    expect(region.x - innerLeft).toBeGreaterThanOrEqual(2 - 0.01)
    expect(region.y - innerTop).toBeGreaterThanOrEqual(2 - 0.01)
    expect(innerRight - (region.x + region.width)).toBeGreaterThanOrEqual(2 - 0.01)
    expect(innerBottom - (region.y + region.height)).toBeGreaterThanOrEqual(2 - 0.01)
  })

  test('is only a line: the pixels of the window inside the region are fully transparent', async ({
    app,
  }) => {
    test.skip(
      PLATFORM === 'linux',
      'a window is see-through only with a compositor, which a virtual display has not',
    )
    const { region, display } = await regionOnFirstDisplay(app)
    expect(await showFrame(app, region)).toBe(true)
    await waitForOverlays(app, 1)
    const [page] = overlayPages(app)
    if (page === undefined) throw new Error('no frame page')
    await expect(page.getByTestId('region-frame')).toHaveCount(1)

    // What the window draws, with its alpha, as pixels. `capturePage` is the page's own picture, and not
    // a capture of the screen: it shows what would be seen if no system could keep the window out of one.
    const counts = await app.evaluate(
      async ({ BrowserWindow }, { x, y, width, height, scale }) => {
        const win = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().endsWith('/overlay.html'),
        )
        if (win === undefined) throw new Error('no frame window')
        const image = await win.webContents.capturePage()
        const size = image.getSize()
        const bitmap = image.toBitmap()
        // The bitmap has 4 bytes a pixel, with alpha last (BGRA on little endian, RGBA elsewhere).
        const alphaAt = (px: number, py: number): number =>
          bitmap[(py * size.width + px) * 4 + 3] ?? 0
        let inside = 0
        for (let py = y; py < y + height; py += 1) {
          for (let px = x; px < x + width; px += 1) if (alphaAt(px, py) !== 0) inside += 1
        }
        let line = 0
        for (let py = 0; py < size.height; py += 1) {
          for (let px = 0; px < size.width; px += 1) if (alphaAt(px, py) !== 0) line += 1
        }
        return { inside, line, width: size.width, height: size.height, scale }
      },
      {
        x: region.x,
        y: region.y,
        width: region.width,
        height: region.height,
        scale: display.scaleFactor,
      },
    )
    // The picture is as big as the display in pixels (a window of the display, at its scale).
    expect(Math.abs(counts.width - region.displayWidth)).toBeLessThanOrEqual(2)
    // Nothing is drawn inside the region, so a capture cropped to it has no line in it...
    expect(counts.inside).toBe(0)
    // ... and the line is drawn: a thin one, outside it.
    expect(counts.line).toBeGreaterThan(0)
    expect(counts.line).toBeLessThan((counts.width * counts.height) / 50)
  })

  test('is not drawn for a region of a still frame, which has no display, and never rejects', async ({
    app,
  }) => {
    const { region } = await regionOnFirstDisplay(app)
    expect(await showFrame(app, { ...region, displayId: null })).toBe(false)
    expect(await overlayWindows(app)).toEqual([])
  })
})

test.describe('a still frame (what a Wayland session selects on)', () => {
  // A Wayland session is faked through the capabilities seam: the selector asks the probe, and the probe
  // is told that this is Linux under Wayland. The window is the real one of this machine's OS, full-screen.
  test.use({
    testConfig: {
      capabilities: {
        platform: 'linux',
        env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
      },
    },
  })

  /** A valid PNG, 192x108 pixels of a gradient: the page shows it as a screen of 1920x1080. */
  function png(): string {
    // Built with Node's zlib in the test process, and sent to the app as base64.
    const width = 192
    const height = 108
    const raw = Buffer.alloc((width * 3 + 1) * height)
    for (let y = 0; y < height; y += 1) {
      const row = y * (width * 3 + 1)
      raw[row] = 0
      for (let x = 0; x < width; x += 1) {
        raw[row + 1 + x * 3] = Math.round((x / width) * 255)
        raw[row + 2 + x * 3] = Math.round((y / height) * 255)
        raw[row + 3 + x * 3] = 128
      }
    }
    const crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      return c >>> 0
    })
    const crc = (buffer: Buffer): number => {
      let c = 0xffffffff
      for (const byte of buffer) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8)
      return (c ^ 0xffffffff) >>> 0
    }
    const chunk = (type: string, data: Buffer): Buffer => {
      const length = Buffer.alloc(4)
      length.writeUInt32BE(data.length)
      const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
      const check = Buffer.alloc(4)
      check.writeUInt32BE(crc(body))
      return Buffer.concat([length, body, check])
    }
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    header[8] = 8 // bit depth
    header[9] = 2 // truecolour
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]).toString('base64')
  }

  test('opens one full-screen window with the picture in it, whatever the number of displays', async ({
    app,
  }) => {
    const errors = watchPageErrors(app)
    await begin(app, { still: { bytes: png() } })
    await waitForOverlays(app, 1)
    // Full screen is entered when the window is shown (src/main/capture/region-host.ts). Windows does
    // not report it for a window without a thick frame (`thickFrame: false`, which the overlays need):
    // `isFullScreen()` stays false while the window covers its display exactly, which is what full
    // screen is. There the test holds the window to that; elsewhere to the flag as well.
    const all = await displays(app)
    await expect
      .poll(
        async () => {
          const [win] = await overlayWindows(app)
          if (win === undefined) return false
          try {
            displayOf(all, win.bounds)
          } catch {
            return false
          }
          return PLATFORM === 'win32' || win.fullscreen
        },
        { message: 'a still frame is an ordinary full-screen window, over a whole display' },
      )
      .toBe(true)
    const [page] = await waitForPages(app)
    if (page === undefined) throw new Error('no page')

    // The picture loads: a blob: URL is allowed by the policy of the page (img-src), which the unit
    // tests cannot show.
    const image = page.getByTestId('region-still')
    await expect(image).toHaveCount(1)
    await expect
      .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth), {
        message: 'the picture has loaded',
      })
      .toBe(192)
    expect(await image.getAttribute('src')).toMatch(/^blob:/u)

    await pressKey(page, 'Escape')
    expect(await result(app)).toEqual({ status: 'cancelled', reason: 'escape' })
    // The policy let the blob: picture through: there is no "Refused to load the image" among the errors.
    expect(errors).toEqual([])
  })

  test('makes a region of the pixels of the picture, with no display, on even numbers', async ({
    app,
  }) => {
    await begin(app, { still: { bytes: png() } })
    await waitForOverlays(app, 1)
    const [page] = await waitForPages(app)
    if (page === undefined) throw new Error('no page')
    await expect(page.getByTestId('region-box')).toHaveCount(1)
    const chip = (await page.getByTestId('region-chip').textContent()) ?? ''
    await pressKey(page, 'Enter')

    const selection = await result(app)
    expect(selection.status).toBe('confirmed')
    if (selection.status !== 'confirmed') return
    const { region } = selection
    expectEvenRegion(region)
    expect(region.displayId).toBeNull()
    expect(region.scaleFactor).toBe(1)
    expect({ width: region.displayWidth, height: region.displayHeight }).toEqual({
      width: 1920,
      height: 1080,
    })
    expect(region.x + region.width).toBeLessThanOrEqual(1920)
    expect(region.y + region.height).toBeLessThanOrEqual(1080)
    expect(chip).toBe(`${String(region.width)} × ${String(region.height)}`)
  })

  test('has no frame to draw, because windows cannot be placed there', async ({ app }) => {
    const shown = await app.evaluate(
      (_electron, handle) =>
        (Reflect.get(globalThis, handle) as Handle).showFrame({
          displayId: 1,
          x: 100,
          y: 100,
          width: 400,
          height: 300,
          displayWidth: 1920,
          displayHeight: 1080,
          scaleFactor: 1,
        }),
      REGION_HANDLE,
    )
    expect(shown).toBe(false)
    expect(await overlayWindows(app)).toEqual([])
  })
})
