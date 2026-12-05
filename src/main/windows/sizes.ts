import { RECORDING_STATES } from '../../shared/machine/states'

// What the pop-up window looks like in each state of the recording machine (UI-05): its form, its
// size, how high it stacks, whether it hides when it loses focus, and whether it has to stay out of
// the capture. It is the table "Window sizes" of docs/plan/BACKLOG.md, which takes its numbers from
// docs/design/DESIGN_SPEC.md sections 4 and 5. Pure data: it imports nothing, so it is tested and
// read without Electron.
//
// The states are the names of the machine of CAP-09 (src/shared/machine/recordingMachine.ts, not
// written yet). The window manager takes the state as a string and never imports the machine, so the
// two stay apart; whoever wires the machine to the window calls `popup.setState(state)` (see
// ./popup.ts). A state that the machine adds later has to get a row here: the type below is a
// `Record`, so it does not compile until it has one.
//
// Sizes are the window's content size in DIPs and include the 16px padding of the surface. They are
// all multiples of 4, so that Windows' scale factors of 125% and 175% still land on whole pixels.
// The three machine states that have no row in the plan (`boot`, `stopping`/`finalizing` and
// `error`) borrow the layout of the nearest designed one; the comments say which.

/** Width of every panel. The window morphs in height only, between panels. */
export const PANEL_WIDTH = 360

/** The recording pill (DESIGN_SPEC 4.4 and 4.5). */
export const PILL_WIDTH = 248
export const PILL_HEIGHT = 48

/**
 * A toast under the pill (Jornada 12, "Toast 280 sob a pílula"): 280 wide (DESIGN_SPEC 3.7), centred
 * under the 248px pill, so it overhangs it by 16px on each side, and 12px below it (the gap of the
 * journey's column). While one shows, the pill's window grows to hold it (`withToastSpace`).
 */
export const TOAST_WIDTH = 280
export const PILL_TOAST_GAP = 12

/** The most room the toasts under the pill may take: three of them, of three lines each. */
export const MAX_PILL_TOAST_SPACE = 400

/** Height of the idle panel, which is `--size-idle-height` of tokens.css (the pins need 28px rows). */
export const IDLE_HEIGHT = 236

/** Gap between the pop-up and the tray icon it opens from (DESIGN_SPEC 5: "8px gap"). */
export const TRAY_GAP = 8

/** Gap between a pop-up that has no tray icon to open from and the edges of the work area. */
export const SCREEN_GAP = 8

/** The pill sits at the top centre of the display, this far below the menu bar (DESIGN_SPEC 5). */
export const PILL_TOP_GAP = 12

/** How long a change of size takes (`duration.slow`, DESIGN_SPEC 2.8). */
export const RESIZE_DURATION_MS = 360

export const POPUP_STATES = RECORDING_STATES

export type PopupState = (typeof POPUP_STATES)[number]

export function isPopupState(value: unknown): value is PopupState {
  return typeof value === 'string' && (POPUP_STATES as readonly string[]).includes(value)
}

/** A panel is the 360px pop-up. The pill is the compact form of a recording. */
export type PopupForm = 'panel' | 'pill'

/**
 * Where the window stacks. `floating` is above ordinary windows and below the Dock and the taskbar.
 * `screen-saver` is above fullscreen apps on macOS, and the level the pill needs to stay in view
 * over the thing being recorded.
 */
export type StackLevel = 'floating' | 'screen-saver'

export interface PopupLayout {
  readonly form: PopupForm
  readonly width: number
  readonly height: number
  readonly level: StackLevel
  /**
   * Hide when the window loses focus. The pill never does, and neither do the states in which the
   * person is waiting for something or reading a result (DESIGN_SPEC 5, "Dismissal").
   */
  readonly hideOnBlur: boolean
  /**
   * The screen is being recorded, or is about to be: the window stays out of the capture where the
   * operating system allows it, unless the setting `capture.showPopupInRecording` says to show it.
   */
  readonly capturing: boolean
  /** `false` while another window has taken the screen: the region overlays hide the pop-up. */
  readonly visible: boolean
  /**
   * A window that is hidden comes back when the machine enters this state: a countdown, a pill and
   * a result must be seen. `idle` is where the machine goes after a dismissal and must not bring the
   * window back.
   */
  readonly revealOnEnter: boolean
}

interface LayoutOptions {
  readonly hideOnBlur?: boolean
  readonly capturing?: boolean
  readonly visible?: boolean
  readonly revealOnEnter?: boolean
}

function panel(height: number, options: LayoutOptions = {}): PopupLayout {
  return Object.freeze({
    form: 'panel',
    width: PANEL_WIDTH,
    height,
    level: 'floating',
    hideOnBlur: false,
    capturing: false,
    visible: true,
    revealOnEnter: true,
    ...options,
  })
}

function pill(options: LayoutOptions = {}): PopupLayout {
  return Object.freeze({
    form: 'pill',
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    level: 'screen-saver',
    hideOnBlur: false,
    capturing: true,
    visible: true,
    revealOnEnter: true,
    ...options,
  })
}

/** The processing panel: 360×200, which stays until it has something to show. */
const PROCESSING_HEIGHT = 200

export const POPUP_LAYOUTS: Readonly<Record<PopupState, PopupLayout>> = Object.freeze({
  // The window before the machine has reported: the idle size, kept on screen while it settles.
  boot: panel(IDLE_HEIGHT, { revealOnEnter: false }),
  permissions: panel(440),
  idle: panel(IDLE_HEIGHT, { hideOnBlur: true, revealOnEnter: false }),
  sourceSelect: panel(400, { hideOnBlur: true }),
  // The overlays (CAP-08) take the screen. The pop-up hides, and keeps the size of the state it
  // returns to, which is `sourceSelect`.
  regionSelect: panel(400, { visible: false, revealOnEnter: false }),
  // The streams are acquired before the countdown starts, so the window is already out of the
  // capture. It hides for the last 200 ms unless the person asked to see it (CAP-09 does that).
  countdown: panel(220, { hideOnBlur: true, capturing: true }),
  recording: pill(),
  paused: pill(),
  // The recorder is flushing: still capturing, and the person has pressed Stop. DESIGN_SPEC has no
  // panel for these two, and the processing panel is where the pill goes next.
  stopping: panel(PROCESSING_HEIGHT, { capturing: true }),
  finalizing: panel(PROCESSING_HEIGHT),
  transcribing: panel(PROCESSING_HEIGHT),
  done: panel(480),
  // Not in the plan's table. An error shows a message and two buttons, which the processing panel
  // fits. UI-06 and UI-07, which draw it, ask for another height here if they need one.
  error: panel(PROCESSING_HEIGHT),
  settings: panel(520),
})

/** The layout of a state. */
export function layoutFor(state: PopupState): PopupLayout {
  return POPUP_LAYOUTS[state]
}

/**
 * The layout of a state with the toasts that show under the pill: `space` is the height they take
 * (the page measures it, 0 when there are none). The window keeps its anchor, the middle of its top
 * edge, so the pill stays where it is and the window grows down and to both sides. The extra height
 * is rounded up to a multiple of 4, like every size here. A panel draws its toasts inside itself and
 * is never changed.
 */
export function withToastSpace(layout: PopupLayout, space: number): PopupLayout {
  if (layout.form !== 'pill' || !(space > 0)) return layout
  const extra = Math.ceil(Math.min(space, MAX_PILL_TOAST_SPACE) / 4) * 4
  return Object.freeze({
    ...layout,
    width: Math.max(layout.width, TOAST_WIDTH),
    height: layout.height + PILL_TOAST_GAP + extra,
  })
}
