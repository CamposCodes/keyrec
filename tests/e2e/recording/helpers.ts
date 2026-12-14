import type { ElectronApplication, Page } from '@playwright/test'
import { glob, mkdir, open, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type {} from '../../../src/renderer/types/keyrec'
import type { TestConfig } from '../fixtures/app'

// Shared bits of the TEST-10 recording suite (SM-01..34, FR-01..12 of docs/plan/05 section 4).
// Same seams as tests/e2e/recording-controls.spec.ts: one synthetic screen, Windows behaviour.

export const WIN: TestConfig = {
  sources: { screens: 1, windows: 0 },
  permissions: { platform: 'win32', screen: 'granted', mic: 'granted' },
  capabilities: { platform: 'win32' },
  binaries: { ffmpeg: 'ok', ffprobe: 'ok' },
}

export const MAC_ONLY = 'v1 ships on Windows only; macOS-specific path'

/** Sends recordings to `<workDir>/KEYREC`. */
export async function useVideos(app: ElectronApplication, workDir: string): Promise<void> {
  await app.evaluate(({ app }, dir) => {
    app.setPath('videos', dir)
  }, workDir)
}

export function snapshot(popup: Page) {
  return popup.evaluate(() => window.keyrec.recording.getSnapshot())
}

export async function manifests(workDir: string): Promise<{ path: string; data: Manifest }[]> {
  const found: { path: string; data: Manifest }[] = []
  for await (const file of glob('**/manifest.json', { cwd: join(workDir, 'KEYREC') })) {
    const path = join(workDir, 'KEYREC', file)
    found.push({ path, data: JSON.parse(await readFile(path, 'utf8')) as Manifest })
  }
  return found
}

/** Bytes of the `.part` track files in a session folder: what a failure leaves to recover. */
export async function partBytes(sessionDir: string): Promise<number> {
  let total = 0
  for (const name of ['video.part.webm', 'audio.part.webm']) {
    total += await stat(join(sessionDir, name)).then(
      (info) => info.size,
      () => 0,
    )
  }
  return total
}

export interface Manifest {
  state: string
  /** Durable bytes of all tracks, rewritten every few seconds while recording. */
  bytes?: number
  pauses?: unknown[]
  sources?: { video?: { kind?: string }; mic?: boolean; systemAudio?: boolean }
}

/** Every window: what it shows, where it is, whether it is on screen. */
export function windows(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((w) => ({
      url: w.webContents.getURL(),
      bounds: w.getBounds(),
      visible: w.isVisible(),
    })),
  )
}

export async function popupWindow(app: ElectronApplication, popup: Page) {
  const url = popup.url()
  const found = (await windows(app)).find((w) => w.url === url)
  if (!found) throw new Error('pop-up window not found')
  return found
}

/**
 * Puts a file with the name and exact size of the default model (`base`) in `<userData>/models`.
 * The store calls a file of the manifest's size `installed` without hashing it (src/main/models/store.ts),
 * and the whisper stub does not read it.
 */
export async function installFakeModel(userDataDir: string): Promise<void> {
  const dir = join(userDataDir, 'models')
  await mkdir(dir, { recursive: true })
  const file = await open(join(dir, 'ggml-base.bin'), 'w')
  await file.truncate(147_951_465)
  await file.close()
}

/**
 * Collapses the pill's controls (`pill.controls` = `compact`: the 280×48 pill and its ⋯ menu). The pill
 * opens with its controls kept open by default since point 18 (2026-12-14), so a spec about the ⋯ menu
 * or the 280 pill asks for it first. Call it before the recording starts.
 */
export async function useCompactPill(popup: Page): Promise<void> {
  await popup.evaluate(() => window.keyrec.settings.set({ pill: { controls: 'compact' } }))
}

/** Starts from Idle with the Start button and waits until it records. */
/**
 * Starts collecting the `recording.warning` events the pop-up hears (Jornada 12). Returns the reader:
 * every warning since the call, oldest first. The pill hides the toast host, so the event is what a
 * spec can see while recording.
 */
export async function collectWarnings(popup: Page): Promise<() => Promise<unknown[]>> {
  await popup.evaluate(() => {
    const seen: unknown[] = []
    ;(globalThis as unknown as { krWarnings: unknown[] }).krWarnings = seen
    window.keyrec.recording.onWarning((warning) => {
      seen.push(warning)
    })
  })
  return () => popup.evaluate(() => (globalThis as unknown as { krWarnings: unknown[] }).krWarnings)
}

/** The content size of the pop-up window, through the test handle of src/main/windows/test-handle.ts. */
export function popupSize(
  app: ElectronApplication,
): Promise<{ width: number; height: number } | undefined> {
  return app.evaluate(() => {
    const handle = Reflect.get(globalThis, '__keyrecTestPopup') as
      { getWindow(): Electron.BrowserWindow | undefined } | undefined
    const bounds = handle?.getWindow()?.getContentBounds()
    return bounds === undefined ? undefined : { width: bounds.width, height: bounds.height }
  })
}

export async function startRecording(
  popup: Page,
  machine: { waitFor(s: string, o?: { timeout?: number }): Promise<void> },
): Promise<void> {
  await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
  await machine.waitFor('countdown')
  await machine.waitFor('recording')
}
