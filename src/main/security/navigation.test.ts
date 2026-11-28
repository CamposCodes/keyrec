import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { on: vi.fn<(event: string, listener: (...args: unknown[]) => void) => void>() },
  shell: { openExternal: vi.fn<(url: string) => Promise<void>>() },
  webContents: { getAllWebContents: vi.fn<() => unknown[]>() },
}))

vi.mock('electron', () => electron)

import { createMemoryLogger, defaultHub, type LogRecord, type MemoryLogger } from '../log'
import securityNav from '../modules/security-nav'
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
  type PolicyOptions,
} from './navigation'
import { appUrl, APP_ORIGIN, rendererUrl } from './protocol'

// Unit tests for ARCH-09. Rows SEC-11 to SEC-14 of docs/plan/05-test-strategy.md section 4.4: the
// webContents is a mock (an EventEmitter that records `setWindowOpenHandler`), and the same
// behaviour is checked in a real Electron by tests/e2e/security/navigation.spec.ts.

type OpenHandler = (details: { url: string }) => { action: string }

/** The parts of a webContents that the guards use. */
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

/** What Electron hands to the `will-*` listeners: the URL, and a way to cancel. */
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

/** A policy whose log lands in `memory`, where a test can read it. */
function policyOf(options: PolicyOptions = {}): NavigationPolicy {
  return createNavigationPolicy({ log: memory.logger, ...options })
}

/** What the guards logged: level, message and target of every record, oldest first. */
function logged(): { level: string; msg: string; target: unknown }[] {
  return memory.records.map((record) => ({
    level: record.level,
    msg: record.msg,
    target: record.data?.target,
  }))
}

/** `openExternalSafely` with the log of `memory`. */
function openExternal(
  url: string,
  hosts: readonly string[] = EXTERNAL_LINK_HOSTS,
): Promise<boolean> {
  return openExternalSafely(url, { externalHosts: hosts, log: memory.logger })
}

function guard(policy = policyOf()): FakeContents {
  const contents = new FakeContents()
  guardWebContents(contents as unknown as WebContents, policy)
  return contents
}

/** Fires one `will-*` navigation event and reports whether a listener cancelled it. */
function navigate(contents: FakeContents, eventName: string, url: string): boolean {
  const event = fakeEvent(url)
  contents.emit(eventName, event)
  return event.defaultPrevented
}

/** Plays Electron announcing a new webContents to the listener that was registered on `app`. */
function announce(contents: FakeContents): void {
  const call = electron.app.on.mock.calls.find(([event]) => event === 'web-contents-created')
  if (call === undefined) throw new Error('nothing listens to web-contents-created')
  call[1]({}, contents)
}

function openWindow(contents: FakeContents, url: string): { action: string } {
  if (contents.openHandler === undefined) throw new Error('no window open handler was installed')
  return contents.openHandler({ url })
}

const navigationEvents = ['will-navigate', 'will-frame-navigate', 'will-redirect']

beforeEach(() => {
  electron.app.on.mockReset()
  electron.shell.openExternal.mockReset().mockResolvedValue(undefined)
  electron.webContents.getAllWebContents.mockReset().mockReturnValue([])
  memory = createMemoryLogger('security.navigation')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('isAppUrl', () => {
  // The worst a navigation guard can do is cancel the app's own pages. These tie it to ARCH-08,
  // which decides where the pages come from.
  it.each(['index.html', 'capture.html', 'overlay.html', 'assets/index-4f2a.js'])(
    'accepts the production URL of %s',
    (page) => {
      expect(isAppUrl(appUrl(page))).toBe(true)
    },
  )

  it('accepts the development URL of a page, for the dev server that the policy was given', () => {
    const devServerUrl = 'http://localhost:5173/'
    const { appOrigins } = policyOf({ devServerUrl })

    expect(isAppUrl(rendererUrl('index.html', devServerUrl), appOrigins)).toBe(true)
    expect(isAppUrl(rendererUrl('overlay.html', devServerUrl), appOrigins)).toBe(true)
  })

  it.each([
    'app://keyrec/index.html',
    'app://keyrec/',
    'app://keyrec',
    'app://keyrec/assets/index-4f2a.js?v=1#top',
    'APP://keyrec/index.html',
  ])('accepts %s', (url) => {
    expect(isAppUrl(url)).toBe(true)
  })

  it.each([
    ['another host', 'app://evil/index.html'],
    ['a host that starts with the app host', 'app://keyrec.evil.example/'],
    ['the app host as a user name', 'app://keyrec@evil.example/'],
    ['credentials on the app host', 'app://user:secret@keyrec/'],
    ['a user name on the app host', 'app://user@keyrec/'],
    ['a port on the app host', 'app://keyrec:8080/'],
    ['the app host in another case', 'app://KEYREC/index.html'],
    ['the app host over https', 'https://keyrec/'],
    ['a file', 'file:///C:/Users/someone/index.html'],
    ['a blob of the app', 'blob:app://keyrec/5d1c6e0a-0d0b-4a6c-9c55-0d1f9a1a7c11'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['a data URL', 'data:text/html,<script>alert(1)</script>'],
    ['about:blank', 'about:blank'],
    ['an external site', 'https://example.com/'],
    ['a protocol-relative URL', '//keyrec/index.html'],
    ['an empty string', ''],
    ['text that is not a URL', 'not a url'],
  ])('rejects %s', (_label, url) => {
    expect(isAppUrl(url)).toBe(false)
  })

  it('compares against the origins it is given', () => {
    const origins = [APP_ORIGIN, 'http://localhost:5173']
    expect(isAppUrl('http://localhost:5173/src/main.ts', origins)).toBe(true)
    expect(isAppUrl('http://localhost:5173/src/main.ts')).toBe(false)
    expect(isAppUrl('http://localhost:5174/', origins)).toBe(false)
    expect(isAppUrl('http://localhost:5173@evil.example/', origins)).toBe(false)
    expect(isAppUrl('http://localhost.evil.example:5173/', origins)).toBe(false)
    expect(isAppUrl('https://localhost:5173/', origins)).toBe(false)
  })
})

describe('createNavigationPolicy', () => {
  it('allows the app origin and the default external hosts', () => {
    expect(createNavigationPolicy()).toMatchObject({
      appOrigins: [APP_ORIGIN],
      externalHosts: EXTERNAL_LINK_HOSTS,
    })
  })

  it('logs where it is told to, and to the app logger otherwise', () => {
    const own = { warn: vi.fn() }
    expect(createNavigationPolicy({ log: own }).log).toBe(own)

    const records: LogRecord[] = []
    const detach = defaultHub.addSink({ write: (record) => void records.push(record) })
    // Attaching the first sink hands over whatever other tests logged before it.
    records.length = 0
    try {
      const contents = guard(createNavigationPolicy())
      navigate(contents, 'will-navigate', 'https://example.com/private?token=secret')
    } finally {
      detach()
    }

    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      level: 'warn',
      scope: 'security.navigation',
      msg: 'Blocked a navigation',
      data: { target: 'https://example.com' },
    })
  })

  it('adds the origin (no path) of a dev server', () => {
    expect(createNavigationPolicy({ devServerUrl: 'http://localhost:5173/' }).appOrigins).toEqual([
      APP_ORIGIN,
      'http://localhost:5173',
    ])
    expect(createNavigationPolicy({ devServerUrl: 'https://127.0.0.1:3000/x' }).appOrigins).toEqual(
      [APP_ORIGIN, 'https://127.0.0.1:3000'],
    )
  })

  it.each([undefined, '', 'localhost:5173', 'file:///C:/dev/index.html', 'app://other/'])(
    'ignores the dev server URL %j',
    (devServerUrl) => {
      expect(createNavigationPolicy({ devServerUrl }).appOrigins).toEqual([APP_ORIGIN])
    },
  )
})

describe('SEC-14 vetExternalUrl', () => {
  it('only lists github.com until a feature needs another host', () => {
    expect(EXTERNAL_LINK_HOSTS).toEqual(['github.com'])
  })

  it.each([
    ['https://github.com/', 'https://github.com/'],
    [
      'https://github.com/owner/keyrec/releases?page=2#latest',
      'https://github.com/owner/keyrec/releases?page=2#latest',
    ],
    // The parser's normal form is what gets opened.
    ['HTTPS://GitHub.COM/Owner', 'https://github.com/Owner'],
    ['  https://github.com/a\n', 'https://github.com/a'],
    ['https://git\thub.com/a', 'https://github.com/a'],
    ['https://github.com:443/a', 'https://github.com/a'],
    ['https://github.com/a b', 'https://github.com/a%20b'],
    ['https://github.com\\owner', 'https://github.com/owner'],
  ])('accepts %j as %s', (raw, normalised) => {
    expect(vetExternalUrl(raw)).toBe(normalised)
  })

  it.each([
    ['http', 'http://github.com/'],
    ['another host', 'https://example.com/'],
    ['a sub-domain', 'https://gist.github.com/'],
    ['a host that starts with an allowed one', 'https://github.com.evil.example/'],
    ['an allowed host in the path', 'https://evil.example/github.com'],
    ['an allowed host as a user name', 'https://github.com@evil.example/'],
    ['a user name', 'https://someone@github.com/'],
    ['credentials', 'https://user:secret@github.com/'],
    ['a port', 'https://github.com:8443/'],
    ['a trailing dot', 'https://github.com./'],
    ['a look-alike host', 'https://g\u0456thub.com/'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['a file', 'file:///etc/passwd'],
    ['an smb share', 'smb://server/share'],
    ['a handler URL', 'ms-msdt:/id PCWDiagnostic'],
    ['an OS settings link', 'x-apple.systempreferences:com.apple.preference.security'],
    ['mailto', 'mailto:someone@example.com'],
    ['about:blank', 'about:blank'],
    ['a data URL', 'data:text/html,hi'],
    ['no scheme', 'github.com/owner'],
    ['a protocol-relative URL', '//github.com/'],
    ['an empty string', ''],
    ['text that is not a URL', 'not a url'],
  ])('rejects %s', (_label, raw) => {
    expect(vetExternalUrl(raw)).toBeUndefined()
  })

  it('rejects a URL longer than the OS accepts', () => {
    const prefix = 'https://github.com/'
    expect(
      vetExternalUrl(prefix + 'a'.repeat(MAX_EXTERNAL_URL_LENGTH - prefix.length)),
    ).toBeDefined()
    expect(vetExternalUrl(prefix + 'a'.repeat(MAX_EXTERNAL_URL_LENGTH))).toBeUndefined()
  })

  it('measures the normalised URL, which can be longer than the input', () => {
    // Each space inside the path becomes the three characters "%20".
    const raw = 'https://github.com/' + 'a b'.repeat(500)
    expect(raw.length).toBeLessThan(MAX_EXTERNAL_URL_LENGTH)
    expect(vetExternalUrl(raw)).toBeUndefined()
  })

  it('takes the hosts from its argument', () => {
    expect(vetExternalUrl('https://example.com/docs', ['example.com'])).toBe(
      'https://example.com/docs',
    )
    expect(vetExternalUrl('https://github.com/', ['example.com'])).toBeUndefined()
    expect(vetExternalUrl('https://github.com/', [])).toBeUndefined()
  })
})

describe('SEC-14 openExternalSafely', () => {
  it('hands a vetted URL to shell.openExternal, in its normal form', async () => {
    await expect(openExternal(' HTTPS://GitHub.com/Owner/Repo ')).resolves.toBe(true)

    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://github.com/Owner/Repo',
    )
    expect(logged()).toEqual([])
  })

  it.each([
    'http://github.com/',
    'https://example.com/path?token=secret',
    'file:///C:/Windows/System32/calc.exe',
    'ms-msdt:/id PCWDiagnostic',
    'javascript:alert(1)',
    'not a url',
    '',
  ])('does not open %j', async (url) => {
    await expect(openExternal(url)).resolves.toBe(false)

    expect(electron.shell.openExternal).not.toHaveBeenCalled()
    expect(logged()).toHaveLength(1)
  })

  it('logs the scheme and host of a blocked link, never the path or the query', async () => {
    await openExternal('https://example.com/private/report?token=secret#frag')
    await openExternal('file:///C:/Users/someone/secret.txt')
    await openExternal('not a url')

    expect(logged()).toEqual([
      { level: 'warn', msg: 'Blocked an external link', target: 'https://example.com' },
      { level: 'warn', msg: 'Blocked an external link', target: 'file:' },
      { level: 'warn', msg: 'Blocked an external link', target: '(not a URL)' },
    ])
    expect(JSON.stringify(memory.records)).not.toMatch(/secret|private|report|frag/)
  })

  it('takes the hosts from its argument', async () => {
    await expect(openExternal('https://example.com/', ['example.com'])).resolves.toBe(true)
    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com/')
  })

  it('resolves to false, and logs only the host, when the OS cannot open the URL', async () => {
    electron.shell.openExternal.mockRejectedValue(
      new Error('Failed to open https://github.com/secret-path'),
    )

    await expect(openExternal('https://github.com/owner/repo')).resolves.toBe(false)

    expect(logged()).toEqual([
      {
        level: 'warn',
        msg: 'The system could not open an external link',
        target: 'https://github.com',
      },
    ])
  })
})

describe('guardWebContents', () => {
  it('listens to every navigation event, to <webview> attachment and to window.open', () => {
    const contents = guard()

    for (const event of [...navigationEvents, 'will-attach-webview']) {
      expect(contents.listenerCount(event)).toBe(1)
    }
    expect(contents.setWindowOpenHandler).toHaveBeenCalledOnce()
  })

  it('is idempotent: a webContents found twice is guarded once', () => {
    const contents = new FakeContents()
    const policy = policyOf()

    guardWebContents(contents as unknown as WebContents, policy)
    guardWebContents(contents as unknown as WebContents, policy)

    expect(contents.listenerCount('will-navigate')).toBe(1)
    expect(contents.setWindowOpenHandler).toHaveBeenCalledOnce()
  })

  describe.each(navigationEvents)('SEC-12 %s', (eventName) => {
    it.each([
      'https://example.com/',
      'http://example.com/',
      'https://github.com/owner/repo',
      'file:///C:/Users/someone/Desktop/notes.txt',
      'javascript:alert(1)',
      'data:text/html,<h1>hi</h1>',
      'blob:https://example.com/1f2e3d4c',
      'about:blank',
      'app://evil/index.html',
      'app://keyrec.evil.example/',
      'app://keyrec@evil.example/',
      'app://user:secret@keyrec/',
      'not a url',
      '',
    ])('cancels navigation to %j', (url) => {
      const contents = guard()

      expect(navigate(contents, eventName, url)).toBe(true)
    })

    it('lets the app origin through', () => {
      const contents = guard()

      expect(navigate(contents, eventName, 'app://keyrec/index.html')).toBe(false)
      expect(navigate(contents, eventName, 'app://keyrec/')).toBe(false)
    })

    it('cancels what the event cannot describe', () => {
      const contents = guard()
      const event = fakeEvent('app://keyrec/')
      Object.defineProperty(event, 'url', { value: undefined })

      contents.emit(eventName, event)

      expect(event.defaultPrevented).toBe(true)
    })
  })

  it('SEC-12 allows the dev server origin only when the policy has it', () => {
    const dev = guard(policyOf({ devServerUrl: 'http://localhost:5173/' }))
    const production = guard(policyOf())

    expect(navigate(dev, 'will-navigate', 'http://localhost:5173/index.html')).toBe(false)
    expect(navigate(dev, 'will-navigate', 'http://localhost:5174/index.html')).toBe(true)
    expect(navigate(production, 'will-navigate', 'http://localhost:5173/index.html')).toBe(true)
  })

  it('SEC-12 logs a blocked navigation by scheme and host, not by path or query', () => {
    const contents = guard()

    navigate(contents, 'will-frame-navigate', 'https://example.com/private?token=secret')
    navigate(contents, 'will-redirect', 'file:///C:/Users/someone/secret.txt')

    expect(logged()).toEqual([
      { level: 'warn', msg: 'Blocked a navigation', target: 'https://example.com' },
      { level: 'warn', msg: 'Blocked a navigation', target: 'file:' },
    ])
    expect(JSON.stringify(memory.records)).not.toMatch(/secret|private|someone/)
  })

  it('SEC-12 says nothing about a navigation it lets through', () => {
    const contents = guard()

    navigate(contents, 'will-navigate', 'app://keyrec/index.html')

    expect(logged()).toEqual([])
  })

  describe('SEC-11 will-attach-webview', () => {
    it.each(['https://example.com/', 'app://keyrec/index.html', 'file:///C:/page.html', ''])(
      'cancels a <webview> whose src is %j',
      (src) => {
        const contents = guard()
        const event = fakeEvent('')

        contents.emit('will-attach-webview', event, { preload: '/x.js' }, { src })

        expect(event.defaultPrevented).toBe(true)
      },
    )

    it('cancels a <webview> that has no src', () => {
      const contents = guard()
      const event = fakeEvent('')

      contents.emit('will-attach-webview', event, {}, {})

      expect(event.defaultPrevented).toBe(true)
      expect(logged()).toEqual([
        { level: 'warn', msg: 'Blocked a <webview>', target: '(not a URL)' },
      ])
    })

    it('logs the host of the blocked <webview>', () => {
      const contents = guard()

      contents.emit('will-attach-webview', fakeEvent(''), {}, { src: 'https://example.com/x?y=1' })

      expect(logged()).toEqual([
        { level: 'warn', msg: 'Blocked a <webview>', target: 'https://example.com' },
      ])
    })
  })

  describe('SEC-13 setWindowOpenHandler', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    it.each([
      'https://example.com/',
      'https://github.com/owner/repo',
      'http://github.com/',
      'file:///C:/Windows/System32/calc.exe',
      'javascript:alert(1)',
      'app://keyrec/index.html',
      'about:blank',
      'not a url',
      '',
    ])('never allows a window for %j', async (url) => {
      const contents = guard()

      expect(openWindow(contents, url)).toEqual({ action: 'deny' })
      await vi.runAllTimersAsync()
    })

    it('opens a vetted https URL in the system browser, after the handler has returned', async () => {
      const contents = guard()

      const response = openWindow(contents, 'https://github.com/owner/keyrec/releases')

      expect(response).toEqual({ action: 'deny' })
      expect(electron.shell.openExternal).not.toHaveBeenCalled()
      await vi.runAllTimersAsync()
      expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith(
        'https://github.com/owner/keyrec/releases',
      )
    })

    it.each([
      'http://github.com/',
      'https://example.com/',
      'https://github.com.evil.example/',
      'https://user:secret@github.com/',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ms-msdt:/id PCWDiagnostic',
      'app://keyrec/index.html',
      'about:blank',
    ])('does not hand %j to the system browser', async (url) => {
      const contents = guard()

      openWindow(contents, url)
      await vi.runAllTimersAsync()

      expect(electron.shell.openExternal).not.toHaveBeenCalled()
      expect(logged()).toHaveLength(1)
      expect(logged()[0]).toMatchObject({ level: 'warn', msg: 'Blocked an external link' })
    })

    it('uses the external hosts of its policy', async () => {
      const contents = guard({
        appOrigins: [APP_ORIGIN],
        externalHosts: ['example.com'],
        log: memory.logger,
      })

      openWindow(contents, 'https://github.com/')
      openWindow(contents, 'https://example.com/docs')
      await vi.runAllTimersAsync()

      expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith(
        'https://example.com/docs',
      )
    })

    it('stays closed when the OS cannot open the link', async () => {
      electron.shell.openExternal.mockRejectedValue(new Error('no handler'))
      const contents = guard()

      expect(openWindow(contents, 'https://github.com/')).toEqual({ action: 'deny' })
      await vi.runAllTimersAsync()

      expect(logged()).toEqual([
        {
          level: 'warn',
          msg: 'The system could not open an external link',
          target: 'https://github.com',
        },
      ])
    })
  })
})

describe('installNavigationGuards', () => {
  it('guards every webContents that is created later', async () => {
    vi.useFakeTimers()
    installNavigationGuards(policyOf())
    const first = new FakeContents()
    const second = new FakeContents()

    announce(first)
    announce(second)

    expect(navigate(first, 'will-navigate', 'https://example.com/')).toBe(true)
    expect(navigate(second, 'will-frame-navigate', 'https://example.com/')).toBe(true)
    expect(openWindow(first, 'https://example.com/')).toEqual({ action: 'deny' })
    expect(openWindow(second, 'https://example.com/')).toEqual({ action: 'deny' })
    await vi.runAllTimersAsync()
  })

  it('guards the webContents that already exist', () => {
    const existing = [new FakeContents(), new FakeContents()]
    electron.webContents.getAllWebContents.mockReturnValue(existing)

    installNavigationGuards(policyOf())

    for (const contents of existing) {
      expect(navigate(contents, 'will-navigate', 'https://example.com/')).toBe(true)
      expect(navigate(contents, 'will-navigate', 'app://keyrec/')).toBe(false)
    }
  })

  it('guards a webContents once even when it is also announced', () => {
    const contents = new FakeContents()
    electron.webContents.getAllWebContents.mockReturnValue([contents])

    installNavigationGuards(policyOf())
    announce(contents)

    expect(contents.listenerCount('will-navigate')).toBe(1)
  })

  it('applies the policy it was given', () => {
    installNavigationGuards(policyOf({ devServerUrl: 'http://localhost:5173' }))
    const contents = new FakeContents()

    announce(contents)

    expect(navigate(contents, 'will-navigate', 'http://localhost:5173/')).toBe(false)
  })
})

describe('security-nav module', () => {
  function startModule(): void {
    securityNav.init?.()
  }

  /** A new webContents, announced after the module started. */
  function guardedByModule(): FakeContents {
    const contents = new FakeContents()
    announce(contents)
    return contents
  }

  it('is a main-process module that installs the guards before the app is ready', () => {
    expect(securityNav.name).toBe('security-nav')
    expect(securityNav.init).toBeTypeOf('function')
    expect(securityNav.ready).toBeUndefined()
    expect(securityNav.start).toBeUndefined()

    startModule()

    expect(electron.app.on).toHaveBeenCalledExactlyOnceWith(
      'web-contents-created',
      expect.any(Function),
    )
  })

  it('guards windows with the production policy', () => {
    startModule()
    const contents = guardedByModule()

    expect(navigate(contents, 'will-navigate', 'app://keyrec/index.html')).toBe(false)
    expect(navigate(contents, 'will-navigate', 'https://example.com/')).toBe(true)
    expect(navigate(contents, 'will-navigate', 'http://localhost:5173/')).toBe(true)
  })

  it('also allows the dev server in development', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    startModule()
    const contents = guardedByModule()

    expect(navigate(contents, 'will-navigate', 'http://localhost:5173/')).toBe(false)
    expect(navigate(contents, 'will-navigate', 'http://localhost:6000/')).toBe(true)
  })

  it('ignores ELECTRON_RENDERER_URL in a production build', () => {
    vi.stubEnv('DEV', false)
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    startModule()
    const contents = guardedByModule()

    expect(navigate(contents, 'will-navigate', 'http://localhost:5173/')).toBe(true)
  })
})
