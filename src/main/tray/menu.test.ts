import { describe, expect, it, vi } from 'vitest'
import { createTranslator } from '../../shared/i18n/translator'
import { groupCatalogs } from '../../shared/i18n/bundled'
import en from '../../../locales/en/tray.json'
import pt from '../../../locales/pt-BR/tray.json'
import { buildTrayMenu, trayTooltip, type TrayMenuActions } from './menu'
import { formatElapsed, iconAnimation, trayIconState } from './state'
import { RECORDING_STATES } from '../../shared/machine/states'
import { IMPORT_FROM } from '../import/controller'

vi.mock('electron', () => ({}))

function translator(locale: 'en' | 'pt-BR') {
  return createTranslator({
    catalogs: groupCatalogs({ '/locales/en/tray.json': en, '/locales/pt-BR/tray.json': pt }),
    locale,
    onMissing: () => undefined,
  })
}

const actions = (): TrayMenuActions => ({
  startStop: vi.fn(),
  pause: vi.fn(),
  openRecent: vi.fn(),
  openLast: vi.fn(),
  importVideo: vi.fn(),
  settings: vi.fn(),
  resetPosition: vi.fn(),
  quit: vi.fn(),
})
const hotkeys = { startStop: 'CommandOrControl+Shift+R', pause: 'CommandOrControl+Shift+P' }

describe('tray menu', () => {
  it.each(['idle', 'recording', 'paused', 'stopping', 'settings'] as const)(
    'offers "Reset window position" in %s, and it resets the place of the pop-up',
    (state) => {
      const a = actions()
      const items = buildTrayMenu(
        { state, hotkeys, recent: [], hasLastTranscript: false },
        translator('en').t,
        a,
      )
      const reset = items.find((item) => item.id === 'reset-position')
      expect(reset?.label).toBe('Reset window position')
      expect(reset?.enabled).not.toBe(false)
      ;(reset?.click as () => void)()
      expect(a.resetPosition).toHaveBeenCalledOnce()
      // Just before the separator and Quit.
      expect(items.indexOf(reset ?? {})).toBe(items.length - 3)
    },
  )

  it('idle: the items of the spec, Pause off, recent 5', () => {
    const items = buildTrayMenu(
      { state: 'idle', hotkeys, recent: [{ id: 'r1', title: 'meeting' }], hasLastTranscript: true },
      translator('en').t,
      actions(),
    )
    expect(items.map((item) => item.label ?? '-')).toEqual([
      'Start recording',
      'Pause',
      '-',
      'Recent',
      'Open last transcript',
      'Import video…',
      'Settings…',
      'Reset window position',
      '-',
      'Quit KEYREC',
    ])
    expect(items[0]?.accelerator).toBe(hotkeys.startStop)
    expect(items[1]?.enabled).toBe(false)
    expect(items[5]?.enabled).toBe(true)
    expect(items[6]?.enabled).toBe(true)
    expect((items[3]?.submenu as { label: string }[])[0]?.label).toBe('meeting')
  })

  it('recording: Stop, Pause on, Settings off; first run: no last transcript', () => {
    const a = actions()
    const items = buildTrayMenu(
      { state: 'recording', hotkeys, recent: [], hasLastTranscript: false },
      translator('en').t,
      a,
    )
    expect(items[0]?.label).toBe('Stop recording')
    expect(items[1]?.enabled).toBe(true)
    expect(items[5]?.enabled).toBe(false)
    expect(items[6]?.enabled).toBe(false)
    expect(items[4]?.enabled).toBe(false)
    expect(items[3]?.enabled).toBe(false)
    ;(items[0]?.click as () => void)()
    expect(a.startStop).toHaveBeenCalled()
  })

  it.each(RECORDING_STATES)('Import video… is on in %s only where an import can start', (state) => {
    const a = actions()
    const items = buildTrayMenu(
      { state, hotkeys, recent: [], hasLastTranscript: false },
      translator('en').t,
      a,
    )
    const item = items.find((entry) => entry.id === 'import-video')
    expect(item?.label).toBe('Import video…')
    expect(item?.enabled).toBe(IMPORT_FROM.has(state))
    // Right after "Open last transcript" (DESIGN_SPEC 5, spec v1.6.14).
    expect(items[items.indexOf(item ?? {}) - 1]?.id).toBe('open-last')
    ;(item?.click as () => void)()
    expect(a.importVideo).toHaveBeenCalledOnce()
  })

  it('importing and compressing: Start off, nothing records while a copy is compacted', () => {
    for (const state of ['importing', 'compressing'] as const) {
      const items = buildTrayMenu(
        { state, hotkeys, recent: [], hasLastTranscript: true },
        translator('en').t,
        actions(),
      )
      expect(items[0]?.label, state).toBe('Start recording')
      expect(items[0]?.enabled, state).toBe(false)
      expect(items.find((item) => item.label === 'Settings…')?.enabled, state).toBe(false)
    }
  })

  it('speaks Portuguese', () => {
    const t = translator('pt-BR').t
    const items = buildTrayMenu(
      { state: 'paused', hotkeys, recent: [], hasLastTranscript: false },
      t,
      actions(),
    )
    expect(items[0]?.label).toBe('Parar gravação')
    expect(items[1]?.label).toBe('Retomar')
    expect(items.find((item) => item.id === 'reset-position')?.label).toBe(
      'Restaurar posição padrão',
    )
    expect(items.at(-1)?.label).toBe('Sair do KEYREC')
    expect(trayTooltip('transcribing', t)).toBe('KEYREC: transcrevendo')
    expect(trayTooltip('importing', t)).toBe('KEYREC: importando')
    expect(trayTooltip('compressing', t)).toBe('KEYREC: compactando')
    expect(items.find((item) => item.id === 'import-video')?.label).toBe('Importar vídeo…')
  })
})

describe('tray icon state', () => {
  it('follows the machine and the pop-up', () => {
    expect(trayIconState('idle', false)).toBe('closed')
    expect(trayIconState('idle', true)).toBe('open')
    expect(trayIconState('recording', false)).toBe('recording')
    expect(trayIconState('paused', true)).toBe('recording')
    expect(trayIconState('transcribing', false)).toBe('transcribing')
    // The import of a video and its compact copy show the arc of work too (DESIGN_SPEC 5).
    expect(trayIconState('importing', true)).toBe('transcribing')
    expect(trayIconState('compressing', false)).toBe('transcribing')
  })
  it('blinks at 1.6 s, spins at 4 fps, stays still with reduced motion or paused', () => {
    expect(iconAnimation('recording', { paused: false, reducedMotion: false })).toEqual({
      frames: ['tray-recording-0', 'tray-recording-1'],
      frameMs: 800,
    })
    expect(iconAnimation('recording', { paused: true, reducedMotion: false }).frameMs).toBe(0)
    expect(iconAnimation('transcribing', { paused: false, reducedMotion: false }).frameMs).toBe(250)
    expect(iconAnimation('transcribing', { paused: false, reducedMotion: true }).frames).toEqual([
      'tray-transcribing-0',
    ])
    expect(formatElapsed(767_000)).toBe('00:12:47')
  })
})
