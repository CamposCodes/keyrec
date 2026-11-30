import { app, session } from 'electron'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createMemoryLogger } from '../../../../src/main/log'
import {
  downloadFile,
  electronFetch,
  PROGRESS_INTERVAL_MS,
  type DownloadOutcome,
  type EngineDeps,
} from '../../../../src/main/models/downloader'
import type { DownloadableFile } from '../../../../src/main/models/manifest'
import { createModelStore } from '../../../../src/main/models/store'
import { errorCodeOf } from '../../../../src/shared/errors'
import { CallLog } from '../../../../src/main/testing/log'
import { installNetworkSeam, modelRedirects } from '../../../../src/main/testing/seams/network'
import type { HarnessConfig, HarnessOutput, RecordedOutcome, ScenarioResult } from './protocol'

// The harness of the model downloader's Electron test (TRX-05). It runs inside a real Electron main
// process (../electron-net.integration.test.ts builds it with electron-vite and launches it) and runs
// the real downloader on the real `net.fetch` of Electron, behind the network seam of the test mode
// (src/main/testing/seams/network.ts): the manifest URLs are the Hugging Face ones, the seam maps the
// Hugging Face hosts to the fixture server, and the hub's redirect to a CDN host goes through it too.
// That is what an E2E run of the model manager does (05 section 5.2, the `network` seam), here without
// the window.
//
// The scenarios:
//   full      one download, asked for as `https://huggingface.co/...`, redirected to a CDN host
//   resume    a download cancelled with an AbortSignal after some bytes, then resumed: Range and If-Range
//             must get through the redirect and the protocol handler, and the answer must be a 206
//   checksum  a manifest that pins another hash: the file is refused and deleted

const raw = process.env.KEYREC_IT_CONFIG
if (raw === undefined) throw new Error('KEYREC_IT_CONFIG is not set')
const config = JSON.parse(raw) as HarnessConfig

const scenarios: Record<string, ScenarioResult> = {}
const seamLog = new CallLog()
let seamRequests: HarnessOutput['seamRequests'] = []
let denied: string[] = []
let aborted: string | undefined
let finished = false

function write(): void {
  const output: HarnessOutput = {
    electron: process.versions.electron,
    node: process.versions.node,
    scenarios,
    seamRequests,
    denied,
    finished,
    ...(aborted === undefined ? {} : { aborted }),
  }
  writeFileSync(config.resultFile, JSON.stringify(output, null, 2))
}

function describeError(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}\n${error.stack ?? ''}`
    : String(error)
}

const memory = createMemoryLogger('models-electron-it', { level: 'debug' })
const store = createModelStore({ dir: () => config.dir, log: memory.logger })

function engine(): EngineDeps {
  return {
    store,
    // The real thing: `net.fetch`, which is what the app uses.
    fetch: electronFetch,
    log: memory.logger,
    now: () => performance.now(),
    progressIntervalMs: PROGRESS_INTERVAL_MS,
    checkpointMs: 1_000,
    checkpointBytes: 32 * 1024 * 1024,
  }
}

function recorded(outcome: DownloadOutcome): RecordedOutcome {
  return outcome.kind === 'installed'
    ? {
        kind: 'installed',
        resumedFrom: outcome.resumedFrom,
        downloadedBytes: outcome.downloadedBytes,
      }
    : { kind: 'cancelled', bytes: outcome.bytes }
}

async function attempt(
  file: DownloadableFile,
  options: Parameters<typeof downloadFile>[2] = {},
): Promise<RecordedOutcome> {
  try {
    return recorded(await downloadFile(file, engine(), options))
  } catch (error) {
    return {
      kind: 'failed',
      code: errorCodeOf(error) ?? 'none',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

async function scenario(name: string, body: () => Promise<RecordedOutcome[]>): Promise<void> {
  const startedAt = Date.now()
  try {
    const outcomes = await body()
    scenarios[name] = {
      ok: true,
      outcomes,
      files: readdirSync(config.dir).sort(),
      ms: Date.now() - startedAt,
    }
  } catch (error) {
    scenarios[name] = {
      ok: false,
      error: describeError(error),
      outcomes: [],
      files: [],
      ms: Date.now() - startedAt,
    }
  }
  write()
}

void app
  .whenReady()
  .then(async () => {
    const seam = installNetworkSeam(
      { redirects: modelRedirects(config.base), allow: [] },
      { protocol: session.defaultSession.protocol, fetchHost: globalThis, log: seamLog },
    )

    await scenario('full', async () => [await attempt(config.full)])

    await scenario('resume', async () => {
      const stop = new AbortController()
      const first = await attempt(config.resume, {
        signal: stop.signal,
        onProgress: (progress) => {
          if (progress.bytes >= config.cancelAtBytes) stop.abort()
        },
      })
      const second = await attempt(config.resume)
      return [first, second]
    })

    await scenario('checksum', async () => [await attempt(config.bad)])

    // What is installed is what the manifest pins.
    const installed = readdirSync(config.dir).filter((name) => name.endsWith('.bin'))
    for (const name of installed) {
      const digest = createHash('sha256')
        .update(readFileSync(join(config.dir, name)))
        .digest('hex')
      scenarios[`installed:${name}`] = {
        ok: digest === config.full.sha256,
        outcomes: [],
        files: [digest],
        ms: 0,
      }
    }

    seamRequests = seam.handle.requests()
    denied = seam.handle.denied()
    seam.dispose()
    finished = true
  })
  .catch((error: unknown) => {
    aborted = describeError(error)
  })
  .finally(() => {
    write()
    app.exit(0)
  })
