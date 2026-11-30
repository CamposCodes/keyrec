import {
  createHotkeyManager,
  setHotkeyManager,
  type HotkeyClock,
  type ShortcutRegistry,
} from '../../../../src/main/hotkeys'
import { createMemoryLogger } from '../../../../src/main/log'
import { createMemorySettingsService } from '../../../../src/main/services/settings.testkit'
import { DEFAULT_HOTKEYS } from '../../../../src/shared/settingsSchema'
import { defineDomainFake, type Scenario } from '../domain-fake'

// The `hotkeys` domain (UI-09). The handlers ask `getHotkeyManager()`, which exists only after the
// hotkeys module's `ready` phase in the app, so a scenario registers the real manager with
// `setHotkeyManager`, started over the memory settings of settings.testkit.ts and a fake
// `globalShortcut`: it registers a combination unless a program of the scenario already holds it, the
// way the OS answers. The snapshot is therefore built by the manager's own code. The clock never runs
// a timer, so `hotkeys.suspend` leaves nothing behind that has to be cleared.

const clock: HotkeyClock = {
  now: () => 0,
  setTimeout: () => 0,
  clearTimeout: () => undefined,
}

function scenario(
  name: string,
  options: {
    readonly platform: 'darwin' | 'win32' | 'linux'
    readonly wayland?: boolean
    /** Combinations that another program holds: `register` says no to them. */
    readonly heldElsewhere?: readonly string[]
  },
): Scenario {
  return {
    name,
    setup() {
      const taken = new Set(options.heldElsewhere ?? [])
      const mine = new Set<string>()
      const shortcuts: ShortcutRegistry = {
        register: (accelerator) => {
          if (taken.has(accelerator) || mine.has(accelerator)) return false
          mine.add(accelerator)
          return true
        },
        unregister: (accelerator) => {
          mine.delete(accelerator)
        },
        isRegistered: (accelerator) => mine.has(accelerator),
        setSuspended: () => undefined,
      }
      const { service: settings } = createMemorySettingsService()
      const manager = createHotkeyManager({
        shortcuts: () => shortcuts,
        settings: () => settings,
        emit: () => 0,
        toggleWindow: () => undefined,
        log: createMemoryLogger('hotkeys').logger,
        clock,
        platform: options.platform,
        wayland: options.wayland ?? false,
      })
      manager.start()
      setHotkeyManager(manager)
      return () => {
        manager.dispose()
        setHotkeyManager(undefined)
      }
    },
  }
}

export default defineDomainFake({
  scenarios: [
    scenario('Windows, every hotkey registered', { platform: 'win32' }),
    scenario('Linux on Wayland, one hotkey held by another program', {
      platform: 'linux',
      wayland: true,
      heldElsewhere: [DEFAULT_HOTKEYS.marker],
    }),
  ],
})
