import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from './fixtures/app'

// TEMPORARY (CAP-08): takes pictures of the overlay pages for a look. Deleted before the task is
// handed in. It writes only when CAP08_SHOTS names a folder, and it does nothing else.

const OUT = process.env.CAP08_SHOTS ?? ''
const HANDLE = '__keyrecTestRegion'

interface Handle {
  begin(): void
  result(): Promise<unknown>
  cancel(): void
  showFrame(region: unknown): Promise<boolean>
  hideFrame(): void
}

function overlayPages(app: ElectronApplication): Page[] {
  return app.windows().filter((page) => page.url().endsWith('/overlay.html'))
}

/** The pictures of every overlay window, with their alpha, as base64 PNGs, in window order. */
function capture(
  app: ElectronApplication,
): Promise<{ id: number; png: string; width: number; height: number }[]> {
  return app.evaluate(async ({ BrowserWindow }) => {
    const out: { id: number; png: string; width: number; height: number }[] = []
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || !win.webContents.getURL().endsWith('/overlay.html')) continue
      const image = await win.webContents.capturePage()
      const size = image.getSize()
      out.push({
        id: win.id,
        png: image.toPNG().toString('base64'),
        width: size.width,
        height: size.height,
      })
    }
    return out
  })
}

test('pictures of the selection, the frame and the still frame', async ({ app }) => {
  test.skip(OUT === '', 'CAP08_SHOTS is not set')
  mkdirSync(OUT, { recursive: true })

  // The selection: the box in the middle of the display of the pointer, and the crosshair at a point.
  await app.evaluate((_e, h) => {
    ;(Reflect.get(globalThis, h) as Handle).begin()
  }, HANDLE)
  await expect.poll(() => overlayPages(app).length).toBeGreaterThan(0)
  const pages = overlayPages(app)
  for (const page of pages) await page.locator('.kr-region').waitFor({ state: 'attached' })
  let withBox: Page | undefined
  for (const page of pages)
    if ((await page.locator('.kr-region__box').count()) === 1) withBox = page
  if (withBox === undefined) throw new Error('no page has a box')
  await withBox.mouse.move(420, 300)
  await expect(withBox.locator('.kr-region__line--h')).toHaveCount(1)
  const selection = await capture(app)
  selection.forEach((shot, index) => {
    writeFileSync(join(OUT, `selection-${String(index)}.png`), Buffer.from(shot.png, 'base64'))
  })
  writeFileSync(
    join(OUT, 'selection-size.txt'),
    JSON.stringify(selection.map(({ width, height }) => ({ width, height }))),
  )

  // A small box near the top left: the bar hangs under it, and the box is too small to record (DONE waits).
  await withBox.mouse.move(40, 20)
  await withBox.mouse.down()
  await withBox.mouse.move(60, 40, { steps: 3 })
  await withBox.mouse.up()
  await expect(withBox.locator('.kr-region__chip--invalid')).toHaveCount(1)
  const small = await capture(app)
  small.forEach((shot, index) => {
    writeFileSync(join(OUT, `small-${String(index)}.png`), Buffer.from(shot.png, 'base64'))
  })

  await withBox.keyboard.press('Escape')
  await app.evaluate((_e, h) => (Reflect.get(globalThis, h) as Handle).result(), HANDLE)
  await expect.poll(() => overlayPages(app).length).toBe(0)
})
