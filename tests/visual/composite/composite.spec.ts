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
import { join } from 'node:path'
import { createServer } from 'vite'
import { ICON_NAMES, ICONS } from '../../../src/renderer/components/composite/icons'
import { TOAST_TONES, type ToastTone } from '../../../src/renderer/components/composite/types'
import { launchEnv, repoRoot } from '../../e2e/fixtures/build'
import { closeApp } from '../../e2e/fixtures/processes'

// UI-12: the composite components in a real Chromium (docs/plan/05-test-strategy.md sections 4.3, 9,
// 10): the Icon, the Menu, the Select, the Toast, the TranscriptView and the SourcePicker.
//
// jsdom draws no component CSS and has no layout, so everything the stylesheet decides is measured
// here: the metrics of DESIGN_SPEC 3.4 to 3.9 (the sizes, the paddings, the radii, the fonts), the
// colors of both themes, where a menu or a list lands and when it flips, that it is in the top layer
// and no ancestor can clip it or move it, the animations and their reduced-motion forms, the
// scrollbar of 6px, the rings, the forced-colors drawing. The page is the story page of the family
// (tests/visual/composite/index.html, drawn by src/renderer/components/composite/CompositeGallery.vue).
// A Vite dev server starts for the run and serves it to Electron, so the Chromium is the one of the
// app. No browser download and no Playwright component testing are needed.
//
// The page is served under the policy of the app: the CSP of src/main/security/csp.ts, with the one
// loosening that the dev server needs (`style-src-elem 'unsafe-inline'`, for the <style> elements
// that Vite injects). `style-src` stays 'self', so a static style="" in a template would be
// dropped, and `securitypolicyviolation` is recorded: a test that ends the page asks for none.
//
// Baselines. Every `toHaveScreenshot` below has no committed baseline yet: baselines are produced
// by the Linux job only (docs/plan/05 section 8), so the first run fails with "A snapshot doesn't
// exist" and writes the images. Run it once with
//   npx playwright test --project=visual tests/visual/composite --update-snapshots
// in that job. The other tests in this file need no baseline.
//
// Elsewhere. playwright.config.ts defines the `visual` project on Linux only. To run this file on
// Windows or macOS, point a config of your own at it (testDir tests/visual, testMatch
// composite/**/*.spec.ts) and give it a snapshotPathTemplate outside the repo: those images must not
// be committed. On Linux without a display, wrap the command in xvfb-run: Electron needs one. Set
// KEYREC_VISUAL_HIDE_WINDOW=1 to keep the window off the desktop of a developer's machine. A hidden
// window draws a frame only when it is asked for one, and a Menu comes in by a Vue <Transition>,
// which waits for frames: there the menu can stay at its first frame (scale 0.9, transparent), so
// the tests of where a menu lands and of how it moves want the window shown.

const mainScript = join(__dirname, 'electron-main.cjs')
const GALLERY_PATH = '/tests/visual/composite/index.html'
const HIDDEN = process.env.KEYREC_VISUAL_HIDE_WINDOW === '1'

type Theme = 'light' | 'dark'
const THEMES: readonly Theme[] = ['light', 'dark']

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
      const cacheDir = await mkdtemp(join(tmpdir(), 'keyrec-composite-vite-'))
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
        // Before every page script, on every load: the policy violations.
        await page.addInitScript(() => {
          const state = window as unknown as { __violations: string[] }
          state.__violations = []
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
            // A hidden window needs no raising, and must not be shown by it.
            if (!HIDDEN) await page.bringToFront()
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

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

const SHOT = { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.002 } as const

const css = (locator: Locator, property: string, pseudo?: string): Promise<string> =>
  locator.evaluate(
    (element, [name, pseudoElement]) =>
      getComputedStyle(element, pseudoElement).getPropertyValue(name),
    [property, pseudo] as const,
  )

const px = async (locator: Locator, property: string, pseudo?: string): Promise<number> =>
  Number.parseFloat(await css(locator, property, pseudo))

interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly right: number
  readonly bottom: number
}

/**
 * The box of an element in the window, with its far edges, once the entrance of the element is over:
 * a menu, a list and a toast slide in (DESIGN_SPEC 2.8), and their box moves until they have.
 */
async function rect(locator: Locator): Promise<Rect> {
  await settle(locator)
  const box = await locator.boundingBox()
  if (box === null) throw new Error('The element is not on screen.')
  return { ...box, right: box.x + box.width, bottom: box.y + box.height }
}

/**
 * Waits for the finite animations of the page to end: an element, or a pop-up around it, may be
 * sliding in. A Menu comes in by a Vue <Transition>, whose CSS transition starts two frames after
 * the menu is inserted (Vue swaps its enter-from class for enter-to then): until those frames have
 * run there is no animation to wait for, and the menu sits at its scale(0.9).
 */
async function settle(locator: Locator): Promise<void> {
  await locator.evaluate(async (element) => {
    await new Promise<void>((done) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          done()
        })
      })
    })
    await Promise.all(
      element.ownerDocument
        .getAnimations()
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished.catch(() => undefined)),
    )
  })
}

/** The box that a pin leaves to its neighbours: its size plus its (negative) margins. */
async function layoutBox(locator: Locator): Promise<[number, number]> {
  return [
    (await px(locator, 'width')) +
      (await px(locator, 'margin-left')) +
      (await px(locator, 'margin-right')),
    (await px(locator, 'height')) +
      (await px(locator, 'margin-top')) +
      (await px(locator, 'margin-bottom')),
  ]
}

/** Focus by keyboard, so that :focus-visible matches and the ring is drawn. */
async function focusByKeyboard(page: Page, target: Locator): Promise<void> {
  await page.keyboard.press('Shift')
  await target.focus()
  await expect
    .poll(() => target.evaluate((element) => element.matches(':focus-visible')))
    .toBe(true)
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

/** Changes a media feature of the page and waits for the page to have seen it. */
async function emulate(page: Page, media: Parameters<Page['emulateMedia']>[0]): Promise<void> {
  await page.emulateMedia(media)
  await nextFrames(page, 3)
}

interface MenuTransition {
  /** In while the menu opens, out while it goes back into its button. */
  readonly phase: 'in' | 'out'
  readonly property: string
  /** The value the property starts from. */
  readonly from: string
  readonly duration: number
  readonly easing: string
}

/** From here on, the page records every CSS transition that starts on a Menu (Menu.vue). */
async function recordMenuTransitions(page: Page): Promise<void> {
  await page.evaluate(() => {
    const record: MenuTransition[] = []
    ;(window as unknown as { __menuTransitions: MenuTransition[] }).__menuTransitions = record
    document.addEventListener('transitionrun', (event) => {
      const menu = event.target
      if (!(menu instanceof HTMLElement) || !menu.matches('.kr-menu--pop')) return
      const transition = menu
        .getAnimations()
        .find(
          (animation): animation is CSSTransition =>
            animation instanceof CSSTransition &&
            animation.transitionProperty === event.propertyName,
        )
      const effect = transition?.effect
      if (!(effect instanceof KeyframeEffect)) return
      const timing = effect.getComputedTiming()
      record.push({
        phase: menu.classList.contains('kr-menu-pop-leave-active') ? 'out' : 'in',
        property: event.propertyName,
        from: String(effect.getKeyframes()[0]?.[event.propertyName] ?? ''),
        duration: Number(timing.duration),
        easing: String(timing.easing),
      })
    })
  })
}

/** The transitions recorded so far, by phase and then by property. */
const menuTransitions = async (page: Page): Promise<MenuTransition[]> =>
  (
    await page.evaluate(
      () => (window as unknown as { __menuTransitions: MenuTransition[] }).__menuTransitions,
    )
  ).toSorted(
    (first, second) =>
      first.phase.localeCompare(second.phase) || first.property.localeCompare(second.property),
  )

const violations = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __violations: string[] }).__violations)

/** The box that holds all of these elements, plus `pad` on every side, as a clip for a screenshot. */
async function around(targets: readonly Locator[], pad = 12) {
  const rects = await Promise.all(targets.map((target) => rect(target)))
  const left = Math.max(0, Math.min(...rects.map((box) => box.x)) - pad)
  const top = Math.max(0, Math.min(...rects.map((box) => box.y)) - pad)
  const right = Math.max(...rects.map((box) => box.right)) + pad
  const bottom = Math.max(...rects.map((box) => box.bottom)) + pad
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * The channels of a CSS color as 0 to 255 numbers (alpha last when there is one). Chromium prints
 * most colors as rgb() and the result of color-mix() as color(srgb r g b), in 0 to 1.
 */
function channels(color: string): number[] {
  const numbers = (color.match(/\d*\.?\d+/g) ?? []).map(Number)
  return color.startsWith('color(srgb')
    ? numbers.slice(0, 3).map((channel) => channel * 255)
    : numbers
}

/** WCAG 2 relative luminance of an sRGB color given as 0 to 255 channels. */
function luminance([red = 0, green = 0, blue = 0]: readonly number[]): number {
  const linear = (channel: number): number => {
    const value = channel / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

/** A translucent colour laid over an opaque one, as the eye sees it: rgb() of the two mixed by alpha. */
function over(top: string, bottom: string): string {
  const [red = 0, green = 0, blue = 0, alpha = 1] = channels(top)
  const base = channels(bottom)
  const mix = (channel: number, index: number): number =>
    channel * alpha + (base[index] ?? 0) * (1 - alpha)
  return `rgb(${[red, green, blue].map(mix).join(', ')})`
}

function contrast(first: string, second: string): number {
  const [light = 0, dark = 0] = [luminance(channels(first)), luminance(channels(second))].sort(
    (a, b) => b - a,
  )
  return (light + 0.05) / (dark + 0.05)
}

// The colors of the two themes (DESIGN_SPEC 2.1, 2.2, 2.3), as Chromium prints them.
const COLORS: Record<Theme, Record<string, string>> = {
  light: {
    raised: 'rgb(255, 255, 255)',
    primary: 'rgb(28, 28, 30)',
    secondary: 'rgb(74, 74, 79)',
    tertiary: 'rgb(96, 96, 101)',
    // focus is the blue of fills and selection; the ring has its own token (DESIGN_SPEC 2.1, v1.6.15).
    focus: 'rgb(47, 107, 255)',
    focusRing: 'rgb(32, 88, 224)',
    // The highlighted option of a list (Select): focus with 28% of the dark ink (DESIGN_SPEC 3.6).
    highlight: 'color(srgb 0.178824 0.348235 0.766118)',
    // The highlighted entry of a menu: surface.sunken, the grey of a hovered row (3.6, 2026-12-14).
    hover: 'rgba(0, 0, 0, 0.05)',
    success: 'rgb(36, 138, 61)',
    hairline: 'rgba(0, 0, 0, 0.14)',
    // The 3:1 outline of a field in light (border-control, v1.6.15); none in dark.
    control: 'rgba(0, 0, 0, 0.46) 0px 0px 0px 1px inset',
    // Warning icons and marks (ink.warning, v1.6.15).
    inkWarning: 'rgb(154, 92, 0)',
  },
  dark: {
    raised: 'rgb(35, 35, 38)',
    primary: 'rgb(242, 242, 244)',
    secondary: 'rgb(161, 161, 168)',
    tertiary: 'rgb(108, 108, 115)',
    focus: 'rgb(92, 139, 255)',
    focusRing: 'rgb(92, 139, 255)',
    highlight: 'color(srgb 0.305882 0.438588 0.766118)',
    hover: 'rgba(255, 255, 255, 0.06)',
    success: 'rgb(48, 209, 88)',
    hairline: 'rgba(255, 255, 255, 0.08)',
    control: 'rgba(0, 0, 0, 0) 0px 0px 0px 1px inset',
    inkWarning: 'rgb(255, 159, 10)',
  },
}
const WHITE = 'rgb(255, 255, 255)'

// Every test starts on a fresh page: one that fails must not leave a list open, a choice made or a
// toast up for the next one (the page belongs to the worker).
test.beforeEach(async ({ gallery }) => {
  await gallery.open()
})

test.afterEach(async ({ gallery }) => {
  await gallery.page.mouse.up().catch(() => undefined)
  await gallery.page
    .emulateMedia({ reducedMotion: null, forcedColors: null, colorScheme: null, contrast: null })
    .catch(() => undefined)
})

// ---------------------------------------------------------------------------------------------
// the policy of the app
// ---------------------------------------------------------------------------------------------

test.describe('the policy of the app', () => {
  test('serves the page under a CSP that forbids inline style attributes, and the page is complete', async ({
    gallery,
  }) => {
    const page = await gallery.open()
    const header = await page.evaluate(async () => {
      const result = await fetch(location.href)
      return result.headers.get('content-security-policy')
    })

    expect(header).toContain("style-src 'self'")
    // The components are drawn from their stylesheets: the toast has its width, the menu button its box.
    expect(await px(page.getByTestId('toast-light-info').locator('.kr-toast'), 'width')).toBe(328)
    expect(await violations(page)).toEqual([])
  })

  test('has no static style attribute on the page: the controls that set one do it from script', async ({
    gallery,
  }) => {
    const owners = await gallery.page.evaluate(() =>
      [...document.querySelectorAll('[style]')].map(
        (element) => element.getAttribute('class') ?? '',
      ),
    )

    // Nothing of the composites has one, but for what is measured at run time and written by
    // script (the CSSOM, which the policy allows): a pop-up once it is open, and the crop of a kept
    // region on its display tile (SourcePicker: the frame of the picture and the area, in px).
    const BY_SCRIPT = /^kr-thumb__(frame|area)$/
    for (const owner of owners.filter((name) => !BY_SCRIPT.test(name))) {
      expect(owner).not.toMatch(/kr-(menu|select|toast|transcript|source|thumb|icon)/)
    }
  })

  test('places a pop-up through the CSSOM, which the policy allows', async ({ gallery }) => {
    const { page } = gallery
    const trigger = page.getByTestId('menu-trigger-light')
    await trigger.click()
    const menu = page.getByRole('menu', { name: 'Recording options' })

    await expect(menu).toBeVisible()
    expect(await menu.evaluate((element) => (element as HTMLElement).style.top)).not.toBe('')
    expect(await violations(page)).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// Icon (DESIGN_SPEC 3.1, 3.9)
// ---------------------------------------------------------------------------------------------

test.describe('Icon', () => {
  for (const theme of THEMES) {
    test(`${theme}: draws every icon of the registry at 16px, 1.75 stroke, round, in the color of its text`, async ({
      gallery,
    }) => {
      const found = await gallery.page.evaluate((prefix) => {
        return [...document.querySelectorAll(`[data-testid^="${prefix}"]`)].map((cell) => {
          const svg = cell.querySelector('svg')
          if (svg === null) throw new Error('A cell without an icon.')
          const style = getComputedStyle(svg)
          const box = svg.getBoundingClientRect()
          return {
            name: cell.getAttribute('data-testid')?.slice(prefix.length) ?? '',
            width: box.width,
            height: box.height,
            strokeWidth: style.strokeWidth,
            stroke: style.stroke,
            color: getComputedStyle(cell).color,
            fill: style.fill,
            cap: style.strokeLinecap,
            join: style.strokeLinejoin,
            children: svg.children.length,
            drawn: [...svg.children].every((child) => {
              const bounds = (child as SVGGraphicsElement).getBBox()
              return bounds.width > 0 || bounds.height > 0
            }),
          }
        })
      }, `icon-${theme}-`)

      expect(found.map((icon) => icon.name)).toEqual([...ICON_NAMES])
      for (const icon of found) {
        expect([icon.width, icon.height], icon.name).toEqual([16, 16])
        expect(icon.strokeWidth, icon.name).toBe('1.75px')
        expect(icon.stroke, icon.name).toBe(icon.color)
        expect(icon.color, icon.name).toBe(COLORS[theme].secondary)
        expect(icon.fill, icon.name).toBe('none')
        expect([icon.cap, icon.join], icon.name).toEqual(['round', 'round'])
        expect(icon.children, icon.name).toBe(ICONS[icon.name as keyof typeof ICONS].nodes.length)
        expect(icon.drawn, icon.name).toBe(true)
      }
    })
  }

  test('follows the size that it is given, and an icon with a label is an image with that name', async ({
    gallery,
  }) => {
    const { page } = gallery
    const row = page.getByTestId('icon-sizes-light')

    const sizes = await row
      .locator('svg')
      .evaluateAll((svgs) =>
        svgs.map((svg) => [svg.getBoundingClientRect().width, svg.getBoundingClientRect().height]),
      )
    expect(sizes).toEqual([
      [16, 16],
      [24, 24],
      [24, 24],
      [16, 16],
    ])
    await expect(row.getByRole('img', { name: 'Ready' })).toBeVisible()
    // The decorative ones are not in the accessibility tree.
    await expect(row.getByRole('img')).toHaveCount(1)
  })

  test('is drawn inside the button of an IconButton at 16px with the secondary color', async ({
    gallery,
  }) => {
    const button = gallery.page
      .getByTestId('icon-sizes-light')
      .getByRole('button', { name: 'More' })

    const svg = button.locator('svg')
    expect((await rect(svg)).width).toBe(16)
    expect(await css(button, 'color')).toBe(COLORS.light.secondary)
  })
})

// ---------------------------------------------------------------------------------------------
// Menu (DESIGN_SPEC 3.6)
// ---------------------------------------------------------------------------------------------

const MENU_NAME = 'Recording options'

async function openMenu(page: Page, theme: Theme, id = 'menu-trigger') {
  const trigger = page.getByTestId(`${id}-${theme}`)
  await trigger.scrollIntoViewIfNeeded()
  await trigger.click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return { trigger, menu }
}

test.describe('Menu', () => {
  for (const theme of THEMES) {
    test(`${theme}: opens under its button, 4px away, in the top layer, 180px wide`, async ({
      gallery,
    }) => {
      const { trigger, menu } = await openMenu(gallery.page, theme)

      const button = await rect(trigger)
      const box = await rect(menu)
      expect(await menu.evaluate((element) => element.matches(':popover-open'))).toBe(true)
      expect(await css(menu, 'position')).toBe('fixed')
      expect(box.x).toBeCloseTo(button.x, 0)
      expect(box.y).toBeCloseTo(button.bottom + 4, 0)
      expect(box.width).toBe(180)
      // 4 entries of 26px, a separator of 1px with 4px above and below, and 4px of padding twice.
      expect(box.height).toBeCloseTo(4 * 26 + 9 + 8, 0)
      expect(await menu.getAttribute('data-side')).toBe('bottom')
      expect(await menu.getAttribute('data-align')).toBe('start')
    })

    test(`${theme}: is surface.raised, radius.md, shadow.menu and 4px of padding`, async ({
      gallery,
    }) => {
      const { menu } = await openMenu(gallery.page, theme)

      expect(await css(menu, 'background-color')).toBe(COLORS[theme].raised)
      expect(await css(menu, 'border-top-left-radius')).toBe('10px')
      expect(await css(menu, 'padding-top')).toBe('4px')
      expect(await css(menu, 'padding-left')).toBe('4px')
      expect(await css(menu, 'box-shadow')).not.toBe('none')
      expect(await css(menu, 'font-size')).toBe('13px')
      expect(await css(menu, 'font-family')).toContain('Sora')
      expect(await css(menu, 'color')).toBe(COLORS[theme].primary)
    })
  }

  test('lays its entries out: 26px rows, 8px of side padding, radius.sm, a hairline between the groups', async ({
    gallery,
  }) => {
    const { menu } = await openMenu(gallery.page, 'light')
    const items = menu.getByRole('menuitem')

    await expect(items).toHaveCount(4)
    const boxes = await Promise.all([0, 1, 2, 3].map((index) => rect(items.nth(index))))
    for (const box of boxes) expect(box.height).toBeCloseTo(26, 1)
    const frame = await rect(menu)
    // The rows are as wide as the menu less its padding, and touch each other.
    expect(boxes[0]?.width).toBeCloseTo(frame.width - 8, 0)
    expect(boxes[0]?.y).toBeCloseTo(frame.y + 4, 0)
    expect(boxes[1]?.y).toBeCloseTo((boxes[0]?.y ?? 0) + 26, 0)
    expect(boxes[2]?.y).toBeCloseTo((boxes[1]?.y ?? 0) + 26, 0)
    // The separator is 1px with 4px above and 4px below, which makes 9px between the two groups.
    expect(boxes[3]?.y).toBeCloseTo((boxes[2]?.y ?? 0) + 26 + 9, 0)
    for (const index of [0, 1, 2, 3]) {
      const item = items.nth(index)
      expect(await css(item, 'padding-left')).toBe('8px')
      expect(await css(item, 'border-top-left-radius')).toBe('6px')
      expect(await css(item, 'font-size')).toBe('13px')
      expect(await css(item, 'font-weight')).toBe('300')
    }
    const separator = menu.getByRole('separator')
    expect(await css(separator, 'border-top-width')).toBe('1px')
    expect(await css(separator, 'margin-top')).toBe('4px')
    expect(await css(separator, 'margin-bottom')).toBe('4px')
    expect(await css(separator, 'border-top-color')).toBe(COLORS.light.hairline)
    expect((await rect(separator)).height).toBe(1)
  })

  test('writes the shortcut in DM Mono, secondary, at the right of its row, and a disabled entry in tertiary', async ({
    gallery,
  }) => {
    const { menu } = await openMenu(gallery.page, 'light')
    const marker = menu.getByRole('menuitem', { name: /Add marker/ })

    const hint = marker.locator('.kr-menu__shortcut')
    expect(await css(hint, 'font-family')).toContain('DM Mono')
    expect(await css(hint, 'font-size')).toBe('12px')
    // Shortcut hints are text.secondary, never tertiary (DESIGN_SPEC 3.6, v1.6.2).
    expect(await css(hint, 'color')).toBe(COLORS.light.secondary)
    expect((await rect(hint)).right).toBeCloseTo((await rect(marker)).right - 8, 0)
    const discard = menu.getByRole('menuitem', { name: 'Discard' })
    expect(await discard.getAttribute('aria-disabled')).toBe('true')
    expect(await css(discard, 'color')).toBe(COLORS.light.tertiary)
  })

  for (const theme of THEMES) {
    test(`${theme}: lights the entry that the keys are on with the grey of a hovered row, in the text color, one at a time`, async ({
      gallery,
    }) => {
      const { page } = gallery
      const { menu } = await openMenu(page, theme)
      const items = menu.getByRole('menuitem')
      // Opened by a pointer: nothing is lit, and the menu itself has the focus.
      await expect(menu).toBeFocused()
      expect(await css(items.nth(0), 'background-color')).toBe('rgba(0, 0, 0, 0)')

      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')

      await expect(items.nth(1)).toBeFocused()
      expect(await css(items.nth(1), 'background-color')).toBe(COLORS[theme].hover)
      expect(await css(items.nth(1), 'color')).toBe(COLORS[theme].primary)
      for (const other of [0, 2, 3]) {
        expect(await css(items.nth(other), 'background-color'), `entry ${other}`).toBe(
          'rgba(0, 0, 0, 0)',
        )
      }
      // The shortcut keeps text.secondary on the grey (2026-12-14: it was white on the blue).
      await page.keyboard.press('ArrowDown')
      expect(await css(items.nth(2).locator('.kr-menu__shortcut'), 'color')).toBe(
        COLORS[theme].secondary,
      )
    })
  }

  test('lights the entry under the pointer, the one entry, and clears it when the pointer leaves', async ({
    gallery,
  }) => {
    const { page } = gallery
    const { menu } = await openMenu(page, 'light')
    const items = menu.getByRole('menuitem')

    await items.nth(1).hover()
    await expect(items.nth(1)).toBeFocused()
    await items.nth(2).hover()
    await expect(items.nth(2)).toBeFocused()
    expect(await css(items.nth(1), 'background-color')).toBe('rgba(0, 0, 0, 0)')
    expect(await css(items.nth(2), 'background-color')).toBe(COLORS.light.hover)
    // A disabled entry is not lit.
    await items.nth(3).hover()
    expect(await css(items.nth(3), 'background-color')).toBe('rgba(0, 0, 0, 0)')

    await page.mouse.move(0, 0)
    await expect(menu).toBeFocused()
    expect(await css(items.nth(2), 'background-color')).toBe('rgba(0, 0, 0, 0)')
  })

  test('closes on Escape and gives the focus back to its button, on a press outside, and after a choice', async ({
    gallery,
  }) => {
    const { page } = gallery
    const trigger = page.getByTestId('menu-trigger-light')

    await trigger.click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')

    await trigger.click()
    await expect(page.getByRole('menu')).toBeVisible()
    await page.mouse.click(4, 4)
    await expect(page.getByRole('menu')).toHaveCount(0)

    await trigger.click()
    await page.getByRole('menuitem', { name: 'Mute mic' }).click()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test('opens from the keyboard on the first entry, with the ring of the button back on Escape', async ({
    gallery,
  }) => {
    const { page } = gallery
    const trigger = page.getByTestId('menu-trigger-light')
    await focusByKeyboard(page, trigger)

    await page.keyboard.press('ArrowDown')

    const first = page.getByRole('menuitem', { name: 'Mute mic' })
    await expect(first).toBeFocused()
    expect(await css(first, 'background-color')).toBe(COLORS.light.hover)
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    expect(await trigger.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
  })

  test('opens above its button when the window has no room below it', async ({ gallery }) => {
    const { page } = gallery
    const trigger = page.getByTestId('menu-radio-trigger-light')
    // The button against the bottom edge of the window, moved by hand (a script, as a layout would).
    // The menu is placed against the wrapper of its button (.kr-menu-anchor), so that is what moves.
    await trigger.evaluate((element) => {
      const anchor = (element.closest('.kr-menu-anchor') ?? element) as HTMLElement
      anchor.style.position = 'fixed'
      anchor.style.zIndex = '1'
      anchor.style.left = '200px'
      anchor.style.top = `${document.documentElement.clientHeight - 40}px`
    })

    await trigger.click()
    const menu = page.getByRole('menu', { name: 'Microphone devices' })
    await expect(menu).toBeVisible()

    expect(await menu.getAttribute('data-side')).toBe('top')
    const button = await rect(trigger)
    const box = await rect(menu)
    expect(box.bottom).toBeCloseTo(button.y - 4, 0)
    expect(box.y).toBeGreaterThanOrEqual(8)
  })

  test('lines up with the end of its button with align="end"', async ({ gallery }) => {
    const { trigger, menu } = await openMenu(gallery.page, 'light', 'menu-icons-trigger')

    expect(await menu.getAttribute('data-align')).toBe('end')
    expect((await rect(menu)).right).toBeCloseTo((await rect(trigger)).right, 0)
  })

  test('stays inside the window: its right edge is never past the margin', async ({ gallery }) => {
    const { page } = gallery
    const trigger = page.getByTestId('menu-trigger-dark')
    await trigger.scrollIntoViewIfNeeded()
    // Move the button to the right edge of the window by hand (a script, as a layout would). The
    // menu is placed against the wrapper of its button (.kr-menu-anchor), so that is what moves.
    await trigger.evaluate((element) => {
      const anchor = (element.closest('.kr-menu-anchor') ?? element) as HTMLElement
      anchor.style.position = 'fixed'
      anchor.style.left = `${document.documentElement.clientWidth - 40}px`
      anchor.style.top = '300px'
    })

    await trigger.click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()

    const box = await rect(menu)
    expect(box.right).toBeLessThanOrEqual(1440 - 8 + 0.5)
    expect(await menu.getAttribute('data-align')).toBe('end')
  })

  test('is not clipped, and not moved, by an ancestor that clips, filters or transforms', async ({
    gallery,
  }) => {
    const { page } = gallery
    // The Surface of the app blurs what is behind it, which makes it the containing block of a
    // fixed child, and clips what is outside it: the top layer is what keeps the menu out of both.
    await page.getByTestId('menu-light').evaluate((cell) => {
      const element = cell as HTMLElement
      element.style.overflow = 'hidden'
      element.style.height = '36px'
      element.style.backdropFilter = 'blur(1px)'
      element.style.transform = 'translateX(7px)'
    })
    const trigger = page.getByTestId('menu-trigger-light')

    await trigger.click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()

    const button = await rect(trigger)
    const box = await rect(menu)
    expect(box.y).toBeCloseTo(button.bottom + 4, 0)
    expect(box.x).toBeCloseTo(button.x, 0)
    const hit = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.closest('[role="menu"]') !== null,
      [box.x + box.width / 2, box.bottom - 10] as const,
    )
    expect(hit).toBe(true)
  })

  test('puts a radio entry with a check mark in front of its label, and lines up the others', async ({
    gallery,
  }) => {
    const { page } = gallery
    const { menu } = await openMenu(page, 'light', 'menu-radio-trigger')
    const entries = menu.getByRole('menuitemradio')

    await expect(entries).toHaveCount(3)
    await expect(entries.nth(0)).toHaveAttribute('aria-checked', 'true')
    await expect(entries.nth(0).locator('svg')).toHaveCount(1)
    await expect(entries.nth(1).locator('svg')).toHaveCount(0)
    const first = await rect(entries.nth(0).locator('.kr-menu__label'))
    const second = await rect(entries.nth(1).locator('.kr-menu__label'))
    // The check column is 14px and the gap 8px: labels start 22px after the padding.
    expect(first.x).toBeCloseTo(second.x, 0)
    expect(first.x - (await rect(entries.nth(0))).x).toBeCloseTo(8 + 14 + 8, 0)
  })

  test('says its entries by the roles of the menu pattern', async ({ gallery }) => {
    const { page } = gallery
    const { menu } = await openMenu(page, 'light')

    await expect(menu.getByRole('menuitem', { name: 'Mute mic' })).toBeVisible()
    await expect(menu).toHaveAccessibleName(MENU_NAME)
  })
})

// ---------------------------------------------------------------------------------------------
// Select (DESIGN_SPEC 3.9)
// ---------------------------------------------------------------------------------------------

const fieldOf = (page: Page, id: string, theme: Theme): Locator =>
  page.getByTestId(`${id}-${theme}`).getByRole('combobox')

/**
 * Scrolls the page until the field is in the middle of the window, so that its list has the room to
 * open under it. Where the field sits depends on what the gallery holds above it (a new icon is a new
 * row of the icons), and at the foot of a 900px window the list flips above, which is right but is
 * another test ("opens above the field when the window has no room below it").
 */
async function roomBelow(field: Locator): Promise<void> {
  await field.evaluate((element) => {
    element.scrollIntoView({ block: 'center' })
  })
}

test.describe('Select', () => {
  for (const theme of THEMES) {
    test(`${theme}: is a 28px field, radius.sm, on surface.sunken, with the chevron at the right`, async ({
      gallery,
    }) => {
      const field = fieldOf(gallery.page, 'select', theme)

      const box = await rect(field)
      expect(box.height).toBe(28)
      expect(box.width).toBe(220)
      expect(await css(field, 'border-top-left-radius')).toBe('6px')
      expect(await css(field, 'padding-left')).toBe('8px')
      expect(await css(field, 'background-image')).toContain('linear-gradient')
      expect(await css(field, 'color')).toBe(COLORS[theme].primary)
      expect(await css(field, 'font-size')).toBe('13px')
      expect(await css(field, 'font-family')).toContain('Sora')
      const chevron = await rect(field.locator('.kr-select__chevron'))
      expect([chevron.width, chevron.height]).toEqual([14, 14])
      expect(chevron.right).toBeCloseTo(box.right - 8, 0)
      expect(chevron.y + chevron.height / 2).toBeCloseTo(box.y + 14, 0)
      expect(await css(field.locator('.kr-select__chevron'), 'color')).toBe(COLORS[theme].secondary)
      const value = await rect(field.locator('.kr-select__value'))
      expect(value.x).toBeCloseTo(box.x + 8, 0)
    })

    test(`${theme}: writes the placeholder in the tertiary color, and a disabled field too`, async ({
      gallery,
    }) => {
      const empty = fieldOf(gallery.page, 'select-empty', theme)
      const disabled = fieldOf(gallery.page, 'select-disabled', theme)

      expect(await css(empty.locator('.kr-select__value'), 'color')).toBe(COLORS[theme].tertiary)
      expect(await disabled.isDisabled()).toBe(true)
      expect(await css(disabled, 'color')).toBe(COLORS[theme].tertiary)
      expect(await css(disabled, 'cursor')).toBe('default')
    })
  }

  test('draws a hairline on hover, only on a fine pointer, and the ring of the app on the keyboard focus', async ({
    gallery,
  }) => {
    const { page } = gallery
    const field = fieldOf(page, 'select', 'light')
    // At rest only the 3:1 outline of a field (border-control, v1.6.15); the hover adds the hairline.
    expect(await css(field, 'box-shadow')).toBe(COLORS.light.control)

    await field.hover()
    await expect.poll(() => css(field, 'box-shadow')).toContain('rgba(0, 0, 0, 0.14)')
    await page.mouse.move(0, 0)
    await expect.poll(() => css(field, 'box-shadow')).toBe(COLORS.light.control)

    await focusByKeyboard(page, field)
    expect(await css(field, 'outline-style')).toBe('solid')
    expect(await px(field, 'outline-width')).toBe(2)
    expect(await px(field, 'outline-offset')).toBe(2)
    expect(await css(field, 'outline-color')).toBe(COLORS.light.focusRing)
  })

  for (const theme of THEMES) {
    test(`${theme}: opens a list under the field, as wide as the field, 26px rows, the chosen one checked and lit`, async ({
      gallery,
    }) => {
      const { page } = gallery
      const field = fieldOf(page, 'select', theme)
      await roomBelow(field)
      await field.click()
      const list = page.getByRole('listbox', { name: 'Language' })
      await expect(list).toBeVisible()

      const fieldBox = await rect(field)
      const box = await rect(list)
      expect(await list.evaluate((element) => element.matches(':popover-open'))).toBe(true)
      expect(box.x).toBeCloseTo(fieldBox.x, 0)
      expect(box.y).toBeCloseTo(fieldBox.bottom + 4, 0)
      expect(box.width).toBe(220)
      expect(box.height).toBeCloseTo(7 * 26 + 8, 0)
      const options = list.getByRole('option')
      await expect(options).toHaveCount(7)
      for (let index = 0; index < 7; index += 1) {
        expect((await rect(options.nth(index))).height).toBe(26)
      }
      const chosen = options.nth(2)
      await expect(chosen).toHaveAttribute('aria-selected', 'true')
      await expect(chosen.locator('svg')).toHaveCount(1)
      expect(await css(chosen, 'background-color')).toBe(COLORS[theme].highlight)
      expect(await css(chosen, 'color')).toBe(WHITE)
      expect(await css(options.nth(1), 'background-color')).toBe('rgba(0, 0, 0, 0)')
      await expect(field).toHaveAttribute('aria-expanded', 'true')
      const active = await field.getAttribute('aria-activedescendant')
      expect(active).toBe(await chosen.getAttribute('id'))
    })
  }

  test('works from the keyboard: Down opens, Down moves past the disabled option, Enter chooses', async ({
    gallery,
  }) => {
    const { page } = gallery
    const field = fieldOf(page, 'select', 'light')
    await focusByKeyboard(page, field)

    await page.keyboard.press('ArrowDown')
    const list = page.getByRole('listbox', { name: 'Language' })
    await expect(list).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    // Deutsch cannot be chosen: after Francais the keys go to Italiano.
    await page.keyboard.press('ArrowDown')
    const lit = list.getByRole('option', { name: 'Italiano' })
    expect(await css(lit, 'background-color')).toBe(COLORS.light.highlight)
    await page.keyboard.press('Enter')

    await expect(list).toHaveCount(0)
    await expect(field.locator('.kr-select__value')).toHaveText('Italiano')
    await expect(field).toBeFocused()
  })

  test('closes on Escape without a change, on a press outside, and takes a letter for an option', async ({
    gallery,
  }) => {
    const { page } = gallery
    const field = fieldOf(page, 'select', 'light')
    await focusByKeyboard(page, field)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')

    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox', { name: 'Language' })).toHaveCount(0)
    await expect(field.locator('.kr-select__value')).toHaveText('Português')

    await field.click()
    await expect(page.getByRole('listbox', { name: 'Language' })).toBeVisible()
    await page.mouse.click(4, 4)
    await expect(page.getByRole('listbox', { name: 'Language' })).toHaveCount(0)

    await field.focus()
    await page.keyboard.press('i')
    const list = page.getByRole('listbox', { name: 'Language' })
    await expect(list).toBeVisible()
    expect(await css(list.getByRole('option', { name: 'Italiano' }), 'background-color')).toBe(
      COLORS.light.highlight,
    )
  })

  test('lights the option under the pointer, and a click chooses it and keeps the focus on the field', async ({
    gallery,
  }) => {
    const { page } = gallery
    const field = fieldOf(page, 'select', 'light')
    await field.click()
    const list = page.getByRole('listbox', { name: 'Language' })
    const english = list.getByRole('option', { name: 'English' })

    await english.hover()
    await expect.poll(() => css(english, 'background-color')).toBe(COLORS.light.highlight)
    expect(await css(list.getByRole('option', { name: 'Português' }), 'background-color')).toBe(
      'rgba(0, 0, 0, 0)',
    )
    await english.click()

    await expect(list).toHaveCount(0)
    await expect(field.locator('.kr-select__value')).toHaveText('English')
    await expect(field).toBeFocused()
  })

  test('does not light a disabled option, and a click on it changes nothing', async ({
    gallery,
  }) => {
    const { page } = gallery
    const field = fieldOf(page, 'select', 'light')
    await field.click()
    const list = page.getByRole('listbox', { name: 'Language' })
    const disabled = list.getByRole('option', { name: 'Deutsch' })

    await disabled.hover()
    expect(await css(disabled, 'background-color')).toBe('rgba(0, 0, 0, 0)')
    expect(await css(disabled, 'color')).toBe(COLORS.light.tertiary)
    await disabled.click({ force: true })

    await expect(list).toBeVisible()
    await expect(field.locator('.kr-select__value')).toHaveText('Português')
  })

  test('scrolls a long list past 260px with a 6px scrollbar, and keeps the option that the keys are on in view', async ({
    gallery,
  }) => {
    const { page } = gallery
    const field = fieldOf(page, 'select-many', 'light')
    await field.click()
    const list = page.getByRole('listbox', { name: 'Language' })
    await expect(list).toBeVisible()

    const measure = () =>
      list.evaluate((element) => ({
        client: element.clientHeight,
        scroll: element.scrollHeight,
        bar: (element as HTMLElement).offsetWidth - element.clientWidth,
      }))
    const sizes = await measure()
    expect(sizes.client).toBe(260)
    expect(sizes.scroll).toBeGreaterThan(260)
    // The thin scrollbar: 6px.
    expect(sizes.bar).toBe(6)

    const inView = (option: Locator) =>
      Promise.all([rect(list), rect(option)]).then(
        ([frame, row]) => row.y >= frame.y - 0.5 && row.bottom <= frame.bottom + 0.5,
      )
    await expect.poll(() => inView(list.getByRole('option', { name: 'Español' }))).toBe(true)
    await page.keyboard.press('End')
    await expect.poll(() => inView(list.getByRole('option', { name: 'हिन्दी' }))).toBe(true)
    expect(await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    await page.keyboard.press('Home')
    await expect.poll(() => inView(list.getByRole('option', { name: 'Auto-detect' }))).toBe(true)
  })

  test('opens above the field when the window has no room below it, capped to the room it has', async ({
    gallery,
  }) => {
    const { page } = gallery
    const field = fieldOf(page, 'select-many', 'light')
    await field.evaluate((element) => {
      element.scrollIntoView({ block: 'end' })
    })

    await field.click()
    const list = page.getByRole('listbox', { name: 'Language' })
    await expect(list).toBeVisible()

    expect(await list.getAttribute('data-side')).toBe('top')
    expect((await rect(list)).bottom).toBeCloseTo((await rect(field)).y - 4, 0)
  })

  test('is not moved by an ancestor that filters and transforms: it is in the top layer', async ({
    gallery,
  }) => {
    const { page } = gallery
    await page.getByTestId('select-light').evaluate((cell) => {
      const element = cell as HTMLElement
      element.style.backdropFilter = 'blur(1px)'
      element.style.transform = 'translateX(5px)'
      element.style.overflow = 'hidden'
    })
    const field = fieldOf(page, 'select', 'light')
    await roomBelow(field)

    await field.click()
    const list = page.getByRole('listbox', { name: 'Language' })
    await expect(list).toBeVisible()

    expect((await rect(list)).y).toBeCloseTo((await rect(field)).bottom + 4, 0)
  })
})

// ---------------------------------------------------------------------------------------------
// Toast (DESIGN_SPEC 3.7)
// ---------------------------------------------------------------------------------------------

/** Raises a toast through the list that the host draws, the way a view does. */
async function raise(
  page: Page,
  options: {
    title: string
    message?: string
    actionLabel?: string
    duration?: number
    tone?: ToastTone
  },
): Promise<void> {
  await page.evaluate(async (given) => {
    const source = '/src/renderer/components/composite/useToasts.ts'
    const module = (await import(/* @vite-ignore */ source)) as {
      useToasts: () => { show: (options: typeof given) => number }
    }
    module.useToasts().show(given)
  }, options)
}

test.describe('Toast', () => {
  for (const theme of THEMES) {
    for (const tone of TOAST_TONES) {
      test(`${theme} ${tone}: is 328px wide, radius.md, an 8px light at the left in place of a stripe, and the icon in secondary`, async ({
        gallery,
      }) => {
        const toast = gallery.page.getByTestId(`toast-${theme}-${tone}`).locator('.kr-toast')

        // DESIGN_SPEC 3.7 (v29): width 328, padding 12 and 28 at the left (light 8 + gap 8), gap 8.
        const box = await rect(toast)
        expect(box.width).toBe(328)
        expect(await css(toast, 'border-top-left-radius')).toBe('10px')
        expect(await css(toast, 'background-color')).toBe(COLORS[theme].raised)
        expect(await css(toast, 'box-shadow')).not.toBe('none')
        expect(await css(toast, 'padding-top')).toBe('12px')
        expect(await css(toast, 'padding-right')).toBe('12px')
        expect(await css(toast, 'padding-left')).toBe('28px')
        expect(await css(toast, 'column-gap')).toBe('8px')
        // No stripe: the tone is told by the light, 8px, at left 12 and top 17.
        expect(await css(toast, 'content', '::before')).toBe('none')
        const light = toast.locator('.kr-toast__light')
        const lamp = await rect(light)
        expect(lamp.width).toBe(8)
        expect(lamp.height).toBe(8)
        expect(lamp.x - box.x).toBeCloseTo(12, 0)
        expect(lamp.y - box.y).toBeCloseTo(17, 0)
        // Info leaves the light off; the other tones light it, with a glow.
        if (tone === 'info') expect(await css(light, 'box-shadow')).toBe('none')
        else expect(await css(light, 'box-shadow')).not.toBe('none')
        const icon = toast.locator('svg.kr-toast__icon')
        if (tone === 'warning') {
          // No triangle on a warning (point 20, 2026-12-14): the amber light says it, and the
          // title starts right after the light, at 28.
          await expect(icon).toHaveCount(0)
          const title = await rect(toast.locator('.kr-toast__title'))
          expect(title.x - box.x).toBeCloseTo(28, 0)
          return
        }
        expect((await rect(icon)).width).toBe(16)
        expect(await css(icon, 'color')).toBe(COLORS[theme].secondary)
        expect(await css(icon, 'margin-top')).toBe('1px')
        const title = await rect(toast.locator('.kr-toast__title'))
        expect(title.x - box.x).toBeCloseTo(52, 0)
      })
    }

    test(`${theme}: sets the title in body-strong and the message in caption, in the secondary color`, async ({
      gallery,
    }) => {
      const toast = gallery.page.getByTestId(`toast-${theme}-success`).locator('.kr-toast')

      const title = toast.locator('.kr-toast__title')
      expect(await css(title, 'font-weight')).toBe('500')
      expect(await css(title, 'font-size')).toBe('13px')
      expect(await css(title, 'line-height')).toBe('18px')
      expect(await css(title, 'color')).toBe(COLORS[theme].primary)
      const message = toast.locator('.kr-toast__message')
      expect(await css(message, 'font-size')).toBe('11px')
      expect(await css(message, 'line-height')).toBe('14px')
      expect(await css(message, 'color')).toBe(COLORS[theme].secondary)
      expect(await css(message, 'margin-top')).toBe('2px')
      // 12 + 18 + 2 + 14 + 12: auto height.
      expect((await rect(toast)).height).toBeCloseTo(58, 0)
      const titleOnly = gallery.page.getByTestId(`toast-title-${theme}`).locator('.kr-toast')
      expect((await rect(titleOnly)).height).toBeCloseTo(42, 0)
    })

    test(`${theme}: has a text action that is a 28px target, under the message, lined up with the title, with text that reads (4.5:1)`, async ({
      gallery,
    }) => {
      const toast = gallery.page.getByTestId(`toast-${theme}-info`).locator('.kr-toast')
      const action = toast.getByRole('button', { name: 'Show' })

      // DESIGN_SPEC 3.7 (v29): a text action sits in a row under the message, at its left, with its
      // label lined up with the title (the 6px of padding are pulled back), 6px of bottom padding.
      const button = await rect(action)
      const frame = await rect(toast)
      const title = await rect(toast.locator('.kr-toast__title'))
      const message = await rect(toast.locator('.kr-toast__message'))
      expect(button.height).toBe(28)
      expect(button.x + 6).toBeCloseTo(title.x, 0)
      expect(button.y).toBeGreaterThanOrEqual(message.bottom - 0.5)
      expect(Math.abs(frame.bottom - button.bottom - 6)).toBeLessThan(1)
      expect(await css(action, 'text-decoration-line')).toBe('underline')
      expect(await css(action, 'cursor')).toBe('pointer')
      expect(await css(action, 'font-weight')).toBe('500')
      expect(
        contrast(await css(action, 'color'), COLORS[theme].raised ?? ''),
      ).toBeGreaterThanOrEqual(4.5)
    })
  }

  test('enters by sliding 8px down while it fades in, over 220ms, with the out easing', async ({
    gallery,
  }) => {
    const { page } = gallery
    await raise(page, { title: 'Saved', message: 'meeting.srt', duration: 0 })
    const toast = page.getByTestId('toast-host-light').locator('.kr-toast', { hasText: 'Saved' })
    await expect(toast).toBeVisible()

    // The animation of the toast, read at its start and at its end.
    const frames = await toast.evaluate((element) => {
      const animation = element
        .getAnimations()
        .find((item) => 'animationName' in item && item.animationName === 'kr-toast-in')
      if (animation === undefined) return null
      const timing = animation.effect?.getComputedTiming()
      const at = (time: number): { opacity: string; transform: string } => {
        animation.pause()
        animation.currentTime = time
        const style = getComputedStyle(element)
        return { opacity: style.opacity, transform: style.transform }
      }
      return { duration: timing?.duration, start: at(0), end: at(220) }
    })

    expect(frames?.duration).toBe(220)
    expect(frames?.start.opacity).toBe('0')
    expect(frames?.start.transform).toBe('matrix(1, 0, 0, 1, 0, -8)')
    expect(frames?.end.opacity).toBe('1')
    // At its end the slide is the identity, which Chromium prints either way.
    expect(frames?.end.transform).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
    expect(await css(toast, 'animation-timing-function')).toBe('cubic-bezier(0.22, 1, 0.36, 1)')
  })

  test('only fades, over 120ms, with reduced motion', async ({ gallery }) => {
    const { page } = gallery
    await emulate(page, { reducedMotion: 'reduce' })
    await raise(page, { title: 'Saved', duration: 0 })
    const toast = page.getByTestId('toast-host-light').locator('.kr-toast', { hasText: 'Saved' })
    await expect(toast).toBeVisible()

    const frames = await toast.evaluate((element) => {
      const animation = element
        .getAnimations()
        .find((item) => 'animationName' in item && item.animationName === 'kr-toast-in')
      if (animation === undefined) return null
      animation.pause()
      animation.currentTime = 0
      const style = getComputedStyle(element)
      return {
        duration: animation.effect?.getComputedTiming().duration,
        opacity: style.opacity,
        transform: style.transform,
      }
    })

    expect(frames?.duration).toBe(120)
    expect(frames?.opacity).toBe('0')
    // No slide: the transform is the identity.
    expect(frames?.transform).toMatch(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/)
    expect(await css(toast, 'animation-timing-function')).toBe('linear')
  })

  test('sits at the top of its frame, centered, 8px in, and stacks the toasts 8px apart', async ({
    gallery,
  }) => {
    const { page } = gallery
    await raise(page, { title: 'Second', duration: 0 })
    const frame = page.getByTestId('toast-host-light')
    const toasts = frame.locator('.kr-toast')
    await expect(toasts).toHaveCount(2)

    const outer = await rect(frame)
    const first = await rect(toasts.nth(0))
    const second = await rect(toasts.nth(1))
    expect(first.x - outer.x).toBeCloseTo((outer.width - first.width) / 2, 0)
    expect(first.y - outer.y).toBeCloseTo(8, 0)
    // The newest is under the older one, 8px away.
    expect(second.y - first.bottom).toBeCloseTo(8, 0)
    expect(await css(frame.locator('.kr-toast-host'), 'pointer-events')).toBe('none')
    expect(await css(toasts.nth(0), 'pointer-events')).toBe('auto')
  })

  test('goes away by itself and leaves the page: the element is removed after its way out', async ({
    gallery,
  }) => {
    const { page } = gallery
    await raise(page, { title: 'Gone soon', duration: 300 })
    const toast = page
      .getByTestId('toast-host-light')
      .locator('.kr-toast', { hasText: 'Gone soon' })

    await expect(toast).toBeVisible()
    await expect(toast).toHaveCount(0)
  })

  test('waits for a pointer that is on it, and runs out when the pointer leaves', async ({
    gallery,
  }) => {
    const { page } = gallery
    await raise(page, { title: 'Held', duration: 1000 })
    const toast = page.getByTestId('toast-host-light').locator('.kr-toast', { hasText: 'Held' })
    // The gallery has a host per theme, and both draw the one list of toasts: each copy runs its own
    // clock, and the first to run out takes the toast from both. The copy of the dark host is held
    // by an event, the one of the light host by the pointer.
    const twin = page.getByTestId('toast-host-dark').locator('.kr-toast', { hasText: 'Held' })
    await twin.dispatchEvent('pointerenter')
    await expect(toast).toBeVisible()
    await toast.hover()
    // Under xvfb the pointer that Playwright moves does not always reach the page as an enter: the
    // event that the toast listens to is sent as well, which changes nothing when it did.
    await toast.dispatchEvent('pointerenter')

    // What is tested is a timer, so time has to pass: three times its duration, with the pointer on
    // it, which is long enough for it to have gone twice over (its way out is 220ms).
    await page.evaluate(() => new Promise<void>((done) => setTimeout(done, 3000)))
    await expect(toast).toBeVisible()
    await page.mouse.move(0, 0)
    await toast.dispatchEvent('pointerleave')
    await twin.dispatchEvent('pointerleave')

    await expect(toast).toHaveCount(0)
  })

  test('runs the action of a toast and takes the toast away', async ({ gallery }) => {
    const { page } = gallery
    await raise(page, { title: 'With action', actionLabel: 'Do it', duration: 0 })
    const toast = page
      .getByTestId('toast-host-light')
      .locator('.kr-toast', { hasText: 'With action' })

    await toast.getByRole('button', { name: 'Do it' }).click()

    await expect(toast).toHaveCount(0)
  })

  test('says it to a screen reader: status for a success, alert for a danger', async ({
    gallery,
  }) => {
    const { page } = gallery

    await expect(page.getByTestId('toast-light-success').getByRole('status')).toBeVisible()
    await expect(page.getByTestId('toast-light-danger').getByRole('alert')).toBeVisible()
    await expect(page.getByTestId('toast-light-warning').getByRole('alert')).toBeVisible()
  })
})

// ---------------------------------------------------------------------------------------------
// TranscriptView (DESIGN_SPEC 3.8)
// ---------------------------------------------------------------------------------------------

test.describe('TranscriptView', () => {
  for (const theme of THEMES) {
    test(`${theme}: is a sunken well of the height that its parent gives it: radius.sm, 12px of padding, shadow.well`, async ({
      gallery,
    }) => {
      const { page } = gallery
      const done = page.getByTestId(`transcript-${theme}`).locator('.kr-transcript')
      const tall = page.getByTestId(`transcript-tall-${theme}`).locator('.kr-transcript')

      expect((await rect(done)).height).toBe(150)
      expect((await rect(tall)).height).toBe(260)
      expect((await rect(done)).width).toBe(360 - 32)
      expect(await css(done, 'border-top-left-radius')).toBe('6px')
      expect(await css(done, 'padding-top')).toBe('12px')
      expect(await css(done, 'padding-left')).toBe('12px')
      expect(await css(done, 'background-image')).toContain('linear-gradient')
      // The well shadow is an inset one.
      expect(await css(done, 'box-shadow')).toContain('inset')
      expect(await css(done, 'overflow')).toBe('hidden')
    })

    test(`${theme}: has a search field 28px tall on the raised surface, at the top of the well`, async ({
      gallery,
    }) => {
      const well = gallery.page.getByTestId(`transcript-${theme}`)
      const search = well.locator('.kr-transcript__search')

      const box = await rect(search)
      const frame = await rect(well.locator('.kr-transcript'))
      expect(box.height).toBe(28)
      expect(box.y - frame.y).toBeCloseTo(12, 0)
      expect(box.x - frame.x).toBeCloseTo(12, 0)
      expect(await css(search, 'background-color')).toBe(COLORS[theme].raised)
      expect(await css(search, 'border-top-left-radius')).toBe('6px')
      const input = search.getByRole('searchbox')
      expect(await css(input, 'font-size')).toBe('13px')
      expect(await css(input, 'color')).toBe(COLORS[theme].primary)
      expect(await css(input, 'color', '::placeholder')).toBe(COLORS[theme].tertiary)
    })

    test(`${theme}: lays a segment out as a 64px column of time, 12px, and the text`, async ({
      gallery,
    }) => {
      const well = gallery.page.getByTestId(`transcript-tall-${theme}`)
      const row = well.getByRole('option').first()

      const time = await rect(row.locator('.kr-transcript__time'))
      const text = await rect(row.locator('.kr-transcript__text'))
      expect(time.width).toBe(64)
      expect(text.x - time.x).toBeCloseTo(64 + 12, 0)
      // The time lines up with the left edge of the search field above it.
      const search = await rect(well.locator('.kr-transcript__search'))
      expect(time.x).toBeCloseTo(search.x, 0)
      const clock = row.locator('.kr-transcript__time')
      expect(await css(clock, 'font-family')).toContain('DM Mono')
      expect(await css(clock, 'font-size')).toBe('12px')
      expect(await css(clock, 'color')).toBe(COLORS[theme].tertiary)
      expect(await css(clock, 'font-variant-numeric')).toContain('tabular-nums')
      const body = row.locator('.kr-transcript__text')
      expect(await css(body, 'font-family')).toContain('Sora')
      expect(await css(body, 'font-size')).toBe('13px')
      expect(await css(body, 'line-height')).toBe('20px')
      expect(await css(body, 'font-weight')).toBe('300')
      expect(await css(body, 'color')).toBe(COLORS[theme].primary)
    })
  }

  test('scrolls with a thin scrollbar of 6px that draws only its thumb', async ({ gallery }) => {
    const scroller = gallery.page.getByTestId('transcript-light').getByRole('listbox')

    const sizes = await scroller.evaluate((element) => ({
      bar: (element as HTMLElement).offsetWidth - element.clientWidth,
      scroll: element.scrollHeight,
      client: element.clientHeight,
    }))

    expect(sizes.scroll).toBeGreaterThan(sizes.client)
    expect(sizes.bar).toBe(6)
    expect(await css(scroller, 'overflow-y')).toBe('auto')
    expect(await css(scroller, 'overflow-x')).toBe('hidden')
  })

  test('draws a word that whisper was not sure of with a dotted underline in the warning ink', async ({
    gallery,
  }) => {
    const word = gallery.page
      .getByTestId('transcript-tall-light')
      .locator('.kr-transcript__uncertain')
      .first()

    expect(await css(word, 'text-decoration-line')).toBe('underline')
    expect(await css(word, 'text-decoration-style')).toBe('dotted')
    expect(await css(word, 'text-decoration-color')).toBe(COLORS.light.inkWarning)
    expect(await css(word, 'text-underline-offset')).toBe('3px')
    expect(await word.innerText()).toBe('lançamento')
  })

  for (const theme of THEMES) {
    test(`${theme}: marks a search match, accents and case aside, and shows only the segments that match`, async ({
      gallery,
    }) => {
      const well = gallery.page.getByTestId(`transcript-search-${theme}`)
      const hits = well.locator('mark')

      await expect(well.getByRole('option')).toHaveCount(2)
      await expect(hits).toHaveCount(2)
      expect(await hits.first().innerText()).toBe('lançamento')
      expect(await css(hits.first(), 'background-color')).toBe('rgba(255, 180, 60, 0.4)')
      expect(await css(hits.first(), 'color')).toBe(
        await css(hits.first().locator('xpath=..'), 'color'),
      )
      await expect(well.getByRole('status')).toHaveText('2 segments match')
    })
  }

  test('fills the current segment with a faint blue, and a hovered one too', async ({
    gallery,
  }) => {
    const { page } = gallery
    const well = page.getByTestId('transcript-tall-light')
    const rows = well.getByRole('option')
    const current = page.getByTestId('transcript-light').getByRole('option').nth(2)

    expect(await css(current, 'background-color')).toBe('rgba(47, 107, 255, 0.08)')
    expect(await css(rows.nth(0), 'background-color')).toBe('rgba(0, 0, 0, 0)')
    await rows.nth(0).hover()
    await expect.poll(() => css(rows.nth(0), 'background-color')).toBe('rgba(47, 107, 255, 0.08)')
  })

  test('has one tab stop, a ring on the segment that the cursor is on, and keeps the cursor in view', async ({
    gallery,
  }) => {
    const { page } = gallery
    const well = page.getByTestId('transcript-light')
    const list = well.getByRole('listbox')
    const rows = well.getByRole('option')
    await focusByKeyboard(page, list)

    // The cursor starts on the current segment (the first one when there is none).
    const start = well.locator('[role="option"][aria-selected="true"]')
    await expect(start).toHaveCount(1)
    expect(await start.evaluate((element) => element.classList.contains('is-cursor'))).toBe(true)
    expect(await css(start, 'outline-style')).toBe('solid')
    expect(await px(start, 'outline-width')).toBe(2)
    expect(await css(start, 'outline-color')).toBe(COLORS.light.focusRing)
    // The list itself draws no ring: the cursor is the ring.
    expect(await css(list, 'outline-style')).toBe('none')
    expect(await list.getAttribute('aria-activedescendant')).toBe(await start.getAttribute('id'))

    await page.keyboard.press('End')
    const last = rows.last()
    expect(await list.getAttribute('aria-activedescendant')).toBe(await last.getAttribute('id'))
    const inView = await Promise.all([rect(list), rect(last)]).then(
      ([frame, row]) => row.y >= frame.y - 0.5 && row.bottom <= frame.bottom + 0.5,
    )
    expect(inView).toBe(true)
  })

  test('chooses a segment with a click, which says so and makes it current', async ({
    gallery,
  }) => {
    const { page } = gallery
    const rows = page.getByTestId('transcript-tall-light').getByRole('option')

    await rows.nth(1).click()

    await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true')
    expect(await css(rows.nth(1), 'background-color')).toBe('rgba(47, 107, 255, 0.08)')
  })

  test('searches as the person types, and says that nothing matches', async ({ gallery }) => {
    const { page } = gallery
    const well = page.getByTestId('transcript-tall-light')
    const input = well.getByRole('searchbox')

    await input.fill('RELIGIÃO')
    await expect(well.getByRole('option')).toHaveCount(0)
    await expect(well.locator('.kr-transcript__empty')).toHaveText('No matches for “RELIGIÃO”.')
    await input.fill('reuniao')
    await expect(well.getByRole('option')).toHaveCount(2)
    await input.fill('')
    await expect(well.getByRole('option')).toHaveCount(8)
  })

  test('lets the text of the transcript be selected, which a copy needs', async ({ gallery }) => {
    const { page } = gallery
    const text = page
      .getByTestId('transcript-tall-light')
      .getByRole('option')
      .nth(2)
      .locator('.kr-transcript__text')

    expect(await css(text, 'user-select')).not.toBe('none')
    await text.dblclick()
    expect(
      await page.evaluate(() => window.getSelection()?.toString().trim().length ?? 0),
    ).toBeGreaterThan(0)
  })

  test('centers the words of an empty transcript in the well', async ({ gallery }) => {
    const { page } = gallery
    const well = page.getByTestId('transcript-empty-light')

    const message = await rect(well.locator('.kr-transcript__empty'))
    const frame = await rect(well.locator('.kr-transcript'))
    expect(message.x + message.width / 2).toBeCloseTo(frame.x + frame.width / 2, 0)
    expect(await css(well.locator('.kr-transcript__empty'), 'text-align')).toBe('center')
    expect(await css(well.locator('.kr-transcript__empty'), 'color')).toBe(COLORS.light.secondary)
    await expect(well.getByRole('listbox')).toHaveCount(0)
  })
})

// ---------------------------------------------------------------------------------------------
// SourcePicker and SourceRow (DESIGN_SPEC 3.4)
// ---------------------------------------------------------------------------------------------

test.describe('SourcePicker', () => {
  for (const theme of THEMES) {
    test(`${theme}: draws the tiles 148x84, radius.sm, two to a row spread to the edges, with the name under each`, async ({
      gallery,
    }) => {
      const picker = gallery.page.getByTestId(`sources-${theme}`)
      const tiles = picker.getByRole('radio').filter({ hasText: /Display/ })

      await expect(tiles).toHaveCount(2)
      const first = await rect(tiles.nth(0))
      const second = await rect(tiles.nth(1))
      expect(first.width).toBe(148)
      // Two 148px columns spread across the 328px of the content, like the mode caps (DESIGN_SPEC 4.2).
      expect(second.x - first.x).toBeCloseTo(328 - 148, 0)
      const image = tiles.nth(0).locator('.kr-thumb__image')
      const box = await rect(image)
      expect([box.width, box.height]).toEqual([148, 84])
      expect(await css(image, 'border-top-left-radius')).toBe('6px')
      // The name sits under the picture, 6px below it, at 11px.
      const name = tiles.nth(0).locator('.kr-thumb__name')
      const label = await rect(name)
      expect(label.x).toBeCloseTo(box.x, 0)
      expect(label.y).toBeCloseTo(box.bottom + 6, 0)
      expect(await css(name, 'font-size')).toBe('11px')
    })

    test(`${theme}: outlines the chosen tile 2px in the focus color, 2px out`, async ({
      gallery,
    }) => {
      const picker = gallery.page.getByTestId(`sources-${theme}`)
      const chosen = picker.getByRole('radio', { name: 'Display 1' }).locator('.kr-thumb__image')
      const other = picker.getByRole('radio', { name: 'Display 2' }).locator('.kr-thumb__image')

      expect(await css(chosen, 'outline-style')).toBe('solid')
      expect(await px(chosen, 'outline-width')).toBe(2)
      expect(await px(chosen, 'outline-offset')).toBe(2)
      expect(await css(chosen, 'outline-color')).toBe(COLORS[theme].focus)
      expect(await css(other, 'outline-style')).toBe('none')
    })
  }

  test('draws a thumbnail of 148x84 whole in its box, and a tile without one shows the icon of its kind', async ({
    gallery,
  }) => {
    const picker = gallery.page.getByTestId('sources-window-light')
    const withPicture = picker.getByRole('radio', { name: 'Figma: KEYREC' })
    const without = picker.getByRole('radio', { name: 'Browser' })

    const image = withPicture.locator('img')
    const natural = await image.evaluate((element) => [
      (element as HTMLImageElement).naturalWidth,
      (element as HTMLImageElement).naturalHeight,
    ])
    expect(natural).toEqual([148, 84])
    const drawn = await rect(image)
    expect([drawn.width, drawn.height]).toEqual([148, 84])
    expect(await css(image, 'object-fit')).toBe('contain')
    await expect(without.locator('img')).toHaveCount(0)
    await expect(without.locator('.kr-thumb__placeholder')).toHaveCount(1)
  })

  test('scrolls the grid of windows when the view leaves it too little room, without cutting the outline', async ({
    gallery,
  }) => {
    const grid = gallery.page
      .getByTestId('sources-window-light')
      .getByRole('radiogroup', { name: 'Windows' })

    const sizes = await grid.evaluate((element) => ({
      scroll: element.scrollHeight,
      client: element.clientHeight,
      across: element.scrollWidth - element.clientWidth,
    }))
    expect(sizes.scroll).toBeGreaterThan(sizes.client)
    // No sideways scroll: the outline of a tile fits in the padding of the grid.
    expect(sizes.across).toBeLessThanOrEqual(0)
    expect(await css(grid, 'overflow-y')).toBe('auto')
    expect(await px(grid, 'padding-left')).toBe(4)
  })

  test('has one tab stop in the grid and moves the choice and the focus with the arrow keys', async ({
    gallery,
  }) => {
    const { page } = gallery
    const picker = page.getByTestId('sources-light')
    const first = picker.getByRole('radio', { name: 'Display 1' })
    const second = picker.getByRole('radio', { name: 'Display 2' })
    await focusByKeyboard(page, first)

    await page.keyboard.press('ArrowRight')

    await expect(second).toBeFocused()
    await expect(second).toHaveAttribute('aria-checked', 'true')
    await expect(first).toHaveAttribute('aria-checked', 'false')
    expect(await first.getAttribute('tabindex')).toBe('-1')
    // The ring of the focus is drawn around the picture, its gap filled with the focus color.
    const picture = second.locator('.kr-thumb__image')
    expect(await px(picture, 'outline-width')).toBe(2)
    expect(await css(picture, 'outline-color')).toBe(COLORS.light.focusRing)
    expect(await css(picture, 'box-shadow')).not.toBe('none')
  })

  test('says that there is no grid on a Wayland session, and shows the area kept under REGION', async ({
    gallery,
  }) => {
    const { page } = gallery
    const portal = page.getByTestId('sources-portal-light')
    const region = page.getByTestId('sources-state-light')

    // The mode caps are a radio group of their own: what is gone is the grid of tiles.
    await expect(portal.locator('.kr-thumb')).toHaveCount(0)
    await expect(portal.locator('.kr-source-picker__note')).toHaveText(
      'The desktop will ask which screen to share when recording starts.',
    )
    const kept = region.getByRole('radiogroup', { name: 'Region' })
    await expect(kept.getByRole('radio')).toHaveCount(2)
    await expect(kept.locator('.kr-thumb__area')).toHaveCount(1)
    await expect(kept.locator('.kr-thumb__size')).toHaveText('1280 × 720')
  })

  for (const theme of THEMES) {
    test(`${theme}: stacks the column of a channel: label, md pin, meter of 58px, device at 11px, centered`, async ({
      gallery,
    }) => {
      const picker = gallery.page.getByTestId(`sources-${theme}`)
      const mic = picker.getByRole('group', { name: 'Microphone' })
      const system = picker.getByRole('group', { name: 'System audio' })

      const columns = await Promise.all([rect(mic), rect(system)])
      expect(columns[0].width).toBeCloseTo(columns[1].width, 0)
      const label = mic.locator('.kr-source-row__label')
      expect(await css(label, 'text-transform')).toBe('uppercase')
      expect(await css(label, 'font-size')).toBe('10px')
      expect(await px(label, 'letter-spacing')).toBeCloseTo(1.4, 1)
      expect(await css(label, 'color')).toBe(COLORS[theme].secondary)
      const pin = await rect(mic.getByRole('switch'))
      // The md pin, side lever V3: a 58x48 box (DESIGN_SPEC 3.5).
      expect(await layoutBox(mic.getByRole('switch'))).toEqual([58, 48])
      const meter = await rect(mic.getByRole('meter'))
      expect(meter.width).toBe(58)
      expect(meter.height).toBe(16)
      const device = mic.locator('.kr-source-row__device')
      expect(await css(device, 'font-size')).toBe('11px')
      expect(await css(device, 'color')).toBe(COLORS[theme].secondary)
      // The parts are centered on the column.
      const middle = columns[0].x + columns[0].width / 2
      expect(pin.x + pin.width / 2).toBeCloseTo(middle, 0)
      expect(meter.x + meter.width / 2).toBeCloseTo(middle, 0)
      // 12 + 6 + 48 + 6 + 16 + 6 + 14: the box of the column.
      expect(columns[0].height).toBeCloseTo(108, 0)
    })
  }

  test('lights the clip LED above -1 dBFS in the REC red, and not for a reading below', async ({
    gallery,
  }) => {
    const { page } = gallery
    const hot = page.getByTestId('sources-window-light').getByRole('group', { name: 'Microphone' })
    const normal = page.getByTestId('sources-light').getByRole('group', { name: 'Microphone' })

    const lit = hot.locator('.kr-source-row__clip')
    await expect(lit).toHaveClass(/is-lit/)
    expect(await css(lit, 'background-color')).toBe('rgb(255, 59, 48)')
    const box = await rect(lit)
    expect([box.width, box.height]).toEqual([5, 5])
    // Just outside the right edge of the meter, 4px away, so that the meter stays centered.
    const meter = await rect(hot.getByRole('meter'))
    expect(box.x - meter.right).toBeCloseTo(4, 0)
    await expect(hot.getByRole('img', { name: 'Clipping' })).toBeVisible()
    await expect(normal.locator('.kr-source-row__clip')).not.toHaveClass(/is-lit/)
    expect(await css(normal.locator('.kr-source-row__clip'), 'background-color')).not.toBe(
      'rgb(255, 59, 48)',
    )
  })

  test('says "No signal" after 5 s of silence, with the warning icon, and says why a channel is off', async ({
    gallery,
  }) => {
    const { page } = gallery
    const quiet = page.getByTestId('sources-state-light')
    const mic = quiet.getByRole('group', { name: 'Microphone' })

    await expect(mic.locator('.kr-source-row__note')).toHaveText('No signal', { timeout: 12_000 })
    const note = mic.locator('.kr-source-row__note')
    expect(await css(note, 'font-size')).toBe('11px')
    expect(await css(note, 'color')).toBe(COLORS.light.secondary)
    expect(await css(note.locator('svg'), 'color')).toBe(COLORS.light.inkWarning)
    const system = quiet.getByRole('group', { name: 'System audio' })
    await expect(system.getByRole('switch')).toBeDisabled()
    await expect(system.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
    // The word "Unavailable" takes the place of the device name (2026-12-14, point 8); the reason
    // is its tooltip.
    const device = system.locator('.kr-source-row__device.is-unavailable')
    await expect(device).toHaveText('Unavailable')
    await expect(device.locator('.kr-source-row__device-name')).toHaveAttribute(
      'title',
      'System audio is not available on Linux in this version.',
    )
  })

  test('makes the device button a 28px target without growing the column, and opens a menu of the devices above it', async ({
    gallery,
  }) => {
    const { page } = gallery
    const picker = page.getByTestId('sources-light')
    const mic = picker.getByRole('group', { name: 'Microphone' })
    const button = mic.getByRole('button', { name: /Microphone: / })

    expect((await rect(button)).height).toBe(28)
    expect((await rect(mic)).height).toBeCloseTo(108, 0)
    await button.click()
    const menu = page.getByRole('menu', { name: 'Microphone devices' })
    await expect(menu).toBeVisible()

    expect(await menu.getAttribute('data-side')).toBe('top')
    // 4px above the device line that is drawn (the wrapper of the button), not above the 28px
    // target, which reaches past the line without growing the column.
    const anchor = mic.locator('.kr-source-row__menu.kr-menu-anchor')
    expect((await rect(menu)).bottom).toBeCloseTo((await rect(anchor)).y - 4, 0)
    const entries = menu.getByRole('menuitemradio')
    await expect(entries).toHaveCount(3)
    await expect(entries.nth(0)).toHaveAttribute('aria-checked', 'true')
    await entries.nth(2).click()
    await expect(menu).toHaveCount(0)
    await expect(mic.getByRole('button', { name: /USB headset/ })).toBeVisible()
    await expect(button).toBeFocused()
  })

  test('is a 28px line in the compact row of Idle: sm pin, label, device, meter, from the left', async ({
    gallery,
  }) => {
    const rows = gallery.page.getByTestId('source-rows-light').locator('.kr-source-row--row')

    await expect(rows).toHaveCount(2)
    const row = rows.nth(0)
    expect((await rect(row)).height).toBe(28)
    const pin = await rect(row.getByRole('switch'))
    const label = await rect(row.locator('.kr-source-row__label'))
    const device = await rect(row.locator('.kr-source-row__device'))
    const meter = await rect(row.getByRole('meter'))
    expect(pin.x).toBeLessThan(label.x)
    expect(label.x).toBeLessThan(device.x)
    expect(device.x).toBeLessThan(meter.x)
    expect(label.width).toBe(28)
    // The sm pin, side lever V3: a 36x30 box (DESIGN_SPEC 3.5).
    expect(await layoutBox(row.getByRole('switch'))).toEqual([36, 30])
    // The meter is at the end of the line, and the device takes the room between.
    expect((await rect(row)).right - meter.right).toBeCloseTo(0, 0)
    expect(device.right).toBeLessThanOrEqual(meter.x)
  })
})

// ---------------------------------------------------------------------------------------------
// reduced motion, reduced transparency and contrast, forced colors (DESIGN_SPEC 6)
// ---------------------------------------------------------------------------------------------

test.describe('accessibility modes', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  // A Menu comes out of its button and goes back into it (DESIGN_SPEC 2.8, 3.6, 2026-12-14): scale
  // 0.9 and opacity over duration.fast with easing.out, back over duration.instant with easing.in.
  // It is a Vue <Transition>, so these are CSS transitions that start a frame or two after the menu
  // is inserted or closed: the page records them as they start (`transitionrun`).
  test('opens a menu with a 120ms linear fade and no scale under reduced motion, and closes it so', async ({
    gallery,
  }) => {
    const { page } = gallery
    await emulate(page, { reducedMotion: 'reduce' })
    await recordMenuTransitions(page)

    const { menu } = await openMenu(page, 'light')
    await expect
      .poll(() => menuTransitions(page))
      .toEqual([{ phase: 'in', property: 'opacity', from: '0', duration: 120, easing: 'linear' }])
    await settle(menu)
    await page.keyboard.press('Escape')
    await expect
      .poll(() => menuTransitions(page))
      .toEqual([
        { phase: 'in', property: 'opacity', from: '0', duration: 120, easing: 'linear' },
        { phase: 'out', property: 'opacity', from: '1', duration: 120, easing: 'linear' },
      ])
  })

  test('opens a menu out of its button, scale 0.9 and a fade over duration.fast, and closes it over duration.instant, when motion is allowed', async ({
    gallery,
  }) => {
    const { page } = gallery
    await emulate(page, { reducedMotion: 'no-preference' })
    await recordMenuTransitions(page)
    const easingOut = 'cubic-bezier(0.22, 1, 0.36, 1)'
    const easingIn = 'cubic-bezier(0.55, 0, 1, 0.45)'

    const { menu } = await openMenu(page, 'light')
    await expect
      .poll(() => menuTransitions(page))
      .toEqual([
        { phase: 'in', property: 'opacity', from: '0', duration: 140, easing: easingOut },
        {
          phase: 'in',
          property: 'transform',
          from: 'scale(0.9)',
          duration: 140,
          easing: easingOut,
        },
      ])
    // Closed once it is in: a menu closed on its way in turns back from where it got to.
    await settle(menu)
    await page.keyboard.press('Escape')
    await expect
      .poll(async () => (await menuTransitions(page)).filter((entry) => entry.phase === 'out'))
      .toEqual([
        { phase: 'out', property: 'opacity', from: '1', duration: 80, easing: easingIn },
        { phase: 'out', property: 'transform', from: 'none', duration: 80, easing: easingIn },
      ])
  })

  test('has no transition on the field of a select under reduced motion', async ({ gallery }) => {
    const { page } = gallery
    await emulate(page, { reducedMotion: 'reduce' })

    expect(await css(fieldOf(page, 'select', 'light'), 'transition-property')).toBe('none')
  })

  test('draws a border on the menu, the toast, the field and the tile, and the selection colors, under forced colors', async ({
    gallery,
  }) => {
    const { page } = gallery
    await emulate(page, { forcedColors: 'active' })
    const system = (name: string) =>
      page.evaluate((color) => {
        const probe = document.createElement('div')
        probe.style.backgroundColor = color
        document.body.append(probe)
        const resolved = getComputedStyle(probe).backgroundColor
        probe.remove()
        return resolved
      }, name)
    const highlight = await system('Highlight')

    const toast = page.getByTestId('toast-light-info').locator('.kr-toast')
    expect(await css(toast, 'border-top-style')).toBe('solid')
    expect(await px(toast, 'border-top-width')).toBe(1)
    // The light keeps system colors: off (info) a ring of CanvasText, lit (success) Highlight.
    expect(await css(toast.locator('.kr-toast__light'), 'border-top-color')).toBe(
      await system('CanvasText'),
    )
    const lamp = page.getByTestId('toast-light-success').locator('.kr-toast__light')
    expect(await css(lamp, 'background-color')).toBe(highlight)
    const field = fieldOf(page, 'select', 'light')
    expect(await css(field, 'border-top-style')).toBe('solid')
    const { menu } = await openMenu(page, 'light')
    expect(await css(menu, 'border-top-style')).toBe('solid')
    await page.keyboard.press('ArrowDown')
    const lit = menu.getByRole('menuitem').first()
    expect(await css(lit, 'background-color')).toBe(highlight)
    expect(await css(lit, 'color')).toBe(
      await page.evaluate(() => {
        const probe = document.createElement('div')
        probe.style.color = 'HighlightText'
        document.body.append(probe)
        const resolved = getComputedStyle(probe).color
        probe.remove()
        return resolved
      }),
    )
    await page.keyboard.press('Escape')
    const chosen = page
      .getByTestId('sources-light')
      .getByRole('radio', { name: 'Display 1' })
      .locator('.kr-thumb__image')
    expect(await css(chosen, 'outline-color')).toBe(highlight)
    expect(await css(chosen, 'border-top-style')).toBe('solid')
    const active = page.getByTestId('transcript-light').getByRole('option').nth(2)
    expect(await css(active, 'outline-style')).toBe('solid')
    expect(await css(active, 'outline-color')).toBe(highlight)
  })

  test('keeps the REC red of the clip LED under forced colors', async ({ gallery }) => {
    const { page } = gallery
    await emulate(page, { forcedColors: 'active' })
    // The channel column has one clip LED that is named (the lit one) and a decorative one.
    const lit = page.getByTestId('sources-window-light').getByRole('img', { name: 'Clipping' })

    await expect(lit).toHaveClass(/is-lit/)
    expect(await css(lit, 'background-color')).toBe('rgb(255, 59, 48)')
  })

  test('outlines the menu, the toast, the well and the search field with increased contrast', async ({
    gallery,
  }) => {
    const { page } = gallery
    await emulate(page, { contrast: 'more' })

    const toast = page.getByTestId('toast-light-info').locator('.kr-toast')
    expect(await css(toast, 'outline-style')).toBe('solid')
    expect(await px(toast, 'outline-width')).toBe(1)
    const well = page.getByTestId('transcript-light').locator('.kr-transcript')
    expect(await css(well, 'outline-style')).toBe('solid')
    const { menu } = await openMenu(page, 'light')
    expect(await css(menu, 'outline-style')).toBe('solid')
  })
})

// ---------------------------------------------------------------------------------------------
// axe (05-test-strategy.md section 10)
// ---------------------------------------------------------------------------------------------

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

// DESIGN_SPEC 6 lets the tertiary color carry the text that is not essential: the timestamps of
// the transcript (the shortcut hints of a menu are text.secondary since v1.6.2, so they count). axe cannot know that, so a contrast finding on
// exactly these is left out of the count (and counted in a test of its own, below). Everything else
// has to pass.
const TERTIARY_BY_DESIGN = '.kr-transcript__time'

async function scan(page: Page) {
  // Legacy mode: the default one opens a second page to finish the run, and an Electron window
  // cannot (Target.createTarget is not supported). `label-content-name-mismatch` is an
  // experimental rule that a scan by tag leaves out: it is switched on here, because the switches,
  // the buttons and the tiles are named by words that are on screen, and the rule is how that is
  // checked.
  const results = await new AxeBuilder({ page })
    .setLegacyMode()
    .withTags(WCAG_TAGS)
    .options({ rules: { 'label-content-name-mismatch': { enabled: true } } })
    .analyze()
  const remaining = []
  for (const violation of results.violations) {
    const nodes = []
    for (const node of violation.nodes) {
      const selector = node.target.at(-1)
      const exempt =
        violation.id === 'color-contrast' && typeof selector === 'string'
          ? await page.evaluate(
              ([target, allowed]) => document.querySelector(target)?.closest(allowed) != null,
              [selector, TERTIARY_BY_DESIGN] as const,
            )
          : false
      if (!exempt) nodes.push(node.target)
    }
    if (nodes.length > 0) remaining.push({ id: violation.id, impact: violation.impact, nodes })
  }
  return { results, remaining }
}

test.describe('accessibility scan of the composite gallery', () => {
  for (const [label, query] of [
    ['English', ''],
    ['Brazilian Portuguese', '?lang=pt-BR'],
  ] as const) {
    test(`finds no WCAG 2.2 AA violation in either theme (${label})`, async ({ gallery }) => {
      const page = await gallery.open(query)

      const { results, remaining } = await scan(page)

      expect(remaining).toEqual([])
      // The scan really did look at the components.
      const checked = results.passes.map((pass) => pass.id)
      expect(checked).toContain('aria-input-field-name')
      expect(checked).toContain('button-name')
      expect(checked).toContain('color-contrast')
    })
  }

  test('finds none with a menu open, and with each kind of list open', async ({ gallery }) => {
    const { page } = gallery
    for (const theme of THEMES) {
      const { menu } = await openMenu(page, theme)
      expect((await scan(page)).remaining, `menu ${theme}`).toEqual([])
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)

      await openMenu(page, theme, 'menu-radio-trigger')
      expect((await scan(page)).remaining, `radio menu ${theme}`).toEqual([])
      await page.keyboard.press('Escape')

      const field = fieldOf(page, 'select-many', theme)
      await field.click()
      await expect(page.getByRole('listbox', { name: 'Language' })).toBeVisible()
      expect((await scan(page)).remaining, `select ${theme}`).toEqual([])
      await page.keyboard.press('Escape')
    }
  })

  test('finds none in the reduced-motion and the forced-colors drawing', async ({ gallery }) => {
    const { page } = gallery
    for (const media of [{ reducedMotion: 'reduce' }, { forcedColors: 'active' }] as const) {
      await emulate(page, media)

      expect((await scan(page)).remaining.map((violation) => violation.id)).toEqual([])
    }
  })

  // The highlighted entry of a Menu is the grey of a hovered row in the text colour (DESIGN_SPEC
  // 3.6, 2026-12-14, the ⋯ menu); the white on the blue of v1.6.3 stays with the active option of a
  // Select. Both must read at AA. The grey is translucent: it is measured over the menu it lies on.
  test('holds 4.5:1 for the text on the grey of a lit menu entry, and for white on the blue of a lit option, in both themes', async ({
    gallery,
  }) => {
    const { page } = gallery
    const ratios: Record<string, number> = {}
    for (const theme of THEMES) {
      const { menu } = await openMenu(page, theme)
      await page.keyboard.press('ArrowDown')
      const lit = menu.getByRole('menuitem').first()
      await expect(lit).toBeFocused()
      const fill = over(await css(lit, 'background-color'), await css(menu, 'background-color'))
      ratios[`menu-${theme}`] = contrast(await css(lit, 'color'), fill)
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)

      await fieldOf(page, 'select', theme).click()
      const option = page.getByRole('listbox', { name: 'Language' }).getByRole('option', {
        selected: true,
      })
      ratios[`select-${theme}`] = contrast(
        await css(option, 'color'),
        await css(option, 'background-color'),
      )
      await page.keyboard.press('Escape')
      await expect(page.getByRole('listbox', { name: 'Language' })).toHaveCount(0)
    }
    test.info().annotations.push({ type: 'contrast', description: JSON.stringify(ratios) })

    // White on plain `focus` was 4.499:1 in light and 3.2:1 in dark: the fill of an option takes 28%
    // of the dark ink (DESIGN_SPEC 3.6, v1.6.3), which clears AA in both.
    for (const [where, ratio] of Object.entries(ratios)) {
      expect(ratio, where).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('has an action link in a toast that reads at 4.5:1 or more in both themes', async ({
    gallery,
  }) => {
    const { page } = gallery
    for (const theme of THEMES) {
      const action = page.getByTestId(`toast-${theme}-info`).getByRole('button', { name: 'Show' })
      const background = await css(
        page.getByTestId(`toast-${theme}-info`).locator('.kr-toast'),
        'background-color',
      )

      expect(contrast(await css(action, 'color'), background), theme).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('ends every run of the page with no violation of the policy', async ({ gallery }) => {
    const { page } = gallery
    await openMenu(page, 'light')
    await page.keyboard.press('Escape')
    await fieldOf(page, 'select', 'light').click()
    await page.keyboard.press('Escape')
    await raise(page, { title: 'Policy', duration: 0 })

    expect(await violations(page)).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------
// baselines (05-test-strategy.md section 9): one per component and state, in both themes
// ---------------------------------------------------------------------------------------------

test.describe('visual baselines', () => {
  test.beforeEach(async ({ gallery }) => {
    await gallery.open()
  })

  for (const theme of THEMES) {
    test(`${theme}: the icons and the sizes`, async ({ gallery }) => {
      const { page } = gallery
      for (const id of [`icons-${theme}`, `icon-sizes-${theme}`]) {
        await expect(page.getByTestId(id)).toHaveScreenshot(`${id}.png`, SHOT)
      }
    })

    test(`${theme}: the menu, closed and open, with an entry lit, and the other two menus`, async ({
      gallery,
    }) => {
      const { page } = gallery
      await expect(page.getByTestId(`menu-${theme}`)).toHaveScreenshot(
        `menu-closed-${theme}.png`,
        SHOT,
      )

      const { trigger, menu } = await openMenu(page, theme)
      await page.mouse.move(0, 0)
      await expect(page.getByTestId(`menu-${theme}`)).toHaveScreenshot(
        `menu-open-${theme}.png`,
        SHOT,
      )
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await expect(page.getByTestId(`menu-${theme}`)).toHaveScreenshot(
        `menu-lit-${theme}.png`,
        SHOT,
      )
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expect(trigger).toBeFocused()

      for (const id of ['menu-icons-trigger', 'menu-radio-trigger']) {
        const { trigger: button, menu: popup } = await openMenu(page, theme, id)
        await page.mouse.move(0, 0)
        await expect(page).toHaveScreenshot(`${id}-open-${theme}.png`, {
          ...SHOT,
          clip: await around([button, popup]),
        })
        await page.keyboard.press('Escape')
      }
    })

    test(`${theme}: the selects, closed, open, and the long list scrolled`, async ({ gallery }) => {
      const { page } = gallery
      for (const id of [
        'select',
        'select-format',
        'select-empty',
        'select-disabled',
        'select-many',
      ]) {
        await expect(page.getByTestId(`${id}-${theme}`)).toHaveScreenshot(
          `${id}-${theme}.png`,
          SHOT,
        )
      }

      const field = fieldOf(page, 'select', theme)
      await field.click()
      const list = page.getByRole('listbox', { name: 'Language' })
      await page.mouse.move(0, 0)
      await expect(page).toHaveScreenshot(`select-open-${theme}.png`, {
        ...SHOT,
        clip: await around([field, list]),
      })
      await page.keyboard.press('Escape')

      const many = fieldOf(page, 'select-many', theme)
      await many.click()
      await page.keyboard.press('End')
      await page.mouse.move(0, 0)
      const long = page.getByRole('listbox', { name: 'Language' })
      await expect(page).toHaveScreenshot(`select-many-end-${theme}.png`, {
        ...SHOT,
        clip: await around([many, long]),
      })
      await page.keyboard.press('Escape')
    })

    test(`${theme}: the toasts, of every tone, with and without an action`, async ({ gallery }) => {
      const { page } = gallery
      for (const tone of TOAST_TONES) {
        await expect(page.getByTestId(`toast-${theme}-${tone}`)).toHaveScreenshot(
          `toast-${tone}-${theme}.png`,
          SHOT,
        )
      }
      await expect(page.getByTestId(`toast-title-${theme}`)).toHaveScreenshot(
        `toast-title-${theme}.png`,
        SHOT,
      )
      await expect(page.getByTestId(`toast-host-${theme}`)).toHaveScreenshot(
        `toast-host-${theme}.png`,
        SHOT,
      )
    })

    test(`${theme}: the transcript, with a current segment, searched, tall and empty`, async ({
      gallery,
    }) => {
      const { page } = gallery
      for (const id of ['transcript', 'transcript-search', 'transcript-tall', 'transcript-empty']) {
        await expect(page.getByTestId(`${id}-${theme}`)).toHaveScreenshot(
          `${id}-${theme}.png`,
          SHOT,
        )
      }

      const list = page.getByTestId(`transcript-tall-${theme}`).getByRole('listbox')
      await focusByKeyboard(page, list)
      await page.keyboard.press('ArrowDown')
      await expect(page.getByTestId(`transcript-tall-${theme}`)).toHaveScreenshot(
        `transcript-cursor-${theme}.png`,
        SHOT,
      )
    })

    test(`${theme}: the source picker, in each of its states, and the compact rows`, async ({
      gallery,
    }) => {
      const { page } = gallery
      for (const id of [
        'sources',
        'sources-window',
        'sources-state',
        'sources-portal',
        'source-rows',
      ]) {
        await expect(page.getByTestId(`${id}-${theme}`)).toHaveScreenshot(
          `${id}-${theme}.png`,
          SHOT,
        )
      }

      const picker = page.getByTestId(`sources-${theme}`)
      const button = picker.getByRole('button', { name: /Microphone: / })
      await button.click()
      const menu = page.getByRole('menu', { name: 'Microphone devices' })
      await page.mouse.move(0, 0)
      await expect(page).toHaveScreenshot(`sources-device-menu-${theme}.png`, {
        ...SHOT,
        clip: await around([picker, menu]),
      })
      await page.keyboard.press('Escape')

      await focusByKeyboard(page, picker.getByRole('radio', { name: 'Display 1' }))
      await expect(picker).toHaveScreenshot(`sources-focus-${theme}.png`, SHOT)
    })

    test(`${theme}: reduced motion and forced colors`, async ({ gallery }) => {
      const { page } = gallery
      await emulate(page, { reducedMotion: 'reduce' })
      await expect(page.getByTestId(`toast-${theme}-info`)).toHaveScreenshot(
        `${theme}-reduced-motion-toast.png`,
        SHOT,
      )
      await emulate(page, { reducedMotion: null, forcedColors: 'active' })
      for (const id of [
        `toast-${theme}-info`,
        `select-${theme}`,
        `transcript-search-${theme}`,
        `sources-${theme}`,
        `source-rows-${theme}`,
        `icon-sizes-${theme}`,
      ]) {
        await expect(page.getByTestId(id)).toHaveScreenshot(
          `${theme}-forced-colors-${id}.png`,
          SHOT,
        )
      }
      const { trigger, menu } = await openMenu(page, theme)
      await page.keyboard.press('ArrowDown')
      await page.mouse.move(0, 0)
      await expect(page).toHaveScreenshot(`${theme}-forced-colors-menu.png`, {
        ...SHOT,
        clip: await around([trigger, menu]),
      })
    })
  }
})
