// Vocabulary of the composite components (UI-12). It lives in a .ts file, not in the single-file
// components, so that tests, the gallery and the views can import the types and the lists without
// going through the `*.vue` stand-in of env.d.ts.

import type { IconName } from './icons.ts'

// ---------------------------------------------------------------------------------------------
// Menu (DESIGN_SPEC 3.6)
// ---------------------------------------------------------------------------------------------

interface MenuEntryBase {
  /** What `select` says when the entry is chosen. Unique in its menu. */
  readonly id: string
  readonly label: string
  /** The hint on the right, as the person reads it: `⌘⇧M`. Decoration: it is not read out. */
  readonly shortcut?: string
  /** The same shortcut for assistive technology, in the syntax of aria-keyshortcuts: `Meta+Shift+M`. */
  readonly keyshortcuts?: string
  readonly disabled?: boolean
}

/** A command: choosing it does something. */
export interface MenuItemEntry extends MenuEntryBase {
  readonly type?: 'item'
  readonly icon?: IconName
}

/**
 * An entry that is on or off (`checkbox`), or the one chosen of its group (`radio`): a mute switch,
 * the device of a channel. The menu draws the check mark; whoever owns the menu flips `checked`.
 */
export interface MenuCheckEntry extends MenuEntryBase {
  readonly type: 'checkbox' | 'radio'
  readonly checked: boolean
  /**
   * Where the ✓ goes: `start`, a column at the left that every entry gets (the default), or `end`,
   * at the right where a shortcut hint would sit (DESIGN_SPEC 3.6, the pill's "Keep controls open").
   */
  readonly checkAt?: 'start' | 'end'
}

/** A hairline between two groups of entries. */
export interface MenuSeparatorEntry {
  readonly type: 'separator'
}

export type MenuEntry = MenuItemEntry | MenuCheckEntry | MenuSeparatorEntry

// ---------------------------------------------------------------------------------------------
// Select (DESIGN_SPEC 3.9)
// ---------------------------------------------------------------------------------------------

/** One choice of a `Select`: what the model holds, and what the person reads. */
export interface SelectOption<T extends string | number = string | number> {
  readonly value: T
  readonly label: string
  readonly disabled?: boolean
}

// ---------------------------------------------------------------------------------------------
// Toast (DESIGN_SPEC 3.7)
// ---------------------------------------------------------------------------------------------

/**
 * The four levels of an alert, which its state light shows (DESIGN_SPEC 3.7, "lâmpada de painel"):
 * info is the light off, success `meter-low`, warning `meter-mid`, danger `meter-high` (it blinks 3
 * times as it lights). The words carry the level too: the light is decoration.
 */
export const TOAST_TONES = ['info', 'success', 'warning', 'danger'] as const
export type ToastTone = (typeof TOAST_TONES)[number]

/**
 * The icon of each level, when the alert names no subject of its own (`hard-drive`, `mic-off`). It is
 * drawn in `text.secondary`: the level is the light's business. A warning has none (`null`): its
 * amber light already says it, so the triangle is gone from the warnings (point 20, 2026-12-14).
 */
export const TOAST_ICONS = {
  info: 'info',
  success: 'circle-check',
  warning: null,
  danger: 'circle-x',
} as const satisfies Record<ToastTone, IconName | null>

/**
 * The icon an alert draws (DESIGN_SPEC 3.7): the icon of its subject when it names one, otherwise the
 * one of its level. Never the triangle (`alert`) on a warning, even when it is asked for: the light
 * is amber, the role is `alert` and the words say what is wrong (point 20). `null` is no icon, and the
 * text then starts right after the light.
 */
export function toastIcon(tone: ToastTone, subject?: IconName): IconName | null {
  const icon = subject ?? TOAST_ICONS[tone]
  return tone === 'warning' && icon === 'alert' ? null : icon
}

/** An alert with no control goes after 4 s (DESIGN_SPEC 3.7, "Behaviour"). */
export const TOAST_DURATION_MS = 4000

/** How long the key of a destructive confirmation is held before it fires (Jornada 11, 3.7). */
export const TOAST_HOLD_MS = 600

/** An "all set" alert that carries a text action (Saved transcript.srt · Show) stays 6 s. */
export const TOAST_TEXT_DURATION_MS = 6000

/** What an alert carries, which decides whether it gets the ✕ and how long it stays. */
export interface ToastControls {
  readonly tone: ToastTone
  /** It has the one key (the primary action). */
  readonly hasKey: boolean
  /** It has a quiet text action. */
  readonly hasText: boolean
}

/**
 * The ✕ by rule (DESIGN_SPEC 3.7): a warning or an error with no decision gets one; a decision
 * (it has the key) gets one only where not choosing is valid, which its owner says.
 */
export function toastClosesByDefault({ tone, hasKey }: ToastControls): boolean {
  return (tone === 'warning' || tone === 'danger') && !hasKey
}

/**
 * How long an alert stays by rule (DESIGN_SPEC 3.7): with a control (✕, key or text) it stays until
 * used (0), except an "all set" whose only control is a text action, which goes after 6 s; with no
 * control it goes after 4 s.
 */
export function toastDurationByDefault(
  controls: ToastControls & { readonly close: boolean },
): number {
  const { tone, hasKey, hasText, close } = controls
  if (!hasKey && !hasText && !close) return TOAST_DURATION_MS
  if (tone === 'success' && hasText && !hasKey && !close) return TOAST_TEXT_DURATION_MS
  return 0
}

// ---------------------------------------------------------------------------------------------
// SourcePicker (DESIGN_SPEC 3.4)
// ---------------------------------------------------------------------------------------------

/**
 * One screen or window of the picker's grid: the part of a `CaptureSource` (src/shared/ipc/
 * capture-sources.ts) that the picker draws. A source with no `thumbnail` yet (the listing without
 * thumbnails comes first) is drawn as a plain tile with its name.
 */
export interface SourceTile {
  readonly id: string
  readonly kind: 'screen' | 'window'
  readonly name: string
  /** A URL the page may load as an image: the data URL of the contract, at most 148x84. */
  readonly thumbnail: string | null
}

/**
 * The area kept from the region overlay, as the Sources grid draws it on its display's tile
 * (DESIGN_SPEC 4.2, preview P1): the tile, the area as fractions (0 to 1) of that display, and the
 * size that the chip reads, in physical pixels.
 */
export interface SourceRegionPreview {
  readonly tileId: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /** The width and height of the display, so the picture keeps its shape when it has none yet. */
  readonly aspect?: number
  readonly size: string
}

/** A device that a channel can record from. */
export interface AudioDevice {
  readonly id: string
  readonly label: string
}

/** What the capture meter says about a channel: RMS and peak in dBFS (0 is full scale). */
export interface AudioReading {
  readonly rms: number
  readonly peak: number
}

/**
 * One audio channel of the source picker, as SourceRow draws it. The picker keeps two of them, `mic`
 * and `system`, and answers every change with a whole new object.
 */
export interface AudioChannel {
  /** The pin: on or off. */
  readonly enabled: boolean
  /** The device that the channel records: the id of one of `devices`. */
  readonly deviceId: string | null
  readonly devices: readonly AudioDevice[]
  /** What to show when `deviceId` is none of `devices`: the system audio has one device. */
  readonly deviceName?: string
  /** What the capture meter says, or null for nothing. */
  readonly reading?: AudioReading | null
  /** The pin cannot be switched. */
  readonly disabled?: boolean
  /** Why the channel cannot be used on this machine, already translated. It also switches the pin off. */
  readonly unavailable?: string
}
