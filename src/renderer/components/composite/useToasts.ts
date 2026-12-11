import { shallowRef, type ShallowRef } from 'vue'
import type { IconName } from './icons.ts'
import { toastClosesByDefault, toastDurationByDefault, type ToastTone } from './types.ts'

/**
 * The alerts that are on screen (UI-12, DESIGN_SPEC 3.7): the shared list that ToastHost.vue draws
 * and that any view adds to.
 *
 *   const { show } = useToasts()
 *   show({ tone: 'success', title: 'Copied 1,842 words' })
 *   show({ tone: 'success', title: 'Saved', message: 'meeting.srt', textLabel: 'Show', onText: reveal })
 *   show({ title: 'Recover?', actionLabel: 'Recover', onAction: open, textLabel: 'Discard', onText: drop })
 *
 * The buttons follow one rule: at most one key (the primary action, `actionLabel`), any other real
 * choice is quiet text (`textLabel`), and what would only close is the ✕ in the corner (`close`).
 * The ✕ and the time follow the spec unless the owner says otherwise (`toastClosesByDefault`,
 * `toastDurationByDefault` of types.ts): a warning or an error with no key gets the ✕; an alert with
 * a control stays until it is used, one with none goes after 4 s.
 *
 * The list lives in this module, like the theme state of useTheme: whoever calls `useToasts()` sees
 * the same alerts, so a view does not have to know where the host is. At most MAX_TOASTS show at
 * once: a new one pushes the oldest out. An alert leaves by `dismiss`, which its own timer, its
 * controls and Esc call, or by `clear`.
 */

/** The most toasts on screen at a time. */
export const MAX_TOASTS = 3

export interface ToastOptions {
  /** `info` unless said otherwise. */
  readonly tone?: ToastTone
  readonly title: string
  readonly message?: string
  /**
   * The icon of the subject, when the level's own one (TOAST_ICONS) says less than a picture of the
   * thing: the disk of a low-disk warning, the struck microphone of one that went away (Jornada 12).
   */
  readonly icon?: IconName
  /** The legend of the one key: the primary action, at the far right. Without it there is no key. */
  readonly actionLabel?: string
  /** Called when the key is pressed; the alert goes away after it. */
  readonly onAction?: () => void
  /** The key deletes something: it is red instead of blue. */
  readonly actionDeletes?: boolean
  /** A quiet text action (Show, Discard, Record without mic), at the left of the action row. */
  readonly textLabel?: string
  /** Called when the text action is pressed; the alert goes away after it. */
  readonly onText?: () => void
  /** The ✕ in the corner. By rule when left out: warnings and errors with no key have one. */
  readonly close?: boolean
  /** What the ✕ does, its accessible name: "Dismiss" unless said otherwise ("Not now"). */
  readonly closeLabel?: string
  /** Called when the ✕ (or Esc) closes the alert. */
  readonly onClose?: () => void
  /** How long it stays, in ms; 0 keeps it until it is used or dismissed. By rule when left out. */
  readonly duration?: number
  /** The key has to be held 600 ms (Hold to discard, Jornada 11). */
  readonly hold?: boolean
  /** The words after the mini [esc] cap at the left of the row ("keeps"). */
  readonly hint?: string
  /** A destructive confirmation: role="alertdialog", the focus on the ✕ when it opens. */
  readonly dialog?: boolean
  /** The welcome of the first run (DESIGN_SPEC 3.7, 4.1): the Wordmark over the title, no icon. */
  readonly welcome?: boolean
}

export interface ToastItem {
  readonly id: number
  readonly tone: ToastTone
  readonly title: string
  readonly message: string | undefined
  readonly icon: IconName | undefined
  readonly actionLabel: string | undefined
  readonly onAction: (() => void) | undefined
  readonly actionDeletes: boolean
  readonly textLabel: string | undefined
  readonly onText: (() => void) | undefined
  readonly close: boolean
  readonly closeLabel: string | undefined
  readonly onClose: (() => void) | undefined
  readonly duration: number
  readonly hold: boolean
  readonly hint: string | undefined
  readonly dialog: boolean
  readonly welcome: boolean
}

const toasts = shallowRef<readonly ToastItem[]>([])
let lastId = 0

export interface UseToasts {
  /** The toasts on screen, oldest first. */
  readonly toasts: Readonly<ShallowRef<readonly ToastItem[]>>
  /** Adds a toast and returns its id. */
  show: (options: ToastOptions) => number
  /** Removes the toast with this id, if it is still there. */
  dismiss: (id: number) => void
  /** Removes them all. */
  clear: () => void
}

const filled = (label: string | undefined): label is string => label !== undefined && label !== ''

function show(options: ToastOptions): number {
  lastId += 1
  const tone = options.tone ?? 'info'
  const controls = { tone, hasKey: filled(options.actionLabel), hasText: filled(options.textLabel) }
  const close = options.close ?? toastClosesByDefault(controls)
  const item: ToastItem = {
    id: lastId,
    tone,
    title: options.title,
    message: options.message,
    icon: options.icon,
    actionLabel: options.actionLabel,
    onAction: options.onAction,
    actionDeletes: options.actionDeletes ?? false,
    textLabel: options.textLabel,
    onText: options.onText,
    close,
    closeLabel: options.closeLabel,
    onClose: options.onClose,
    duration: options.duration ?? toastDurationByDefault({ ...controls, close }),
    hold: options.hold ?? false,
    hint: options.hint,
    dialog: options.dialog ?? false,
    welcome: options.welcome ?? false,
  }
  toasts.value = [...toasts.value, item].slice(-MAX_TOASTS)
  return item.id
}

function dismiss(id: number): void {
  if (toasts.value.some((item) => item.id === id)) {
    toasts.value = toasts.value.filter((item) => item.id !== id)
  }
}

function clear(): void {
  if (toasts.value.length > 0) toasts.value = []
}

export function useToasts(): UseToasts {
  return { toasts, show, dismiss, clear }
}
