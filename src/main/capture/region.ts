import {
  containFit,
  displayRectToCaptureRegion,
  frameOutline,
  isRecordable,
  stillRectToCaptureRegion,
  viewportRectToContentRect,
  type CaptureRegion,
  type Rect,
} from '../../shared/capture/region'
import { KeyrecError } from '../../shared/errors'
import type { Locale } from '../../shared/i18n/locales'
import { IpcError } from '../../shared/ipc/core'
import type {
  OverlayCancelReason,
  OverlayCommand,
  OverlayConfirm,
  OverlaySetup,
  OverlayStillFrame,
} from '../../shared/ipc/overlay'
import { createLogger, type Logger } from '../log'

// The region selector (CAP-08): the main-process end of the overlay windows, the controller that the
// recording machine (CAP-09) uses to let a person pick the part of the screen to record, and to draw
// the thin frame around it while it is recorded. The windows are pages (src/overlay) that main opens,
// one for each display; this file opens them, answers what they ask, converts what they report, and
// closes them. The Electron windows are made by ./region-host.ts, and this file touches no Electron
// API, so a test runs it as it is, over a desk of made-up displays. The wire format is
// src/shared/ipc/overlay.ts and the arithmetic is src/shared/capture/region.ts.
//
// Use (CAP-09 owns the order of these steps, and hides the pop-up: `getPopup().setState('regionSelect')`
// does, src/main/windows/sizes.ts has the pop-up hide while the overlays are up):
//
//   const regions = getRegionSelector()
//   const result = await regions.select()                  // overlays on every display, until Enter or Esc
//   if (result.status === 'confirmed') {
//     const { region } = result                            // physical pixels of one display, even sizes
//     await regions.showFrame(region)                      // the line around it, for the countdown and the recording
//     ...                                                  // CAP-10 crops the stream to `region`
//     regions.hideFrame()                                  // when the recording ends
//   }
//
// What `select` does
//   - One transparent window over each display, at the display's own bounds, so that a display of
//     another scale gets a window of its own: the overlay is never one window spread over displays, and
//     what a person selects is always relative to the display it was made on. The window of the display
//     that the pointer is on takes the keyboard focus (Enter and Escape are handled by the page, "local
//     only", docs/plan/BACKLOG.md) and starts with a default box. A selection started on another display
//     clears this one: there is one selection at a time.
//   - Wayland. A client cannot place a window or keep it on top there (docs/plan/CHANGE-REQUESTS.md,
//     "From CAP-01": displayServer wayland, a still-frame crop). So the selection is made on a still
//     frame of the screen, in one ordinary full-screen window, and `select` needs that frame:
//     `select({ still })`. Getting it is the capture window's job, from the stream that the portal
//     picker opened (the change request of this task asks CAP-06 for a command that does it).
//   - Every selection is checked here. The page says "this rectangle, in DIP of my window" and does not
//     say which display it is on, nor how big a pixel is: main knows its own window and display, reads
//     the display's metrics when the person confirms (and not when the window opened), and makes the
//     region. A rectangle that is too small to record (`isRecordable`) is refused.
//   - If the displays change while the overlays are up (one is plugged in or removed, resolution, scale
//     or rotation changes), the selection is cancelled with the reason `displays-changed`: the metrics it
//     was made against are gone. A change of a display's work area is not one, and the host leaves it
//     out: showing a window over a menu bar or a taskbar moves the work area by itself.
//
// What `showFrame` does. It opens a click-through window over the region's display and draws only the
// line, OUTSIDE the region (`frameOutline`), and keeps the window out of the capture where the system
// can (`setContentProtection`, in the host). So the border is not in the video twice over: by
// position, which holds on every system, and by protection, where there is any. The frame is best
// effort: it is skipped where a window cannot be placed (Wayland), it never fails a recording, and
// `showFrame` never rejects.
//
// How the pages get their windows. A page calls `overlay.ready` when it is up and gets its setup
// (src/shared/ipc/overlay.ts). The windows are shown together, once every page has said it is ready,
// so that one display is not dimmed while the others still show the screen. A page that does not come
// within `READY_TIMEOUT_MS` is dropped and the others are shown. A window is held to the bounds of its
// display: on Windows a window made on a display of another scale than the first can come out the
// wrong size, and setting the bounds again is the known remedy, so it is checked before the window is
// shown and after.

/** A page has this long to load and say that it is ready. They are small pages: this is broken, not slow. */
export const READY_TIMEOUT_MS = 5_000

/** How many times a window that is not at its bounds is put there again. */
export const BOUNDS_ATTEMPTS = 3

/** A window within this many DIP of where it should be is where it should be (a rounding of the system). */
export const BOUNDS_TOLERANCE_DIP = 1

/** Why a selection ended without a region. The first two are what the person did. */
export type RegionCancelReason =
  OverlayCancelReason | 'displays-changed' | 'closed' | 'superseded' | 'cancelled'

export type RegionSelection =
  | { readonly status: 'confirmed'; readonly region: CaptureRegion }
  | { readonly status: 'cancelled'; readonly reason: RegionCancelReason }

export interface SelectOptions {
  /**
   * The still frame to select on. It is required in a Wayland session and ignored anywhere else.
   * `width` and `height` are the pixels of the screen that it was grabbed from.
   */
  readonly still?: OverlayStillFrame
}

// ---------------------------------------------------------------------------------------------
// What the controller needs from the system
// ---------------------------------------------------------------------------------------------

/** A display, as the controller needs it (Electron's `Display`, trimmed). */
export interface RegionDisplay {
  readonly id: number
  /** In DIP, in the coordinates of the whole desktop. */
  readonly bounds: Rect
  /** Physical pixels per DIP. */
  readonly scaleFactor: number
}

export type OverlayKind = 'select' | 'still' | 'frame'

export interface OverlaySpec {
  readonly kind: OverlayKind
  /** The bounds, in DIP, of the display that the window covers. */
  readonly bounds: Rect
}

/** One overlay window. ./region-host.ts makes the real one. */
export interface OverlayWindow {
  /** `WebContents.id`: the caller of every `overlay.*` channel is checked against it. */
  readonly id: number
  /** Settles when the page has loaded. Rejects when it could not. */
  readonly loaded: Promise<void>
  /** Where the content of the window is, in DIP, in the coordinates of the desktop. */
  contentBounds(): Rect
  setBounds(bounds: Rect): void
  /** Shows the window, taking the keyboard focus when `focus` is set. Waits for the first paint. */
  show(options: { readonly focus: boolean }): void
  /** Sends a command to the page. False when it could not be delivered. */
  send(command: OverlayCommand): boolean
  /** `listener` is called, once, when the window or its process is gone. `reason` is for the log. */
  onGone(listener: (reason: string) => void): void
  /** Closes the window. It is not "gone" afterwards: the owner asked for it. */
  close(): void
}

export interface RegionHost {
  /** The displays now, as the system reports them. */
  displays(): readonly RegionDisplay[]
  /** The display that the pointer is on, or `undefined` where that cannot be known. */
  cursorDisplayId(): number | undefined
  /** A Wayland session: windows cannot be placed, and the selection is made on a still frame. */
  isWayland(): boolean
  /** Whether the frame around a recording can be drawn here. */
  canDrawFrame(): boolean
  /** The language of the app. */
  locale(): Locale
  /** Creates a hidden window for the page and starts loading it. */
  openOverlay(spec: OverlaySpec): OverlayWindow
  /**
   * Calls `listener` when the displays change in a way that moves a pixel: one is added or removed, or
   * its bounds, scale or rotation changes. Returns what stops it.
   */
  onDisplaysChanged(listener: () => void): () => void
}

// ---------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------

/** A window that main has opened, and what it was told to draw. */
interface Managed {
  readonly window: OverlayWindow
  readonly role: 'select' | 'frame'
  readonly setup: OverlaySetup
  /** The display that the window covers. `undefined` for the one window of a still frame. */
  readonly display: RegionDisplay | undefined
  /** Where the window belongs, in DIP. `undefined` for a window that is full-screen. */
  readonly target: Rect | undefined
  ready: boolean
}

interface Session {
  readonly windows: Map<number, Managed>
  readonly still: OverlayStillFrame | undefined
  /** The window that takes the keyboard focus. */
  focusId: number | undefined
  presented: boolean
  readonly resolve: (selection: RegionSelection) => void
  readonly reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | undefined
  stopWatching: (() => void) | undefined
}

interface Frame {
  readonly managed: Managed
  readonly region: CaptureRegion
  /** Settles `showFrame`: true when the frame is up, false when it could not be. */
  readonly settle: (shown: boolean) => void
  timer: ReturnType<typeof setTimeout> | undefined
  stopWatching: (() => void) | undefined
}

function sameRect(a: Rect, b: Rect, tolerance: number): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  )
}

function streamError(message: string, details: Record<string, unknown> = {}): KeyrecError {
  return new KeyrecError('CAP_E_STREAM', message, { details: { stage: 'region', ...details } })
}

// ---------------------------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------------------------

export class RegionSelector {
  private readonly host: RegionHost
  private readonly log: Logger
  private readonly readyTimeoutMs: number

  private session: Session | undefined
  private frame: Frame | undefined
  private disposed = false

  constructor(options: {
    readonly host: RegionHost
    /** Default: `createLogger('capture.region')`. */
    readonly log?: Logger
    /** Default `READY_TIMEOUT_MS`. */
    readonly readyTimeoutMs?: number
  }) {
    this.host = options.host
    this.log = options.log ?? createLogger('capture.region')
    this.readyTimeoutMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS
  }

  // -------------------------------------------------------------------------------------------
  // What the caller sees
  // -------------------------------------------------------------------------------------------

  /** Whether the overlays are up, or on their way, and waiting for a person. */
  get isSelecting(): boolean {
    return this.session !== undefined
  }

  /** Whether the frame around a recording is up, or on its way. */
  get hasFrame(): boolean {
    return this.frame !== undefined
  }

  /**
   * Opens the overlays and resolves when the person has chosen: `confirmed` with the region, or
   * `cancelled` with why. Rejects with `CAP_E_STREAM` (`details.stage` is `region`) when there is nothing
   * to open a window on, when a Wayland session gets no still frame, and when no page comes up. A
   * selection that is already open is cancelled as `superseded`, and so is a frame that is showing.
   */
  select(options: SelectOptions = {}): Promise<RegionSelection> {
    if (this.disposed) return Promise.reject(new Error('The region selector has been disposed'))
    this.endSession({ status: 'cancelled', reason: 'superseded' })
    this.hideFrame()

    const wayland = this.host.isWayland()
    if (wayland && options.still === undefined) {
      return Promise.reject(
        streamError('A Wayland session selects a region on a still frame, and none was given'),
      )
    }
    const displays = this.host.displays()
    if (!wayland && displays.length === 0) {
      return Promise.reject(streamError('There is no display to select a region on'))
    }

    return new Promise<RegionSelection>((resolve, reject) => {
      const session: Session = {
        windows: new Map(),
        still: wayland ? options.still : undefined,
        focusId: undefined,
        presented: false,
        resolve,
        reject,
        timer: undefined,
        stopWatching: undefined,
      }
      this.session = session
      try {
        this.openSession(session, displays)
      } catch (error) {
        this.discard(session)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  /** Ends the selection that is open, if there is one: it resolves as `cancelled`. */
  cancel(): void {
    this.endSession({ status: 'cancelled', reason: 'cancelled' })
  }

  /**
   * Draws the line around a region, for the countdown and the recording. Resolves true when it is
   * up, and false when it is not: where windows cannot be placed (Wayland), for a region of a still
   * frame, and when its display is gone or its page does not come up. It never rejects, because a
   * recording does not fail for lack of a border.
   */
  showFrame(region: CaptureRegion): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false)
    this.hideFrame()
    if (!this.host.canDrawFrame()) {
      this.log.debug('No frame is drawn here: windows cannot be placed')
      return Promise.resolve(false)
    }
    if (region.displayId === null) {
      // A region of a still frame is a Wayland region, which has no display to put a window over.
      this.log.debug('No frame is drawn for a region of a still frame: it has no display')
      return Promise.resolve(false)
    }
    const display = this.host.displays().find((candidate) => candidate.id === region.displayId)
    if (display === undefined) {
      this.log.warn('No frame is drawn: the display of the region is not there', {
        displayId: region.displayId,
      })
      return Promise.resolve(false)
    }
    return new Promise<boolean>((resolve) => {
      let window: OverlayWindow
      try {
        window = this.host.openOverlay({ kind: 'frame', bounds: display.bounds })
      } catch (error) {
        this.log.warn('The frame window could not be opened', { err: error })
        resolve(false)
        return
      }
      const managed: Managed = {
        window,
        role: 'frame',
        setup: {
          mode: 'frame',
          locale: this.host.locale(),
          outline: frameOutline(region, display.scaleFactor),
        },
        display,
        target: display.bounds,
        ready: false,
      }
      const frame: Frame = {
        managed,
        region,
        settle: resolve,
        timer: setTimeout(() => {
          this.log.warn('The frame page did not become ready in time')
          this.hideFrame()
        }, this.readyTimeoutMs),
        stopWatching: undefined,
      }
      this.frame = frame
      // The line is for the display it was drawn on, as it was then. If the display changes, it is wrong.
      frame.stopWatching = this.host.onDisplaysChanged(() => {
        this.log.info('The displays changed, so the frame is taken down')
        this.hideFrame()
      })
      this.watch(managed, () => {
        if (this.frame === frame) this.hideFrame()
      })
    })
  }

  /** Takes the frame down. Safe at any time. */
  hideFrame(): void {
    const frame = this.frame
    if (frame === undefined) return
    this.frame = undefined
    clearTimeout(frame.timer)
    frame.stopWatching?.()
    frame.managed.window.close()
    frame.settle(false)
  }

  /** Closes everything and lets go of the host. The controller cannot be used afterwards. */
  dispose(): void {
    if (this.disposed) return
    this.endSession({ status: 'cancelled', reason: 'closed' })
    this.hideFrame()
    this.disposed = true
  }

  // -------------------------------------------------------------------------------------------
  // What the IPC handlers call (src/main/ipc/handlers/overlay.ts)
  // -------------------------------------------------------------------------------------------

  /** Whether the call comes from an overlay window. The handlers refuse every other sender. */
  isOverlaySender(senderId: number): boolean {
    return this.lookup(senderId) !== undefined
  }

  /** A page is up and asks what to draw. When every page of the selection is up, the windows are shown. */
  receiveReady(senderId: number): OverlaySetup {
    const managed = this.find(senderId)
    managed.ready = true
    if (managed.role === 'frame') {
      this.presentFrame(managed)
    } else if (this.session !== undefined) {
      const session = this.session
      if ([...session.windows.values()].every((other) => other.ready)) this.present(session)
    }
    return managed.setup
  }

  /** The person began a selection on this display: the others lose theirs. */
  receiveBegin(senderId: number): void {
    const managed = this.find(senderId)
    const session = this.session
    if (managed.role !== 'select' || session === undefined) return
    for (const other of session.windows.values()) {
      if (other === managed || !other.ready) continue
      this.send(other, { type: 'clear' })
    }
  }

  /** Enter: the page says what it selected. A region comes of it, or the selection ends as it must. */
  receiveConfirm(senderId: number, confirm: OverlayConfirm): void {
    const managed = this.find(senderId)
    const session = this.session
    // A confirm that arrives after the selection has ended (a double press) has nothing to confirm.
    if (managed.role !== 'select' || session === undefined || !session.windows.has(senderId)) return

    const region = this.regionFor(session, managed, confirm)
    if (region === undefined) {
      this.log.warn('The region could not be made: its display is gone')
      this.finish(session, { status: 'cancelled', reason: 'displays-changed' })
      return
    }
    if (!isRecordable(region)) {
      // The page does not send these (Enter does nothing for a selection that is too small), so this is
      // a page that is not the page, or a bug. The selection stays open.
      this.log.warn('A selection that is too small to record was confirmed', {
        width: region.width,
        height: region.height,
      })
      throw new IpcError('IPC_E_PAYLOAD', 'the selection is too small to record')
    }
    this.log.info('A region was confirmed', {
      displayId: region.displayId,
      width: region.width,
      height: region.height,
      scaleFactor: region.scaleFactor,
    })
    this.finish(session, { status: 'confirmed', region })
  }

  /** Escape, or a right click. */
  receiveCancel(senderId: number, reason: OverlayCancelReason): void {
    const managed = this.find(senderId)
    const session = this.session
    if (managed.role !== 'select' || session === undefined) return
    this.finish(session, { status: 'cancelled', reason })
  }

  // -------------------------------------------------------------------------------------------
  // Opening
  // -------------------------------------------------------------------------------------------

  private openSession(session: Session, displays: readonly RegionDisplay[]): void {
    const locale = this.host.locale()
    const cursorId = this.host.cursorDisplayId()
    // The display that the pointer is on, or the first one: its window starts with a box, and has the focus.
    const focus = displays.find((display) => display.id === cursorId) ?? displays[0]

    if (session.still !== undefined) {
      const bounds = focus?.bounds ?? { x: 0, y: 0, width: 1280, height: 720 }
      const window = this.host.openOverlay({ kind: 'still', bounds })
      this.manage(session, {
        window,
        role: 'select',
        setup: { mode: 'still', locale, still: session.still, initialBox: true },
        display: undefined,
        target: undefined,
        ready: false,
      })
      session.focusId = window.id
    } else {
      for (const display of displays) {
        const window = this.host.openOverlay({ kind: 'select', bounds: display.bounds })
        this.manage(session, {
          window,
          role: 'select',
          setup: {
            mode: 'select',
            locale,
            scaleFactor: display.scaleFactor,
            initialBox: display === focus,
          },
          display,
          target: display.bounds,
          ready: false,
        })
        if (display === focus) session.focusId = window.id
      }
    }

    session.timer = setTimeout(() => {
      session.timer = undefined
      this.present(session)
    }, this.readyTimeoutMs)
    if (session.still === undefined) {
      session.stopWatching = this.host.onDisplaysChanged(() => {
        this.log.info(
          'The displays changed while the overlays were up, so the selection is cancelled',
        )
        this.finish(session, { status: 'cancelled', reason: 'displays-changed' })
      })
    }
  }

  private manage(session: Session, managed: Managed): void {
    session.windows.set(managed.window.id, managed)
    this.watch(managed, (reason) => {
      this.onGone(session, managed, reason)
    })
  }

  /** Follows a window that main opened: a page that fails to load, and a window that goes away. */
  private watch(managed: Managed, onGone: (reason: string) => void): void {
    managed.window.onGone(onGone)
    managed.window.loaded.catch((cause: unknown) => {
      this.log.error('An overlay page could not be loaded', { err: cause, role: managed.role })
      onGone('load failed')
    })
  }

  /** A window of the selection went away: without it the person cannot choose on its display. */
  private onGone(session: Session, managed: Managed, reason: string): void {
    if (this.session !== session || !session.windows.delete(managed.window.id)) return
    this.log.warn('An overlay window is gone', { reason, presented: session.presented })
    // A page that failed to load leaves its window behind, hidden. The host does nothing to a window that
    // has already gone.
    managed.window.close()
    if (session.windows.size > 0) {
      // The last window that was waited for may have been the one that was gone.
      if (!session.presented && [...session.windows.values()].every((other) => other.ready)) {
        this.present(session)
      }
      return
    }
    if (session.presented) {
      this.finish(session, { status: 'cancelled', reason: 'closed' })
    } else {
      this.discard(session)
      session.reject(streamError('The overlay windows could not be opened', { reason }))
    }
  }

  // -------------------------------------------------------------------------------------------
  // Showing
  // -------------------------------------------------------------------------------------------

  /** Shows the windows of a selection together, once every page is up (or the ones that are, after a wait). */
  private present(session: Session): void {
    if (this.session !== session || session.presented) return
    session.presented = true
    clearTimeout(session.timer)
    session.timer = undefined

    for (const managed of [...session.windows.values()]) {
      if (managed.ready) continue
      this.log.warn('An overlay page did not become ready in time, so its display is left out')
      session.windows.delete(managed.window.id)
      managed.window.close()
    }
    if (session.windows.size === 0) {
      this.discard(session)
      session.reject(streamError('No overlay page became ready', { reason: 'timeout' }))
      return
    }
    // The keyboard focus goes where the pointer is, and to another window if that one was left out.
    const focusId =
      session.focusId !== undefined && session.windows.has(session.focusId)
        ? session.focusId
        : session.windows.keys().next().value
    for (const managed of session.windows.values()) this.holdBounds(managed)
    for (const managed of session.windows.values()) {
      managed.window.show({ focus: managed.window.id === focusId })
    }
    // Showing a window on a display of another scale is when Windows may resize it.
    for (const managed of session.windows.values()) this.holdBounds(managed)
    this.log.info('The region overlays are shown', {
      windows: session.windows.size,
      stillFrame: session.still !== undefined,
    })
  }

  private presentFrame(managed: Managed): void {
    const frame = this.frame
    if (frame === undefined || frame.managed !== managed) return
    clearTimeout(frame.timer)
    frame.timer = undefined
    this.holdBounds(managed)
    managed.window.show({ focus: false })
    this.holdBounds(managed)
    this.log.info('The recording frame is shown')
    frame.settle(true)
  }

  /**
   * Puts a window at its bounds if it is somewhere else, up to `BOUNDS_ATTEMPTS` times, and says so if
   * that did not work. The selection still maps correctly then, because the content origin of the window
   * is read when the region is made, but it is worth a line in the log.
   */
  private holdBounds(managed: Managed): void {
    const { target, window } = managed
    if (target === undefined) return
    for (let attempt = 0; attempt < BOUNDS_ATTEMPTS; attempt += 1) {
      if (sameRect(window.contentBounds(), target, BOUNDS_TOLERANCE_DIP)) return
      window.setBounds(target)
    }
    const actual = window.contentBounds()
    if (!sameRect(actual, target, BOUNDS_TOLERANCE_DIP)) {
      this.log.warn('An overlay window is not at the bounds of its display', {
        wanted: `${target.width}x${target.height}@${target.x},${target.y}`,
        actual: `${actual.width}x${actual.height}@${actual.x},${actual.y}`,
      })
    }
  }

  // -------------------------------------------------------------------------------------------
  // The region
  // -------------------------------------------------------------------------------------------

  /** The region that a confirmed rectangle is, or `undefined` when the display it was made on is gone. */
  private regionFor(
    session: Session,
    managed: Managed,
    confirm: OverlayConfirm,
  ): CaptureRegion | undefined {
    const { rect, viewport } = confirm
    if (session.still !== undefined) {
      const still = { width: session.still.width, height: session.still.height }
      const fit = containFit(viewport, still)
      return stillRectToCaptureRegion(still, viewportRectToContentRect(rect, fit))
    }
    // The display now: its bounds and scale are read when the person confirms.
    const display = this.host.displays().find((candidate) => candidate.id === managed.display?.id)
    if (display === undefined) return undefined
    // The page measures from the top-left of its window's content, and a window is meant to be at its
    // display's top-left. Where it is, is read from the window, and so a window that the system put
    // somewhere else (under a menu bar, say) still gives the pixels that the person pointed at.
    const content = managed.window.contentBounds()
    const offsetX = content.x - display.bounds.x
    const offsetY = content.y - display.bounds.y
    if (Math.abs(offsetX) > BOUNDS_TOLERANCE_DIP || Math.abs(offsetY) > BOUNDS_TOLERANCE_DIP) {
      this.log.warn('An overlay window is not at the origin of its display', { offsetX, offsetY })
    }
    return displayRectToCaptureRegion(
      {
        id: display.id,
        width: display.bounds.width,
        height: display.bounds.height,
        scaleFactor: display.scaleFactor,
      },
      { x: rect.x + offsetX, y: rect.y + offsetY, width: rect.width, height: rect.height },
    )
  }

  // -------------------------------------------------------------------------------------------
  // Ending
  // -------------------------------------------------------------------------------------------

  /** Ends the selection, if there is one, as `selection`. */
  private endSession(selection: RegionSelection): void {
    const session = this.session
    if (session !== undefined) this.finish(session, selection)
  }

  private finish(session: Session, selection: RegionSelection): void {
    if (this.session !== session) return
    this.discard(session)
    session.resolve(selection)
  }

  /** Lets go of a selection's windows, timer and watch, without saying how it ended. */
  private discard(session: Session): void {
    if (this.session === session) this.session = undefined
    clearTimeout(session.timer)
    session.timer = undefined
    session.stopWatching?.()
    session.stopWatching = undefined
    for (const managed of session.windows.values()) managed.window.close()
    session.windows.clear()
  }

  private send(managed: Managed, command: OverlayCommand): void {
    let delivered = false
    try {
      delivered = managed.window.send(command)
    } catch (error) {
      this.log.warn('A command could not be sent to an overlay', { err: error, type: command.type })
    }
    if (!delivered) this.log.debug('An overlay did not receive a command', { type: command.type })
  }

  private lookup(senderId: number): Managed | undefined {
    const inSession = this.session?.windows.get(senderId)
    if (inSession !== undefined) return inSession
    return this.frame?.managed.window.id === senderId ? this.frame.managed : undefined
  }

  private find(senderId: number): Managed {
    const managed = this.lookup(senderId)
    if (managed === undefined) {
      throw new IpcError(
        'IPC_E_SENDER',
        'only the region overlay windows may call the overlay channels',
      )
    }
    return managed
  }
}

// ---------------------------------------------------------------------------------------------
// The one selector of the app
// ---------------------------------------------------------------------------------------------

let host: RegionHost | undefined
let instance: RegionSelector | undefined

/**
 * Tells the app how to open the overlay windows. src/main/modules/region.ts does it when the app is
 * ready, with the Electron windows of ./region-host.ts. A test passes a fake, or `undefined` to forget
 * it. Any selector that exists is disposed of.
 */
export function setRegionHost(next: RegionHost | undefined): void {
  instance?.dispose()
  instance = undefined
  host = next
}

/** Replaces the selector (a test passes one with a fake host). `undefined` forgets it. */
export function setRegionSelector(next: RegionSelector | undefined): void {
  if (instance !== next) instance?.dispose()
  instance = next
}

/** The selector of the app, if it was made. It opens nothing. */
export function findRegionSelector(): RegionSelector | undefined {
  return instance
}

/** The selector of the app. It opens no window until `select` or `showFrame` is called. */
export function getRegionSelector(): RegionSelector {
  if (instance !== undefined) return instance
  if (host === undefined) {
    throw new Error(
      'The region selector has no host yet: src/main/modules/region.ts sets it when the app is ready',
    )
  }
  instance = new RegionSelector({ host })
  return instance
}

/** Closes every overlay and forgets the selector. Safe to call twice. */
export function disposeRegionSelector(): void {
  instance?.dispose()
  instance = undefined
}
