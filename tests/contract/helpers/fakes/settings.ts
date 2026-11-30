import { setSettingsService } from '../../../../src/main/services/settings'
import { createMemorySettingsService } from '../../../../src/main/services/settings.testkit'
import { defineDomainFake, type Scenario } from '../domain-fake'

// The `settings` domain (STO-01). The handlers read `getSettingsService()`, which exists only after
// the settings module started in the app, so the scenario registers the real service over the memory
// store of settings.testkit.ts: validation, merging and frozen snapshots behave as in the app, and no
// file and no Electron is involved. (Loading src/main/modules/settings.ts instead would need
// ../services/settings-store mocked, because electron-store imports the real `electron`.)

function scenario(
  name: string,
  options: Parameters<typeof createMemorySettingsService>[0] = {},
): Scenario {
  return {
    name,
    setup() {
      setSettingsService(createMemorySettingsService(options).service)
      return () => {
        setSettingsService(undefined)
      }
    },
  }
}

export default defineDomainFake({
  scenarios: [
    scenario('the default settings'),
    scenario('settings a person changed', {
      settings: {
        general: { language: 'pt-BR', theme: 'dark', countdownSec: 5 },
        hotkeys: { pause: 'CommandOrControl+Alt+P' },
        transcription: { model: 'small', language: 'pt', preferCpu: true },
      },
    }),
  ],
})
