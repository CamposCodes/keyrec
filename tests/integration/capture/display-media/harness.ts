import {
  app,
  BrowserWindow,
  desktopCapturer,
  nativeImage,
  protocol,
  session,
  webContents,
  type WebFrameMain,
} from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  getCaptureCapabilities,
  setCaptureCapabilitiesOverride,
} from '../../../../src/main/capture/capabilities'
import {
  armDisplayMedia,
  DisplayMediaController,
  disposeDisplayMediaController,
  getDisplayMediaController,
} from '../../../../src/main/capture/display-media'
import { getSourceLister } from '../../../../src/main/capture/sources'
import { createMemoryLogger } from '../../../../src/main/log'
import { createOriginMatcher } from '../../../../src/main/security/permissions'
import {
  APP_ORIGIN,
  APP_SCHEME_REGISTRATION,
  installAppProtocol,
} from '../../../../src/main/security/protocol'
import { CallLog } from '../../../../src/main/testing/log'
import { installSourcesSeam, type SessionLike } from '../../../../src/main/testing/seams/sources'
import type {
  HarnessOutput,
  ListSummary,
  ScenarioResult,
  SeamRequest,
  StreamResult,
  Timing,
} from './results'

// The harness of the CAP-05 integration test. It runs inside a real Electron main process
// (./electron.ts builds it with electron-vite and launches it), and does what the app does with the
// display-media handler: pages served from the app's own origin (`app://keyrec`) in hidden windows,
// like the capture window, call `navigator.mediaDevices.getDisplayMedia`, and main answers from a
// plan that it armed (src/main/capture/display-media.ts, the real code, on the real session). It
// decides nothing: the test (../display-media.electron.test.ts) reads the JSON that this writes and
// makes the assertions.
//
// Two phases.
//  - With the `sources` seam of TEST-02 (src/main/testing/seams/sources.ts): fake screens and windows
//    (`screen:90001:0`), and a fake source that becomes the requesting frame, which gives a live
//    video track on every OS with no screen and no permission. This is what runs everywhere. It also
//    fakes the machine (the probe's override, as TEST-02's `capabilities` seam does), to see what the
//    handler asks Electron for on Windows, macOS 13, macOS 15, Linux on X11 and in a Wayland session.
//  - On the real screens and windows of the machine, when KEYREC_REAL_CAPTURE=1. It needs a display
//    and, for the system audio of Windows, an audio device; nothing is recorded, the streams are
//    stopped as soon as they are seen.
//
// What the page sees is recorded, and what the handler gave Electron comes from the seam's record.
// Window titles are never recorded.
//
// Slow machines. A window that is not shown can take a minute to open on a machine that is starved of
// CPU (the full test run, with other Electron processes going, took 60 s for one: the note "show:false
// windows failed to load under machine starvation" of ARCH-07). So the windows are opened once and
// together, at the start of a phase, every wait has a limit that names what it waited for, and the
// time of each is recorded (`timings`), so that a slow run says where it was slow.

const resultFile = process.env.KEYREC_IT_RESULT
if (resultFile === undefined) throw new Error('KEYREC_IT_RESULT is not set')
const realCapture = process.env.KEYREC_REAL_CAPTURE === '1'

/** A window that has not loaded its page in this long never will. */
const LOAD_TIMEOUT_MS = 150_000
/** A page that has no answer to `getDisplayMedia` in this long has none: a hang, not a slow machine. */
const ASK_TIMEOUT_MS = 60_000
/** The whole harness. The test gives the process a little longer than this. */
const WATCHDOG_MS = 420_000

// The `app` scheme as the app registers it, and a second one for "a page that is not the app's".
protocol.registerSchemesAsPrivileged([
  APP_SCHEME_REGISTRATION,
  { scheme: 'other', privileges: { standard: true, secure: true } },
])

const scenarios: Record<string, ScenarioResult> = {}
const timings: Timing[] = []
let aborted: string | undefined
let finished = false
let capabilities: unknown

function write(): void {
  const output: HarnessOutput = {
    electron: process.versions.electron,
    node: process.versions.node,
    platform: process.platform,
    capabilities,
    realCapture,
    scenarios,
    timings,
    ...(aborted === undefined ? {} : { aborted }),
    finished,
  }
  writeFileSync(resultFile ?? '', JSON.stringify(output, null, 2))
}

function describeError(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}\n${error.stack ?? ''}`
    : String(error)
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/** `promise`, or a rejection that says what was waited for if it takes longer than `ms`. */
async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${what}: no answer after ${String(ms)} ms`))
        }, ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function timed<T>(label: string, run: () => Promise<T>): Promise<T> {
  const started = Date.now()
  try {
    return await run()
  } finally {
    timings.push({ label, ms: Date.now() - started })
  }
}

async function scenario(name: string, run: () => Promise<unknown>): Promise<void> {
  const started = Date.now()
  try {
    scenarios[name] = { ok: true, data: await run(), ms: Date.now() - started }
  } catch (error) {
    scenarios[name] = { ok: false, error: describeError(error), ms: Date.now() - started }
  }
  write()
}

// ---------------------------------------------------------------------------------------------
// Pages and windows
// ---------------------------------------------------------------------------------------------

const PAGES: Readonly<Record<string, string>> = {
  'index.html': '<!doctype html><meta charset="utf-8"><title>capture</title>',
  'frame.html': '<!doctype html><meta charset="utf-8"><title>frame</title>',
  // The page of the capture window in these scenarios: it has a frame, to be the rogue frame of a
  // request, and its own requests are the ones that the plan is for.
  'outer.html':
    '<!doctype html><meta charset="utf-8"><title>outer</title><iframe src="app://keyrec/frame.html"></iframe>',
}

// The app's own policy forbids frames; this page needs one.
const TEST_CSP = "default-src 'self'; frame-src 'self'; media-src 'self' blob: mediastream:"

const APP_PAGE = `${APP_ORIGIN}/index.html`
const CAPTURE_PAGE = `${APP_ORIGIN}/outer.html`
const FOREIGN_PAGE = 'other://elsewhere/index.html'

/** A hidden window like the capture window, on a page of the app (or of the other scheme). */
function openWindow(label: string, url: string): Promise<BrowserWindow> {
  return timed(`open ${label}`, async () => {
    const window = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        backgroundThrottling: false,
        autoplayPolicy: 'no-user-gesture-required',
      },
    })
    await within(window.loadURL(url), LOAD_TIMEOUT_MS, `loading ${label}`)
    return window
  })
}

/** What the page runs. No user gesture: the capture window has none. */
function streamCode(audio: boolean): string {
  return `(async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: ${String(audio)} })
      const describe = () => stream.getTracks().map((track) => ({ kind: track.kind, readyState: track.readyState }))
      const first = describe()
      await new Promise((resolve) => setTimeout(resolve, 400))
      const later = describe()
      stream.getTracks().forEach((track) => track.stop())
      return { ok: true, first, later }
    } catch (error) {
      return { ok: false, name: error.name, message: error.message }
    }
  })()`
}

interface CanRun {
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>
}

/** What `getDisplayMedia` comes to in a page or a frame. A page that gets no answer is `NoAnswer`. */
async function ask(where: CanRun, audio = false): Promise<StreamResult> {
  const answer = where.executeJavaScript(streamCode(audio), false) as Promise<StreamResult>
  try {
    return await within(answer, ASK_TIMEOUT_MS, 'getDisplayMedia')
  } catch (error) {
    return { ok: false, name: 'NoAnswer', message: describeError(error).split('\n')[0] ?? '' }
  }
}

/** The frame of the capture page, once it has loaded. */
async function frameOf(page: BrowserWindow): Promise<WebFrameMain> {
  const deadline = Date.now() + LOAD_TIMEOUT_MS
  for (;;) {
    const frame = page.webContents.mainFrame.frames[0]
    if (frame !== undefined && frame.url !== '') return frame
    if (Date.now() > deadline) throw new Error('the page has no frame')
    await sleep(50)
  }
}

// ---------------------------------------------------------------------------------------------
// The seam
// ---------------------------------------------------------------------------------------------

let seam: ReturnType<typeof installSourcesSeam> | undefined

// A refusal under the seam. The seam answers a refusal (`null`) with `{}`, and the real callback
// throws for `{}` ("Video was requested, but no video stream was provided", checked on 45.5.0). The
// request is ended all the same: the page's promise rejects with AbortError, which is what these
// scenarios look for, and the handler of CAP-05 logs the throw as a warning. (The report of CAP-05
// asks TEST-02's seam to pass `null` on, so that nothing throws.)
function startSeam(): ReturnType<typeof installSourcesSeam> {
  seam = installSourcesSeam(
    { screens: 2, windows: 3 },
    {
      desktopCapturer,
      nativeImage,
      session: Object.getPrototypeOf(session.defaultSession) as SessionLike,
      log: new CallLog(),
    },
  )
  return seam
}

function stopSeam(): void {
  seam?.dispose()
}

/** The requests of the seam since `before` (a count taken earlier). */
function requestsSince(before: number): SeamRequest[] {
  return (seam?.handle.requests() ?? [])
    .slice(before)
    .map(({ asked, answered }) => ({ asked, answered }))
}

const seamRequestCount = (): number => seam?.handle.requests().length ?? 0

const FAKE_SCREEN = { id: 'screen:90001:0', name: 'Screen 1' }
const FAKE_WINDOW = { id: 'window:91001:0', name: 'Notes - Document' }

// ---------------------------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------------------------

async function summarize(request: {
  kind?: 'screen' | 'window'
  thumbnails: boolean
}): Promise<ListSummary> {
  const started = Date.now()
  const list = await getSourceLister().list(request)
  return {
    picker: list.picker,
    sources: list.sources.map((source) => {
      const size =
        source.thumbnail === null
          ? undefined
          : nativeImage.createFromDataURL(source.thumbnail).getSize()
      return {
        id: source.id,
        kind: source.kind,
        hasDisplayId: source.displayId !== '',
        thumbnail:
          size === undefined || source.thumbnail === null
            ? null
            : { width: size.width, height: size.height, bytes: source.thumbnail.length },
      }
    }),
    ms: Date.now() - started,
  }
}

// ---------------------------------------------------------------------------------------------
// The real machine
// ---------------------------------------------------------------------------------------------

async function realPhase(): Promise<void> {
  getDisplayMediaController().install()
  const page = await openWindow('the capture page', CAPTURE_PAGE)

  await scenario('realList', async () => ({
    all: await summarize({ thumbnails: true }),
    screens: await summarize({ kind: 'screen', thumbnails: false }),
  }))

  await scenario('realScreen', async () => {
    const list = await getSourceLister().list({ kind: 'screen', thumbnails: false })
    const [screen] = list.sources
    if (screen === undefined) throw new Error('the machine lists no screen')
    const lease = armDisplayMedia({
      source: { id: screen.id, name: screen.name },
      systemAudio: true,
      webContentsId: page.webContents.id,
    })
    return { mode: lease.mode, stream: await ask(page.webContents, true) }
  })

  await scenario('realWindow', async () => {
    const list = await getSourceLister().list({ kind: 'window', thumbnails: false })
    const [window] = list.sources
    if (window === undefined) return { skipped: 'the machine lists no window' }
    armDisplayMedia({
      source: { id: window.id, name: window.name },
      systemAudio: false,
      webContentsId: page.webContents.id,
    })
    return { stream: await ask(page.webContents) }
  })

  await scenario('realNotArmed', async () => ({ stream: await ask(page.webContents) }))

  await scenario('realIframe', async () => {
    const list = await getSourceLister().list({ kind: 'screen', thumbnails: false })
    const [screen] = list.sources
    if (screen === undefined) throw new Error('the machine lists no screen')
    armDisplayMedia({
      source: { id: screen.id, name: screen.name },
      systemAudio: false,
      webContentsId: page.webContents.id,
    })
    const fromIframe = await ask(await frameOf(page))
    const fromPage = await ask(page.webContents)
    return { fromIframe, fromPage }
  })

  page.destroy()
  disposeDisplayMediaController()
}

// ---------------------------------------------------------------------------------------------
// With the seam
// ---------------------------------------------------------------------------------------------

function caseOf(
  name: string,
  environment: Parameters<typeof setCaptureCapabilitiesOverride>[0],
  plan: Parameters<typeof armDisplayMedia>[0],
  page: BrowserWindow,
): () => Promise<unknown> {
  return async () => {
    setCaptureCapabilitiesOverride(environment)
    try {
      const before = seamRequestCount()
      const lease = armDisplayMedia({ ...plan, webContentsId: page.webContents.id })
      const stream = await ask(page.webContents, true)
      return { name, mode: lease.mode, stream, requests: requestsSince(before) }
    } finally {
      setCaptureCapabilitiesOverride(undefined)
    }
  }
}

async function seamPhase(): Promise<void> {
  startSeam()
  getDisplayMediaController().install()
  // The three windows of the scenarios, opened together: the capture page (which has a frame), a
  // second page of the app, and a page of another origin.
  const [page, other, foreign] = await Promise.all([
    openWindow('the capture page', CAPTURE_PAGE),
    openWindow('a second app page', APP_PAGE),
    openWindow('a page of another origin', FOREIGN_PAGE),
  ])
  const bound = (): { webContentsId: number } => ({ webContentsId: page.webContents.id })

  await scenario('seamScreen', async () => {
    const before = seamRequestCount()
    armDisplayMedia({ source: FAKE_SCREEN, systemAudio: true, ...bound() })
    return { stream: await ask(page.webContents, true), requests: requestsSince(before) }
  })

  await scenario('seamWindow', async () => {
    const before = seamRequestCount()
    armDisplayMedia({ source: FAKE_WINDOW, systemAudio: false, ...bound() })
    return { stream: await ask(page.webContents), requests: requestsSince(before) }
  })

  await scenario('seamNotArmed', async () => ({ stream: await ask(page.webContents) }))

  await scenario('seamTwice', async () => {
    armDisplayMedia({ source: FAKE_SCREEN, systemAudio: false, ...bound() })
    const first = await ask(page.webContents)
    const second = await ask(page.webContents)
    return { first, second }
  })

  await scenario('seamCancelled', async () => {
    armDisplayMedia({ source: FAKE_SCREEN, systemAudio: false, ...bound() }).cancel()
    return { stream: await ask(page.webContents) }
  })

  await scenario('seamIframe', async () => {
    armDisplayMedia({ source: FAKE_SCREEN, systemAudio: false, ...bound() })
    const frame = await frameOf(page)
    // The frame is on the app's origin and the plan names its page: only "main frame" refuses it.
    const fromIframe = await ask(frame)
    // That refusal did not use up the plan.
    const fromPage = await ask(page.webContents)
    return { frameUrl: frame.url, fromIframe, fromPage }
  })

  await scenario('seamWrongWindow', async () => {
    armDisplayMedia({ source: FAKE_SCREEN, systemAudio: false, ...bound() })
    const fromOther = await ask(other.webContents)
    const fromBound = await ask(page.webContents)
    return { fromOther, fromBound }
  })

  await scenario('seamForeignOrigin', async () => {
    // Not bound to a window, so that the origin is the only thing that can refuse it.
    armDisplayMedia({ source: FAKE_SCREEN, systemAudio: false })
    const fromForeign = await ask(foreign.webContents)
    const fromApp = await ask(page.webContents)
    return { fromForeign, fromApp }
  })

  await scenario('seamMachines', async () => {
    const source = { source: FAKE_SCREEN, systemAudio: true }
    const cases = [
      await caseOf(
        'windows',
        { platform: 'win32', systemVersion: '10.0.26200', env: {}, commandLineSwitch: () => '' },
        source,
        page,
      )(),
      await caseOf(
        'macos-13',
        { platform: 'darwin', systemVersion: '13.6', env: {}, commandLineSwitch: () => '' },
        source,
        page,
      )(),
      // A source on macOS 15 stays with our own picker, whatever the machine could do.
      await caseOf(
        'macos-15',
        { platform: 'darwin', systemVersion: '15.1', env: {}, commandLineSwitch: () => '' },
        source,
        page,
      )(),
      await caseOf(
        'linux-x11',
        {
          platform: 'linux',
          systemVersion: '6.8.0',
          env: { DISPLAY: ':0' },
          commandLineSwitch: () => '',
        },
        source,
        page,
      )(),
      // The portal: `getSources` is the seam's, so the "person" picks the first fake screen.
      await caseOf(
        'linux-wayland',
        {
          platform: 'linux',
          systemVersion: '6.8.0',
          env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
          commandLineSwitch: () => '',
        },
        { systemAudio: true },
        page,
      )(),
    ]
    return { cases }
  })

  await scenario('seamList', async () => {
    const all = await summarize({ thumbnails: true })
    const screens = await summarize({ kind: 'screen', thumbnails: true })
    const names = await summarize({ thumbnails: false })
    setCaptureCapabilitiesOverride({
      platform: 'linux',
      systemVersion: '6.8.0',
      env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
      commandLineSwitch: () => '',
    })
    try {
      return { all, screens, names, wayland: await summarize({ thumbnails: true }) }
    } finally {
      setCaptureCapabilitiesOverride(undefined)
    }
  })

  // The last one: it needs a controller of its own, with a plan that expires in a moment.
  await scenario('seamExpired', async () => {
    disposeDisplayMediaController()
    const log = createMemoryLogger('capture.display-media').logger
    const short = new DisplayMediaController({
      session: () => session.defaultSession,
      getSources: (options) =>
        desktopCapturer.getSources({ ...options, types: [...options.types] }),
      capabilities: getCaptureCapabilities,
      isAppOrigin: createOriginMatcher([APP_ORIGIN]),
      webContentsIdOf: (frame) => webContents.fromFrame(frame as WebFrameMain)?.id,
      log,
      ttlMs: 300,
    })
    short.install()
    try {
      short.arm({ source: FAKE_SCREEN, systemAudio: false, webContentsId: page.webContents.id })
      await sleep(900)
      return { stream: await ask(page.webContents) }
    } finally {
      short.dispose()
    }
  })

  for (const window of [page, other, foreign]) window.destroy()
  disposeDisplayMediaController()
  stopSeam()
}

// ---------------------------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------------------------

// Closing a window between two phases must not end the app.
app.on('window-all-closed', () => undefined)

async function run(): Promise<void> {
  const www = join(app.getPath('userData'), 'www')
  mkdirSync(www, { recursive: true })
  for (const [name, html] of Object.entries(PAGES)) writeFileSync(join(www, name), html)
  installAppProtocol(session.defaultSession, {
    root: www,
    csp: TEST_CSP,
    onDenied: () => undefined,
  })
  session.defaultSession.protocol.handle(
    'other',
    () =>
      new Response('<!doctype html><meta charset="utf-8"><title>other</title>', {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
  )

  capabilities = JSON.parse(JSON.stringify(getCaptureCapabilities()))
  write()

  if (realCapture) await realPhase()
  await seamPhase()

  finished = true
  write()
}

// A hung Electron must not leave the test waiting for ever.
const watchdog = setTimeout(() => {
  aborted = `the harness took longer than ${String(WATCHDOG_MS / 1000)} s`
  write()
  app.exit(1)
}, WATCHDOG_MS)

void app.whenReady().then(async () => {
  try {
    await run()
  } catch (error) {
    aborted = describeError(error)
    write()
    clearTimeout(watchdog)
    app.exit(1)
    return
  }
  clearTimeout(watchdog)
  app.exit(0)
})
