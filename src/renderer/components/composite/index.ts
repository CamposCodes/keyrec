// The composite components of UI-12: the icon set, the menu, the select, the toast, the transcript
// and the source picker. A view can import from here or from the single files.

export { default as Icon } from './Icon.vue'
export { default as Menu } from './Menu.vue'
export { default as Select } from './Select.vue'
export { default as SourcePicker } from './SourcePicker.vue'
export { default as SourceRow } from './SourceRow.vue'
export { default as Toast } from './Toast.vue'
export { default as ToastHost } from './ToastHost.vue'
export { default as TranscriptView } from './TranscriptView.vue'
export { ICON_NAMES, ICONS, isIconName, type IconName } from './icons.ts'
export { MAX_TOASTS, useToasts, type ToastItem, type ToastOptions } from './useToasts.ts'
export {
  CLIP_HOLD_MS,
  CLIP_THRESHOLD_DBFS,
  NO_SIGNAL_AFTER_MS,
  NO_SIGNAL_DBFS,
} from './useChannelSignal.ts'
export {
  TOAST_DURATION_MS,
  TOAST_ICONS,
  TOAST_TONES,
  toastIcon,
  type AudioChannel,
  type AudioDevice,
  type AudioReading,
  type MenuCheckEntry,
  type MenuEntry,
  type MenuItemEntry,
  type MenuSeparatorEntry,
  type SelectOption,
  type SourceTile,
  type ToastTone,
} from './types.ts'
