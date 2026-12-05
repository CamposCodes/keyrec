import type { ElectronApplication, Page } from '@playwright/test'
import { mkdir, open } from 'node:fs/promises'
import { join } from 'node:path'
import type {} from '../../../src/renderer/types/keyrec'
import type { Machine, TestConfig } from '../fixtures/app'
import { expect } from '../fixtures/app'

// Helpers of the transcription suite (TEST-09) and the app suite (TEST-11). The whisper-cli of these
// runs is the stub of tests/fixtures/bin (the `binaries` seam), never the real binary: resources/
// whisper has no binary yet (binaries.json pending). The model is a file of the exact size the
// manifest pins, which is all the model store asks of an installed model (src/main/models/store.ts);
// the stub never parses it.

/** The smallest model of resources/models/models.json, so the fake file and a fake download stay small. */
export const MODEL = 'tiny-q5_1'
export const MODEL_FILE = 'ggml-tiny-q5_1.bin'
export const MODEL_BYTES = 32_152_673
/** Where the fixture server must answer for MODEL: the path of its Hugging Face URL. */
export const MODEL_PATH = `/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/${MODEL_FILE}`

/** A Windows run (v1 is Windows only) with one fake screen and the given whisper stub mode. */
export function windowsConfig(whisper = 'ok', env?: Record<string, string>): TestConfig {
  return {
    sources: { screens: 1, windows: 0 },
    permissions: { platform: 'win32', screen: 'granted', mic: 'granted' },
    capabilities: { platform: 'win32' },
    binaries: { ffmpeg: 'ok', ffprobe: 'ok', whisper: env ? { mode: whisper, env } : whisper },
  }
}

/** Writes MODEL into `<userData>/models` as an installed model (sparse file of the pinned size). */
export async function installModel(userDataDir: string): Promise<string> {
  const dir = join(userDataDir, 'models')
  await mkdir(dir, { recursive: true })
  const path = join(dir, MODEL_FILE)
  const handle = await open(path, 'w')
  await handle.truncate(MODEL_BYTES)
  await handle.close()
  return path
}

/**
 * Records a short clip through the views and stops it. The machine is then on its way through
 * finalizing; the caller waits for the state it expects.
 */
export async function recordClip(
  app: ElectronApplication,
  popup: Page,
  machine: Machine,
  workDir: string,
  transcription: { enabled: boolean } = { enabled: true },
): Promise<void> {
  await app.evaluate(({ app }, dir) => {
    app.setPath('videos', dir)
  }, workDir)
  await machine.waitFor('idle')
  await popup.evaluate(
    (t) =>
      window.keyrec.settings.set({
        general: { countdownSec: 3 },
        transcription: { ...t, model: 'tiny-q5_1' },
      }),
    transcription,
  )
  await popup.getByRole('button', { name: 'Start recording' }).click()
  await machine.waitFor('recording', { timeout: 20_000 })
  await popup.getByRole('button', { name: 'Stop', exact: true }).click()
}

/** The one recording of the library. */
export async function onlyRecording(popup: Page): Promise<{ id: string; transcript: unknown }> {
  const { items } = await popup.evaluate(() => window.keyrec.library.list({}))
  expect(items).toHaveLength(1)
  return items[0] as { id: string; transcript: unknown }
}

/** Whether a process id is still alive. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
