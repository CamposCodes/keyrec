import { app, BrowserWindow, protocol, session, webContents, type WebContents } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { KeyrecError } from '../../../../src/shared/errors'
import {
  CaptureCancelledError,
  disposeCaptureWindow,
  getCaptureWindow,
  isScreenRefusal,
  setCaptureHost,
  type CaptureFailure,
  type CaptureSpec,
  type ChunkSink,
} from '../../../../src/main/capture/capture-window'
import {
  applyCaptureSwitches,
  createElectronCaptureHost,
} from '../../../../src/main/capture/capture-window-host'
import { startIpcRouter } from '../../../../src/main/ipc/router'
import { defaultHub, type LogRecord } from '../../../../src/main/log'
import { createOriginMatcher, createSessionGuard } from '../../../../src/main/security/permissions'
import {
  APP_ORIGIN,
  APP_SCHEME_REGISTRATION,
  installAppProtocol,
  rendererUrl,
} from '../../../../src/main/security/protocol'
import { createWindow } from '../../../../src/main/windows/factory'
import type {
  ChunkSample,
  DisplayRequestRecord,
  HarnessOutput,
  LevelSample,
  Outcome,
  RecordingExtras,
  RecordingSummary,
  ScenarioResult,
} from './results'
import { createFakeScreen, type FakeScreen } from './screen'

// The harness of the CAP-06 integration test. It runs inside a real Electron main process
// (./electron.ts builds it with electron-vite, with the real preload and the real capture page, and
// launches it), and does what the app does around the capture window: it serves the renderer from
// `app://keyrec`, guards the session's permissions, answers `getDisplayMedia`, runs the IPC router with
// the handlers of the `recorder` and `log` domains, and drives the controller of
// src/main/capture/capture-window.ts the way the recording machine (CAP-09) will. What it records is
// what a person would have: the chunks that the sink got and when, what the meters read, what the
// page answered, and the WebM files that the chunks make. It decides nothing: the test
// (../capture-window.electron.test.ts) reads the JSON and the files and makes the assertions.
//
// What is real: Chromium's media pipeline (the fake microphone plays a 1 kHz tone at -20 dBFS from
// tests/fixtures/media), the capture page and its bundle, the preload bridge, the context bridge, the
// IPC router and its sender checks, the controller, and the window from the hardened factory. What is
// fake: the screen (./screen.ts: a window with a moving picture and a muted tone, captured as a frame),
// the display-media handler (CAP-05's has its own test: here it answers with that frame), and the
// recording machine (this file).

const resultFile = process.env.KEYREC_IT_RESULT
const dataDir = process.env.KEYREC_IT_DATA
const tonePath = process.env.KEYREC_IT_TONE
if (resultFile === undefined) throw new Error('KEYREC_IT_RESULT is not set')
if (dataDir === undefined) throw new Error('KEYREC_IT_DATA is not set')
if (tonePath === undefined) throw new Error('KEYREC_IT_TONE is not set')
// A scenario name list, to run some of them while a scenario is being written.
const only = (process.env.KEYREC_IT_ONLY ?? '').split(',').filter((name) => name !== '')
// A long recording, for the drift measurement of the nightly run: its length in seconds.
const longSeconds = Number(process.env.KEYREC_IT_LONG_SECONDS ?? '0')

// The `app` scheme as the app registers it, before `ready`.
protocol.registerSchemesAsPrivileged([APP_SCHEME_REGISTRATION])

// The switches that the capture module (src/main/modules/capture-window.ts) puts on Chromium's command
// line in its `init`: the renderer of a hidden window must not be backgrounded.
applyCaptureSwitches(app.commandLine)

// The fake microphone: Chromium plays the file in a loop and the page opens it with getUserMedia.
// Never `use-fake-ui-for-media-stream`: the permission policy of the app has to answer for the page.
app.commandLine.appendSwitch('use-fake-device-for-media-stream')
app.commandLine.appendSwitch('use-file-for-fake-audio-capture', tonePath)

// An error in this process would open a dialog that nobody answers. End the run, and say why.
for (const event of ['uncaughtException', 'unhandledRejection'] as const) {
  process.on(event, (error: unknown) => {
    aborted = `${event}: ${describeError(error)}`
    write()
    app.exit(4)
  })
}

// The last window of a scenario may close (the fake screen, the capture window): that must not end the run.
app.on('window-all-closed', () => undefined)

const scenarios: Record<string, ScenarioResult> = {}
let aborted: string | undefined
let finished = false

function write(): void {
  const output: HarnessOutput = {
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    scenarios,
    pageEvents,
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

async function waitUntil(
  what: string,
  condition: () => boolean,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline)
      throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}`)
    await sleep(25)
  }
}

/** What went wrong with a promise, as data: its error code and name, or `ok`. */
async function outcomeOf(promise: Promise<unknown>): Promise<Outcome> {
  try {
    await promise
    return { ok: true }
  } catch (error) {
    if (error instanceof KeyrecError) {
      return {
        ok: false,
        name: error.name,
        code: error.code,
        message: error.message,
        refused: isScreenRefusal(error),
      }
    }
    if (error instanceof Error) return { ok: false, name: error.name, message: error.message }
    return { ok: false, message: String(error) }
  }
}

// ---------------------------------------------------------------------------------------------
// What the pages said
// ---------------------------------------------------------------------------------------------

// What every page printed to its console, and how its load went, for the report of a failure: the
// capture page cannot be looked at, so this is how a test that fails says why.
const pageEvents: string[] = []

app.on('web-contents-created', (_event, contents) => {
  const note = (text: string): void => {
    if (pageEvents.length < 500) pageEvents.push(`[${contents.id}] ${text}`)
  }
  contents.on('console-message', (event) => {
    note(`console.${event.level}: ${event.message.slice(0, 300)}`)
  })
  contents.on('did-fail-load', (_failed, code, description, url) => {
    note(`did-fail-load ${code} ${description} ${url}`)
  })
  contents.on('render-process-gone', (_gone, details) => {
    note(`render-process-gone ${details.reason}`)
  })
  contents.on('preload-error', (_failed, path, error) => {
    note(`preload-error ${path}: ${error.message}`)
  })
})

// ---------------------------------------------------------------------------------------------
// What the main log saw
// ---------------------------------------------------------------------------------------------

const logged: LogRecord[] = []
defaultHub.addSink({
  write(record) {
    if (logged.length < 5000) logged.push(record)
  },
})

function logsFrom(index: number): LogRecord[] {
  return logged.slice(index)
}

// ---------------------------------------------------------------------------------------------
// The display-media handler: answers with the fake screen
// ---------------------------------------------------------------------------------------------

type ScreenAnswer = 'screen+audio' | 'screen-only' | 'slow' | 'refuse'

let answer: ScreenAnswer = 'screen+audio'
let currentScreen: FakeScreen | undefined
const SLOW_ANSWER_MS = 1000
const displayRequests: DisplayRequestRecord[] = []

function installDisplayHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const screen = currentScreen
    const record = (answered: string): void => {
      displayRequests.push({
        videoRequested: request.videoRequested,
        audioRequested: request.audioRequested,
        answered,
      })
    }
    if (screen === undefined || answer === 'refuse') {
      record('refused')
      // A refusal is `null`: `{}` throws inside the handler (docs of CAP-05, display-media.ts).
      callback(null)
      return
    }
    const streams: Electron.Streams =
      request.audioRequested && answer !== 'screen-only'
        ? { video: screen.frame, audio: screen.frame }
        : { video: screen.frame }
    const reply = (): void => {
      record(streams.audio === undefined ? 'video' : 'video+audio')
      callback(streams)
    }
    if (answer === 'slow') setTimeout(reply, SLOW_ANSWER_MS)
    else reply()
  })
}

// ---------------------------------------------------------------------------------------------
// Helpers of the scenarios
// ---------------------------------------------------------------------------------------------

/** The web contents of the capture page: the one that the controller says is its window. */
function capturePage(): WebContents {
  const id = getCaptureWindow().webContentsId
  const found = id === undefined ? undefined : webContents.fromId(id)
  if (found === undefined || found.isDestroyed()) throw new Error('the capture page is not open')
  return found
}

interface RecordOptions {
  readonly label: string
  readonly spec: CaptureSpec
  /** How long the meters run before the recording starts: a microphone test, as in the countdown. */
  readonly meterMs: number
  /** How long it records before the pause, if there is one, and without it. */
  readonly recordMs: number
  readonly pause?: { readonly forMs: number; readonly thenRecordMs: number }
  /** Called while it records, after `recordMs`, with the screen and the sources that ended so far. */
  readonly during?: (screen: FakeScreen, ended: readonly string[]) => Promise<void>
  readonly screen: FakeScreen
}

/** Prepares, records, optionally pauses, stops, and writes the two files. */
async function record(options: RecordOptions): Promise<RecordingSummary & RecordingExtras> {
  const capture = getCaptureWindow()
  const t0 = performance.now()
  const sinceStart = (): number => Math.round(performance.now() - t0)
  const marks: Record<string, number> = {}
  const levels: LevelSample[] = []
  const chunks: ChunkSample[] = []
  const failures: CaptureFailure[] = []
  const ended: string[] = []
  let phase = 'preparing'
  const offLevels = capture.onLevels((reading) => {
    levels.push({ at: sinceStart(), phase, ...reading })
  })
  const offFailure = capture.onFailure((failure) => failures.push(failure))
  const offEnded = capture.onTrackEnded((track) => ended.push(`${track}@${sinceStart()}`))

  try {
    const prepared = await capture.prepare(options.spec)
    marks.prepared = sinceStart()
    phase = 'prepared'
    await sleep(options.meterMs)

    const buffers: Record<'video' | 'audio', Buffer[]> = { video: [], audio: [] }
    let recordingStart = 0
    const sink: ChunkSink = {
      write(track, chunk) {
        chunks.push({
          track,
          at: Math.round(performance.now() - recordingStart),
          size: chunk.byteLength,
        })
        // A copy: the bytes are the page's and the sink keeps what it was given.
        buffers[track].push(Buffer.from(chunk))
      },
    }
    recordingStart = performance.now()
    marks.startCalled = sinceStart()
    const { startedAt } = await capture.start(sink)
    marks.started = sinceStart()
    phase = 'recording'
    await sleep(options.recordMs)

    await options.during?.(options.screen, ended)
    const capturedWhileRecording = options.screen.isBeingCaptured()

    if (options.pause !== undefined) {
      phase = 'paused'
      marks.pausedAt = (await capture.pause()) - startedAt
      marks.pausedLocal = sinceStart()
      await sleep(options.pause.forMs)
      marks.resumedAt = (await capture.resume()) - startedAt
      marks.resumedLocal = sinceStart()
      phase = 'recording'
      await sleep(options.pause.thenRecordMs)
    }

    phase = 'stopping'
    const stopped = await capture.stop()
    marks.stopped = sinceStart()
    phase = 'stopped'
    marks.stoppedAtOffset = stopped.stoppedAt - startedAt
    // The page lets go of the screen when it has stopped: give the capture a moment to wind down.
    await sleep(500)
    const capturedAfterStop = options.screen.isBeingCaptured()

    const files: Partial<Record<'video' | 'audio', string>> = {}
    mkdirSync(dataDir ?? '', { recursive: true })
    for (const track of ['video', 'audio'] as const) {
      if (buffers[track].length === 0) continue
      const file = join(dataDir ?? '', `${options.label}.${track}.webm`)
      writeFileSync(file, Buffer.concat(buffers[track]))
      files[track] = file
    }
    return {
      prepared,
      prepareMs: marks.prepared,
      startedAt,
      stopped,
      chunks,
      levels,
      files,
      marks,
      capturedWhileRecording,
      capturedAfterStop,
      failures,
      ended,
      stateAfterStop: capture.captureState,
    }
  } finally {
    offLevels()
    offFailure()
    offEnded()
  }
}

const FULL: CaptureSpec = { video: { frameRate: 30 }, mic: {}, systemAudio: {} }

/** Runs a body with a fresh fake screen, which is closed afterwards. */
async function withScreen<T>(body: (screen: FakeScreen) => Promise<T>): Promise<T> {
  const screen = await createFakeScreen()
  currentScreen = screen
  try {
    return await body(screen)
  } finally {
    currentScreen = undefined
    screen.close()
  }
}

// ---------------------------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------------------------

/** The window comes up cold: how long until the page says it is ready, and what it exposes. */
async function warmUp(): Promise<unknown> {
  const capture = getCaptureWindow()
  const logStart = logged.length
  const startedAt = performance.now()
  await capture.warmUp()
  const warmUpMs = Math.round(performance.now() - startedAt)
  const page = capturePage()
  // What the page answers is data of the shapes that the test reads: typed there, not here.
  const keyTree: unknown = await page.executeJavaScript(
    'Object.getOwnPropertyNames(window.keyrec.recorder).sort()',
  )
  const bridge: unknown = await page.executeJavaScript(
    `(() => ({
      hasRequire: typeof require !== 'undefined',
      hasProcess: typeof process !== 'undefined',
      hasIpcRenderer: typeof ipcRenderer !== 'undefined',
      keyrecKeys: Object.keys(window.keyrec).sort(),
      url: location.href,
      visibility: document.visibilityState,
    }))()`,
  )
  const window = BrowserWindow.fromWebContents(page)
  return {
    warmUpMs,
    keyTree,
    bridge,
    windowVisible: window?.isVisible() ?? null,
    webContentsId: capture.webContentsId,
    pageId: page.id,
    logs: logsFrom(logStart).map((entry) => `${entry.level}:${entry.msg}`),
  }
}

/** A whole recording of the screen with its sound, the microphone and the system audio, with a pause. */
async function session_(): Promise<unknown> {
  return withScreen(async (screen) => {
    const recording = await record({
      label: 'session',
      spec: FULL,
      screen,
      meterMs: 1500,
      recordMs: 3000,
      pause: { forMs: 1500, thenRecordMs: 3000 },
    })
    return { ...recording, requests: displayRequests.slice(-1) }
  })
}

/** The system audio is asked for and the handler gives none: the recording goes on without it. */
async function systemUnavailable(): Promise<unknown> {
  return withScreen(async (screen) => {
    answer = 'screen-only'
    try {
      const recording = await record({
        label: 'system-unavailable',
        spec: FULL,
        screen,
        meterMs: 1000,
        recordMs: 2500,
      })
      return { ...recording, requests: displayRequests.slice(-1) }
    } finally {
      answer = 'screen+audio'
    }
  })
}

/** The microphone alone: no screen is asked for, and only the sidecar records. */
async function micOnly(): Promise<unknown> {
  return withScreen(async (screen) => {
    const requestsBefore = displayRequests.length
    const recording = await record({
      label: 'mic-only',
      spec: { video: null, mic: {}, systemAudio: null },
      screen,
      meterMs: 800,
      recordMs: 2500,
    })
    return { ...recording, displayRequests: displayRequests.length - requestsBefore }
  })
}

/** The system audio alone, with no picture: a screen is asked for all the same, and let go of at once. */
async function systemOnly(): Promise<unknown> {
  return withScreen(async (screen) => {
    const recording = await record({
      label: 'system-only',
      spec: { video: null, mic: null, systemAudio: {} },
      screen,
      meterMs: 800,
      recordMs: 2500,
    })
    return { ...recording, requests: displayRequests.slice(-1) }
  })
}

/** The screen without any sound: no mixer, no meters, no sidecar. */
async function videoOnly(): Promise<unknown> {
  return withScreen(async (screen) => {
    const recording = await record({
      label: 'video-only',
      spec: {
        video: {
          frameRate: 30,
          region: { x: 20, y: 10, width: 160, height: 90, displayWidth: 640, displayHeight: 360 },
        },
        mic: null,
        systemAudio: null,
      },
      screen,
      meterMs: 300,
      recordMs: 2500,
    })
    return { ...recording, requests: displayRequests.slice(-1) }
  })
}

/** The person stops sharing: the window that is captured goes away while it records. */
async function trackEnded(): Promise<unknown> {
  return withScreen(async (screen) => {
    const recording = await record({
      label: 'track-ended',
      spec: FULL,
      screen,
      meterMs: 500,
      recordMs: 1500,
      during: async (shared, ended) => {
        shared.close()
        // The page tells main when the sources end.
        await waitUntil('the ended screen to be reported', () => ended.length >= 1)
        await sleep(1000)
      },
    })
    return recording
  })
}

/** The recording machine changes its mind while the picker is still open. */
async function cancelAtPicker(): Promise<unknown> {
  return withScreen(async (screen) => {
    const capture = getCaptureWindow()
    answer = 'slow'
    try {
      const preparing = capture.prepare(FULL)
      const outcome = outcomeOf(preparing)
      await sleep(300)
      const cancelStarted = performance.now()
      await capture.cancel()
      const cancelMs = Math.round(performance.now() - cancelStarted)
      const prepare = await outcome
      const stateAfterCancel = capture.captureState
      // The picker answers after all, late: the page must let go of what it gets.
      await sleep(SLOW_ANSWER_MS + 700)
      const capturedAfterLateAnswer = screen.isBeingCaptured()

      // And a new prepare works, with the same page.
      answer = 'screen+audio'
      const second = await capture.prepare(FULL)
      const capturedWhilePrepared = screen.isBeingCaptured()
      await capture.cancel()
      await sleep(500)
      return {
        prepare,
        cancelMs,
        stateAfterCancel,
        capturedAfterLateAnswer,
        second,
        capturedWhilePrepared,
        capturedAfterSecondCancel: screen.isBeingCaptured(),
        stateAtEnd: capture.captureState,
        cancelledIsOurError: (await outcome).name === new CaptureCancelledError().name,
      }
    } finally {
      answer = 'screen+audio'
    }
  })
}

/** The handler refuses the screen: the prepare fails with the code of the error, and nothing stays open. */
async function screenRefused(): Promise<unknown> {
  return withScreen(async (screen) => {
    const capture = getCaptureWindow()
    answer = 'refuse'
    try {
      const prepare = await outcomeOf(capture.prepare(FULL))
      return {
        prepare,
        state: capture.captureState,
        captured: screen.isBeingCaptured(),
        requests: displayRequests.slice(-1),
      }
    } finally {
      answer = 'screen+audio'
    }
  })
}

/** An uncaught error in the capture page reaches the main log, with the page that it came from. */
async function rendererError(): Promise<unknown> {
  const page = capturePage()
  const logStart = logged.length
  await page.executeJavaScript(
    `setTimeout(() => { throw new TypeError('capture page boom') }, 0); 0`,
  )
  await page.executeJavaScript(`Promise.reject(new RangeError('capture page rejection')); 0`)
  await waitUntil(
    'the errors of the page in the main log',
    () => logsFrom(logStart).filter((entry) => entry.scope === 'renderer').length >= 2,
  )
  return {
    records: logsFrom(logStart)
      .filter((entry) => entry.scope === 'renderer')
      .map((entry) => ({
        level: entry.level,
        msg: entry.msg,
        data: entry.data,
        err: entry.err,
      })),
  }
}

/** A page that is not the capture window cannot feed the recording, and is told why. */
async function foreignSender(): Promise<unknown> {
  const foreign = createWindow('popup', { width: 200, height: 100 })
  try {
    await foreign.loadURL(rendererUrl('capture.html'))
    const calls = (await foreign.webContents.executeJavaScript(
      `(async () => {
        const settle = (promise) => promise.then(() => 'resolved', (error) => String(error && error.message))
        const api = window.keyrec.recorder
        return {
          chunk: await settle(api.chunk({ track: 'video', bytes: new Uint8Array([1, 2, 3]) })),
          levels: await settle(api.levels({})),
          notify: await settle(api.notify({ type: 'ready' })),
          reply: await settle(api.reply({ type: 'cancel', id: 'c1' })),
        }
      })()`,
    )) as Record<string, string>
    return { calls }
  } finally {
    foreign.destroy()
  }
}

/** The renderer process of the capture window dies in the middle of a recording. */
async function crash(): Promise<unknown> {
  return withScreen(async () => {
    const capture = getCaptureWindow()
    const failures: CaptureFailure[] = []
    const off = capture.onFailure((failure) => failures.push(failure))
    try {
      await capture.prepare(FULL)
      const chunks: ChunkSample[] = []
      const startedAt = performance.now()
      await capture.start({
        write(track, chunk) {
          chunks.push({
            track,
            at: Math.round(performance.now() - startedAt),
            size: chunk.byteLength,
          })
        },
      })
      await sleep(1500)
      capturePage().forcefullyCrashRenderer()
      await waitUntil('the failure to be reported', () => failures.length > 0)
      const stop = await outcomeOf(capture.stop())
      const stateAfterCrash = capture.captureState
      const open = capture.isOpen

      // The next recording opens a new window and works.
      const again = await capture.prepare({ video: null, mic: {}, systemAudio: null })
      await capture.cancel()
      return {
        failures,
        stop,
        stateAfterCrash,
        open,
        again,
        chunksBeforeCrash: chunks.length,
      }
    } finally {
      off()
    }
  })
}

/** A long recording, for the drift of the nightly run. Only when KEYREC_IT_LONG_SECONDS is set. */
async function long(): Promise<unknown> {
  return withScreen(async (screen) => {
    const recording = await record({
      label: 'long',
      spec: FULL,
      screen,
      meterMs: 500,
      recordMs: longSeconds * 1000,
    })
    return recording
  })
}

// ---------------------------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------------------------

type Scenario = readonly [name: string, run: () => Promise<unknown>]

const ALL: readonly Scenario[] = [
  ['warmUp', warmUp],
  ['session', session_],
  ['systemUnavailable', systemUnavailable],
  ['micOnly', micOnly],
  ['systemOnly', systemOnly],
  ['videoOnly', videoOnly],
  ['trackEnded', trackEnded],
  ['cancelAtPicker', cancelAtPicker],
  ['screenRefused', screenRefused],
  ['rendererError', rendererError],
  ['foreignSender', foreignSender],
  ['crash', crash],
  ...(longSeconds > 0 ? ([['long', long]] as const) : []),
]

async function run(): Promise<void> {
  for (const [name, body] of ALL) {
    if (only.length > 0 && !only.includes(name) && name !== 'warmUp') continue
    const startedAt = Date.now()
    try {
      scenarios[name] = { ok: true, data: await body(), ms: Date.now() - startedAt }
    } catch (error) {
      scenarios[name] = { ok: false, error: describeError(error), ms: Date.now() - startedAt }
    }
    write()
  }
}

void app.whenReady().then(async () => {
  const watchdog = setTimeout(
    () => {
      aborted = 'The harness did not finish in time'
      write()
      app.exit(3)
    },
    (longSeconds > 0 ? longSeconds + 240 : 240) * 1000,
  )

  const defaultSession = session.defaultSession
  installAppProtocol(defaultSession, { root: join(__dirname, '../renderer') })
  createSessionGuard({ isAppOrigin: createOriginMatcher([APP_ORIGIN]) })(defaultSession)
  installDisplayHandler()
  const router = await startIpcRouter({
    handlerFiles: {
      './handlers/recorder.ts': () => import('../../../../src/main/ipc/handlers/recorder'),
      './handlers/log.ts': () => import('../../../../src/main/ipc/handlers/log'),
    },
  })
  setCaptureHost(createElectronCaptureHost())

  await run()

  clearTimeout(watchdog)
  finished = true
  write()
  router.dispose()
  disposeCaptureWindow()
  app.exit(0)
})
