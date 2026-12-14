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

/**
 * The recording pill (DESIGN_SPEC 4.4 and 4.5, v1.6.7): 280×48. It was 248, grew to 272 for the mic
 * mute (2026-12-06) and to 280 for the padding 0 16 at both ends (2026-12-08).
 */
export const PILL_WIDTH = 280
export const PILL_HEIGHT = 48

/**
 * The pill with its controls kept open (DESIGN_SPEC 4.4, direction C, `pill.controls` = `expanded`):
 * Mute system, Add marker and Discard… join the row and the pill widens to 392, at the same height.
 * The window keeps the pill's centre (its anchor is the middle of the top edge) and stays in the work
 * area.
 */
export const PILL_OPEN_WIDTH = 392

/**
 * An alert under the pill (Jornada 12, DESIGN_SPEC 3.7): as wide as the pill and aligned with it
 * ("the alert takes the width of its host": 280, or 392 with the controls kept open; App.vue sets
 * --kr-toast-width to the pill's width), and 12px below it (the gap of the journey's column). While
 * one shows, the pill's window grows down to hold it (`withPillSpace`), and no wider: the toast takes
 * the width of the layout it is under.
 */
export const TOAST_WIDTH = PILL_WIDTH
export const PILL_TOAST_GAP = 12

/**
 * An alert of a panel (DESIGN_SPEC 3.7: "Under the panel 328 (the content edges, 360 − 2 × 16),
 * centred"; "the cards draw the alert 12 px under its host"). While one shows, the panel's window
 * grows down to hold it, as the pill's does (`withPillSpace`), and the panel keeps its height.
 */
export const PANEL_TOAST_WIDTH = PANEL_WIDTH - 2 * 16
export const PANEL_TOAST_GAP = 12

/**
 * The ⋯ menu of the pill (DESIGN_SPEC 4.4 and 3.6, Jornada 10 "Menu ⋯", `pill_menu` of jornada.py):
 * 224 wide (the Windows hint "Ctrl+Shift+M" does not fit in 200), 8px under the pill and 44px from its
 * left edge, under the ⋯. It fits inside the pill's 280px, so the window only grows down while it is
 * open (`withPillSpace`). App.vue puts the menu there.
 */
export const PILL_MENU_WIDTH = 224
export const PILL_MENU_LEFT = 44
export const PILL_MENU_GAP = 8

/**
 * The most room the menu, or the toasts, under the pill may take: three toasts of three lines each,
 * and much more than the four entries of the menu.
 */
export const MAX_PILL_SPACE = 400

/** Height of the idle panel, which is `--size-idle-height` of tokens.css (the pins need 28px rows). */
export const IDLE_HEIGHT = 236

/**
 * The pill sits at the top centre of the display, this far below the menu bar (DESIGN_SPEC 5). With
 * `window.pillEdge` at `bottom` it sits the same distance above the bottom of the work area, which is
 * the top of the taskbar.
 */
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

/** The Sources panel: 360×428 (DESIGN_SPEC 4.2), which the region overlays keep while they show. */
export const SOURCES_HEIGHT = 428

/** The processing panel: 360×200, which stays until it has something to show. */
const PROCESSING_HEIGHT = 200

export const POPUP_LAYOUTS: Readonly<Record<PopupState, PopupLayout>> = Object.freeze({
  // The window before the machine has reported: the idle size, kept on screen while it settles.
  boot: panel(IDLE_HEIGHT, { revealOnEnter: false }),
  // First-run permissions (DESIGN_SPEC 4.9, 2026-12-06): the window fits its tallest state, 360×368.
  permissions: panel(368),
  // First-run model, Windows and Linux (4.9, built 2026-12-11): the same 360×368 as its macOS sibling.
  firstModel: panel(368),
  idle: panel(IDLE_HEIGHT, { hideOnBlur: true, revealOnEnter: false }),
  // Sources (DESIGN_SPEC 4.2): 360×428, for the 148×84 thumbnails (2026-12-08) and 16 px above the
  // footer (2026-12-09).
  sourceSelect: panel(SOURCES_HEIGHT, { hideOnBlur: true }),
  // The overlays (CAP-08) take the screen. The pop-up hides, and keeps the size of the state it
  // returns to, which is `sourceSelect`.
  regionSelect: panel(SOURCES_HEIGHT, { visible: false, revealOnEnter: false }),
  // The streams are acquired before the countdown starts, so the window is already out of the
  // capture. It hides for the last 200 ms unless the person asked to see it (CAP-09 does that).
  countdown: panel(220, { hideOnBlur: true, capturing: true }),
  recording: pill(),
  paused: pill(),
  // The recorder is flushing: still capturing, and the person has pressed Stop. DESIGN_SPEC has no
  // panel for these two, and the processing panel is where the pill goes next.
  stopping: panel(PROCESSING_HEIGHT, { capturing: true }),
  finalizing: panel(PROCESSING_HEIGHT),
  // The import of a video (copy, audio) and its compact copy: the processing panel too (DESIGN_SPEC
  // 4.6), which does not hide when the person clicks elsewhere.
  importing: panel(PROCESSING_HEIGHT),
  transcribing: panel(PROCESSING_HEIGHT),
  compressing: panel(PROCESSING_HEIGHT),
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

/** `compact` (the ⋯ menu) or `expanded` (Keep controls open), as `pill.controls` of the settings. */
export type PillControlsMode = 'compact' | 'expanded'

/**
 * The layout of a state with the pill's controls as `controls` says (DESIGN_SPEC 4.4): a pill with
 * its controls kept open is 392 wide, at the same height. A panel, and a compact pill, are unchanged.
 */
export function withPillControls(layout: PopupLayout, controls: PillControlsMode): PopupLayout {
  if (layout.form !== 'pill' || controls !== 'expanded') return layout
  return Object.freeze({ ...layout, width: PILL_OPEN_WIDTH })
}

/**
 * What shows under the pill, as the page measures it, in CSS pixels: the height of the open ⋯ menu
 * and the height of the toasts. 0 for what is not there.
 */
export interface PillSpace {
  readonly menu: number
  readonly toasts: number
}

export const NO_PILL_SPACE: PillSpace = Object.freeze({ menu: 0, toasts: 0 })

/** A measured height, rounded up to a multiple of 4 and capped; 0 for nothing (or not a number). */
export function roundPillSpace(height: number): number {
  return height > 0 ? Math.ceil(Math.min(height, MAX_PILL_SPACE) / 4) * 4 : 0
}

/**
 * Which way the pill's window grows for its menu and its toasts. `down` is the design (Jornadas 10 and
 * 12): they show under the pill. A pill in the lower half of its work area, at the bottom edge or
 * dragged there, grows `up` instead, and they show above it, mirrored, so that they are not pushed
 * under the taskbar. Which one is decided by ./geometry.ts (`pillGrowth`), from where the pill is.
 */
export type PillGrowth = 'down' | 'up'

/**
 * The layout of a state with what shows under (or above) the pill: the ⋯ menu, 8px from it, and the
 * toasts, 12px from it, each as high as `space` says (rounded up to a multiple of 4, like every size
 * here). The window grows by the gap and that height, never wider: the toasts take the pill's
 * width (280, or 392 with the controls kept open). When both show the window holds the taller.
 * Which way it grows is not a question of size: the window manager keeps the pill where it is, and moves the window's top up by
 * `pillOffset` when it grows up. A panel draws its menus inside itself; its alerts show 12px under it
 * (DESIGN_SPEC 3.7), so its window grows down by that gap and their height, at the same width.
 */
export function withPillSpace(layout: PopupLayout, space: PillSpace): PopupLayout {
  if (layout.form === 'panel') {
    // A panel has no ⋯ menu under it: only its alerts, 12px under it (DESIGN_SPEC 3.7).
    const toasts = roundPillSpace(space.toasts)
    if (toasts === 0) return layout
    return Object.freeze({ ...layout, height: layout.height + PANEL_TOAST_GAP + toasts })
  }
  const menu = roundPillSpace(space.menu)
  const toasts = roundPillSpace(space.toasts)
  const below = Math.max(
    menu > 0 ? PILL_MENU_GAP + menu : 0,
    toasts > 0 ? PILL_TOAST_GAP + toasts : 0,
  )
  if (below === 0) return layout
  return Object.freeze({
    ...layout,
    // The toasts take the pill's width (DESIGN_SPEC 3.7): never wider than the pill they hang from.
    width: layout.width,
    height: layout.height + below,
  })
}

/**
 * How far below the top of the window the pill is: 0 when the window grows down (or does not grow),
 * and the whole room for the menu and the toasts when it grows up, which is how far the window's top
 * moves up so that the pill stays where it is on screen.
 */
export function pillOffset(layout: PopupLayout, space: PillSpace, growth: PillGrowth): number {
  // A panel always grows down: its alerts show under it.
  if (growth === 'down' || layout.form === 'panel') return 0
  return withPillSpace(layout, space).height - layout.height
}

/** A rectangle of a window shape, in the window's own coordinates. */
export interface ShapeRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * The shape of the pill's window while something shows under it: the pill, centred at the top, the
 * menu under the ⋯ and the toasts, the full width, under their gap. When the window grows `up` it is
 * the same shape upside down: the pill at the bottom, the menu above the ⋯ and the toasts above the
 * pill, each the same gap away. Nothing (`[]`, a plain rectangle) when the window is only the pill,
 * or a panel.
 */
export function pillShape(
  layout: PopupLayout,
  space: PillSpace,
  growth: PillGrowth = 'down',
): ShapeRect[] {
  const grown = withPillSpace(layout, space)
  if (grown === layout) return []
  if (layout.form === 'panel') {
    // The panel, and its alerts 12px under it, centred on the content edges.
    return [
      { x: 0, y: 0, width: layout.width, height: layout.height },
      {
        x: Math.round((layout.width - PANEL_TOAST_WIDTH) / 2),
        y: layout.height + PANEL_TOAST_GAP,
        width: PANEL_TOAST_WIDTH,
        height: grown.height - layout.height - PANEL_TOAST_GAP,
      },
    ]
  }
  const left = Math.round((grown.width - layout.width) / 2)
  const up = growth === 'up'
  // Where the pill is, and so where the room starts: under it, or ending above it.
  const pillTop = up ? grown.height - layout.height : 0
  const rects: ShapeRect[] = [{ x: left, y: pillTop, width: layout.width, height: layout.height }]
  const menu = roundPillSpace(space.menu)
  if (menu > 0) {
    rects.push({
      x: left + PILL_MENU_LEFT,
      y: up ? pillTop - PILL_MENU_GAP - menu : layout.height + PILL_MENU_GAP,
      width: PILL_MENU_WIDTH,
      height: menu,
    })
  }
  const toasts = roundPillSpace(space.toasts)
  if (toasts > 0) {
    rects.push({
      x: 0,
      y: up ? pillTop - PILL_TOAST_GAP - toasts : layout.height + PILL_TOAST_GAP,
      width: grown.width,
      height: toasts,
    })
  }
  return rects
}
