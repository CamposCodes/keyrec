import type { MenuItemConstructorOptions } from 'electron'
import type { TranslateFunction } from '../../shared/i18n/translator'
import type { TranslationKey } from '../../shared/i18n/schema'
import type { RecordingState } from './state'
import './messages'

// The tray's context menu (DESIGN_SPEC section 5, journey screen 02): the five items of the spec,
// plus the five latest recordings of the library (BACKLOG UI-08), plus "Reset window position", which
// puts the pop-up and the pill back where they open by default (DESIGN_SPEC 5, "Position"). The
// native menu draws it; this
// file only decides the items, their labels, accelerators and which are enabled in each state:
//
//   Start recording / Stop recording     ⌘⇧R or Ctrl+Shift+R (the startStop hotkey)
//   Pause / Resume                        disabled without a recording
//   ─────
//   Recent ▸ (5 latest)                   disabled when the library is empty
//   Open last transcript                  disabled before the first transcript
//   Import video…                         a video to transcribe (spec v1.6.14): from Idle, Done,
//                                         Settings and Error only, so never while something records,
//                                         is transcribed or is compacted
//   Settings…                             disabled while recording: a change must not lose it
//   Reset window position                 always: a pill lost at the edge of a display needs it most
//   ─────
//   Quit KEYREC
//
// The ids are what the `tray` test seam clicks (`__keyrecTest.tray.click('start-stop')`).

export const TRAY_ITEM_IDS = {
  startStop: 'start-stop',
  pause: 'pause',
  recent: 'recent',
  openLast: 'open-last',
  importVideo: 'import-video',
  settings: 'settings',
  resetPosition: 'reset-position',
  quit: 'quit',
} as const

export interface RecentItem {
  readonly id: string
  readonly title: string
}

export interface TrayMenuModel {
  readonly state: RecordingState
  /** The startStop and pause hotkeys, as accelerators, shown as hints (never registered here). */
  readonly hotkeys: { readonly startStop: string; readonly pause: string }
  readonly recent: readonly RecentItem[]
  readonly hasLastTranscript: boolean
}

export interface TrayMenuActions {
  startStop(): void
  pause(): void
  openRecent(id: string): void
  openLast(): void
  /** Shows the file dialog of the video import. */
  importVideo(): void
  settings(): void
  /** Forgets every place the pill was dragged to and puts a visible pop-up at its default. */
  resetPosition(): void
  quit(): void
}

/** States in which a recording is running: Stop, Pause and no Settings. */
const IN_SESSION: ReadonlySet<RecordingState> = new Set(['recording', 'paused'])
/**
 * States in which nothing can be started or stopped until the machine settles, or until the import of
 * a video and its compact copy end (no recording while a copy is compacted, DESIGN_SPEC 5).
 */
const BUSY: ReadonlySet<RecordingState> = new Set([
  'boot',
  'stopping',
  'finalizing',
  'importing',
  'compressing',
])
/** States from which a video import can start (src/main/import/controller.ts, IMPORT_FROM). */
const IMPORT_FROM: ReadonlySet<RecordingState> = new Set(['idle', 'done', 'settings', 'error'])
/** States from which the machine can open Settings. */
const SETTINGS_FROM: ReadonlySet<RecordingState> = new Set([
  'idle',
  'sourceSelect',
  'done',
  'settings',
  'error',
])

export function buildTrayMenu(
  model: TrayMenuModel,
  t: TranslateFunction<TranslationKey>,
  actions: TrayMenuActions,
): MenuItemConstructorOptions[] {
  const { state } = model
  const session = IN_SESSION.has(state)
  const stopping = session || state === 'countdown'
  const recent: MenuItemConstructorOptions[] =
    model.recent.length === 0
      ? [{ label: t('tray.menu.noRecent'), enabled: false }]
      : model.recent.map((item) => ({
          id: `recent-${item.id}`,
          label: item.title,
          click: () => {
            actions.openRecent(item.id)
          },
        }))
  return [
    {
      id: TRAY_ITEM_IDS.startStop,
      label: t(stopping ? 'tray.menu.stop' : 'tray.menu.start'),
      accelerator: model.hotkeys.startStop,
      registerAccelerator: false,
      enabled: !BUSY.has(state),
      click: () => {
        actions.startStop()
      },
    },
    {
      id: TRAY_ITEM_IDS.pause,
      label: t(state === 'paused' ? 'tray.menu.resume' : 'tray.menu.pause'),
      accelerator: model.hotkeys.pause,
      registerAccelerator: false,
      enabled: session,
      click: () => {
        actions.pause()
      },
    },
    { type: 'separator' },
    {
      id: TRAY_ITEM_IDS.recent,
      label: t('tray.menu.recent'),
      enabled: model.recent.length > 0,
      submenu: recent,
    },
    {
      id: TRAY_ITEM_IDS.openLast,
      label: t('tray.menu.openLast'),
      enabled: model.hasLastTranscript && !session,
      click: () => {
        actions.openLast()
      },
    },
    {
      id: TRAY_ITEM_IDS.importVideo,
      label: t('tray.menu.importVideo'),
      enabled: IMPORT_FROM.has(state),
      click: () => {
        actions.importVideo()
      },
    },
    {
      id: TRAY_ITEM_IDS.settings,
      label: t('tray.menu.settings'),
      enabled: SETTINGS_FROM.has(state),
      click: () => {
        actions.settings()
      },
    },
    {
      id: TRAY_ITEM_IDS.resetPosition,
      label: t('tray.menu.resetPosition'),
      click: () => {
        actions.resetPosition()
      },
    },
    { type: 'separator' },
    {
      id: TRAY_ITEM_IDS.quit,
      label: t('tray.menu.quit'),
      click: () => {
        actions.quit()
      },
    },
  ]
}

export function trayTooltip(state: RecordingState, t: TranslateFunction<TranslationKey>): string {
  if (state === 'recording') return t('tray.tooltip.recording')
  if (state === 'paused') return t('tray.tooltip.paused')
  if (state === 'transcribing') return t('tray.tooltip.transcribing')
  if (state === 'importing') return t('tray.tooltip.importing')
  if (state === 'compressing') return t('tray.tooltip.compressing')
  return t('tray.tooltip.idle')
}
