import type { Component } from 'vue'
import type { RecordingSnapshot } from '../../shared/ipc/recording'
import './messages'
import './views.css'

// The registry of the pop-up's views (UI-02): every `*View.vue` of this folder and its subfolders,
// found by glob at build time, so a view is a file and not an edit here. Each state of the recording
// machine names the view that draws it. Settings and the library are the SETTINGS scope's
// (./settings, ./library); a state whose file is missing draws nothing.

type State = RecordingSnapshot['state']

const files = import.meta.glob<{ default: Component }>(
  ['./*View.vue', './settings/SettingsView.vue'],
  { eager: true },
)

/** The file that draws each state. */
export const VIEW_FILES: Readonly<Record<State, string>> = Object.freeze({
  boot: './BootView.vue',
  permissions: './PermissionsView.vue',
  firstModel: './FirstModelView.vue',
  idle: './IdleView.vue',
  sourceSelect: './SourceSelectView.vue',
  // The overlays take the screen and the pop-up is hidden: it keeps the Sources view underneath.
  regionSelect: './SourceSelectView.vue',
  countdown: './CountdownView.vue',
  recording: './RecordingView.vue',
  paused: './PausedView.vue',
  stopping: './TranscribingView.vue',
  finalizing: './TranscribingView.vue',
  importing: './TranscribingView.vue',
  transcribing: './TranscribingView.vue',
  compressing: './TranscribingView.vue',
  done: './DoneView.vue',
  error: './ErrorView.vue',
  settings: './settings/SettingsView.vue',
})

/** The pill states draw the compact form of the surface (DESIGN_SPEC 4.4, 4.5). */
export function formOf(state: State): 'panel' | 'pill' {
  return state === 'recording' || state === 'paused' ? 'pill' : 'panel'
}

export function viewFor(state: State): Component | undefined {
  return files[VIEW_FILES[state]]?.default
}
