import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type {} from '../../../src/renderer/types/keyrec'
import { fault } from '../fixtures/faults'
import { expect, test } from '../fixtures/app'
import { MODEL, MODEL_BYTES, MODEL_FILE, MODEL_PATH, installModel, windowsConfig } from './helpers'

// TEST-09: the model manager in the real app, MD-01 to MD-07 of docs/plan/05 section 4.4. The
// downloads go to the fixture server (`modelServer`), which plays Hugging Face. Its body is zeros of
// the pinned size, so it never matches the pinned SHA-256: a download that reaches the last byte
// fails the checksum (MD-05), which is the only end a fake body can have. A successful install is
// covered by the unit tests of the downloader (src/main/models/downloader*.test.ts).

test.use({ testConfig: windowsConfig('ok') })

const BODY = new Uint8Array(MODEL_BYTES)

interface Row {
  name: string
  status: string
  downloadedBytes: number
  error: { code: string } | null
}

async function row(popup: Page): Promise<Row | undefined> {
  const rows = (await popup.evaluate(() => window.keyrec.models.list())) as Row[]
  return rows.find((model) => model.name === 'tiny-q5_1')
}

/** Collects `models.progress` and `models.changed` in the page. */
async function listen(popup: Page): Promise<void> {
  await popup.evaluate(() => {
    const heard = { progress: [] as number[], changed: [] as { status: string; code?: string }[] }
    Reflect.set(window, '__models', heard)
    window.keyrec.models.onProgress(() => heard.progress.push(performance.now()))
    window.keyrec.models.onChanged((info) =>
      heard.changed.push({ status: info.status, code: info.error?.code }),
    )
  })
}

function heard(
  popup: Page,
): Promise<{ progress: number[]; changed: { status: string; code?: string }[] }> {
  return popup.evaluate(() => Reflect.get(window, '__models') as never)
}

function download(popup: Page): Promise<string> {
  return popup.evaluate(
    (name) =>
      window.keyrec.models
        .download({ name })
        .then(() => '')
        .catch((error: unknown) => String(error)),
    MODEL,
  )
}

test('MD-01: the manager lists every model of the manifest, none downloaded', async ({
  popup,
  machine,
}) => {
  await machine.waitFor('idle')
  const rows = (await popup.evaluate(() => window.keyrec.models.list())) as Row[]
  expect(rows.length).toBeGreaterThanOrEqual(20)
  expect(rows.every((model) => model.status === 'not-downloaded')).toBe(true)
})

test('MD-02 MD-05: progress at most 4 Hz, then a checksum mismatch deletes the file and shows the error', async ({
  popup,
  machine,
  modelServer,
  userDataDir,
}) => {
  await machine.waitFor('idle')
  modelServer.serve(MODEL_PATH, { body: BODY, chunkBytes: 1 << 20, delayMs: 50 })
  await listen(popup)
  expect(await download(popup)).toBe('')
  await expect.poll(async () => (await row(popup))?.status, { timeout: 30_000 }).toBe('failed')
  expect((await row(popup))?.error?.code).toBe('TRX_E_MODEL_CHECKSUM')
  const { progress, changed } = await heard(popup)
  expect(changed.at(-1)).toEqual({ status: 'failed', code: 'TRX_E_MODEL_CHECKSUM' })
  expect(progress.length).toBeGreaterThan(1)
  // At most four a second: over n events, n - 1 gaps of 250 ms at least (a little slack for timers).
  const span = (progress.at(-1) ?? 0) - (progress[0] ?? 0)
  expect(span).toBeGreaterThanOrEqual((progress.length - 1) * 240)
  await expect(stat(join(userDataDir, 'models', MODEL_FILE))).rejects.toThrow()
})

test('MD-03: a download killed half way resumes with a Range request', async ({
  app,
  popup,
  machine,
  modelServer,
  relaunch,
}) => {
  await machine.waitFor('idle')
  modelServer.serve(MODEL_PATH, { body: BODY, chunkBytes: 256 << 10, delayMs: 100 })
  expect(await download(popup)).toBe('')
  // The downloader checkpoints every second: wait for a few, then cut the app off.
  await expect
    .poll(async () => (await row(popup))?.downloadedBytes ?? 0, { timeout: 20_000 })
    .toBeGreaterThan(2 << 20)
  app.process().kill()
  const second = await relaunch()
  await expect.poll(async () => (await row(second.popup))?.status).toBe('resumable')
  modelServer.fault(MODEL_PATH, { chunkBytes: 1 << 20, delayMs: 0 })
  expect(await download(second.popup)).toBe('')
  await expect
    .poll(
      () =>
        modelServer.requests.filter((r) => r.path === MODEL_PATH && r.range !== undefined).length,
      {
        timeout: 20_000,
      },
    )
    .toBeGreaterThan(0)
  const resumed = modelServer.requests.find((r) => r.path === MODEL_PATH && r.range !== undefined)
  expect(resumed?.range).toMatch(/^bytes=[1-9]\d*-$/)
  expect(resumed?.status).toBe(206)
})

test('MD-04: an ETag change restarts the download from zero', async ({
  popup,
  machine,
  modelServer,
}) => {
  await machine.waitFor('idle')
  modelServer.serve(MODEL_PATH, { body: BODY, etag: 'first', chunkBytes: 256 << 10, delayMs: 100 })
  expect(await download(popup)).toBe('')
  await expect
    .poll(async () => (await row(popup))?.downloadedBytes ?? 0, { timeout: 20_000 })
    .toBeGreaterThan(2 << 20)
  await popup.evaluate((name) => window.keyrec.models.cancel({ name }), MODEL)
  await expect.poll(async () => (await row(popup))?.status).toBe('resumable')
  modelServer.serve(MODEL_PATH, { body: BODY, etag: 'second', chunkBytes: 1 << 20, delayMs: 0 })
  expect(await download(popup)).toBe('')
  await expect
    .poll(
      () =>
        modelServer.requests.filter((r) => r.path === MODEL_PATH && r.ifRange !== undefined).length,
      {
        timeout: 20_000,
      },
    )
    .toBeGreaterThan(0)
  const resumed = modelServer.requests.find((r) => r.path === MODEL_PATH && r.ifRange !== undefined)
  // The old validator no longer holds: the server sends the whole file, which starts over.
  expect(resumed?.status).toBe(200)
})

test.describe('low disk', () => {
  test.use({ testConfig: { ...windowsConfig('ok'), faults: [fault.lowDisk('1MB')] } })

  test('MD-06: a disk without room refuses the download with TRX_E_MODEL_DISK', async ({
    popup,
    machine,
    modelServer,
  }) => {
    await machine.waitFor('idle')
    modelServer.serve(MODEL_PATH, { body: BODY })
    const error = await download(popup)
    if (error === '') {
      await expect.poll(async () => (await row(popup))?.error?.code).toBe('TRX_E_MODEL_DISK')
    } else {
      expect(error).toContain('TRX_E_MODEL_DISK')
    }
    expect(
      modelServer.requests.filter((r) => r.method === 'GET' && r.path === MODEL_PATH),
    ).toHaveLength(0)
  })
})

test('MD-07: deleting a model removes its file and its row goes back to not downloaded', async ({
  popup,
  machine,
  userDataDir,
}) => {
  const file = await installModel(userDataDir)
  await machine.waitFor('idle')
  await expect.poll(async () => (await row(popup))?.status).toBe('installed')
  await popup.evaluate((name) => window.keyrec.models.delete({ name }), MODEL)
  await expect.poll(async () => (await row(popup))?.status).toBe('not-downloaded')
  await expect(stat(file)).rejects.toThrow()
})
