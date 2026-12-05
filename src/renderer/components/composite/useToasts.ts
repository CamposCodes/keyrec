import { shallowRef, type ShallowRef } from 'vue'
import type { IconName } from './icons.ts'
import { TOAST_DURATION_MS, type ToastTone } from './types.ts'

/**
 * The toasts that are on screen (UI-12): the shared list that ToastHost.vue draws and that any view
 * adds to.
 *
 *   const { show } = useToasts()
 *   show({ tone: 'success', title: 'Copied 1,842 words' })
 *   show({ title: 'Saved', message: 'meeting.srt', actionLabel: 'Show', onAction: reveal })
 *
 * The list lives in this module, like the theme state of useTheme: whoever calls `useToasts()` sees
 * the same toasts, so a view does not have to know where the host is. At most MAX_TOASTS show at
 * once (the prototype's rule): a new one pushes the oldest out. A toast leaves by `dismiss`, which
 * its own timer calls after `duration`, or by `clear`.
 */

/** The most toasts on screen at a time. */
export const MAX_TOASTS = 3

export interface ToastOptions {
  /** `info` unless said otherwise. */
  readonly tone?: ToastTone
  readonly title: string
  readonly message?: string
  /**
   * The icon, when the tone's own one (TOAST_ICONS) says less than a picture of the thing: the disk
   * of a low-disk warning, the struck microphone of one that went away (Jornada 12).
   */
  readonly icon?: IconName
  /** The text of the action at the right of the toast. Without it there is no action. */
  readonly actionLabel?: string
  /** Called when the action is pressed; the toast goes away after it. */
  readonly onAction?: () => void
  /**
   * A second action, for a choice of two (the recovery notice: Discard, Open). The toast then shows
   * both as keycaps, the first action (the primary one) last, in blue.
   */
  readonly secondaryLabel?: string
  /** Called when the second action is pressed; the toast goes away after it. */
  readonly onSecondary?: () => void
  /** How long it stays, in ms. Default 4000, and 0 keeps it until it is dismissed. */
  readonly duration?: number
}

export interface ToastItem {
  readonly id: number
  readonly tone: ToastTone
  readonly title: string
  readonly message: string | undefined
  readonly icon: IconName | undefined
  readonly actionLabel: string | undefined
  readonly onAction: (() => void) | undefined
  readonly secondaryLabel: string | undefined
  readonly onSecondary: (() => void) | undefined
  readonly duration: number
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

function show(options: ToastOptions): number {
  lastId += 1
  const item: ToastItem = {
    id: lastId,
    tone: options.tone ?? 'info',
    title: options.title,
    message: options.message,
    icon: options.icon,
    actionLabel: options.actionLabel,
    onAction: options.onAction,
    secondaryLabel: options.secondaryLabel,
    onSecondary: options.onSecondary,
    duration: options.duration ?? TOAST_DURATION_MS,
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
