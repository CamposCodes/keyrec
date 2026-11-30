import type { Menu, MenuItemConstructorOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import {
  ACRYLIC_MIN_WINDOWS_BUILD,
  applicationMenuTemplate,
  devToolsAllowed,
  HIDDEN_START_FLAG,
  installApplicationMenu,
  isDevToolsShortcut,
  platformTraits,
  popupWindowOptions,
  startsHidden,
  TRANSPARENT_BACKGROUND,
  vibrancyFor,
  windowMaterialFor,
  windowsBuildOf,
  type MenuLike,
  type PlatformHost,
} from './platform'
import { LINUX_WAYLAND, LINUX_X11, MACOS, WINDOWS_10, WINDOWS_11 } from './windows.testkit'

// The rows of the platform matrix of UI-05: which material each platform and Windows build gets, the
// window options that go with it, what each platform's window calls can do, the application menu and
// DevTools. All of it is a function of plain facts, so nothing here needs Electron.

describe('windowsBuildOf', () => {
  it.each([
    ['10.0.26200', 26200],
    ['10.0.22621', 22621],
    ['10.0.19045', 19045],
    ['10.0.22000.1234', 22000],
  ])('reads the build of %s', (version, build) => {
    expect(windowsBuildOf(version)).toBe(build)
  })

  it.each([[undefined], [''], ['10.0'], ['Windows 11'], ['10.x.1']])(
    'cannot read a build from %j',
    (version) => {
      expect(windowsBuildOf(version)).toBeUndefined()
    },
  )
})

describe('the material of each platform', () => {
  it('is native for macOS vibrancy', () => {
    expect(windowMaterialFor(MACOS)).toBe('native')
  })

  it.each([
    [26200, 'native'],
    [26100, 'native'],
    [22631, 'native'],
    [ACRYLIC_MIN_WINDOWS_BUILD, 'native'],
    [ACRYLIC_MIN_WINDOWS_BUILD - 1, 'solid'],
    [22000, 'solid'],
    [19045, 'solid'],
    [10240, 'solid'],
  ] as const)('is %s -> %s on Windows', (build, material) => {
    expect(windowMaterialFor({ ...WINDOWS_11, systemVersion: `10.0.${build}` })).toBe(material)
  })

  it('is solid on a Windows whose version could not be read', () => {
    expect(windowMaterialFor({ ...WINDOWS_11, systemVersion: undefined })).toBe('solid')
    expect(windowMaterialFor({ ...WINDOWS_11, systemVersion: 'garbage' })).toBe('solid')
  })

  it.each([LINUX_X11, LINUX_WAYLAND, { ...LINUX_X11, platform: 'freebsd' }])(
    'is solid on Linux and anything that is not macOS or Windows (%o)',
    (host) => {
      expect(windowMaterialFor(host)).toBe('solid')
    },
  )

  it.each([MACOS, WINDOWS_11, WINDOWS_10, LINUX_X11])(
    'is solid in a test build, whatever the platform (%o)',
    (host) => {
      expect(windowMaterialFor({ ...host, testBuild: true })).toBe('solid')
    },
  )

  it('is never css: main always has a window of ours around the page', () => {
    for (const host of [MACOS, WINDOWS_11, WINDOWS_10, LINUX_X11, LINUX_WAYLAND]) {
      expect(windowMaterialFor(host)).not.toBe('css')
    }
  })
})

describe('vibrancyFor', () => {
  it('is hud in the dark theme and popover in the light one', () => {
    expect(vibrancyFor(true)).toBe('hud')
    expect(vibrancyFor(false)).toBe('popover')
  })
})

describe('the window options of each platform', () => {
  const light = { dark: false }

  it('are the same frameless, fixed-size window everywhere', () => {
    for (const host of [MACOS, WINDOWS_11, WINDOWS_10, LINUX_X11]) {
      expect(popupWindowOptions(host, light), host.platform).toMatchObject({
        title: 'KEYREC',
        width: 360,
        height: 236,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        hasShadow: true,
        roundedCorners: true,
        acceptFirstMouse: true,
      })
    }
  })

  it('never carry webPreferences: the factory owns them', () => {
    for (const host of [MACOS, WINDOWS_11, WINDOWS_10, LINUX_X11]) {
      expect(popupWindowOptions(host, light)).not.toHaveProperty('webPreferences')
    }
  })

  it('give macOS a transparent panel with vibrancy that follows the theme', () => {
    expect(popupWindowOptions(MACOS, { dark: true })).toMatchObject({
      type: 'panel',
      transparent: true,
      vibrancy: 'hud',
      visualEffectState: 'active',
    })
    expect(popupWindowOptions(MACOS, { dark: false })).toMatchObject({
      type: 'panel',
      transparent: true,
      vibrancy: 'popover',
      visualEffectState: 'active',
    })
  })

  it('give a macOS test build the panel but no vibrancy', () => {
    const options = popupWindowOptions({ ...MACOS, testBuild: true }, { dark: true })
    expect(options).toMatchObject({ type: 'panel', transparent: true })
    expect(options).not.toHaveProperty('vibrancy')
    expect(options).not.toHaveProperty('visualEffectState')
  })

  it('give Windows 11 22H2 acrylic, which needs a window that is not transparent', () => {
    const options = popupWindowOptions(WINDOWS_11, light)
    expect(options).toMatchObject({
      transparent: false,
      backgroundMaterial: 'acrylic',
      backgroundColor: TRANSPARENT_BACKGROUND,
    })
    expect(TRANSPARENT_BACKGROUND).toBe('#00000000')
    expect(options).not.toHaveProperty('type')
    expect(options).not.toHaveProperty('vibrancy')
  })

  it.each([
    ['Windows 10', WINDOWS_10],
    ['Windows 11 21H2', { ...WINDOWS_11, systemVersion: '10.0.22000' }],
    ['a Windows test build', { ...WINDOWS_11, testBuild: true }],
    ['Linux X11', LINUX_X11],
    ['Linux Wayland', LINUX_WAYLAND],
  ])('give %s a transparent window and no native material', (_name, host) => {
    const options = popupWindowOptions(host, light)
    expect(options.transparent).toBe(true)
    expect(options).not.toHaveProperty('backgroundMaterial')
    expect(options).not.toHaveProperty('vibrancy')
    expect(options).not.toHaveProperty('type')
  })
})

describe('the traits of each platform', () => {
  it.each([
    [
      'macOS',
      MACOS,
      { positionable: true, alwaysOnTop: true, contentProtection: true, overFullScreen: true },
    ],
    [
      'Windows',
      WINDOWS_11,
      { positionable: true, alwaysOnTop: true, contentProtection: true, overFullScreen: false },
    ],
    [
      'Linux X11',
      LINUX_X11,
      { positionable: true, alwaysOnTop: true, contentProtection: false, overFullScreen: false },
    ],
    [
      'Linux Wayland',
      LINUX_WAYLAND,
      { positionable: false, alwaysOnTop: false, contentProtection: false, overFullScreen: false },
    ],
  ])('are as documented on %s', (_name, host, traits) => {
    expect(platformTraits(host)).toEqual(traits)
  })

  it('treat the wayland flag as Linux only', () => {
    expect(platformTraits({ ...WINDOWS_11, wayland: true }).positionable).toBe(true)
    expect(platformTraits({ ...MACOS, wayland: true }).alwaysOnTop).toBe(true)
  })
})

describe('the application menu', () => {
  function fakeMenu(): MenuLike & {
    setApplicationMenu: ReturnType<typeof vi.fn<(menu: Menu | null) => void>>
    buildFromTemplate: ReturnType<typeof vi.fn<(template: MenuItemConstructorOptions[]) => Menu>>
  } {
    const built = { fake: 'menu' } as unknown as Menu
    return {
      setApplicationMenu: vi.fn<(menu: Menu | null) => void>(),
      buildFromTemplate: vi.fn<(template: MenuItemConstructorOptions[]) => Menu>(() => built),
    }
  }

  it.each(['win32', 'linux', 'freebsd'])('is none on %s: setApplicationMenu(null)', (platform) => {
    const menu = fakeMenu()
    installApplicationMenu(menu, platform)

    expect(menu.setApplicationMenu).toHaveBeenCalledExactlyOnceWith(null)
    expect(menu.buildFromTemplate).not.toHaveBeenCalled()
    expect(applicationMenuTemplate(platform)).toBeNull()
  })

  it('is the app and Edit menus on macOS, so that Cmd+C, Cmd+V and Cmd+Q keep working', () => {
    const menu = fakeMenu()
    installApplicationMenu(menu, 'darwin')

    expect(menu.buildFromTemplate).toHaveBeenCalledExactlyOnceWith([
      { role: 'appMenu' },
      { role: 'editMenu' },
    ])
    expect(menu.setApplicationMenu).toHaveBeenCalledExactlyOnceWith(
      menu.buildFromTemplate.mock.results[0]?.value,
    )
  })

  it('has no reload, no DevTools and no zoom anywhere, on any platform', () => {
    const forbidden = [
      'reload',
      'forceReload',
      'toggleDevTools',
      'resetZoom',
      'zoomIn',
      'zoomOut',
      'viewMenu',
    ]
    for (const platform of ['darwin', 'win32', 'linux']) {
      const roles = (applicationMenuTemplate(platform) ?? []).flatMap((item) =>
        item.role === undefined ? [] : [item.role],
      )
      for (const role of forbidden) expect(roles, `${platform}: ${role}`).not.toContain(role)
    }
  })
})

describe('DevTools', () => {
  it('may open in an app that is not packaged, and never in a packaged one', () => {
    expect(devToolsAllowed(false)).toBe(true)
    expect(devToolsAllowed(true)).toBe(false)
  })

  const key = (
    over: Partial<Parameters<typeof isDevToolsShortcut>[0]>,
  ): Parameters<typeof isDevToolsShortcut>[0] => ({
    type: 'keyDown',
    key: '',
    control: false,
    shift: false,
    meta: false,
    alt: false,
    ...over,
  })

  it.each([
    [key({ key: 'F12' })],
    [key({ key: 'I', control: true, shift: true })],
    [key({ key: 'i', control: true, shift: true })],
    [key({ key: 'I', meta: true, shift: true })],
  ])('recognises the shortcut %o', (input) => {
    expect(isDevToolsShortcut(input)).toBe(true)
  })

  it.each([
    [key({ key: 'F12', type: 'keyUp' })],
    [key({ key: 'F11' })],
    [key({ key: 'i' })],
    [key({ key: 'i', control: true })],
    [key({ key: 'i', shift: true })],
    [key({ key: 'I', control: true, shift: true, alt: true })],
    [key({ key: 'c', control: true, shift: true })],
  ])('ignores %o', (input) => {
    expect(isDevToolsShortcut(input)).toBe(false)
  })
})

describe('startsHidden', () => {
  it('is false for a person starting the app', () => {
    expect(startsHidden(['KEYREC.exe'], false)).toBe(false)
    expect(startsHidden([], false)).toBe(false)
  })

  it('is true when macOS says it started the app at login', () => {
    expect(startsHidden(['KEYREC'], true)).toBe(true)
  })

  it('is true when the command line asks for it, wherever the flag stands', () => {
    expect(HIDDEN_START_FLAG).toBe('--hidden')
    expect(startsHidden(['KEYREC.exe', '--hidden'], false)).toBe(true)
    expect(startsHidden(['--hidden', 'KEYREC.exe'], false)).toBe(true)
    expect(startsHidden(['KEYREC.exe', '--hidden-ish'], false)).toBe(false)
  })
})

// A PlatformHost has these four fields and no more: the helpers of the testkit are real hosts.
describe('the hosts used by the tests', () => {
  it('are complete', () => {
    const hosts: PlatformHost[] = [MACOS, WINDOWS_11, WINDOWS_10, LINUX_X11, LINUX_WAYLAND]
    for (const host of hosts) {
      expect(Object.keys(host).sort()).toEqual([
        'platform',
        'systemVersion',
        'testBuild',
        'wayland',
      ])
    }
  })
})
