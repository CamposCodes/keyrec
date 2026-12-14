import { describe, expect, it, vi } from 'vitest'
import { TrayManager, type MachineView, type TrayDeps } from './manager'

vi.mock('electron', () => ({}))

function harness(platform: NodeJS.Platform = 'darwin') {
  let view: MachineView = { state: 'idle', startedAt: 0, pauses: [] }
  let visible = false
  const machineListeners = new Set<() => void>()
  const localeListeners = new Set<(...args: never[]) => void>()
  const visibility = new Set<() => void>()
  const timers: { cb: () => void; ms: number }[] = []
  const tray = {
    setImage: vi.fn(),
    setToolTip: vi.fn(),
    setTitle: vi.fn(),
    setContextMenu: vi.fn(),
    on: vi.fn(),
    destroy: vi.fn(),
  }
  let locale = 'en'
  const deps: TrayDeps = {
    platform,
    i18n: {
      t: (key: string) => `${locale}:${key}`,
      onLocaleChange: (l) => {
        localeListeners.add(l)
        return () => localeListeners.delete(l)
      },
    },
    createTray: vi.fn(() => tray),
    frameImage: (frame) => frame as never,
    buildMenu: (template) => template,
    machine: {
      get: () => view,
      subscribe: (l) => {
        machineListeners.add(l)
        return () => machineListeners.delete(l)
      },
    },
    popup: {
      isVisible: () => visible,
      toggle: vi.fn(),
      onVisibilityChange: (l) => {
        visibility.add(l)
        return () => visibility.delete(l)
      },
    },
    hotkeys: { get: () => ({ startStop: 'A', pause: 'B' }), onChange: () => () => undefined },
    library: { recent: () => [], hasLastTranscript: () => false },
    actions: {
      startStop: vi.fn(),
      pause: vi.fn(),
      openRecent: vi.fn(),
      openLast: vi.fn(),
      importVideo: vi.fn(),
      resetPosition: vi.fn(),
      settings: vi.fn(),
      quit: vi.fn(),
    },
    reducedMotion: () => false,
    now: () => 1_000_000,
    setInterval: (cb, ms) => {
      timers.push({ cb, ms })
      return timers.length
    },
    clearInterval: vi.fn(),
  }
  const manager = new TrayManager(deps)
  return {
    manager,
    tray,
    deps,
    timers,
    set(next: Partial<MachineView>) {
      view = { ...view, ...next }
      for (const l of machineListeners) l()
    },
    show(v: boolean) {
      visible = v
      for (const l of visibility) l()
    },
    switchLocale(next: string) {
      locale = next
      for (const l of localeListeners) l()
    },
  }
}

const lastImage = (tray: { setImage: { mock: { calls: unknown[][] } } }) =>
  tray.setImage.mock.calls.at(-1)?.[0]
const lastMenu = (tray: { setContextMenu: { mock: { calls: unknown[][] } } }) =>
  tray.setContextMenu.mock.calls.at(-1)?.[0] as { id?: string; label?: string }[]

describe('TrayManager', () => {
  it('sets image, tooltip and menu right after construction', () => {
    const h = harness()
    h.manager.start()
    expect(lastImage(h.tray)).toBe('tray-closed')
    expect(h.tray.setToolTip).toHaveBeenCalled()
    expect(lastMenu(h.tray)[0]?.label).toBe('en:tray.menu.start')
  })

  it('reflects open, recording (blink + elapsed title on macOS) and transcribing', () => {
    const h = harness('darwin')
    h.manager.start()
    h.show(true)
    expect(lastImage(h.tray)).toBe('tray-open')
    h.set({ state: 'recording', startedAt: 1_000_000 - 767_000 })
    expect(lastImage(h.tray)).toBe('tray-recording-0')
    expect(h.timers.some((timer) => timer.ms === 800)).toBe(true)
    expect(h.tray.setTitle).toHaveBeenLastCalledWith('00:12:47')
    expect(lastMenu(h.tray)[0]?.label).toBe('en:tray.menu.stop')
    h.set({ state: 'transcribing' })
    expect(lastImage(h.tray)).toBe('tray-transcribing-0')
    expect(h.tray.setTitle).toHaveBeenLastCalledWith('')
  })

  it('rebuilds the menu when the language changes, and the click toggles the pop-up', () => {
    const h = harness('win32')
    h.manager.start()
    h.switchLocale('pt-BR')
    expect(lastMenu(h.tray)[0]?.label).toBe('pt-BR:tray.menu.start')
    const click = h.tray.on.mock.calls[0]?.[1] as (e: unknown, b: unknown) => void
    click({}, { x: 1, y: 2, width: 16, height: 16 })
    expect(h.deps.popup.toggle).toHaveBeenCalledWith({ x: 1, y: 2, width: 16, height: 16 })
    expect(h.tray.setTitle).not.toHaveBeenCalled()
    h.manager.dispose()
    expect(h.tray.destroy).toHaveBeenCalled()
  })
})
