import { desktopCapturer, session, webContents, type Session, type WebFrameMain } from 'electron'
import { z } from 'zod'
import { KeyrecError } from '../../shared/errors'
import type { CaptureCapabilities } from '../../shared/ipc/capture-caps'
import {
  CAPTURE_SOURCE_KINDS,
  captureSourceIdSchema,
  captureSourceKindSchema,
  SOURCE_LIMITS,
  type CaptureSourceKind,
} from '../../shared/ipc/capture-sources'
import { createLogger, type Logger } from '../log'
import { createOriginMatcher, type OriginMatcher } from '../security/permissions'
import { APP_ORIGIN, currentDevServerUrl } from '../security/protocol'
import { getCaptureCapabilities } from './capabilities'
import type { GetSourcesOptions } from './sources'

// The display-media handler (CAP-05): the answer to `navigator.mediaDevices.getDisplayMedia()` of the
// hidden capture window (CAP-06). The picker's data is ./sources.ts; this file decides who may have a
// screen stream and which one. ARCH-10 (src/main/security/permissions.ts) decides whether a page may
// ask at all; this is the second gate, and it grants nothing unless main has said that it should.
//
// How the capture window gets a stream. The recording machine (CAP-09) arms a plan and then tells the
// capture window to call `getDisplayMedia`; main's handler answers that one request from the plan:
//
//   const lease = armDisplayMedia({
//     source: { id: 'screen:0:0', name: 'Screen 1' },   // from `sources.list`; leave out to let the OS ask
//     systemAudio: true,                                 // loopback, if the machine can and the page asks
//     webContentsId: captureWindow.webContents.id,       // only this window may take it
//   })
//   ... the capture window calls getDisplayMedia({ video: true, audio: true }) ...
//   lease.cancel()                                       // the capture was abandoned before it asked
//
// A plan is used once and expires after `LEASE_TTL_MS`. The page chooses nothing: it cannot name a
// source, ask for system audio that main did not arm, or get a stream at a moment main did not
// expect. Three ways to get the video, by what the machine can do (`getCaptureCapabilities`):
//
//   source  Windows, macOS and Linux on X11. The plan names a source of `sources.list` and the handler
//           answers `{ video: { id, name } }`.
//   portal  A Wayland session. Chromium captures through the desktop's ScreenCast portal and the
//           picker is the portal's. The handler lists the sources, which opens the portal dialog (the
//           Electron documentation's example does the same), and answers with the one the person
//           picked. A cancelled dialog is a rejected `getSources` or an empty list, and the answer is
//           a refusal. Any `source` in the plan is ignored: on Wayland the source is whatever the
//           dialog gives, and Electron documents `getSources` as returning that one source only.
//           Not run on a Linux desktop by the author: that cell is for CAP-14.
//   system  macOS 15 and later, when the plan names no source: the handler is registered with
//           `useSystemPicker: true` for this plan, and Electron then shows the system picker and does
//           not call the handler at all ("If the system picker is available and `useSystemPicker` is
//           set to `true`, the handler will not be invoked"). It is registered with `false` the rest
//           of the time, because with `true` our own picker could never get a request through. On a
//           machine with no picker of its own (Windows, Linux on X11, macOS before 15) a plan with
//           no source is an error. Experimental in Electron 45 and not run on a Mac by the author:
//           what the system picker gives for system audio, and when it is done, is for CAP-14.
//
// Who may ask (the change request of ARCH-10, "validate request.frame + securityOrigin"). Electron
// documents that a `WebFrameMain` given as the video "captures the whole `webContents` that contains
// that frame (the tab), not just the frame: `request.frame` from an `<iframe>` therefore grants that
// iframe a capture of the page that embeds it". The same holds for any request that a rogue frame
// makes while a plan is armed. `refusalFor` refuses, and does not use up the plan, a request whose
// frame is gone or detached, is not the main frame of its page, is not on the app's origin (the frame's
// URL and `request.securityOrigin` both), asks for no video, or comes from another window than the one
// the plan names. The checks never throw: anything unreadable is a refusal.
//
// What was checked on Electron 45.5.0 (Chromium 156), Windows 11, with a hidden window like the
// capture window, and which this file relies on:
//   - A refusal is `callback(null)`: `getDisplayMedia` rejects with `AbortError` ("Invalid capture
//     constraints"), as the documentation says, and not with `NotAllowedError`. `callback({})` is no
//     way to refuse: it throws in the caller ("Video was requested, but no video stream was provided")
//     and the page gets the same AbortError. So this file never answers `{}`, and a callback that
//     throws is logged and followed by one more `callback(null)`, in case the request is still open.
//   - `audio: 'loopback'` gives a live track named "System audio" (48 kHz, `deviceId: 'loopback'`)
//     when the page asked for audio. If the page asked for audio and the answer has none, the stream
//     has the video only and no error. If the answer has audio and the page did not ask, the audio is
//     ignored. The page asking for `video: false` with audio only is allowed by Electron, and the
//     handler refuses it: a capture here always has a picture.
//   - `getDisplayMedia` works from a window that is not shown and with no user gesture: the handler saw
//     `request.userGesture === false` and the stream was live. The plan is the authority, so the
//     gesture is not required.
//   - A request carries `securityOrigin: 'app://keyrec/'` (with the slash) and a frame whose `url` is
//     the page's. A frame of an `<iframe>` has `parent` not null, and `webContents.fromFrame` gives the
//     webContents of the page that embeds it.
//   - A source id that does not exist (`screen:99999:0`) fails inside Chromium with `NotReadableError`
//     ("Could not start video source") after 40 ms. The handler cannot see that.
//   - A handler that takes 2 s to answer (a person at a portal picker) is fine: the promise waits.
//
// System audio, per capability. `audio: 'loopback'` is part of the answer only when the plan asks
// for it, the page asked for audio, and `getCaptureCapabilities().systemAudio.available` is true:
// Windows, and macOS 13 and later. On Linux v1 has no system audio (00-decisions.md): the probe says
// `linux-loopback-disabled`, so no loopback is requested, and nothing in the app turns Chromium's
// PulseAudio loopback feature on. This file does not touch Chromium's command line at all; the unit
// test reads the code of CAP-05 for exactly that.
//
// Electron is read when a function runs, never when this file loads, so that a file that imports it
// loads under a test's mock of `electron` that lacks some exports. TEST-02's `sources` seam wraps
// `setDisplayMediaRequestHandler` (on Electron's own `Session` prototype) and replaces
// `desktopCapturer.getSources`. It answers a fake source (`screen:90001:0`) with the requesting
// frame, drops the loopback and turns the system picker off, so it needs this file to register
// through the session, and to call `getSources` through `desktopCapturer`, at the time of the call.
// (The seam also turns a refusal into `{}`, which the real callback throws on. The page still gets
// its AbortError, and this file logs the throw as a warning: the report of CAP-05 asks TEST-02 to
// pass `null` on instead.)

/** How long a plan waits for the request of the page. The page asks at once, so this only ends a plan that nobody used. */
export const LEASE_TTL_MS = 10_000

export type DisplayMediaMode = 'source' | 'portal' | 'system'

const planSchema = z.strictObject({
  source: z
    .strictObject({
      id: captureSourceIdSchema,
      name: z.string().max(SOURCE_LIMITS.nameLength),
    })
    .optional(),
  kinds: z.array(captureSourceKindSchema).min(1).max(CAPTURE_SOURCE_KINDS.length).optional(),
  systemAudio: z.boolean(),
  webContentsId: z.int().positive().optional(),
})

/** What the next `getDisplayMedia` request of the capture window gets. */
export interface DisplayMediaPlan {
  /**
   * The source to record, from `sources.list`. Leave it out to let the OS ask: the portal on Wayland,
   * the system picker on macOS 15 and later. Ignored on Wayland.
   */
  readonly source?: { readonly id: string; readonly name: string } | undefined
  /** Which kinds the portal may offer (default: both). Only the Wayland portal reads it. */
  readonly kinds?: readonly CaptureSourceKind[] | undefined
  /** Include the system audio, if the machine has it and the page asks for audio. */
  readonly systemAudio: boolean
  /** The `webContents.id` of the only window that may take the stream. */
  readonly webContentsId?: number | undefined
}

export interface DisplayMediaLease {
  /** How the video will be chosen. */
  readonly mode: DisplayMediaMode
  /**
   * Withdraws the plan: a request that arrives later is refused, and one that is waiting for the
   * portal is refused when the portal answers. Safe to call after the plan was used or expired.
   */
  cancel(): void
}

// ---------------------------------------------------------------------------------------------
// Who may ask
// ---------------------------------------------------------------------------------------------

/** Why a request is refused before a plan is looked at. */
export type RefusalReason =
  | 'unreadable-request'
  | 'no-frame'
  | 'not-main-frame'
  | 'foreign-origin'
  | 'no-video'
  | 'wrong-window'

function property(source: unknown, key: string): unknown {
  return typeof source === 'object' && source !== null ? Reflect.get(source, key) : undefined
}

function callsTrue(source: unknown, method: string): boolean {
  const fn = property(source, method)
  return typeof fn === 'function' && Reflect.apply(fn, source, []) === true
}

export interface RequesterChecks {
  readonly isAppOrigin: OriginMatcher
  /** The `webContents.id` of the page that owns a frame, `undefined` when there is none. */
  readonly webContentsIdOf: (frame: unknown) => number | undefined
}

/**
 * Why `request` (what Electron hands the handler) may not have a stream, or `undefined` when it may.
 * `expectedWebContentsId` is the window that the plan is bound to, if it is bound. Total: it returns
 * a reason instead of throwing.
 */
export function refusalFor(
  request: unknown,
  expectedWebContentsId: number | undefined,
  checks: RequesterChecks,
): RefusalReason | undefined {
  try {
    if (typeof request !== 'object' || request === null) return 'unreadable-request'
    const frame = property(request, 'frame')
    // `null` after the frame navigated or was destroyed.
    if (typeof frame !== 'object' || frame === null) return 'no-frame'
    if (callsTrue(frame, 'isDestroyed') || property(frame, 'detached') === true) return 'no-frame'
    // A child frame's request would hand it the page that embeds it. The app has no frames (its CSP
    // allows none), so a child asking is never legitimate.
    if (property(frame, 'parent') !== null) return 'not-main-frame'
    if (
      !checks.isAppOrigin(property(request, 'securityOrigin')) ||
      !checks.isAppOrigin(property(frame, 'url'))
    ) {
      return 'foreign-origin'
    }
    if (property(request, 'videoRequested') !== true) return 'no-video'
    if (
      expectedWebContentsId !== undefined &&
      checks.webContentsIdOf(frame) !== expectedWebContentsId
    ) {
      return 'wrong-window'
    }
    return undefined
  } catch {
    return 'unreadable-request'
  }
}

/** Scheme and host only, for the log: a path or a query string can hold something private. */
function describeOrigin(url: unknown): string {
  if (typeof url !== 'string' || !URL.canParse(url)) return '(none)'
  const { protocol, host } = new URL(url)
  return host === '' ? protocol : `${protocol}//${host}`
}

// ---------------------------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------------------------

type DisplayMediaHandler = NonNullable<Parameters<Session['setDisplayMediaRequestHandler']>[0]>
type AnswerCallback = Parameters<DisplayMediaHandler>[1]
type Answer = Parameters<AnswerCallback>[0]

/** The part of an Electron `Session` that the controller uses. */
export interface DisplayMediaSession {
  setDisplayMediaRequestHandler(
    handler: DisplayMediaHandler | null,
    options?: { useSystemPicker: boolean },
  ): void
}

/** Everything the controller touches outside itself, so that a unit test passes plain functions. */
export interface DisplayMediaDeps {
  /** The session of the capture window: the default session, which every window of the app uses. */
  readonly session: () => DisplayMediaSession
  /** `desktopCapturer.getSources`, for the portal. */
  readonly getSources: (
    options: GetSourcesOptions,
  ) => Promise<readonly { readonly id: string; readonly name: string }[]>
  readonly capabilities: () => CaptureCapabilities
  readonly isAppOrigin: OriginMatcher
  readonly webContentsIdOf: (frame: unknown) => number | undefined
  readonly log: Logger
  /** How long a plan waits. Default: `LEASE_TTL_MS`. */
  readonly ttlMs?: number
}

interface ActiveLease {
  readonly plan: z.output<typeof planSchema>
  readonly mode: DisplayMediaMode
  /** Set by `cancel`, by a newer plan, and by `dispose`: an answer that was still on its way is a refusal. */
  cancelled: boolean
  timer: ReturnType<typeof setTimeout> | undefined
}

function modeFor(
  plan: z.output<typeof planSchema>,
  capabilities: CaptureCapabilities,
): DisplayMediaMode {
  if (capabilities.displayServer === 'wayland') return 'portal'
  if (plan.source !== undefined) return 'source'
  if (capabilities.systemPicker) return 'system'
  throw new KeyrecError(
    'CAP_E_STREAM',
    'This system has no picker of its own, so the plan has to name a source',
    { details: { stage: 'arm', platform: capabilities.platform } },
  )
}

/**
 * Gives Electron the answer. The callback throws for a frame that is gone and for `{}`: that must not
 * escape from a handler that has nothing left to say, so it is logged. A throw in the answer is
 * followed by a refusal, in case the request is still open (for `{}` it is not: it was ended with an
 * AbortError before the throw).
 */
function deliver(callback: AnswerCallback, answer: Answer, log: Logger): void {
  try {
    callback(answer)
  } catch (err) {
    log.warn('Electron did not accept the answer to a display-media request', { err })
    if (answer === null) return
    try {
      callback(null)
    } catch {
      // Nothing is left to try: the request has been taken away from the handler.
    }
  }
}

export class DisplayMediaController {
  private readonly deps: DisplayMediaDeps
  private readonly checks: RequesterChecks
  private target: DisplayMediaSession | undefined
  /** What the handler is registered with, `undefined` before the first registration. */
  private registeredSystemPicker: boolean | undefined
  private armed: ActiveLease | undefined

  constructor(deps: DisplayMediaDeps) {
    this.deps = deps
    this.checks = { isAppOrigin: deps.isAppOrigin, webContentsIdOf: deps.webContentsIdOf }
  }

  /** Registers the handler on the session. Call it once the app is ready; calling it again registers it again. */
  install(): void {
    this.target = this.deps.session()
    this.registeredSystemPicker = undefined
    this.register(false)
  }

  /**
   * Arms a plan for the next request and replaces the one that was armed. Throws `CAP_E_STREAM` for a
   * plan that is not valid, for a plan with no source where the machine has no picker of its own, and
   * when the handler is not installed.
   */
  arm(plan: DisplayMediaPlan): DisplayMediaLease {
    if (this.target === undefined) {
      throw new KeyrecError('CAP_E_STREAM', 'The display-media handler is not installed', {
        details: { stage: 'arm' },
      })
    }
    const checked = planSchema.safeParse(plan)
    if (!checked.success) {
      const paths = checked.error.issues.map(
        (issue) => issue.path.map(String).join('.') || '(root)',
      )
      throw new KeyrecError('CAP_E_STREAM', 'The capture plan is not valid', {
        details: { stage: 'arm', paths },
      })
    }
    const mode = modeFor(checked.data, this.deps.capabilities())

    if (this.armed !== undefined) this.end(this.armed)
    const lease: ActiveLease = { plan: checked.data, mode, cancelled: false, timer: undefined }
    lease.timer = setTimeout(() => {
      this.deps.log.info('A display-media plan expired before the page asked for it', { mode })
      this.end(lease)
    }, this.deps.ttlMs ?? LEASE_TTL_MS)
    this.armed = lease
    this.register(mode === 'system')
    this.deps.log.debug('Armed the display-media handler', {
      mode,
      systemAudio: checked.data.systemAudio,
      bound: checked.data.webContentsId !== undefined,
    })
    return {
      mode,
      cancel: () => {
        this.end(lease)
      },
    }
  }

  /** Puts the session's handler back to Electron's default and drops the plan. */
  dispose(): void {
    if (this.armed !== undefined) this.end(this.armed)
    this.target?.setDisplayMediaRequestHandler(null)
    this.target = undefined
    this.registeredSystemPicker = undefined
  }

  // -- internals ---------------------------------------------------------------------------------

  // One function for the handler, so that registering twice sets the same one.
  private readonly handler: DisplayMediaHandler = (request, callback) => {
    void this.answer(request, callback)
  }

  private register(systemPicker: boolean): void {
    if (this.target === undefined || this.registeredSystemPicker === systemPicker) return
    this.target.setDisplayMediaRequestHandler(this.handler, { useSystemPicker: systemPicker })
    this.registeredSystemPicker = systemPicker
  }

  /** Ends a plan, used or not: no timer, no answer that is still on its way, and the picker setting back to normal. */
  private end(lease: ActiveLease): void {
    clearTimeout(lease.timer)
    lease.timer = undefined
    lease.cancelled = true
    if (this.armed === lease) {
      this.armed = undefined
      this.register(false)
    }
  }

  private async answer(request: unknown, callback: AnswerCallback): Promise<void> {
    // Every path below ends in exactly one `reply`, and `deliver` does not throw.
    const reply = (answer: Answer): void => {
      deliver(callback, answer, this.deps.log)
    }
    try {
      const lease = this.armed
      // A request that is refused does not use up the plan: a rogue frame must not be able to spend
      // it before the capture window asks.
      const refusal = refusalFor(request, lease?.plan.webContentsId, this.checks)
      if (refusal !== undefined) {
        this.deps.log.warn('Refused a display-media request', {
          reason: refusal,
          origin: describeOrigin(property(request, 'securityOrigin')),
        })
        reply(null)
        return
      }
      if (lease === undefined) {
        this.deps.log.warn('Refused a display-media request that nothing had asked for', {
          reason: 'not-armed',
        })
        reply(null)
        return
      }
      // Used up now: whatever happens next, a second request needs a new plan.
      clearTimeout(lease.timer)
      lease.timer = undefined
      this.armed = undefined
      reply(await this.streamsFor(lease, request))
    } catch (err) {
      this.deps.log.error('Answering a display-media request failed', { code: 'CAP_E_STREAM', err })
      reply(null)
    }
  }

  private async streamsFor(lease: ActiveLease, request: unknown): Promise<Answer> {
    const { plan, mode } = lease
    let video: { id: string; name: string } | undefined
    switch (mode) {
      case 'source':
        video = plan.source
        break
      case 'portal':
        video = await this.askPortal(plan.kinds)
        break
      case 'system':
        // Electron calls the handler in this mode only when the system picker turned out to be
        // unavailable, and there is no source to fall back on.
        this.deps.log.warn('The system picker was asked for but the handler was called instead')
        this.register(false)
        return null
    }
    if (lease.cancelled) {
      this.deps.log.info('A display-media plan was cancelled while its request was being answered')
      return null
    }
    if (video === undefined) return null

    const audio = this.wantsLoopback(plan.systemAudio, request)
    this.deps.log.info('Answered a display-media request', { mode, systemAudio: audio })
    return audio ? { video, audio: 'loopback' } : { video }
  }

  /** Whether the answer carries the system audio: asked by the plan, asked by the page, and possible here. */
  private wantsLoopback(planned: boolean, request: unknown): boolean {
    if (!planned) return false
    const { systemAudio } = this.deps.capabilities()
    if (!systemAudio.available) {
      this.deps.log.info('System audio was asked for and this machine has none', {
        reason: systemAudio.reason,
      })
      return false
    }
    if (property(request, 'audioRequested') !== true) {
      this.deps.log.warn('System audio was asked for but the page did not ask for audio')
      return false
    }
    return true
  }

  /** The source that the person picks in the desktop portal's dialog, or `undefined` if they cancel it. */
  private async askPortal(
    kinds: readonly CaptureSourceKind[] | undefined,
  ): Promise<{ id: string; name: string } | undefined> {
    try {
      const sources = await this.deps.getSources({
        types: [...(kinds ?? CAPTURE_SOURCE_KINDS)],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      })
      const picked = sources[0]
      if (picked === undefined) {
        this.deps.log.info('The portal picker gave no source')
        return undefined
      }
      return { id: picked.id, name: picked.name }
    } catch (err) {
      // Electron: "the user cancels the PipeWire picker on Linux" rejects `getSources`.
      this.deps.log.info('The portal picker was cancelled or failed', { err })
      return undefined
    }
  }
}

// ---------------------------------------------------------------------------------------------
// This app
// ---------------------------------------------------------------------------------------------

function electronDeps(): DisplayMediaDeps {
  // The rule of `currentDevServerUrl` in ../security/protocol.ts: the dev server only in development.
  const devServerUrl = currentDevServerUrl()
  return {
    session: () => session.defaultSession,
    getSources: (options) => desktopCapturer.getSources({ ...options, types: [...options.types] }),
    capabilities: getCaptureCapabilities,
    isAppOrigin: createOriginMatcher(
      devServerUrl === undefined ? [APP_ORIGIN] : [APP_ORIGIN, devServerUrl],
    ),
    webContentsIdOf: (frame) => webContents.fromFrame(frame as WebFrameMain)?.id,
    log: createLogger('capture.display-media'),
  }
}

let shared: DisplayMediaController | undefined

/** The app's controller, made on first use. src/main/modules/display-media.ts installs it. */
export function getDisplayMediaController(): DisplayMediaController {
  shared ??= new DisplayMediaController(electronDeps())
  return shared
}

/** Arms the app's controller: see the top of this file. This is what the recording machine calls. */
export function armDisplayMedia(plan: DisplayMediaPlan): DisplayMediaLease {
  return getDisplayMediaController().arm(plan)
}

/** Puts Electron's default handler back and forgets the app's controller. */
export function disposeDisplayMediaController(): void {
  shared?.dispose()
  shared = undefined
}
