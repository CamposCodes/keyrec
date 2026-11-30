import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  app: {
    on: vi.fn<(event: string, listener: (...args: unknown[]) => void) => void>(),
    relaunch: vi.fn<() => void>(),
    quit: vi.fn<() => void>(),
    commandLine: { getSwitchValue: vi.fn<(name: string) => string>(() => '') },
  },
  shell: { openExternal: vi.fn<(url: string) => Promise<void>>() },
  webContents: { getAllWebContents: vi.fn<() => unknown[]>(() => []) },
  desktopCapturer: { getSources: vi.fn<() => Promise<unknown[]>>(() => Promise.resolve([])) },
  systemPreferences: {
    getMediaAccessStatus: vi.fn<(kind: string) => string>(() => 'denied'),
    askForMediaAccess: vi.fn<(kind: string) => Promise<boolean>>(() => Promise.resolve(false)),
  },
}))

vi.mock('electron', () => electron)

import { createMemoryLogger, type MemoryLogger } from '../../../src/main/log'
import {
  createNavigationPolicy,
  EXTERNAL_LINK_HOSTS,
  guardWebContents,
  installNavigationGuards,
  isAppUrl,
  MAX_EXTERNAL_URL_LENGTH,
  openExternalSafely,
  vetExternalUrl,
  type NavigationPolicy,
} from '../../../src/main/security/navigation'
import { APP_ORIGIN } from '../../../src/main/security/protocol'
import { createPermissionsService, settingsLink } from '../../../src/main/services/permissions'
import { EXPECTED_EXTERNAL_HOSTS } from './policy'

// ARCH-18, items 11 to 14 of the Electron security checklist (docs/plan/01-architecture-security.md,
// section 4): a window never leaves the app, never opens another window, never attaches a <webview>,
// and hands the OS only what main has checked or written itself. The webContents is a stand-in (an
// EventEmitter that remembers its window-open handler); tests/e2e/security/navigation.spec.ts does
// the same in a real Electron. Who may call shell is source-policy.test.ts.

type OpenHandler = (details: { url: string }) => { action: string }

class FakeContents extends EventEmitter {
  openHandler: OpenHandler | undefined
  readonly setWindowOpenHandler = vi.fn((handler: OpenHandler): void => {
    this.openHandler = handler
  })
}

interface FakeEvent {
  readonly url: string
  defaultPrevented: boolean
  preventDefault: () => void
}

function fakeEvent(url: string): FakeEvent {
  const event: FakeEvent = {
    url,
    defaultPrevented: false,
    preventDefault: () => {
      event.defaultPrevented = true
    },
  }
  return event
}

let memory: MemoryLogger

function policy(devServerUrl?: string): NavigationPolicy {
  return createNavigationPolicy({ log: memory.logger, devServerUrl })
}

function guarded(options: NavigationPolicy = policy()): FakeContents {
  const contents = new FakeContents()
  guardWebContents(contents as unknown as WebContents, options)
  return contents
}

/** Whether a navigation of this kind to this URL was cancelled. */
function cancelled(contents: FakeContents, eventName: string, url: string): boolean {
  const event = fakeEvent(url)
  contents.emit(eventName, event)
  return event.defaultPrevented
}

beforeEach(() => {
  electron.app.on.mockReset()
  electron.shell.openExternal.mockReset().mockResolvedValue(undefined)
  electron.webContents.getAllWebContents.mockReset().mockReturnValue([])
  memory = createMemoryLogger('security.navigation')
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const NAVIGATION_EVENTS = ['will-navigate', 'will-frame-navigate', 'will-redirect']

// What a page, a link, a form or a redirect could try to reach.
const FOREIGN_URLS = [
  'https://example.com/',
  'http://example.com/',
  'https://github.com/CamposCodes/keyrec',
  'app://keyrec.evil.example/index.html',
  'app://keyrec@evil.example/',
  'app://user:secret@keyrec/',
  'app://keyrec:8080/',
  'app://evil/index.html',
  'https://keyrec/',
  'http://localhost:5173/',
  'file:///C:/Windows/System32/calc.exe',
  'file:///etc/passwd',
  'data:text/html,<script>alert(1)</script>',
  'javascript:alert(1)',
  'blob:app://keyrec/5d1c6e0a-0d0b-4a6c-9c55-0d1f9a1a7c11',
  'about:blank',
  'view-source:app://keyrec/index.html',
  'chrome://settings',
  'devtools://devtools/bundled/inspector.html',
  'ftp://example.com/',
  'ws://localhost:5173/',
  'ms-settings:privacy-microphone',
  'x-apple.systempreferences:com.apple.preference.security',
  '//keyrec/index.html',
  '',
  'not a url',
]

describe('SEC-12 navigation is denied unless the target is the app', () => {
  describe.each(NAVIGATION_EVENTS)('%s', (eventName) => {
    it.each(FOREIGN_URLS.map((url) => [url] as const))('cancels %j', (url) => {
      expect(cancelled(guarded(), eventName, url)).toBe(true)
    })

    it.each([
      'app://keyrec/index.html',
      'app://keyrec/capture.html',
      'app://keyrec/assets/index-4f2a.js?v=1#top',
    ])('lets the app navigate to %s, because it must be able to reload its own page', (url) => {
      expect(cancelled(guarded(), eventName, url)).toBe(false)
    })
  })

  it('covers the main frame, a sub-frame and a server redirect: all three events are listened to', () => {
    const contents = guarded()
    expect(contents.eventNames().sort()).toEqual(
      ['will-attach-webview', ...NAVIGATION_EVENTS].sort(),
    )
  })

  it('knows the app origin and the dev server, and nothing else', () => {
    expect(policy().appOrigins).toEqual([APP_ORIGIN])
    expect(policy('http://localhost:5173/').appOrigins).toEqual([
      APP_ORIGIN,
      'http://localhost:5173',
    ])
    // Not a dev server: not http(s).
    for (const bad of ['file:///C:/dev/index.html', 'app://other/', 'localhost:5173', '']) {
      expect(policy(bad).appOrigins, bad).toEqual([APP_ORIGIN])
    }
    expect(isAppUrl('http://localhost:5173/x', policy('http://localhost:5173').appOrigins)).toBe(
      true,
    )
    expect(isAppUrl('http://localhost:5173/x')).toBe(false)
  })

  it('guards the windows that exist and each one that is made later, whoever makes it', () => {
    const existing = new FakeContents()
    electron.webContents.getAllWebContents.mockReturnValue([existing])

    installNavigationGuards(policy())

    expect(existing.listenerCount('will-navigate')).toBe(1)
    const listener = electron.app.on.mock.calls.find(
      ([name]) => name === 'web-contents-created',
    )?.[1]
    expect(listener, 'a listener of web-contents-created').toBeTypeOf('function')
    const later = new FakeContents()
    listener?.({}, later)
    expect(cancelled(later, 'will-navigate', 'https://example.com/')).toBe(true)
    expect(cancelled(existing, 'will-navigate', 'https://example.com/')).toBe(true)
  })

  it('guards a window once, however often it is announced', () => {
    const contents = new FakeContents()
    const options = policy()
    guardWebContents(contents as unknown as WebContents, options)
    guardWebContents(contents as unknown as WebContents, options)
    expect(contents.listenerCount('will-navigate')).toBe(1)
    expect(contents.setWindowOpenHandler).toHaveBeenCalledOnce()
  })

  it('writes down a refusal by the scheme and the host of the target, and not by its path or query', () => {
    cancelled(guarded(), 'will-navigate', 'https://example.com/private?token=secret')
    expect(JSON.stringify(memory.records)).toContain('https://example.com')
    expect(JSON.stringify(memory.records)).not.toMatch(/private|secret/u)
  })
})

describe('SEC-11 a <webview> is never attached', () => {
  it.each(['https://example.com/', 'app://keyrec/index.html', 'file:///C:/page.html', ''])(
    'cancels a <webview> with the src %j',
    (src) => {
      const event = fakeEvent('')
      guarded().emit(
        'will-attach-webview',
        event,
        { preload: '/evil.js', nodeIntegration: true },
        { src },
      )
      expect(event.defaultPrevented).toBe(true)
    },
  )

  it('cancels a <webview> that has no src', () => {
    for (const params of [{}, { src: undefined }]) {
      const event = fakeEvent('')
      guarded().emit('will-attach-webview', event, {}, params)
      expect(event.defaultPrevented).toBe(true)
    }
  })
})

describe('SEC-13 no window is ever opened', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  function openWindow(contents: FakeContents, url: string): { action: string } {
    if (contents.openHandler === undefined) throw new Error('no window open handler was installed')
    return contents.openHandler({ url })
  }

  it.each([
    'https://github.com/CamposCodes/keyrec',
    'https://example.com/',
    'http://github.com/',
    'app://keyrec/index.html',
    'file:///C:/Windows/System32/calc.exe',
    'javascript:alert(1)',
    'data:text/html,x',
    'about:blank',
    'not a url',
    '',
  ])('answers deny for window.open(%j)', async (url) => {
    expect(openWindow(guarded(), url)).toEqual({ action: 'deny' })
    await vi.runAllTimersAsync()
  })

  it('sends a vetted https link to the system browser, and only after the handler has returned', async () => {
    const result = openWindow(guarded(), 'https://github.com/CamposCodes/keyrec/releases')
    expect(result).toEqual({ action: 'deny' })
    expect(electron.shell.openExternal).not.toHaveBeenCalled()
    await vi.runAllTimersAsync()
    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://github.com/CamposCodes/keyrec/releases',
    )
  })

  it.each([
    'https://example.com/',
    'http://github.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
  ])('sends %s nowhere', async (url) => {
    openWindow(guarded(), url)
    await vi.runAllTimersAsync()
    expect(electron.shell.openExternal).not.toHaveBeenCalled()
  })
})

describe('SEC-14 shell.openExternal gets vetted https links and constants of main, and nothing else', () => {
  it('lists github.com and nothing else, until a decision adds another host (docs/plan/00-decisions.md)', () => {
    expect([...EXTERNAL_LINK_HOSTS]).toEqual([...EXPECTED_EXTERNAL_HOSTS])
  })

  it.each([
    ['https://github.com/', 'https://github.com/'],
    [
      'https://github.com/CamposCodes/keyrec/releases?page=2#latest',
      'https://github.com/CamposCodes/keyrec/releases?page=2#latest',
    ],
    // What is opened is the parser's own form of what was checked.
    ['HTTPS://GitHub.COM/Owner', 'https://github.com/Owner'],
    ['  https://github.com/a\n', 'https://github.com/a'],
    ['https://git\thub.com/a', 'https://github.com/a'],
  ])('passes %j as %s', (raw, expected) => {
    expect(vetExternalUrl(raw)).toBe(expected)
  })

  it.each([
    ['http, not https', 'http://github.com/'],
    ['another host', 'https://example.com/'],
    ['a host that ends with the host', 'https://evilgithub.com/'],
    ['a host that starts with the host', 'https://github.com.evil.example/'],
    ['a subdomain', 'https://gist.github.com/'],
    ['the host in the path', 'https://evil.example/github.com'],
    ['the host as a user name', 'https://github.com@evil.example/'],
    ['credentials', 'https://user:pw@github.com/'],
    ['a port', 'https://github.com:8443/'],
    ['file', 'file:///C:/Windows/System32/calc.exe'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['a data URL', 'data:text/html,x'],
    ['an OS settings link', 'ms-settings:privacy-microphone'],
    ['an application link', 'x-apple.systempreferences:com.apple.preference.security'],
    ['a UNC path', '\\\\server\\share\\x'],
    ['a protocol-relative URL', '//github.com/'],
    ['no scheme', 'github.com/CamposCodes/keyrec'],
    ['nothing', ''],
    ['a URL that is too long', `https://github.com/${'a'.repeat(MAX_EXTERNAL_URL_LENGTH)}`],
  ])('refuses %s', (_label, raw) => {
    expect(vetExternalUrl(raw)).toBeUndefined()
  })

  it('hands the OS a link only after vetting it, and says no, without throwing, when it will not', async () => {
    const options = { externalHosts: EXTERNAL_LINK_HOSTS, log: memory.logger }
    for (const url of [
      'https://example.com/',
      'http://github.com/',
      'file:///etc/passwd',
      'javascript:1',
      '',
    ]) {
      await expect(openExternalSafely(url, options), url).resolves.toBe(false)
    }
    expect(electron.shell.openExternal).not.toHaveBeenCalled()

    await expect(
      openExternalSafely('https://github.com/CamposCodes/keyrec', options),
    ).resolves.toBe(true)
    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://github.com/CamposCodes/keyrec',
    )

    electron.shell.openExternal.mockRejectedValueOnce(
      new Error('no handler for https://github.com/x?secret=1'),
    )
    await expect(openExternalSafely('https://github.com/x', options)).resolves.toBe(false)
    expect(JSON.stringify(memory.records)).not.toContain('secret=1')
  })

  describe('the OS settings pages that the permissions service opens (CHANGE-REQUESTS "From ARCH-14")', () => {
    // The service calls shell.openExternal without the https check, which is safe only because the URL
    // is one of three constants that main wrote. The renderer names a PermissionKind and nothing else.
    const CONSTANTS = [
      'ms-settings:privacy-microphone',
      'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    ]
    const PLATFORMS = ['darwin', 'win32', 'linux', 'freebsd'] as const

    it('is one of three constants, or nothing, for every platform and kind, and for a kind that is not one', () => {
      const seen = new Set<string>()
      for (const platform of PLATFORMS) {
        for (const kind of ['microphone', 'screen', 'https://evil.example/', '../x', ''] as const) {
          const link = settingsLink(platform === 'freebsd' ? 'linux' : platform, kind as 'screen')
          if (link !== undefined) {
            expect(CONSTANTS, `${platform} ${kind}`).toContain(link)
            seen.add(link)
          }
        }
      }
      expect([...seen].sort()).toEqual([...CONSTANTS].sort())
    })

    it('never passes the OS anything else, whatever a caller asks for, on any platform', async () => {
      const opened = new Set<string>()
      for (const platform of PLATFORMS) {
        const service = createPermissionsService({
          logger: createMemoryLogger('permissions').logger,
          host: {
            platform,
            env: {},
            readMediaAccess: () => 'denied',
            askForMicrophone: () => Promise.resolve(false),
            registerScreenCapture: () => Promise.resolve(),
            openExternal: (url) => {
              opened.add(url)
              return Promise.resolve()
            },
            relaunch: () => undefined,
          },
        })
        for (const kind of [
          'microphone',
          'screen',
          'https://evil.example/',
          'javascript:alert(1)',
          '',
        ] as const) {
          await service.openSettings(kind as 'screen')
          // A kind that is not one is refused by the IPC contract before it gets here, and the
          // service itself rejects it. Either way nothing is opened.
          await service.request(kind as 'screen').catch(() => undefined)
        }
        service.dispose()
      }
      expect([...opened].sort()).toEqual([...CONSTANTS].sort())
      expect(electron.shell.openExternal).not.toHaveBeenCalled()
    })
  })
})
