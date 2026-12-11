import { z } from 'zod'
import {
  DEFAULT_SETTINGS,
  rendererSettingsPatchSchema,
  settingsSchema,
  type Settings,
} from '../settingsSchema'
import { defineContract, defineSamples } from './core'

// The `settings` IPC domain (STO-01): how a page reads and changes the settings, and hears that they
// changed. The settings themselves, their defaults and their limits are in src/shared/settingsSchema.ts;
// the service that keeps them is src/main/services/settings.ts, and the handlers that answer these
// channels are src/main/ipc/handlers/settings.ts.
//
//   settings.get      answers the settings: every group, every field, defaults filled in
//   settings.set      applies a patch (the groups to change and, in each, the fields) and answers the
//                     settings as they are after it. A field is replaced as a whole, a field that is not
//                     in the patch stays. The patch takes no folder and no window position: only main
//                     writes those (`MAIN_ONLY_SETTINGS`), because a page never sends file paths
//   settings.changed  event: the settings after every change, from this page or any other writer
//
// A patch that fails its schema is refused by the router with IPC_E_PAYLOAD, before the handler runs.
// One that passes it but would leave the settings invalid as a whole (two actions on the same hotkey)
// is refused by the service with STO_E_SETTINGS_INVALID, a registered code that the router lets
// through, so that the page can tell the person which hotkey clashes.
//
// The page is to apply the theme (`useTheme().setPreference`) and the language (the vue-i18n locale)
// from what it reads here; that wiring is for the renderer's boot plugins (UI-01, UI-02). Main applies
// both to its own side (the native theme, the tray's language) from the same changes:
// src/main/modules/settings.ts.

export const contract = defineContract({
  invoke: {
    'settings.get': { request: z.void(), response: settingsSchema },
    'settings.set': { request: rendererSettingsPatchSchema, response: settingsSchema },
  },
  events: {
    'settings.changed': { payload: settingsSchema },
  },
})

// A complete settings object with values that are not the defaults, for the valid samples of the
// event.
const customized: Settings = {
  ...DEFAULT_SETTINGS,
  general: { language: 'pt-BR', theme: 'dark', launchAtLogin: true, countdownSec: 5 },
  hotkeys: { ...DEFAULT_SETTINGS.hotkeys, pause: 'CommandOrControl+Alt+P' },
  storage: { outputDir: '/home/ana/Videos/KEYREC', retentionDays: 30, maxLibraryGB: 50 },
  window: { positions: { '2528732444': { x: 120, y: 40 } }, pillEdge: 'bottom' },
}

export const samples = defineSamples(contract, {
  'settings.get': {
    valid: [undefined],
    invalid: [null, 1, 'general', {}, []],
  },
  'settings.set': {
    valid: [
      {},
      { general: { theme: 'dark' } },
      {
        general: { language: 'pt-BR', countdownSec: 5 },
        hotkeys: { pause: 'CommandOrControl+Alt+P' },
      },
      { transcription: { model: 'large-v3-turbo-q5_0', language: 'pt', preferCpu: true } },
      { capture: { showPopupInRecording: true, micDeviceId: null } },
    ],
    invalid: [
      undefined,
      null,
      'dark',
      [],
      { general: { theme: 'neon' } },
      { general: { countdownSec: 7 } },
      { general: { language: 'fr' } },
      { general: { nope: 1 } },
      { nope: {} },
      { hotkeys: { startStop: 'R' } },
      { transcription: { language: 'pt-BR' } },
      { storage: { retentionDays: 0 } },
      // What only main may write.
      { storage: { outputDir: '/home/ana/Videos' } },
      { transcription: { modelsDir: '/home/ana/models' } },
      { window: { positions: {} } },
    ],
  },
  'settings.changed': {
    valid: [DEFAULT_SETTINGS, customized],
    invalid: [null, 'settings', [], { general: { theme: 'neon' } }, { nope: {} }],
  },
})

declare module './core' {
  interface IpcContracts {
    settings: typeof contract
  }
}
