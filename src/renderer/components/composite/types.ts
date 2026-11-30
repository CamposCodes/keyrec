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

/** The four tones of a toast: the color of its stripe and its icon. */
export const TOAST_TONES = ['info', 'success', 'warning', 'danger'] as const
export type ToastTone = (typeof TOAST_TONES)[number]

/** The icon that stands for each tone (the design system's Toast). */
export const TOAST_ICONS = {
  info: 'info',
  success: 'circle-check',
  warning: 'alert',
  danger: 'circle-x',
} as const satisfies Record<ToastTone, IconName>

/** How long a toast stays: DESIGN_SPEC 3.7, "auto-dismisses after 4s". */
export const TOAST_DURATION_MS = 4000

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
