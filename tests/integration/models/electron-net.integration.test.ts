import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sha256Hex } from '../../../src/main/models/downloader.testkit'
import { electronAvailability, repoRoot } from '../utility/electron'
import { runElectronHarness, type ElectronRun } from './electron/run'
import type { ScenarioResult } from './electron/protocol'
import { FixtureServer } from './helpers/fixture-server'

// The model downloader on the real `net.fetch` of Electron, behind the network seam of the test mode
// (TRX-05; the notes "From TEST-02" and "From ARCH-16" of docs/plan/CHANGE-REQUESTS.md). The unit tests
// and downloader.integration.test.ts run the downloader on Node's `fetch`. This one runs it in an
// Electron main process (./electron/main.ts) with the fetch that the app uses, and checks the three
// things that only Chromium's network stack can answer:
//
//   - a redirect is followed inside `net.fetch` (the downloader never asks for `redirect: 'manual'`,
//     which Electron 45 cancels), and the hop to the CDN host goes through the seam's protocol handler;
//   - `Range` and `If-Range` (and `Accept-Encoding: identity`) survive the redirect and the handler, so
//     that a resume gets a 206 from the file server;
//   - an AbortSignal stops a body that is being read.
//
// The files are asked for as `https://huggingface.co/...`, as in the manifest. The seam sends that host
// and the CDN host of the redirect (`https://us.aws.cdn.hf.co/...`) to the fixture server, and refuses
// everything else.
//
// It needs the Electron binary, and on Linux a display or xvfb-run (tests/integration/utility/electron.ts).
// Without them the test is skipped and says why; KEYREC_REQUIRE_ELECTRON=1 makes that a failure.

const availability = electronAvailability()
const required = process.env.KEYREC_REQUIRE_ELECTRON === '1'

const COMMIT = '5359861c739e955e79d9a303bcbc70fb988958b1'
const data = new Uint8Array(readFileSync(join(repoRoot, 'tests/fixtures/models/fake-tiny.bin')))
const SHA = sha256Hex(data)

/**
 * The codings that a request asked for. The seam forwards each request to the fixture server with Node's
 * `fetch`, which follows the Fetch standard and adds `Accept-Encoding: identity` to a request that has a
 * `Range` header, so a resumed request reaches the server as `identity, identity`. Whatever the number of
 * times, the only coding is identity.
 */
function codings(value: string | null): string[] {
  return [...new Set((value ?? '').split(',').map((coding) => coding.trim()))]
}

describe.skipIf(!availability.available)('model downloads on Electron net.fetch (TRX-05)', () => {
  let server: FixtureServer
  let run: ElectronRun | undefined

  beforeAll(async () => {
    if (!availability.available) return
    server = await FixtureServer.start({
      files: ['full', 'resume', 'bad'].map((name) => ({ name: `ggml-fake-${name}.bin`, data })),
      // The redirect of the hub names a CDN host that exists only in the seam's map.
      cdnOrigin: 'https://us.aws.cdn.hf.co',
    })
    server.behavior.bytesPerSecond = 900_000

    const file = (name: string, sha256 = SHA): ElectronRunFile => ({
      name: `fake-${name}`,
      file: `ggml-fake-${name}.bin`,
      url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/${COMMIT}/ggml-fake-${name}.bin`,
      bytes: data.byteLength,
      sha256,
    })
    run = await runElectronHarness(availability, {
      base: server.origin,
      full: file('full'),
      resume: file('resume'),
      bad: file('bad', 'd'.repeat(64)),
      cancelAtBytes: 300_000,
    })
    console.info(
      `[keyrec] the downloader harness ran in ${String(run.durationMs)} ms on Electron ${run.output.electron} (Node ${run.output.node})`,
    )
  }, 300_000)

  afterAll(async () => {
    await run?.dispose()
    await server.stop()
  })

  /** What a scenario recorded. One that threw inside Electron fails here, with its stack. */
  function scenario(name: string): ScenarioResult {
    if (run === undefined) throw new Error('the harness did not run')
    const result = run.output.scenarios[name]
    if (result === undefined) {
      throw new Error(`The scenario "${name}" never ran.\n${run.stdout}\n${run.stderr}`)
    }
    if (!result.ok)
      throw new Error(`The scenario "${name}" failed inside Electron:\n${result.error ?? ''}`)
    return result
  }

  it('runs to the end in the Electron of this repository, and exits cleanly', () => {
    expect(run?.output.aborted).toBeUndefined()
    expect(run?.output.finished).toBe(true)
    expect(run?.exitCode).toBe(0)
    const { version } = JSON.parse(
      readFileSync(join(repoRoot, 'node_modules', 'electron', 'package.json'), 'utf8'),
    ) as { version: string }
    expect(run?.output.electron).toBe(version)
  })

  it('downloads through the redirect: asked for on the Hugging Face host, served by the CDN host', () => {
    expect(scenario('full').outcomes).toEqual([
      { kind: 'installed', resumedFrom: 0, downloadedBytes: 1_048_576 },
    ])
    expect(scenario('full').files).toEqual(['ggml-fake-full.bin'])

    // The server saw the hub and then the CDN, each once.
    expect(
      server.requests
        .filter((request) => request.file === 'ggml-fake-full.bin')
        .map((request) => [request.kind, request.status]),
    ).toEqual([
      ['hub', 302],
      ['cdn', 200],
    ])
    // And the seam saw two requests of the one download, both mapped to the fixture server.
    const seen = run?.output.seamRequests.filter((request) =>
      request.url.includes('ggml-fake-full.bin'),
    )
    expect(
      seen?.map((request) => [request.via, request.action, new URL(request.url).host]),
    ).toEqual([
      ['protocol', 'rewrite', 'huggingface.co'],
      ['protocol', 'rewrite', 'us.aws.cdn.hf.co'],
    ])
  })

  it('sends the request that the downloader means: uncompressed, no cookies, no range for a fresh file', () => {
    const cdn = server.cdnRequests('ggml-fake-full.bin')[0]
    expect(cdn).toMatchObject({ cookie: null, range: null, ifRange: null })
    expect(codings(cdn?.acceptEncoding ?? null)).toEqual(['identity'])
  })

  it('resumes a cancelled download: Range and If-Range reach the file server through the redirect, and the answer is a 206', () => {
    const { outcomes, files } = scenario('resume')
    const [first, second] = outcomes
    expect(first?.kind).toBe('cancelled')
    expect(first?.bytes).toBeGreaterThanOrEqual(300_000)
    expect(second).toMatchObject({ kind: 'installed', resumedFrom: first?.bytes })
    // The model, and no partial file or sidecar of the cancelled download.
    expect(files.filter((name) => name.includes('resume'))).toEqual(['ggml-fake-resume.bin'])

    const cdn = server.cdnRequests('ggml-fake-resume.bin')
    expect(cdn).toHaveLength(2)
    expect(cdn[0]).toMatchObject({ range: null, status: 200 })
    expect(cdn[1]).toMatchObject({
      range: `bytes=${String(first?.bytes)}-`,
      ifRange: server.files.get('ggml-fake-resume.bin')?.etag,
      cookie: null,
      status: 206,
      bytesSent: 1_048_576 - (first?.bytes ?? 0),
    })
    expect(codings(cdn[1]?.acceptEncoding ?? null)).toEqual(['identity'])
    // Every attempt asked the hub, and so got a signed URL of its own.
    const hub = server.hubRequests('ggml-fake-resume.bin')
    expect(hub).toHaveLength(2)
    expect(cdn[0]?.token).not.toBe(cdn[1]?.token)
  })

  it('refuses a file that does not match its pinned hash, and leaves nothing of it', () => {
    const { outcomes, files } = scenario('checksum')
    expect(outcomes).toHaveLength(1)
    expect(outcomes[0]).toMatchObject({ kind: 'failed', code: 'TRX_E_MODEL_CHECKSUM' })
    expect(files.filter((name) => name.includes('bad'))).toEqual([])
  })

  it('installed exactly the pinned bytes, and the seam refused no request', () => {
    const verified = Object.entries(run?.output.scenarios ?? {}).filter(([name]) =>
      name.startsWith('installed:'),
    )
    expect(verified.map(([name]) => name).sort()).toEqual([
      'installed:ggml-fake-full.bin',
      'installed:ggml-fake-resume.bin',
    ])
    for (const [, result] of verified) expect(result.ok).toBe(true)
    expect(run?.output.denied).toEqual([])
  })
})

interface ElectronRunFile {
  readonly name: string
  readonly file: string
  readonly url: string
  readonly bytes: number
  readonly sha256: string
}

it.runIf(required && !availability.available)(
  'has the Electron that KEYREC_REQUIRE_ELECTRON=1 asks for',
  () => {
    throw new Error(availability.available ? '' : availability.reason)
  },
)
