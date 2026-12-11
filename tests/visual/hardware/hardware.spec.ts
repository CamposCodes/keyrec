import { AxeBuilder } from '@axe-core/playwright'
import {
  _electron as electron,
  expect,
  test as base,
  type Locator,
  type Page,
} from '@playwright/test'
import vue from '@vitejs/plugin-vue'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'vite'
import { closeApp } from '../../e2e/fixtures/processes'
import {
  angleAt,
  blendAt,
  framePercent,
  rubberBand,
} from '../../../src/renderer/components/hardware/knobMath'
import { KNOB_MOTION_DEFAULTS as motion } from '../../../src/renderer/components/hardware/tokens'

// UI-03b: the hardware controls in a real Chromium (docs/plan/05-test-strategy.md sections 4.3, 9, 10).
//
// jsdom draws no component CSS, so everything the stylesheet decides is measured here: the layout
// box of the lever, the sprites of each theme, the frames of the knob sheet and the positions of its
// dots and labels, the spring and the drag of the lever, the drag and the spring of the knob in a real
// event loop, the press, the focus rings, the reduced-motion and forced-colors drawing. The page is
// the story page of the controls (tests/visual/hardware/index.html, drawn by
// src/renderer/components/hardware/HardwareGallery.vue). A Vite dev server starts for the run and
// serves it to Electron, so the Chromium is the one of the app. No browser download and no
// Playwright component testing are needed.
//
// The page is served under the policy of the app: the CSP of src/main/security/csp.ts, with the one
// loosening that the dev server needs (`style-src-elem 'unsafe-inline'`, for the <style> elements
// that Vite injects). `style-src` stays 'self', so a static style="" in a template would be
// dropped, and `securitypolicyviolation` is recorded: every test ends by asking for none.
//
// Baselines. Every `toHaveScreenshot` below has no committed baseline yet: baselines are produced
// by the Linux job only (docs/plan/05 section 8), so the first run fails with "A snapshot doesn't
// exist" and writes the images. Run it once with
//   npx playwright test --project=visual tests/visual/hardware --update-snapshots
// in that job. The other tests in this file need no baseline.
//
// Elsewhere. playwright.config.ts defines the `visual` project on Linux only. To run this file on
// Windows or macOS, point a config of your own at it (testDir tests/visual, testMatch
// hardware/**/*.spec.ts) and give it a snapshotPathTemplate outside the repo: those images must not
// be committed. On Linux without a display, wrap the command in xvfb-run: Electron needs one.

const repoRoot = resolve(__dirname, '..', '..', '..')
const mainScript = join(__dirname, 'electron-main.cjs')
const GALLERY_PATH = '/tests/visual/hardware/index.html'

type Theme = 'light' | 'dark'
const THEMES: readonly Theme[] = ['light', 'dark']
const PIN_SIZES = ['sm', 'md'] as const
const PIN_STATES = ['off', 'on', 'disabled-off', 'disabled-on', 'focus'] as const

// The CSP of the app (src/main/security/csp.ts) with what a dev server adds: the <style> elements
// that Vite injects, and its WebSocket. Inline style attributes stay forbidden.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "style-src-elem 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' ws: http:",
].join('; ')

interface Gallery {
  readonly page: Page
  /** Loads the story page afresh (pointer parked, nothing focused) and waits for its fonts. */
  open(query?: string): Promise<Page>
}

const test = base.extend<object, { gallery: Gallery }>({
  gallery: [
    // Playwright wants a destructuring pattern as the first parameter, even an empty one.
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const cacheDir = await mkdtemp(join(tmpdir(), 'keyrec-hardware-vite-'))
      const port = await freePort()
      const server = await createServer({
        configFile: false,
        root: repoRoot,
        cacheDir,
        plugins: [vue()],
        logLevel: 'error',
        clearScreen: false,
        optimizeDeps: { include: ['vue', 'vue-i18n'] },
        server: {
          host: '127.0.0.1',
          port,
          strictPort: true,
          hmr: false,
          watch: null,
          headers: { 'Content-Security-Policy': CSP },
        },
      })
      await server.listen()
      const app = await electron.launch({
        args: [mainScript],
        cwd: repoRoot,
        env: launchEnv(),
        // See playwright.config.ts: false keeps Playwright's `--no-sandbox` on Linux.
        chromiumSandbox: process.env.KEYREC_E2E_SANDBOX === '1',
      })
      try {
        const page = await app.firstWindow()
        // Before every page script, on every load: the time of the last pointer move (the knob's
        // release carries no speed once the pointer has rested), and the CSP violations.
        await page.addInitScript(() => {
          const state = window as unknown as { __lastMove: number; __violations: string[] }
          state.__lastMove = 0
          state.__violations = []
          window.addEventListener(
            'pointermove',
            () => {
              state.__lastMove = performance.now()
            },
            true,
          )
          document.addEventListener('securitypolicyviolation', (event) => {
            state.__violations.push(`${event.violatedDirective} ${event.blockedURI}`)
          })
        })
        const gallery: Gallery = {
          page,
          async open(query = '') {
            await page.goto(`http://127.0.0.1:${port}${GALLERY_PATH}${query}`)
            await page
              .locator('html[data-gallery-ready="true"]')
              .waitFor({ state: 'attached', timeout: 60_000 })
            await page.bringToFront()
            await page.mouse.move(0, 0)
            return page
          },
        }
        // The first load makes Vite bundle its dependencies, which takes a while on a cold cache
        // and on a busy machine. It happens here, inside the budget of the fixture, so that no test
        // pays for it.
        await gallery.open()
        await use(gallery)
      } finally {
        // Kills the process tree if the quit hangs.
        await closeApp(app)
        await server.close()
        await rm(cacheDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
          () => undefined,
        )
      }
    },
    { scope: 'worker', timeout: 240_000 },
  ],
})

async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = createNetServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => {
        if (address === null || typeof address === 'string') {
          reject(new Error('The operating system gave no port.'))
        } else {
          resolvePort(address.port)
        }
      })
    })
  })
}

// Our environment minus ELECTRON_RUN_AS_NODE, which turns the Electron binary into plain Node.
function launchEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && name.toUpperCase() !== 'ELECTRON_RUN_AS_NODE') env[name] = value
  }
  return env
}

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

const SHOT = { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.002 } as const

const css = (locator: Locator, property: string): Promise<string> =>
  locator.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

const px = async (locator: Locator, property: string): Promise<number> =>
  Number.parseFloat(await css(locator, property))

const pinIn = (page: Page, theme: Theme, size: string, state: string): Locator =>
  page.getByTestId(`pin-${theme}-${size}-${state}`).getByRole('switch')

const dialOf = (unit: Locator): Locator => unit.getByRole('slider')

/** Focus by keyboard, so that :focus-visible matches and the ring is drawn. */
async function focusByKeyboard(page: Page, target: Locator): Promise<void> {
  await page.keyboard.press('Shift')
  await target.focus()
  await expect
    .poll(() => target.evaluate((element) => element.matches(':focus-visible')))
    .toBe(true)
}

/** The angle the arm of a lever shows now, in degrees: minus the throw is off, plus it is on. */
const armAngle = (pin: Locator): Promise<number> =>
  pin.locator('.pin-switch__arm').evaluate((element) => {
    const matrix = getComputedStyle(element).transform
    const [a = Number.NaN, b = Number.NaN] =
      /^matrix\(([^)]*)\)$/.exec(matrix)?.[1]?.split(',').map(Number) ?? []
    return (Math.atan2(b, a) * 180) / Math.PI
  })

/** The opacity of the lit base over the base: 0 is the slit out, 1 is the slit lit. */
const lightOf = async (pin: Locator): Promise<number> =>
  Number.parseFloat(await css(pin.locator('.pin-switch__light'), 'opacity'))

/** Starts recording the angle of the arm on every frame, from now. */
const recordAngles = (pin: Locator): Promise<void> =>
  pin.locator('.pin-switch__arm').evaluate((element) => {
    const angles: number[] = []
    const sample = (): void => {
      const [a = 0, b = 0] =
        /^matrix\(([^)]*)\)$/
          .exec(getComputedStyle(element).transform)?.[1]
          ?.split(',')
          .map(Number) ?? []
      angles.push((Math.atan2(b, a) * 180) / Math.PI)
      if (angles.length < 40) requestAnimationFrame(sample)
    }
    sample()
    Reflect.set(element, '__angles', angles)
  })

const readAngles = (pin: Locator): Promise<number[]> =>
  pin
    .locator('.pin-switch__arm')
    .evaluate((element) => Reflect.get(element, '__angles') as number[])

interface Drawn {
  readonly lower: number
  readonly upper: number
  readonly mix: number
}

/** Where on the sheet the two layers of a knob are, in percent, and the opacity of the upper. */
const drawn = (unit: Locator): Promise<Drawn> =>
  unit.evaluate((element) => {
    const [lower, upper] = [...element.querySelectorAll('.knob__frame')].map((frame) =>
      getComputedStyle(frame),
    )
    return {
      lower: Number.parseFloat(lower?.backgroundPositionX ?? 'NaN'),
      upper: Number.parseFloat(upper?.backgroundPositionX ?? 'NaN'),
      mix: Number.parseFloat(upper?.opacity ?? 'NaN'),
    }
  })

/** What `drawn` reads when the dial is at `position` (in detents), for `count` values. */
function expected(position: number, count: number): Drawn {
  const blend = blendAt(angleAt(position, count, motion), motion)
  return {
    lower: framePercent(blend.lower, motion),
    upper: framePercent(blend.upper, motion),
    mix: blend.mix,
  }
}

async function expectDrawnAt(unit: Locator, position: number, count: number): Promise<void> {
  const now = await drawn(unit)
  const wanted = expected(position, count)
  expect(now.lower).toBeCloseTo(wanted.lower, 2)
  expect(now.upper).toBeCloseTo(wanted.upper, 2)
  expect(now.mix).toBeCloseTo(wanted.mix, 2)
}

const settledAt = (unit: Locator, position: number, count: number) =>
  expect
    .poll(
      async () => {
        const now = await drawn(unit)
        const wanted = expected(position, count)
        return Math.max(
          Math.abs(now.lower - wanted.lower),
          Math.abs(now.upper - wanted.upper),
          Math.abs(now.mix - wanted.mix),
        )
      },
      { timeout: 4_000 },
    )
    .toBeLessThan(0.01)

const valueNow = (unit: Locator): Promise<string | null> =>
  dialOf(unit).getAttribute('aria-valuenow')
const valueText = (unit: Locator): Promise<string | null> =>
  dialOf(unit).getAttribute('aria-valuetext')

async function centerOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('The control is not on screen.')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** Waits until the pointer has not moved for a while, so that a release carries no speed. */
const restPointer = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () => performance.now() - (window as unknown as { __lastMove: number }).__lastMove,
      ),
    )
    .toBeGreaterThan(150)

/** Where a drag started: the center of the dial, in page coordinates. */
interface Grab {
  readonly x: number
  readonly y: number
}

/** Presses on the center of the dial. Leaves the pointer down. */
async function grabDial(page: Page, dial: Locator): Promise<Grab> {
  const from = await centerOf(dial)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  return from
}

/** Moves the pointer that is down to (dx, dy) from where the drag started, in a few moves. */
async function dragTo(page: Page, from: Grab, dx: number, dy: number): Promise<void> {
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 })
}

/** Waits for `count` animation frames of the page. */
const nextFrames = (page: Page, count: number): Promise<void> =>
  page.evaluate(
    (frames) =>
      new Promise<void>((done) => {
        const tick = (left: number): void => {
          if (left <= 0) {
            done()
          } else {
            requestAnimationFrame(() => {
              tick(left - 1)
            })
          }
        }
        tick(frames)
      }),
    count,
  )

/**
 * Changes a media feature of the page and waits for the page to have seen it: the components read
 * reduced motion from a listener of their own, which runs in the frame after the change.
 */
async function emulate(page: Page, media: Parameters<Page['emulateMedia']>[0]): Promise<void> {
  await page.emulateMedia(media)
  await nextFrames(page, 3)
}

const violations = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __violations: string[] }).__violations)

test.afterEach(async ({ gallery }) => {
  await gallery.page.mouse.up().catch(() => undefined)
  await gallery.page.emulateMedia({ reducedMotion: null, forcedColors: null, colorScheme: null })
})

// ---------------------------------------------------------------------------------------------
// the policy of the app
// ---------------------------------------------------------------------------------------------

test.describe('the policy of the app', () => {
  test('serves the page under a CSP that forbids inline style attributes, and nothing is dropped', async ({
    gallery,
  }) => {
    const page = await gallery.open()
    const response = await page.evaluate(async () => {
      const result = await fetch(location.href)
      return result.headers.get('content-security-policy')
    })

    expect(response).toContain("style-src 'self'")
    // The page is complete: the controls are drawn from their stylesheets and their bound styles.
    const pin = pinIn(page, 'light', 'sm', 'on')
    expect(await px(pin, 'width')).toBe(36)
    const unit = page.getByTestId('unit-countdown-light')
    await expectDrawnAt(unit, 1, 4)
    expect(await violations(page)).toEqual([])
  })

  test('sets its bound styles from script, which the policy allows', async ({ gallery }) => {
    const page = gallery.page
    const label = page.getByTestId('unit-countdown-light').locator('.knob__label').first()

    // Attribute and property agree: Vue wrote the custom properties through the style object.
    expect(await label.evaluate((element) => element.getAttribute('style') !== null)).toBe(true)
    expect(await css(label, '--kx')).not.toBe('')
    expect(await violations(page)).toEqual([])
  })

  test('has no static style attribute anywhere on the page except the knob parts', async ({
    gallery,
  }) => {
    const owners = await gallery.page.evaluate(() =>
      [...document.querySelectorAll('[style]')].map((element) => element.className),
    )

    expect(owners.length).toBeGreaterThan(0)
    for (const owner of owners) expect(owner).toMatch(/\bknob__/)
  })
})

// ---------------------------------------------------------------------------------------------
// PinSwitch (DESIGN_SPEC 3.5)
// ---------------------------------------------------------------------------------------------

test.describe('PinSwitch: the box of the lever (DESIGN_SPEC 3.5)', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  test('is a 36x30 box (58x48 for md) with no margin, the sprite square overhanging it', async ({
    gallery,
  }) => {
    const { page } = gallery
    const sm = pinIn(page, 'light', 'sm', 'off')
    const md = pinIn(page, 'light', 'md', 'off')

    expect(await sm.boundingBox()).toMatchObject({ width: 36, height: 30 })
    expect(await md.boundingBox()).toMatchObject({ width: 58, height: 48 })
    for (const pin of [sm, md]) {
      expect(await css(pin, 'margin')).toBe('0px')
    }
    const art = sm.locator('.pin-switch__art')
    expect(await art.boundingBox()).toMatchObject({ width: 40, height: 40 })
    expect(await md.locator('.pin-switch__art').boundingBox()).toMatchObject({
      width: 64,
      height: 64,
    })
  })

  test('takes the pointer 1px above and below its box at sm: a hit box 32px tall', async ({
    gallery,
  }) => {
    const { page } = gallery
    const pin = pinIn(page, 'light', 'sm', 'off')
    const box = await pin.boundingBox()
    if (box === null) throw new Error('The pin is not on screen.')
    const hit = (x: number, y: number) =>
      page.evaluate(
        ([px, py]) =>
          document.elementFromPoint(px ?? 0, py ?? 0)?.closest('[role="switch"]') ?? null,
        [x, y],
      )
    const name = (x: number, y: number) =>
      page.evaluate(
        ([px, py]) =>
          document
            .elementFromPoint(px ?? 0, py ?? 0)
            ?.closest('[role="switch"]')
            ?.getAttribute('aria-label') ?? null,
        [x, y],
      )
    const middle = box.x + box.width / 2

    expect(await name(middle, box.y - 0.5)).toBe('Example off')
    expect(await name(middle, box.y + box.height + 0.5)).toBe('Example off')
    expect(await hit(middle, box.y - 2)).toBeNull()
    expect(await hit(middle, box.y + box.height + 2)).toBeNull()
  })

  test('sits in a 32px row of Idle, which is what its hit box needs', async ({ gallery }) => {
    const rows = gallery.page.getByTestId('rows-light')
    const lines = await rows.locator('.gallery__line').all()

    for (const line of lines) {
      const box = await line.boundingBox()
      expect(box?.height).toBe(32)
      const pin = await line.getByRole('switch').boundingBox()
      // Centred: the box of the lever leaves 1px above and below, which its hit box takes.
      expect((pin?.y ?? 0) - (box?.y ?? 0)).toBe(1)
    }
    const [first, second] = await Promise.all(lines.map((line) => line.boundingBox()))
    expect((second?.y ?? 0) - (first?.y ?? 0)).toBe(32)
  })

  test('is not selectable text, and does not pan the page under a drag', async ({ gallery }) => {
    const pin = pinIn(gallery.page, 'light', 'sm', 'off')

    expect(await css(pin, 'touch-action')).toBe('none')
    expect(await css(pin, 'user-select')).toBe('none')
    expect(await css(pin, 'cursor')).toBe('pointer')
  })

  test('shows the constants that the script reads, on the control itself', async ({ gallery }) => {
    const pin = pinIn(gallery.page, 'light', 'sm', 'off')

    expect((await css(pin, '--pin-throw')).trim()).toBe('26')
    expect((await css(pin, '--pin-preload')).trim()).toBe('4')
    expect((await css(pin, '--pin-drag-slop')).trim()).toBe('3px')
    expect((await css(pin, '--pin-rubber-band')).trim()).toBe('0.55')
  })
})

test.describe('PinSwitch: the sprites of the theme (DESIGN_SPEC 3.5)', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  for (const theme of THEMES) {
    const base = theme === 'light' ? 'alav-base-w' : 'alav-base-d'

    test(`${theme}: the base and the lit base of the ${theme} theme, the one pin of both`, async ({
      gallery,
    }) => {
      const pin = pinIn(gallery.page, theme, 'sm', 'off')

      expect(await css(pin.locator('.pin-switch__base'), 'background-image')).toContain(
        `/keycaps/hw/${base}.webp`,
      )
      expect(await css(pin.locator('.pin-switch__light'), 'background-image')).toContain(
        `/keycaps/hw/${base}-on.webp`,
      )
      expect(await css(pin.locator('.pin-switch__arm'), 'background-image')).toContain(
        '/keycaps/hw/alav-pino.webp',
      )
    })
  }

  test('the sprites are 192px squares, so that they lie on one another', async ({ gallery }) => {
    const { page } = gallery
    const pin = pinIn(page, 'dark', 'md', 'on')
    const urls = await Promise.all(
      ['.pin-switch__arm', '.pin-switch__base', '.pin-switch__light'].map(async (layer) => {
        const image = await css(pin.locator(layer), 'background-image')
        return /url\("([^"]+)"\)/.exec(image)?.[1] ?? ''
      }),
    )

    const sizes = await page.evaluate(
      (sources) =>
        Promise.all(
          sources.map(async (src) => {
            const picture = new Image()
            picture.src = src
            await picture.decode()
            return [picture.naturalWidth, picture.naturalHeight]
          }),
        ),
      urls,
    )
    expect(sizes).toEqual(Array.from({ length: 3 }, () => [192, 192]))
  })

  test('follows the OS theme when no ancestor sets data-theme', async ({ gallery }) => {
    const { page } = gallery
    await page.evaluate(() => {
      for (const panel of document.querySelectorAll('[data-theme]')) {
        panel.removeAttribute('data-theme')
      }
    })
    const image = pinIn(page, 'light', 'sm', 'off').locator('.pin-switch__base')

    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => css(image, 'background-image')).toContain('/alav-base-d.webp')

    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => css(image, 'background-image')).toContain('/alav-base-w.webp')
  })

  test('draws the contact shadows of the tokens: the base of the theme, and the arm', async ({
    gallery,
  }) => {
    const light = pinIn(gallery.page, 'light', 'sm', 'on')
    const dark = pinIn(gallery.page, 'dark', 'sm', 'on')

    expect(await css(light.locator('.pin-switch__base'), 'filter')).toBe(
      'drop-shadow(rgba(0, 0, 0, 0.28) 0px 3px 3px)',
    )
    expect(await css(dark.locator('.pin-switch__base'), 'filter')).toBe(
      'drop-shadow(rgba(255, 255, 255, 0.3) 0px 0px 0.6px) drop-shadow(rgba(0, 0, 0, 0.5) 0px 3px 4px)',
    )
    expect(await css(light.locator('.pin-switch__arm'), 'filter')).toBe(
      'drop-shadow(rgba(0, 0, 0, 0.22) 0px 2px 2px)',
    )
  })
})

test.describe('PinSwitch: a click, a drag and the keys (DESIGN_SPEC 3.5)', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  test('rests at -26° off and +26° on, with the slit out and lit', async ({ gallery }) => {
    const { page } = gallery
    const off = pinIn(page, 'light', 'md', 'off')
    const on = pinIn(page, 'light', 'md', 'on')

    expect(await armAngle(off)).toBeCloseTo(-26, 1)
    expect(await lightOf(off)).toBe(0)
    expect(await armAngle(on)).toBeCloseTo(26, 1)
    await expect.poll(() => lightOf(on)).toBe(1)
  })

  test('springs across on a click: the state is the new one at once, the light comes on late', async ({
    gallery,
  }) => {
    const pin = pinIn(gallery.page, 'light', 'sm', 'off')
    await recordAngles(pin)

    await pin.click()
    await expect(pin).toBeChecked()
    await expect.poll(() => armAngle(pin)).toBeCloseTo(26, 1)
    await expect.poll(() => lightOf(pin)).toBe(1)

    // The arm went through the middle, frame by frame: no jump from one side to the other.
    const angles = await readAngles(pin)
    expect(angles.some((angle) => angle > -20 && angle < 20)).toBe(true)
    // The press gave toward on before the release (it is never further off than -26).
    expect(Math.min(...angles)).toBeGreaterThan(-26.5)
  })

  test('jumps under reduced motion', async ({ gallery }) => {
    const { page } = gallery
    await emulate(page, { reducedMotion: 'reduce' })
    const pin = pinIn(page, 'light', 'sm', 'off')

    await pin.click()
    await expect(pin).toBeChecked()
    await nextFrames(page, 1)

    expect(await armAngle(pin)).toBeCloseTo(26, 1)
    expect(await lightOf(pin)).toBe(1)
  })

  for (const key of ['Space', 'Enter']) {
    test(`flips at once, with no motion, on ${key}`, async ({ gallery }) => {
      const { page } = gallery
      const pin = pinIn(page, 'dark', 'md', 'off')
      await focusByKeyboard(page, pin)

      await page.keyboard.press(key)
      await expect(pin).toBeChecked()
      await nextFrames(page, 1)
      expect(await armAngle(pin)).toBeCloseTo(26, 1)
      expect(await lightOf(pin)).toBe(1)

      await page.keyboard.press(key)
      await expect(pin).not.toBeChecked()
      await nextFrames(page, 1)
      expect(await armAngle(pin)).toBeCloseTo(-26, 1)
      expect(await lightOf(pin)).toBe(0)
    })
  }

  test('follows the pointer 1:1 while dragged, and lands on the side it is let go on', async ({
    gallery,
  }) => {
    const { page } = gallery
    const pin = pinIn(page, 'light', 'md', 'off')
    const { x, y } = await centerOf(pin)

    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 4, y, { steps: 2 })
    await page.mouse.move(x + 12, y, { steps: 4 })
    // The drag starts (at 4px) from where the arm is: between -26° and the -22° of the press.
    // From there, 8px over the 25.8px from the pivot to the knurl of md: 17.8°.
    const turned = (8 / (0.4029 * 64)) * (180 / Math.PI)
    const angle = await armAngle(pin)
    expect(angle).toBeGreaterThan(-26 + turned - 0.5)
    expect(angle).toBeLessThan(-22 + turned + 0.5)
    await expect(pin).not.toBeChecked()

    await page.mouse.move(x + 30, y, { steps: 4 })
    await restPointer(page)
    await page.mouse.up()

    await expect(pin).toBeChecked()
    await expect.poll(() => armAngle(pin)).toBeCloseTo(26, 1)
    // The click that comes with the release does not toggle it back.
    await expect(pin).toBeChecked()
  })

  test('springs back when a slow drag does not cross the middle', async ({ gallery }) => {
    const { page } = gallery
    const pin = pinIn(page, 'light', 'md', 'on')
    const { x, y } = await centerOf(pin)

    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 10, y, { steps: 4 })
    await restPointer(page)
    await page.mouse.up()

    await expect(pin).toBeChecked()
    await expect.poll(() => armAngle(pin)).toBeCloseTo(26, 1)
  })

  test('keeps following the drag when the pointer leaves the switch', async ({ gallery }) => {
    const { page } = gallery
    const pin = pinIn(page, 'light', 'sm', 'off')
    const { x, y } = await centerOf(pin)

    await page.mouse.move(x, y)
    await page.mouse.down()
    // Far to the right and down: out of the switch, which has the pointer captured.
    await page.mouse.move(x + 300, y + 40, { steps: 6 })
    // The rubber band holds it short of twice the throw.
    const angle = await armAngle(pin)
    expect(angle).toBeGreaterThan(26)
    expect(angle).toBeLessThan(52)
    await page.mouse.up()

    await expect(pin).toBeChecked()
  })

  test('is a tap when the press travels less than 3px', async ({ gallery }) => {
    const { page } = gallery
    const pin = pinIn(page, 'light', 'sm', 'off')
    const { x, y } = await centerOf(pin)

    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 2, y + 5)
    await expect(pin).not.toBeChecked()
    await page.mouse.up()

    await expect(pin).toBeChecked()
  })
})

test.describe('PinSwitch: focus and disabled (DESIGN_SPEC 3.5, 6)', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  test('draws the ring 2px, 2px outside the box, in the focus color of the theme', async ({
    gallery,
  }) => {
    const { page } = gallery
    for (const [theme, color] of [
      ['light', 'rgb(47, 107, 255)'],
      ['dark', 'rgb(92, 139, 255)'],
    ] as const) {
      const pin = pinIn(page, theme, 'sm', 'focus')
      await focusByKeyboard(page, pin)

      expect(await css(pin, 'outline-style')).toBe('solid')
      expect(await px(pin, 'outline-width')).toBe(2)
      expect(await px(pin, 'outline-offset')).toBe(2)
      expect(await css(pin, 'outline-color')).toBe(color)
      await pin.blur()
      expect(await css(pin, 'outline-style')).toBe('none')
    }
  })

  test('draws no ring when the switch is clicked', async ({ gallery }) => {
    const pin = pinIn(gallery.page, 'light', 'sm', 'off')

    await pin.click()

    expect(await css(pin, 'outline-style')).toBe('none')
  })

  test('fades a disabled switch to 40% with its light out, and nothing moves it', async ({
    gallery,
  }) => {
    const { page } = gallery
    const pin = pinIn(page, 'light', 'sm', 'disabled-off')
    const onButOut = pinIn(page, 'light', 'sm', 'disabled-on')

    expect(await pin.isDisabled()).toBe(true)
    expect(await css(pin, 'opacity')).toBe('0.4')
    expect(await css(pin, 'cursor')).toBe('default')
    // On, but unavailable: the lever says on, the slit stays out.
    expect(await armAngle(onButOut)).toBeCloseTo(26, 1)
    expect(await lightOf(onButOut)).toBe(0)

    const { x, y } = await centerOf(pin)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 30, y, { steps: 4 })
    await page.mouse.up()
    await pin.click({ force: true })
    await pin.focus()
    await page.keyboard.press('Space')

    await expect(pin).not.toBeChecked()
    expect(await armAngle(pin)).toBeCloseTo(-26, 1)
  })

  test('is a tab stop in the order of the page, and a disabled one is not', async ({ gallery }) => {
    const { page } = gallery
    await page.keyboard.press('Tab')
    const seen: string[] = []
    for (let step = 0; step < 6; step += 1) {
      seen.push(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''))
      await page.keyboard.press('Tab')
    }

    expect(seen.slice(0, 2)).toEqual(['Example off', 'Example on'])
    // The two disabled ones of the row are skipped.
    expect(seen[2]).toBe('Example focus')
    expect(seen).not.toContain('Unavailable off')
  })
})

// ---------------------------------------------------------------------------------------------
// Knob (DESIGN_SPEC 3.10)
// ---------------------------------------------------------------------------------------------

test.describe('Knob: the box and the sheet', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  test('is size + 56px tall, with a 52px dial (56 for lg) a little below the middle', async ({
    gallery,
  }) => {
    const { page } = gallery
    for (const [id, size] of [
      ['unit-countdown-light', 52],
      ['unit-theme-dark', 52],
      ['unit-format-light', 56],
    ] as const) {
      const knob = page.getByTestId(id).locator('.knob')
      const dial = dialOf(page.getByTestId(id))
      const box = await knob.boundingBox()
      const dialBox = await dial.boundingBox()

      expect(box?.height, id).toBe(size + 56)
      expect(dialBox?.width, id).toBe(size)
      expect(dialBox?.height, id).toBe(size)
      // The center of the dial is at 54% of the box, and in its middle across.
      expect((dialBox?.y ?? 0) + size / 2, id).toBeCloseTo((box?.y ?? 0) + 0.54 * (size + 56), 1)
      expect((dialBox?.x ?? 0) + size / 2, id).toBeCloseTo((box?.x ?? 0) + (box?.width ?? 0) / 2, 1)
    }
  })

  test('draws two layers of the one sheet of 31 frames, reaching 14% beyond the dial', async ({
    gallery,
  }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-theme-light')
    const frames = await unit.locator('.knob__frame').all()
    const dial = await dialOf(unit).boundingBox()

    expect(frames).toHaveLength(2)
    for (const frame of frames) {
      expect(await css(frame, 'background-image')).toContain('/keycaps/hw/nk-crista-sheet.webp')
      expect(await css(frame, 'background-size')).toBe('3100% 100%')
      expect(await css(frame, 'background-repeat')).toBe('no-repeat')
      const box = await frame.boundingBox()
      expect(box?.width).toBeCloseTo(52 * 1.28, 1)
      expect(box?.height).toBeCloseTo(52 * 1.28, 1)
      expect((box?.x ?? 0) + (box?.width ?? 0) / 2).toBeCloseTo(
        (dial?.x ?? 0) + (dial?.width ?? 0) / 2,
        1,
      )
    }
    const url = /url\("([^"]+)"\)/.exec(await css(frames[0] as Locator, 'background-image'))?.[1]
    const size = await page.evaluate(async (src) => {
      const picture = new Image()
      picture.src = src ?? ''
      await picture.decode()
      return [picture.naturalWidth, picture.naturalHeight]
    }, url)
    // 31 frames of 176px, side by side.
    expect(size).toEqual([5456, 176])
  })

  test('shows two thirds of the way between frames 11 and 12 for the second of four values', async ({
    gallery,
  }) => {
    // The preview of the Knob in the design system: 36.6667%, 40%, opacity .667.
    const now = await drawn(gallery.page.getByTestId('unit-countdown-light'))

    expect(now.lower).toBeCloseTo(36.6667, 3)
    expect(now.upper).toBeCloseTo(40, 3)
    expect(now.mix).toBeCloseTo(0.667, 2)
  })

  test('has the angle of every detent: 140 degrees for three values, 200 for four', async ({
    gallery,
  }) => {
    const { page } = gallery
    for (const index of [0, 1, 2]) {
      await expectDrawnAt(page.getByTestId(`detent3-light-${String(index)}`), index, 3)
    }
    for (const index of [0, 1, 2, 3]) {
      await expectDrawnAt(page.getByTestId(`detent4-dark-${String(index)}`), index, 4)
    }
  })

  test('shows the constants that the script reads, on the control itself', async ({ gallery }) => {
    const knob = gallery.page.getByTestId('unit-theme-light').locator('.knob')
    const values = Object.fromEntries(
      await Promise.all(
        [
          '--knob-frames',
          '--knob-angle-start',
          '--knob-angle-step',
          '--knob-sweep-3',
          '--knob-sweep-4',
          '--knob-drag-per-detent',
          '--knob-spring-period',
          '--knob-rubber-band',
        ].map(async (name) => [name, (await css(knob, name)).trim()] as const),
      ),
    )

    expect(values).toEqual({
      '--knob-frames': '31',
      '--knob-angle-start': '-150',
      '--knob-angle-step': '10',
      '--knob-sweep-3': '140',
      '--knob-sweep-4': '200',
      '--knob-drag-per-detent': '36px',
      '--knob-spring-period': '300ms',
      '--knob-rubber-band': '0.55',
    })
  })

  test('draws the shadow of the theme: one contact shadow, and a rim light on dark', async ({
    gallery,
  }) => {
    const { page } = gallery

    expect(await css(dialOf(page.getByTestId('unit-theme-light')), 'filter')).toBe(
      'drop-shadow(rgba(0, 0, 0, 0.32) 0px 4px 4px)',
    )
    expect(await css(dialOf(page.getByTestId('unit-theme-dark')), 'filter')).toBe(
      'drop-shadow(rgba(255, 255, 255, 0.42) 0px 0px 0.6px) drop-shadow(rgba(0, 0, 0, 0.55) 0px 4px 5px)',
    )
  })

  test('does not scroll the page under a drag, and shows the grab cursor', async ({ gallery }) => {
    const dial = dialOf(gallery.page.getByTestId('unit-theme-light'))

    expect(await css(dial, 'touch-action')).toBe('none')
    expect(await css(dial, 'cursor')).toBe('grab')
  })
})

// The dots and labels of DESIGN_SPEC 3.10, at the places of the design system
// (docs/design/design-system/project/components/Knob/preview.html).
test.describe('Knob: the dots and the labels', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  interface Place {
    readonly x: number
    readonly y: number
  }

  // [dx, dy] from the center of the dial, for the dot (half the dial plus 7) and the label (plus
  // 11), and the label's anchor as the translate says it: which edge of its box sits at the point.
  const COUNTDOWN = {
    dots: [
      [-32.5, 5.7],
      [-18.1, -27.6],
      [18.1, -27.6],
      [32.5, 5.7],
    ],
    labels: [
      { at: [-36.4, 6.4], right: true, middle: true },
      { at: [-20.3, -30.9], right: true, middle: false },
      { at: [20.3, -30.9], right: false, middle: false },
      { at: [36.4, 6.4], right: false, middle: true },
    ],
  } as const

  test('puts the dots and labels of four values where the design system does', async ({
    gallery,
  }) => {
    const unit = gallery.page.getByTestId('unit-countdown-light')
    const dial = await dialOf(unit).boundingBox()
    if (dial === null) throw new Error('The dial is not on screen.')
    const center: Place = { x: dial.x + dial.width / 2, y: dial.y + dial.height / 2 }

    const dots = await unit.locator('.knob__tick').all()
    for (const [index, dot] of dots.entries()) {
      const box = await dot.boundingBox()
      const [dx, dy] = COUNTDOWN.dots[index] ?? [0, 0]
      expect(box?.width).toBe(3)
      expect((box?.x ?? 0) + 1.5, `dot ${String(index)} x`).toBeCloseTo(center.x + dx, 0)
      expect((box?.y ?? 0) + 1.5, `dot ${String(index)} y`).toBeCloseTo(center.y + dy, 0)
    }

    const labels = await unit.locator('.knob__label').all()
    for (const [index, label] of labels.entries()) {
      const box = await label.boundingBox()
      const want = COUNTDOWN.labels[index]
      if (box === null || want === undefined) throw new Error(`label ${String(index)} is missing`)
      // translate(-100%, ...) puts the right edge of the box at the point, translate(0, ...) the
      // left edge; -50% puts the middle of the box there, -92% a little above its bottom.
      const x = want.right ? box.x + box.width : box.x
      const y = want.middle ? box.y + box.height / 2 : box.y + box.height * 0.92
      expect(x, `label ${String(index)} x`).toBeCloseTo(center.x + want.at[0], 0)
      expect(y, `label ${String(index)} y`).toBeCloseTo(center.y + want.at[1], 0)
    }
  })

  test('sets the labels in Sora 11px, the current one 600 in the primary color', async ({
    gallery,
  }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-countdown-light')
    const [off, three] = await unit.locator('.knob__label').all()

    for (const label of [off, three] as Locator[]) {
      expect(await css(label, 'font-size')).toBe('11px')
      expect(await css(label, 'font-family')).toMatch(/^Sora/)
      expect(await css(label, 'white-space')).toBe('nowrap')
      expect(await px(label, 'min-height')).toBe(24)
    }
    expect(await css(off as Locator, 'font-weight')).toBe('400')
    expect(await css(off as Locator, 'color')).toBe('rgb(94, 94, 99)')
    expect(await css(three as Locator, 'font-weight')).toBe('600')
    expect(await css(three as Locator, 'color')).toBe('rgb(28, 28, 30)')
    // And in dark, from the tokens of the theme.
    const darkThree = page.getByTestId('unit-countdown-dark').locator('.knob__label').nth(1)
    expect(await css(darkThree, 'color')).toBe('rgb(242, 242, 244)')
  })

  test('draws the dots 3px wide at 55% in the color of the text', async ({ gallery }) => {
    const dot = gallery.page.getByTestId('unit-theme-light').locator('.knob__tick').first()

    expect(await css(dot, 'opacity')).toBe('0.55')
    expect(await css(dot, 'border-top-left-radius')).toBe('50%')
    expect(await css(dot, 'background-color')).toBe('rgb(94, 94, 99)')
  })

  test('underlines a label under a fine pointer', async ({ gallery }) => {
    const label = gallery.page.getByTestId('unit-theme-light').locator('.knob__label').nth(2)
    expect(await css(label, 'text-decoration-line')).toBe('none')

    await label.hover()

    await expect.poll(() => css(label, 'text-decoration-line')).toBe('underline')
    expect(await css(label, 'color')).toBe('rgb(28, 28, 30)')
  })

  for (const [name, query] of [
    ['English', ''],
    ['Brazilian Portuguese', '?lang=pt-BR'],
  ] as const) {
    test(`keeps every label off the dial and off the other labels (${name})`, async ({
      gallery,
    }) => {
      const page = await gallery.open(query)
      const units = await page.locator('.knob').all()
      expect(units.length).toBeGreaterThan(20)

      for (const unit of units) {
        const boxes = await unit.evaluate((element) => {
          const rect = (target: Element) => {
            const { x, y, width, height } = target.getBoundingClientRect()
            return { x, y, width, height }
          }
          return {
            name: element.querySelector('[role="slider"]')?.getAttribute('aria-label') ?? '',
            dial: rect(element.querySelector('.knob__dial') as Element),
            labels: [...element.querySelectorAll('.knob__label')].map(rect),
          }
        })
        const overlap = (
          a: { x: number; y: number; width: number; height: number },
          b: { x: number; y: number; width: number; height: number },
        ): boolean =>
          a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

        boxes.labels.forEach((label, index) => {
          expect(
            overlap(label, boxes.dial),
            `${boxes.name}: label ${String(index)} on the dial`,
          ).toBe(false)
          boxes.labels.slice(index + 1).forEach((other, offset) => {
            expect(
              overlap(label, other),
              `${boxes.name}: labels ${String(index)} and ${String(index + 1 + offset)}`,
            ).toBe(false)
          })
        })
      }
    })
  }

  test('keeps the longest Brazilian label in view: the left label of the dial reaches 33px out of its 150px unit', async ({
    gallery,
  }) => {
    const page = await gallery.open('?lang=pt-BR')
    const unit = page.getByTestId('unit-theme-light')
    const box = await unit.boundingBox()
    const label = await unit.locator('.knob__label').first().boundingBox()

    // A finding for the Settings view (UI-10): the first label of a three-value knob is the widest.
    // "Automático" overhangs the unit by about 33px, which a 328px panel with two 150px units and
    // a 28px gap absorbs, and a shorter word ("Auto") absorbs with room to spare.
    const overhang = (box?.x ?? 0) - (label?.x ?? 0)
    expect(overhang).toBeGreaterThan(0)
    expect(overhang).toBeLessThan(40)
  })
})

test.describe('Knob: the keyboard (DESIGN_SPEC 3.10, 6)', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  test('is the one tab stop of the control, with the ring 2px, 8px out, in the focus color', async ({
    gallery,
  }) => {
    const { page } = gallery
    for (const [theme, color] of [
      ['light', 'rgb(47, 107, 255)'],
      ['dark', 'rgb(92, 139, 255)'],
    ] as const) {
      const dial = dialOf(page.getByTestId(`unit-theme-${theme}`))
      await focusByKeyboard(page, dial)

      expect(await css(dial, 'outline-style')).toBe('solid')
      expect(await px(dial, 'outline-width')).toBe(2)
      expect(await px(dial, 'outline-offset')).toBe(8)
      expect(await css(dial, 'outline-color')).toBe(color)
      // The ring follows the circle of the dial.
      expect(await css(dial, 'border-top-left-radius')).toBe('50%')
      await dial.blur()
      expect(await css(dial, 'outline-style')).toBe('none')
    }
    for (const label of await page.getByTestId('unit-theme-light').locator('.knob__label').all()) {
      expect(await label.getAttribute('tabindex')).toBe('-1')
    }
  })

  test('draws no ring when the dial is clicked', async ({ gallery }) => {
    const dial = dialOf(gallery.page.getByTestId('unit-theme-light'))

    await dial.click()

    expect(await css(dial, 'outline-style')).toBe('none')
  })

  test('changes the value at once with the arrow keys, Home and End', async ({ gallery }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-countdown-light')
    const dial = dialOf(unit)
    await focusByKeyboard(page, dial)
    expect(await valueText(unit)).toBe('3 s')

    await page.keyboard.press('ArrowRight')
    // At once: the dial is drawn at the new detent before the next frame.
    expect(await valueText(unit)).toBe('5 s')
    await expectDrawnAt(unit, 2, 4)

    await page.keyboard.press('ArrowUp')
    expect(await valueText(unit)).toBe('10 s')
    await page.keyboard.press('ArrowUp')
    expect(await valueText(unit)).toBe('10 s')
    await page.keyboard.press('Home')
    expect(await valueText(unit)).toBe('off')
    await page.keyboard.press('ArrowLeft')
    expect(await valueText(unit)).toBe('off')
    await page.keyboard.press('ArrowDown')
    expect(await valueText(unit)).toBe('off')
    await page.keyboard.press('End')
    expect(await valueText(unit)).toBe('10 s')
    await expectDrawnAt(unit, 3, 4)
    await page.keyboard.press('ArrowDown')
    expect(await valueText(unit)).toBe('5 s')
    expect(await valueNow(unit)).toBe('2')
  })

  test('is read as a slider from 0 to the last value, with the label as its text', async ({
    gallery,
  }) => {
    const unit = gallery.page.getByTestId('unit-theme-light')
    const dial = dialOf(unit)

    expect(await dial.getAttribute('aria-valuemin')).toBe('0')
    expect(await dial.getAttribute('aria-valuemax')).toBe('2')
    expect(await dial.getAttribute('aria-valuenow')).toBe('0')
    expect(await dial.getAttribute('aria-valuetext')).toBe('Auto')
    await expect(gallery.page.getByRole('slider', { name: 'Theme' }).first()).toBeVisible()
  })
})

test.describe('Knob: the pointer (DESIGN_SPEC 3.10)', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  test('steps to the next value on a click, wraps from the last to the first, and settles', async ({
    gallery,
  }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-theme-light')
    const dial = dialOf(unit)

    await dial.click()
    expect(await valueText(unit)).toBe('Light')
    await settledAt(unit, 1, 3)
    await dial.click()
    expect(await valueText(unit)).toBe('Dark')
    await settledAt(unit, 2, 3)
    await dial.click()
    expect(await valueText(unit)).toBe('Auto')
    await settledAt(unit, 0, 3)
  })

  test('commits the value as soon as it is chosen, and the dial then settles on it', async ({
    gallery,
  }) => {
    const unit = gallery.page.getByTestId('unit-theme-light')

    await dialOf(unit).click()

    // The click has returned and the spring has not had half a second: the value is already said.
    expect(await valueText(unit)).toBe('Light')
    await settledAt(unit, 1, 3)
    expect(await valueText(unit)).toBe('Light')
  })

  test('turns 1:1 with the pointer: 36px are one value, to the right and up clockwise', async ({
    gallery,
  }) => {
    const { page } = gallery
    // Four values, at the second.
    const unit = page.getByTestId('unit-countdown-light')
    const from = await grabDial(page, dialOf(unit))

    await dragTo(page, from, 18, 0)
    await expectDrawnAt(unit, 1.5, 4)
    await dragTo(page, from, 36, 0)
    await expectDrawnAt(unit, 2, 4)
    await dragTo(page, from, 0, -36)
    await expectDrawnAt(unit, 2, 4)
    await dragTo(page, from, -36, 0)
    await expectDrawnAt(unit, 0, 4)
    await dragTo(page, from, 0, 36)
    await expectDrawnAt(unit, 0, 4)
    // Both axes add up: 54 to the right and 18 up are two values.
    await dragTo(page, from, 54, -18)
    await expectDrawnAt(unit, 3, 4)
    await page.mouse.up()
  })

  test('follows the dial with the labels and the accessible value, and commits at the release', async ({
    gallery,
  }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-theme-light')
    const from = await grabDial(page, dialOf(unit))

    await dragTo(page, from, 36, 0)
    expect(await valueText(unit)).toBe('Light')
    expect(await unit.locator('.knob__label.is-current').allInnerTexts()).toEqual(['Light'])
    await dragTo(page, from, 72, 0)
    expect(await valueText(unit)).toBe('Dark')

    await restPointer(page)
    await page.mouse.up()
    expect(await valueText(unit)).toBe('Dark')
    await settledAt(unit, 2, 3)
  })

  test('rubber-bands past the last value: the dial never gets a whole value past the end', async ({
    gallery,
  }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-theme-light')
    const dial = dialOf(unit)
    await dial.click()
    await settledAt(unit, 1, 3)
    await dial.click()
    await settledAt(unit, 2, 3)

    // Three values past the last: 108px of travel.
    const from = await grabDial(page, dial)
    await dragTo(page, from, 108, 0)
    await expectDrawnAt(unit, 2 + rubberBand(3, 0.55), 3)
    // And a long way past: it stays short of one more value.
    await dragTo(page, from, 1_000, 0)
    await expectDrawnAt(unit, 2 + rubberBand(1_000 / 36, 0.55), 3)

    await restPointer(page)
    await page.mouse.up()
    // Released: it springs back to the last value.
    expect(await valueText(unit)).toBe('Dark')
    await settledAt(unit, 2, 3)
  })

  test('rubber-bands past the first value, too', async ({ gallery }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-theme-light')
    const from = await grabDial(page, dialOf(unit))

    await dragTo(page, from, -72, 0)

    await expectDrawnAt(unit, rubberBand(-2, 0.55), 3)
    await restPointer(page)
    await page.mouse.up()
    expect(await valueText(unit)).toBe('Auto')
    await settledAt(unit, 0, 3)
  })

  test('lands on the nearest value when the pointer rests before the release', async ({
    gallery,
  }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-countdown-light')

    // From the second value, 24px up is two thirds of a value: the third.
    const from = await grabDial(page, dialOf(unit))
    await dragTo(page, from, 0, -24)
    await restPointer(page)
    await page.mouse.up()

    expect(await valueText(unit)).toBe('5 s')
    await settledAt(unit, 2, 4)
  })

  test('takes over from the angle it has when it is grabbed in mid-flight', async ({ gallery }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-theme-light')
    const dial = dialOf(unit)
    await dial.click()
    // Wait for the spring to be under way, then grab it.
    await expect
      .poll(async () => (await drawn(unit)).lower, { timeout: 3_000 })
      .toBeGreaterThan(26.7)
    await grabDial(page, dial)

    // Held, the dial stands where the grab found it, for as many frames as one likes.
    const caught = await drawn(unit)
    await nextFrames(page, 4)
    const later = await drawn(unit)
    expect(later.lower).toBeCloseTo(caught.lower, 3)
    expect(later.mix).toBeCloseTo(caught.mix, 3)

    // The release is a click, which steps on from the value the dial was heading for (the second):
    // two quick clicks are two steps, wherever the first one had got to.
    await page.mouse.up()
    expect(await valueText(unit)).toBe('Dark')
    await settledAt(unit, 2, 3)
  })

  test('goes to a value when its label is clicked, and the arrow keys work from there', async ({
    gallery,
  }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-theme-light')

    await unit.getByRole('button', { name: 'Dark' }).click()

    expect(await valueText(unit)).toBe('Dark')
    await settledAt(unit, 2, 3)
    await expect(dialOf(unit)).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    expect(await valueText(unit)).toBe('Light')
  })

  test('presses to scale(.97) over 120ms with the strong ease-out, while the pointer is down', async ({
    gallery,
  }) => {
    const { page } = gallery
    const unit = page.getByTestId('unit-theme-light')
    const dial = dialOf(unit)
    expect(await css(dial, 'transition-property')).toBe('transform')
    expect(await css(dial, 'transition-duration')).toBe('0.12s')
    expect(await css(dial, 'transition-timing-function')).toBe('cubic-bezier(0.23, 1, 0.32, 1)')

    await grabDial(page, dial)

    await expect.poll(() => css(dial, 'transform')).toBe('matrix(0.97, 0, 0, 0.97, 0, 0)')
    expect(await css(dial, 'cursor')).toBe('grabbing')
    await page.mouse.up()
    await expect.poll(() => css(dial, 'transform')).toBe('none')
  })

  test('keeps the press while the pointer is dragged out of the dial', async ({ gallery }) => {
    const { page } = gallery
    const dial = dialOf(page.getByTestId('unit-theme-light'))
    const from = await grabDial(page, dial)

    await dragTo(page, from, 200, 10)

    await expect.poll(() => css(dial, 'transform')).toBe('matrix(0.97, 0, 0, 0.97, 0, 0)')
    await page.mouse.up()
  })
})

// ---------------------------------------------------------------------------------------------
// disabled, reduced motion, forced colors (DESIGN_SPEC 6)
// ---------------------------------------------------------------------------------------------

test.describe('Knob: disabled', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  test('fades to 40%, leaves the tab order, and nothing turns it', async ({ gallery }) => {
    const { page } = gallery
    const unit = page.getByTestId('locked-light')
    const dial = dialOf(unit)

    expect(await css(unit.locator('.knob'), 'opacity')).toBe('0.4')
    expect(await dial.getAttribute('aria-disabled')).toBe('true')
    expect(await dial.getAttribute('tabindex')).toBeNull()
    expect(await css(dial, 'cursor')).toBe('default')

    await dial.click({ force: true })
    await unit.getByRole('button', { name: 'Dark' }).click({ force: true })
    expect(await valueText(unit)).toBe('Light')
    expect(await unit.locator('.knob__label').first().isDisabled()).toBe(true)
  })
})

test.describe('accessibility modes (DESIGN_SPEC 6)', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  test('makes every change of the knob instant under reduced motion, the press included', async ({
    gallery,
  }) => {
    const { page } = gallery
    await emulate(page, { reducedMotion: 'reduce' })
    const unit = page.getByTestId('unit-theme-light')
    const dial = dialOf(unit)

    await expect.poll(() => css(dial, 'transition-property')).toBe('none')
    await dial.click()
    // Not a poll: the dial is at the detent as soon as the click is over.
    expect(await valueText(unit)).toBe('Light')
    await expectDrawnAt(unit, 1, 3)
    await unit.getByRole('button', { name: 'Dark' }).click()
    await expectDrawnAt(unit, 2, 3)

    const { x, y } = await centerOf(dial)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 36, y)
    await expectDrawnAt(unit, 1, 3)
    await restPointer(page)
    await page.mouse.up()
    await expectDrawnAt(unit, 1, 3)
  })

  test('keeps the sprites, and names the system colors for the text, the dots and the ring, under forced colors', async ({
    gallery,
  }) => {
    const { page } = gallery
    await page.emulateMedia({ forcedColors: 'active' })
    const unit = page.getByTestId('unit-theme-light')
    const dial = dialOf(unit)
    const color = (name: string) =>
      page.evaluate((value) => {
        const probe = document.createElement('i')
        probe.style.color = value
        document.body.append(probe)
        const resolved = getComputedStyle(probe).color
        probe.remove()
        return resolved
      }, name)

    // The picture stays, and so does the pin.
    await expect
      .poll(() => css(unit.locator('.knob__frame').first(), 'forced-color-adjust'))
      .toBe('none')
    expect(await css(unit.locator('.knob__frame').first(), 'background-image')).toContain(
      'nk-crista-sheet.webp',
    )
    const pin = pinIn(page, 'light', 'sm', 'on').locator('.pin-switch__art')
    expect(await css(pin, 'forced-color-adjust')).toBe('none')
    expect(await css(pin.locator('.pin-switch__base'), 'background-image')).toContain(
      'alav-base-w.webp',
    )

    // The text and the dots are the palette of the user.
    const canvasText = await color('CanvasText')
    const labels = unit.locator('.knob__label')
    expect(await css(labels.first(), 'color')).toBe(canvasText)
    expect(await css(labels.nth(2), 'color')).toBe(canvasText)
    expect(await css(unit.locator('.knob__tick').first(), 'background-color')).toBe(canvasText)
    // The current label is still told by its weight.
    expect(await css(labels.first(), 'font-weight')).toBe('600')
    expect(await css(labels.nth(2), 'font-weight')).toBe('400')

    // The ring is the selection color.
    await focusByKeyboard(page, dial)
    expect(await css(dial, 'outline-color')).toBe(await color('Highlight'))
    expect(await px(dial, 'outline-width')).toBe(2)
    const pinOn = pinIn(page, 'light', 'sm', 'focus')
    await focusByKeyboard(page, pinOn)
    expect(await css(pinOn, 'outline-color')).toBe(await color('Highlight'))
  })

  test('draws something where the pin and the dial are under forced colors', async ({
    gallery,
  }) => {
    const { page } = gallery
    await page.emulateMedia({ forcedColors: 'active' })

    for (const id of [
      'pin-light-md-on',
      'pin-light-md-off',
      'unit-theme-light',
      'unit-countdown-light',
    ]) {
      const cell = page.getByTestId(id)
      await cell.scrollIntoViewIfNeeded()
      const rgba = await rgbaOf(page, await cell.screenshot())
      const corner = [rgba[0], rgba[1], rgba[2]]
      let ink = 0
      for (let index = 0; index < rgba.length; index += 4) {
        if (
          Math.abs((rgba[index] ?? 0) - (corner[0] ?? 0)) > 24 ||
          Math.abs((rgba[index + 1] ?? 0) - (corner[1] ?? 0)) > 24 ||
          Math.abs((rgba[index + 2] ?? 0) - (corner[2] ?? 0)) > 24
        ) {
          ink += 1
        }
      }
      expect(ink, id).toBeGreaterThan(100)
    }
  })

  test('draws the pin in the other theme from the sprites of that theme, forced colors or not', async ({
    gallery,
  }) => {
    const { page } = gallery
    await page.emulateMedia({ forcedColors: 'active' })

    const dark = pinIn(page, 'dark', 'sm', 'on').locator('.pin-switch__base')
    expect(await css(dark, 'background-image')).toContain('alav-base-d.webp')
  })
})

/** The pixels of a PNG as RGBA numbers, decoded in the page (the spec has no image library). */
function rgbaOf(page: Page, picture: Buffer): Promise<number[]> {
  return page.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('No 2d canvas.')
    context.drawImage(image, 0, 0)
    return [...context.getImageData(0, 0, canvas.width, canvas.height).data]
  }, picture.toString('base64'))
}

// ---------------------------------------------------------------------------------------------
// axe (05-test-strategy.md section 10)
// ---------------------------------------------------------------------------------------------

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

test.describe('accessibility scan of the hardware gallery', () => {
  for (const [label, query] of [
    ['English', ''],
    ['Brazilian Portuguese', '?lang=pt-BR'],
  ] as const) {
    test(`finds no WCAG 2.2 AA violation in either theme (${label})`, async ({ gallery }) => {
      const page = await gallery.open(query)

      // Legacy mode: the default one opens a second page to finish the run, and an Electron window
      // cannot (Target.createTarget is not supported). `label-content-name-mismatch` is an
      // experimental rule that a scan by tag leaves out: it is switched on here, because a switch
      // is named by the text of its row and the rule is how that is checked.
      const results = await new AxeBuilder({ page })
        .setLegacyMode()
        .withTags(WCAG_TAGS)
        .options({ rules: { 'label-content-name-mismatch': { enabled: true } } })
        .analyze()

      expect(
        results.violations.map((violation) => ({
          id: violation.id,
          impact: violation.impact,
          nodes: violation.nodes.map((node) => node.target),
        })),
      ).toEqual([])
      // The scan really did look at the controls.
      const checked = results.passes.map((pass) => pass.id)
      expect(checked).toContain('aria-input-field-name')
      expect(checked).toContain('button-name')
    })
  }

  test('the same in the reduced-motion and the forced-colors drawing', async ({ gallery }) => {
    const { page } = gallery
    for (const media of [{ reducedMotion: 'reduce' }, { forcedColors: 'active' }] as const) {
      await page.emulateMedia(media)
      const results = await new AxeBuilder({ page }).setLegacyMode().withTags(WCAG_TAGS).analyze()

      expect(results.violations.map((violation) => violation.id)).toEqual([])
    }
  })

  test('ends every run of the page with no violation of the policy', async ({ gallery }) => {
    const page = await gallery.open()
    await pinIn(page, 'light', 'sm', 'off').click()
    await dialOf(page.getByTestId('unit-theme-light')).click()
    await expect.poll(() => valueText(page.getByTestId('unit-theme-light'))).toBe('Light')
    await settledAt(page.getByTestId('unit-theme-light'), 1, 3)

    expect(await violations(page)).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// baselines (05-test-strategy.md section 9): one per control and state, in both themes
// ---------------------------------------------------------------------------------------------

test.describe('visual baselines', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  for (const theme of THEMES) {
    test(`${theme} pin switch: off, on, disabled and focus, in both sizes`, async ({ gallery }) => {
      const { page } = gallery
      for (const size of PIN_SIZES) {
        for (const state of PIN_STATES) {
          const cell = page.getByTestId(`pin-${theme}-${size}-${state}`)
          if (state === 'focus') await focusByKeyboard(page, cell.getByRole('switch'))

          await expect(cell).toHaveScreenshot(`pin-${theme}-${size}-${state}.png`, SHOT)

          if (state === 'focus') await cell.getByRole('switch').blur()
        }
      }
    })

    test(`${theme} pin switch: the rows of Idle and the channels of Sources`, async ({
      gallery,
    }) => {
      const { page } = gallery
      for (const id of [`rows-${theme}`, `channels-${theme}`]) {
        await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`, SHOT)
      }
    })

    test(`${theme} knob: the two of Settings, the one of Done and the disabled one`, async ({
      gallery,
    }) => {
      const { page } = gallery
      for (const id of [
        `unit-countdown-${theme}`,
        `unit-theme-${theme}`,
        `unit-format-${theme}`,
        `locked-${theme}`,
      ]) {
        await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`, SHOT)
      }
    })

    test(`${theme} knob: every detent of three values and of four`, async ({ gallery }) => {
      const { page } = gallery
      const ids = [
        ...[0, 1, 2].map((index) => `detent3-${theme}-${String(index)}`),
        ...[0, 1, 2, 3].map((index) => `detent4-${theme}-${String(index)}`),
      ]
      for (const id of ids) {
        await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`, SHOT)
      }
    })

    test(`${theme} knob: focus, and the press`, async ({ gallery }) => {
      const { page } = gallery
      const unit = page.getByTestId(`unit-theme-${theme}`)
      const dial = dialOf(unit)

      await focusByKeyboard(page, dial)
      await expect(unit).toHaveScreenshot(`knob-focus-${theme}.png`, SHOT)
      await dial.blur()

      const { x, y } = await centerOf(dial)
      await page.mouse.move(x, y)
      await page.mouse.down()
      await expect.poll(() => css(dial, 'transform')).toBe('matrix(0.97, 0, 0, 0.97, 0, 0)')
      await expect(unit).toHaveScreenshot(`knob-pressed-${theme}.png`, SHOT)
      await page.mouse.up()
    })

    test(`${theme}: reduced motion and forced colors`, async ({ gallery }) => {
      const { page } = gallery
      const ids = [
        `pin-${theme}-md-on`,
        `pin-${theme}-sm-off`,
        `rows-${theme}`,
        `unit-theme-${theme}`,
        `unit-countdown-${theme}`,
      ]
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await expect(page.getByTestId(`unit-countdown-${theme}`)).toHaveScreenshot(
        `${theme}-reduced-motion-countdown.png`,
        SHOT,
      )
      await page.emulateMedia({ reducedMotion: null, forcedColors: 'active' })
      for (const id of ids) {
        await expect(page.getByTestId(id)).toHaveScreenshot(
          `${theme}-forced-colors-${id}.png`,
          SHOT,
        )
      }
    })
  }
})
