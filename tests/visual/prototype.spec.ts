import { _electron as electron, expect, test } from '@playwright/test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchEnv, repoRoot } from '../e2e/fixtures/build'
import { closeApp } from '../e2e/fixtures/processes'

// TEST-07: reference images of the design prototype (docs/design/prototype/index.html). Every
// [data-screen] pop-up of the canvas, in the light and the dark theme, is captured at the exact size
// its frame label states (DESIGN_SPEC section 4, e.g. "360 × 236"), and the size is asserted.
//
// The images live in tests/visual/reference/<platform>/<screen>-<theme>.png, one folder per OS
// because fonts and anti-aliasing differ. A missing image is written on the first run; after that
// every run must produce the same bytes. KEYREC_UPDATE_REFERENCE=1 rewrites them after a design
// change. Nothing reaches the network: the Google Fonts stylesheet of the prototype is answered with
// the Sora and DM Mono files the app ships (src/renderer/assets/fonts), every other request is
// refused, so a run is reproducible offline.
//
// The `visual` project of playwright.config.ts exists on Linux only. Elsewhere run this file with a
// config of your own outside the repo (testDir tests/visual, testMatch prototype.spec.ts).

const PROTOTYPE = join(repoRoot, 'docs/design/prototype/index.html')
const FONTS = join(repoRoot, 'src/renderer/assets/fonts')
const REFERENCE = join(__dirname, 'reference', process.platform)
const UPDATE = process.env.KEYREC_UPDATE_REFERENCE === '1'
const FONT_ORIGIN = 'https://keyrec-fonts.local'

const FONT_CSS = `
@font-face{font-family:'Sora';font-weight:100 800;font-display:block;src:url(${FONT_ORIGIN}/sora-latin-wght-normal.woff2) format('woff2')}
@font-face{font-family:'DM Mono';font-weight:300;font-display:block;src:url(${FONT_ORIGIN}/dm-mono-latin-300-normal.woff2) format('woff2')}
@font-face{font-family:'DM Mono';font-weight:400;font-display:block;src:url(${FONT_ORIGIN}/dm-mono-latin-400-normal.woff2) format('woff2')}
@font-face{font-family:'DM Mono';font-weight:500;font-display:block;src:url(${FONT_ORIGIN}/dm-mono-latin-500-normal.woff2) format('woff2')}
`

const SCREENS = [
  'idle',
  'sources',
  'countdown',
  'recording',
  'paused',
  'processing',
  'done',
  'settings',
  'permissions',
  'firstmodel',
] as const

test.describe.configure({ mode: 'serial' })

for (const theme of ['light', 'dark'] as const) {
  test(`prototype screens, ${theme}`, async () => {
    const app = await electron.launch({
      args: [join(repoRoot, 'tests/visual/keycap/electron-main.cjs')],
      cwd: repoRoot,
      env: launchEnv(),
      chromiumSandbox: process.env.KEYREC_E2E_SANDBOX === '1',
    })
    try {
      const page = await app.firstWindow()
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await page.route('**/*', async (route) => {
        const url = route.request().url()
        if (url.startsWith('file:')) return route.continue()
        if (url.startsWith('https://fonts.googleapis.com/css2')) {
          return route.fulfill({ contentType: 'text/css', body: FONT_CSS })
        }
        if (url.startsWith(FONT_ORIGIN)) {
          const file = url.slice(FONT_ORIGIN.length + 1)
          return route.fulfill({ contentType: 'font/woff2', body: readFileSync(join(FONTS, file)) })
        }
        return route.abort()
      })
      const url = new URL(pathToFileURL(PROTOTYPE).href)
      url.search = `?theme=${theme}&motion=reduced&mode=canvas&zoom=1`
      await page.goto(url.href)
      await page.evaluate(() => document.fonts.ready)
      expect(await page.evaluate(() => document.fonts.check('16px Sora'))).toBe(true)

      const found = await page
        .locator('[data-screen]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-screen')))
      expect(found).toEqual([...SCREENS])

      mkdirSync(REFERENCE, { recursive: true })
      for (const screen of SCREENS) {
        const frame = page.locator('figure.frame', {
          has: page.locator(`[data-screen="${screen}"]`),
        })
        const popup = frame.locator('.popup')
        const label = (await frame.locator('.flabel .dim').textContent()) ?? ''
        const [, w, h] = (/(\d+) × (\d+)/.exec(label) ?? []).map(Number)
        const box = await popup.boundingBox()
        expect.soft(box && [Math.round(box.width), Math.round(box.height)], screen).toEqual([w, h])

        const shot = await popup.screenshot({ animations: 'disabled', caret: 'hide' })
        const file = join(REFERENCE, `${screen}-${theme}.png`)
        if (UPDATE || !existsSync(file)) {
          writeFileSync(file, shot)
          continue
        }
        const same = readFileSync(file).equals(shot)
        if (!same) writeFileSync(test.info().outputPath(`${screen}-${theme}-actual.png`), shot)
        expect.soft(same, `${screen}-${theme}.png differs from the reference`).toBe(true)
      }
    } finally {
      // Kills the process tree if the quit hangs.
      await closeApp(app)
    }
  })
}
