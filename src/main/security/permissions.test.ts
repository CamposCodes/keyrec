import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ALLOWED_PERMISSIONS,
  createOriginMatcher,
  createPermissionCheckHandler,
  createPermissionRequestHandler,
  createSessionGuard,
  denyDevicePermission,
  installPermissionPolicy,
  isPermissionCheckAllowed,
  isPermissionRequestAllowed,
  type DeniedRequest,
  type PermissionCheckHandler,
  type PermissionRequestHandler,
  type PermissionSession,
} from './permissions'
import { APP_ORIGIN } from './protocol'

// An unmocked `electron` import tries to download the Electron binary. permissions.ts only imports
// its types, and the module test further down mocks the runtime import.
const electron = vi.hoisted(() => {
  type Listener = (value: unknown) => void
  const makeSession = () => ({
    setPermissionRequestHandler: vi.fn<PermissionSession['setPermissionRequestHandler']>(),
    setPermissionCheckHandler: vi.fn<PermissionSession['setPermissionCheckHandler']>(),
    setDevicePermissionHandler: vi.fn<PermissionSession['setDevicePermissionHandler']>(),
  })
  const state = {
    sessionCreated: [] as Listener[],
    defaultSession: makeSession(),
    defaultSessionCreated: false,
  }
  return {
    makeSession,
    state,
    app: {
      isPackaged: false,
      whenReady: vi.fn<() => Promise<void>>(),
      on: vi.fn((name: string, listener: Listener) => {
        if (name === 'session-created') state.sessionCreated.push(listener)
      }),
      exit: vi.fn<(code: number) => void>(),
    },
    dialog: { showErrorBox: vi.fn<(title: string, content: string) => void>() },
    session: {
      // Like Electron: the default session is created on first use, and that emits `session-created`.
      get defaultSession() {
        if (!state.defaultSessionCreated) {
          state.defaultSessionCreated = true
          for (const listener of state.sessionCreated) listener(state.defaultSession)
        }
        return state.defaultSession
      },
    },
  }
})

vi.mock('electron', () => ({
  app: electron.app,
  dialog: electron.dialog,
  session: electron.session,
}))

// -- Fixtures ------------------------------------------------------------------------------------

type RequestPermission = Parameters<PermissionRequestHandler>[1]
type CheckPermission = Parameters<PermissionCheckHandler>[1]
type RequestDetails = Parameters<PermissionRequestHandler>[3]
type CheckDetails = Parameters<PermissionCheckHandler>[3]

// Every permission name in the typings of the pinned Electron (45.5.0). The `satisfies` below fails
// the type check on a name that does not exist, and `Missing` on a name that an Electron upgrade
// adds and this list lacks, so the matrix cannot fall behind silently.
const PERMISSIONS = [
  'ar',
  'automatic-fullscreen',
  'background-fetch',
  'background-sync',
  'captured-surface-control',
  'clipboard-read',
  'clipboard-sanitized-write',
  'deprecated-sync-clipboard-read',
  'display-capture',
  'fileSystem',
  'fullscreen',
  'geolocation',
  'geolocation-approximate',
  'hand-tracking',
  'hid',
  'idle-detection',
  'keyboardLock',
  'local-fonts',
  'local-network',
  'local-network-access',
  'loopback-network',
  'media',
  'mediaKeySystem',
  'midi',
  'midiSysex',
  'nfc',
  'notifications',
  'openExternal',
  'payment-handler',
  'periodic-background-sync',
  'persistent-storage',
  'pointerLock',
  'screen-wake-lock',
  'sensors',
  'serial',
  'smart-card',
  'speaker-selection',
  'storage-access',
  'system-wake-lock',
  'top-level-storage-access',
  'usb',
  'vr',
  'web-app-installation',
  'web-printing',
  'window-management',
  'unknown',
] as const satisfies readonly RequestPermission[]

type Missing = Exclude<RequestPermission, (typeof PERMISSIONS)[number]>
const listsEveryElectronPermission = true satisfies [Missing] extends [never] ? true : false

// Both handlers take the same names today. Should an Electron upgrade make the two lists differ,
// this stops compiling, and the matrix below has to be split by handler.
const handlersShareTheirNames = true satisfies [RequestPermission] extends [CheckPermission]
  ? [CheckPermission] extends [RequestPermission]
    ? true
    : false
  : false

// Names Electron does not report, but that a compromised or future caller could send. None may
// match the allow-list by accident: not through letter case, white space, a lookup on
// Object.prototype, or a list of names.
const UNEXPECTED_NAMES = [
  '',
  ' media',
  'media ',
  'media\n',
  'media\u0000',
  'Media',
  'MEDIA',
  'Display-Capture',
  'display_capture',
  'display-capture ',
  'microphone',
  'camera',
  'screen',
  'audioCapture',
  'media,display-capture',
  'media|display-capture',
  '*',
  '__proto__',
  'constructor',
  'toString',
  'valueOf',
  'hasOwnProperty',
]

const ALL_NAMES: readonly string[] = [...PERMISSIONS, ...UNEXPECTED_NAMES]

// The two permissions the app is meant to use. Written out here on purpose: this is the oracle the
// policy is compared with.
const GRANTED_NAMES: ReadonlySet<string> = new Set(['media', 'display-capture'])

// URLs and origins as strings: the app's own (the matcher below knows only APP_ORIGIN) and
// everything else. The labels are the test's oracle, they are not derived from the code under test.
const APP_URLS = [
  'app://keyrec',
  'app://keyrec/',
  'app://keyrec/index.html',
  'app://keyrec/capture.html?mode=test#top',
  'APP://KEYREC/',
  'app://Keyrec/index.html',
]

const FOREIGN_URLS = [
  'https://example.com',
  'https://example.com/',
  'http://example.com/index.html',
  'http://127.0.0.1:62878/',
  // The dev server's origin counts only when it is configured, which production never does.
  'http://localhost:5173',
  'http://localhost:5173/',
  // Look-alikes of the app origin.
  'app://other',
  'app://keyrec.evil.test',
  'app://notkeyrec',
  'app://xkeyrec',
  'app://keyrec.',
  'app://sub.keyrec',
  'app://keyrec:8080',
  'app://keyrec:80/',
  'app://evil@keyrec',
  'app://user:pass@keyrec/',
  'app://keyrec@evil.test/',
  'app://keyrec:pass@evil.test/',
  'appx://keyrec',
  'app:keyrec',
  'app:///keyrec',
  'app://',
  'app:',
  'http://keyrec',
  'https://keyrec/',
  'ws://keyrec',
  // Other schemes a window of the app could end up on.
  'file:///C:/Program%20Files/KEYREC/resources/app.asar/out/renderer/index.html',
  'file://keyrec/index.html',
  'blob:app://keyrec/6f1c2d3e',
  'data:text/html,<h1>hi</h1>',
  'about:blank',
  'javascript:alert(1)',
  'devtools://devtools/bundled/devtools_app.html',
  'chrome://gpu',
  'chrome-extension://abcdefghijklmnopabcdefghijklmnop/page.html',
  // Not URLs at all.
  '',
  'null',
  'undefined',
  ' ',
  'not a url',
  '//keyrec',
  'keyrec',
  '/index.html',
]

const APP_PAGE = 'app://keyrec/index.html'
const FOREIGN_ORIGIN = 'http://127.0.0.1:62878/'

const isAppOrigin = createOriginMatcher([APP_ORIGIN])

/** What Chromium reports as the origin of a URL: scheme, host and a slash (`app://keyrec/`). */
function originOf(url: string): string {
  if (!URL.canParse(url)) return url
  const { protocol, host } = new URL(url)
  return `${protocol}//${host}/`
}

// The argument shapes below are the ones recorded on Electron 45.5.0 (see permissions.ts).

/** `details` of a `media` or `display-capture` request, `getUserMedia` / `getDisplayMedia`. */
function mediaRequest(url: string, overrides: object = {}): RequestDetails {
  return {
    isMainFrame: true,
    mediaTypes: ['audio'],
    requestingUrl: url,
    securityOrigin: originOf(url),
    ...overrides,
  }
}

/** `details` of any other request, for example notifications: no security origin, no media types. */
function plainRequest(url: string, overrides: object = {}): RequestDetails {
  return { isMainFrame: true, requestingUrl: url, ...overrides }
}

/** A check that carries `embeddingOrigin`, which a main frame gets too. */
function embeddedCheck(url: string, overrides: object = {}): CheckDetails {
  return { embeddingOrigin: originOf(url), isMainFrame: true, requestingUrl: url, ...overrides }
}

/** A `media` check made to decide whether device labels may be shown. */
function mediaCheck(url: string, overrides: object = {}): CheckDetails {
  return {
    isMainFrame: true,
    mediaType: 'audio',
    requestingUrl: url,
    securityOrigin: originOf(url),
    ...overrides,
  }
}

// Electron hands over the top-level page's WebContents, also when a sub frame asks. The policy must
// not trust it, so the fake always reports the app's page.
function topLevelPage(): WebContents {
  return { getURL: () => APP_PAGE } as unknown as WebContents
}

/** Runs a request handler and returns the answer it gave, asserting that it answered exactly once. */
function ask(
  handler: PermissionRequestHandler,
  permission: string,
  details: unknown,
  webContents: WebContents = topLevelPage(),
): boolean {
  const callback = vi.fn<(granted: boolean) => void>()
  handler(webContents, permission as RequestPermission, callback, details as RequestDetails)
  expect(callback).toHaveBeenCalledTimes(1)
  const answer = callback.mock.calls[0]?.[0]
  expect(typeof answer).toBe('boolean')
  return answer === true
}

/** Runs a check handler and returns its answer, asserting that it is a boolean. */
function checkOf(
  handler: PermissionCheckHandler,
  permission: string,
  requestingOrigin: unknown,
  details: unknown,
  webContents: WebContents | null = topLevelPage(),
): boolean {
  const answer = handler(
    webContents,
    permission as CheckPermission,
    requestingOrigin as string,
    details as CheckDetails,
  )
  expect(typeof answer).toBe('boolean')
  return answer
}

/** An object whose every property read throws, like a hostile or half-destroyed native object. */
function throwing(): object {
  return new Proxy(
    {},
    {
      get() {
        throw new Error('boom')
      },
    },
  )
}

// -- Origins -------------------------------------------------------------------------------------

// ARCH-08 owns the app origin (`APP_ORIGIN` of ./protocol.ts) and this policy has no copy of it:
// the security-permissions module hands the protocol's value to `createOriginMatcher`, and the
// module tests below show that a page on `app://keyrec` gets through the policy it installs.
describe('APP_ORIGIN and ALLOWED_PERMISSIONS', () => {
  it('pin the values of the plan (docs/plan/01 section 3 and 4)', () => {
    expect(APP_ORIGIN).toBe('app://keyrec')
    expect([...ALLOWED_PERMISSIONS].sort()).toEqual([...GRANTED_NAMES].sort())
  })
})

describe('the permission list of this test file', () => {
  it('names every permission of the pinned Electron, once', () => {
    expect(listsEveryElectronPermission).toBe(true)
    expect(handlersShareTheirNames).toBe(true)
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length)
  })
})

describe('createOriginMatcher', () => {
  it.each(APP_URLS)('matches %s', (url) => {
    expect(isAppOrigin(url)).toBe(true)
  })

  it.each(FOREIGN_URLS)('does not match %j', (url) => {
    expect(isAppOrigin(url)).toBe(false)
  })

  it.each([undefined, null, 42, true, {}, [], ['app://keyrec'], new String('app://keyrec')])(
    'does not match a value that is not a string (%o)',
    (value) => {
      expect(isAppOrigin(value)).toBe(false)
    },
  )

  it('compares scheme, host and port, and ignores path, query, fragment and letter case', () => {
    const matcher = createOriginMatcher(['http://localhost:5173'])
    expect(matcher('http://localhost:5173')).toBe(true)
    expect(matcher('http://localhost:5173/a/b?c=d#e')).toBe(true)
    expect(matcher('HTTP://LOCALHOST:5173/')).toBe(true)
    expect(matcher('http://localhost:5174/')).toBe(false)
    expect(matcher('https://localhost:5173/')).toBe(false)
    expect(matcher('http://127.0.0.1:5173/')).toBe(false)
    expect(matcher('http://localhost/')).toBe(false)
    expect(matcher('http://localhost:5173@evil.test/')).toBe(false)
  })

  it('accepts several origins, and none at all', () => {
    const matcher = createOriginMatcher([APP_ORIGIN, 'http://localhost:5173'])
    expect(matcher('app://keyrec/')).toBe(true)
    expect(matcher('http://localhost:5173/')).toBe(true)
    expect(matcher('http://localhost:5174/')).toBe(false)
    expect(createOriginMatcher([])('app://keyrec/')).toBe(false)
  })

  it.each([
    '',
    'not a url',
    'keyrec',
    'file:///',
    'about:blank',
    'data:text/plain,x',
    'app:',
    'app://u@keyrec',
  ])('refuses to be configured with %j, which is no origin with a host', (origin) => {
    expect(() => createOriginMatcher([origin])).toThrow(/scheme and a host/)
  })
})

// -- The matrix: every permission x every origin ---------------------------------------------------

describe('setPermissionRequestHandler, every permission x every origin', () => {
  const handler = createPermissionRequestHandler(isAppOrigin)

  it.each(ALL_NAMES)(
    '%j is granted only when it is media or display-capture and the page is the app',
    (permission) => {
      const granted = GRANTED_NAMES.has(permission)
      for (const url of [...APP_URLS, ...FOREIGN_URLS]) {
        const expected = granted && APP_URLS.includes(url)
        // `media` requests carry a security origin and media types, the others do not.
        for (const details of [mediaRequest(url), plainRequest(url)]) {
          expect(ask(handler, permission, details), `${permission} from ${url}`).toBe(expected)
          expect(
            isPermissionRequestAllowed(permission, details, isAppOrigin),
            `${permission} from ${url} (decision)`,
          ).toBe(expected)
        }
      }
    },
  )
})

describe('setPermissionCheckHandler, every permission x every origin', () => {
  const handler = createPermissionCheckHandler(isAppOrigin)

  it.each(ALL_NAMES)(
    '%j is granted only when it is media or display-capture and the page is the app',
    (permission) => {
      const granted = GRANTED_NAMES.has(permission)
      for (const url of [...APP_URLS, ...FOREIGN_URLS]) {
        const expected = granted && APP_URLS.includes(url)
        // Chromium sends the origin with a trailing slash. Both forms must give the same answer.
        for (const requestingOrigin of [originOf(url), url]) {
          for (const details of [embeddedCheck(url), mediaCheck(url)]) {
            expect(
              checkOf(handler, permission, requestingOrigin, details),
              `${permission} from ${url} as ${requestingOrigin}`,
            ).toBe(expected)
            expect(
              isPermissionCheckAllowed(permission, requestingOrigin, details, isAppOrigin),
              `${permission} from ${url} as ${requestingOrigin} (decision)`,
            ).toBe(expected)
          }
        }
      }
    },
  )
})

describe('the dev server origin', () => {
  const dev = createOriginMatcher([APP_ORIGIN, 'http://localhost:5173'])
  const request = createPermissionRequestHandler(dev)
  const check = createPermissionCheckHandler(dev)

  it.each([
    ['media', 'http://localhost:5173/', true],
    ['display-capture', 'http://localhost:5173/capture.html', true],
    ['media', 'app://keyrec/', true],
    ['notifications', 'http://localhost:5173/', false],
    ['media', 'http://localhost:5174/', false],
    ['media', 'https://localhost:5173/', false],
    ['media', 'http://127.0.0.1:5173/', false],
    ['media', 'http://localhost:5173@evil.test/', false],
    ['display-capture', 'http://evil.test/?http://localhost:5173', false],
  ])('%s from %s: %s', (permission, url, expected) => {
    expect(ask(request, permission, mediaRequest(url))).toBe(expected)
    expect(checkOf(check, permission, originOf(url), embeddedCheck(url))).toBe(expected)
  })

  it('is refused by the production matcher', () => {
    const production = createPermissionRequestHandler(isAppOrigin)
    expect(ask(production, 'media', mediaRequest('http://localhost:5173/'))).toBe(false)
  })
})

// -- Requests ------------------------------------------------------------------------------------

describe('createPermissionRequestHandler', () => {
  const handler = createPermissionRequestHandler(isAppOrigin)

  it('grants microphone, camera and screen capture to the main frame of the app', () => {
    expect(ask(handler, 'media', mediaRequest(APP_PAGE, { mediaTypes: ['audio'] }))).toBe(true)
    expect(ask(handler, 'media', mediaRequest(APP_PAGE, { mediaTypes: ['video'] }))).toBe(true)
    expect(
      ask(handler, 'display-capture', mediaRequest(APP_PAGE, { mediaTypes: ['audio', 'video'] })),
    ).toBe(true)
  })

  it('denies the same requests from a foreign page', () => {
    expect(ask(handler, 'media', mediaRequest(FOREIGN_ORIGIN))).toBe(false)
    expect(ask(handler, 'display-capture', mediaRequest(FOREIGN_ORIGIN))).toBe(false)
  })

  it('denies a foreign iframe although Electron reports the app page as its WebContents', () => {
    const details = mediaRequest(FOREIGN_ORIGIN, { isMainFrame: false })
    expect(ask(handler, 'media', details, topLevelPage())).toBe(false)
    expect(ask(handler, 'display-capture', details, topLevelPage())).toBe(false)
  })

  it('denies an iframe of the app too, because the app has no frames', () => {
    const details = mediaRequest('app://keyrec/other.html', { isMainFrame: false })
    expect(ask(handler, 'media', details)).toBe(false)
  })

  it('does not look at the WebContents at all', () => {
    const getURL = vi.fn(() => APP_PAGE)
    const webContents = { getURL } as unknown as WebContents
    expect(ask(handler, 'media', mediaRequest(FOREIGN_ORIGIN), webContents)).toBe(false)
    expect(ask(handler, 'media', mediaRequest(APP_PAGE), webContents)).toBe(true)
    expect(getURL).not.toHaveBeenCalled()
    expect(ask(handler, 'media', mediaRequest(APP_PAGE), undefined as unknown as WebContents)).toBe(
      true,
    )
  })

  it.each([
    ['requesting URL', { requestingUrl: FOREIGN_ORIGIN }],
    ['security origin', { securityOrigin: FOREIGN_ORIGIN }],
    ['security origin, set to nothing useful', { securityOrigin: 'null' }],
    ['security origin, set to a non-string', { securityOrigin: null }],
    ['main frame flag, false', { isMainFrame: false }],
    ['main frame flag, missing', { isMainFrame: undefined }],
    ['main frame flag, "true"', { isMainFrame: 'true' }],
    ['main frame flag, 1', { isMainFrame: 1 }],
    ['requesting URL, missing', { requestingUrl: undefined }],
    ['requesting URL, not a string', { requestingUrl: new URL(APP_PAGE) }],
  ])('denies when one signal disagrees: %s', (_label, overrides) => {
    expect(ask(handler, 'media', mediaRequest(APP_PAGE, overrides))).toBe(false)
  })

  it('grants when the security origin is absent, as it is for permissions without media', () => {
    expect(ask(handler, 'media', plainRequest(APP_PAGE))).toBe(true)
  })

  it.each([undefined, null, 42, 'app://keyrec/', true, [], () => true])(
    'denies, without throwing, when the details are %o',
    (details) => {
      expect(ask(handler, 'media', details)).toBe(false)
    },
  )

  it('denies, without throwing, when reading the details throws', () => {
    expect(ask(handler, 'media', throwing())).toBe(false)
    expect(ask(handler, 'display-capture', throwing())).toBe(false)
  })

  it.each([undefined, null, 42, {}, ['media'], () => 'media'])(
    'denies a permission that is not a string (%o)',
    (permission) => {
      expect(ask(handler, permission as string, mediaRequest(APP_PAGE))).toBe(false)
    },
  )

  describe('reporting', () => {
    it('reports a denied request, with the scheme and host of the page but nothing more', () => {
      const onRequestDenied = vi.fn<(denied: DeniedRequest) => void>()
      const reporting = createPermissionRequestHandler(isAppOrigin, onRequestDenied)
      const url = 'https://user:secret@example.com:8443/private/path?token=abc#frag'

      expect(ask(reporting, 'notifications', plainRequest(url))).toBe(false)

      expect(onRequestDenied).toHaveBeenCalledExactlyOnceWith({
        permission: 'notifications',
        origin: 'https://example.com:8443',
      })
    })

    it('reports the app page asking for a permission the app does not have', () => {
      const onRequestDenied = vi.fn<(denied: DeniedRequest) => void>()
      const reporting = createPermissionRequestHandler(isAppOrigin, onRequestDenied)
      ask(reporting, 'geolocation', plainRequest(APP_PAGE))
      expect(onRequestDenied).toHaveBeenCalledExactlyOnceWith({
        permission: 'geolocation',
        origin: 'app://keyrec',
      })
    })

    it('describes a permission that is not a string without choking on it', () => {
      const onRequestDenied = vi.fn<(denied: DeniedRequest) => void>()
      const reporting = createPermissionRequestHandler(isAppOrigin, onRequestDenied)
      expect(ask(reporting, Symbol('media') as unknown as string, plainRequest(APP_PAGE))).toBe(
        false,
      )
      expect(onRequestDenied).toHaveBeenCalledExactlyOnceWith({
        permission: '(not a string)',
        origin: 'app://keyrec',
      })
    })

    it('does not report a granted request', () => {
      const onRequestDenied = vi.fn<(denied: DeniedRequest) => void>()
      const reporting = createPermissionRequestHandler(isAppOrigin, onRequestDenied)
      expect(ask(reporting, 'media', mediaRequest(APP_PAGE))).toBe(true)
      expect(onRequestDenied).not.toHaveBeenCalled()
    })

    it.each([
      ['has no usable URL', undefined, '(none)'],
      ['has a URL that is no URL', { isMainFrame: true, requestingUrl: 'not a url' }, '(none)'],
      ['has a URL without a host', plainRequest('about:blank'), 'about:'],
    ])('reports a request whose page %s', (_label, details, origin) => {
      const onRequestDenied = vi.fn<(denied: DeniedRequest) => void>()
      ask(createPermissionRequestHandler(isAppOrigin, onRequestDenied), 'media', details)
      expect(onRequestDenied).toHaveBeenCalledExactlyOnceWith({ permission: 'media', origin })
    })

    it('answers before it reports, and a reporter that throws changes nothing', () => {
      const answers: string[] = []
      const onRequestDenied = vi.fn(() => {
        answers.push('reported')
        throw new Error('log is broken')
      })
      const reporting = createPermissionRequestHandler(isAppOrigin, onRequestDenied)
      const callback = vi.fn((granted: boolean) => answers.push(`answered ${String(granted)}`))

      expect(() => {
        reporting(topLevelPage(), 'notifications', callback, plainRequest(FOREIGN_ORIGIN))
      }).not.toThrow()

      expect(callback).toHaveBeenCalledExactlyOnceWith(false)
      expect(answers).toEqual(['answered false', 'reported'])
    })

    it('survives details that throw when it reports', () => {
      const onRequestDenied = vi.fn<(denied: DeniedRequest) => void>()
      const reporting = createPermissionRequestHandler(isAppOrigin, onRequestDenied)
      expect(ask(reporting, 'media', throwing())).toBe(false)
      expect(onRequestDenied).not.toHaveBeenCalled()
    })
  })
})

// -- Checks --------------------------------------------------------------------------------------

describe('createPermissionCheckHandler', () => {
  const handler = createPermissionCheckHandler(isAppOrigin)

  it('grants the checks Chromium makes for getUserMedia, enumerateDevices and getDisplayMedia', () => {
    const origin = 'app://keyrec/'
    expect(checkOf(handler, 'media', origin, embeddedCheck(APP_PAGE))).toBe(true)
    expect(checkOf(handler, 'media', origin, mediaCheck(APP_PAGE))).toBe(true)
    expect(checkOf(handler, 'media', origin, mediaCheck(APP_PAGE, { mediaType: 'video' }))).toBe(
      true,
    )
    expect(checkOf(handler, 'media', origin, mediaCheck(APP_PAGE, { mediaType: 'unknown' }))).toBe(
      true,
    )
    expect(checkOf(handler, 'display-capture', origin, embeddedCheck(APP_PAGE))).toBe(true)
  })

  it('denies the checks that Chromium makes next to them, which hide what the app does not use', () => {
    const origin = 'app://keyrec/'
    for (const permission of ['speaker-selection', 'notifications', 'clipboard-sanitized-write']) {
      expect(checkOf(handler, permission, origin, embeddedCheck(APP_PAGE))).toBe(false)
    }
  })

  it('denies a foreign page, whatever the WebContents says', () => {
    expect(checkOf(handler, 'media', FOREIGN_ORIGIN, embeddedCheck(FOREIGN_ORIGIN))).toBe(false)
    expect(checkOf(handler, 'media', FOREIGN_ORIGIN, mediaCheck(FOREIGN_ORIGIN))).toBe(false)
  })

  it('denies a foreign iframe inside the app page', () => {
    const details = embeddedCheck(FOREIGN_ORIGIN, {
      embeddingOrigin: 'app://keyrec/',
      isMainFrame: false,
    })
    expect(checkOf(handler, 'media', FOREIGN_ORIGIN, details, topLevelPage())).toBe(false)
    expect(checkOf(handler, 'display-capture', FOREIGN_ORIGIN, details, topLevelPage())).toBe(false)
  })

  it('denies an iframe of the app and an app page embedded in a foreign page', () => {
    expect(
      checkOf(
        handler,
        'media',
        'app://keyrec/',
        embeddedCheck('app://keyrec/x', { isMainFrame: false }),
      ),
    ).toBe(false)
    expect(
      checkOf(
        handler,
        'media',
        'app://keyrec/',
        embeddedCheck(APP_PAGE, { embeddingOrigin: FOREIGN_ORIGIN }),
      ),
    ).toBe(false)
  })

  it('answers the same whether Electron passes a WebContents or null', () => {
    expect(checkOf(handler, 'media', 'app://keyrec/', embeddedCheck(APP_PAGE), null)).toBe(true)
    expect(checkOf(handler, 'media', FOREIGN_ORIGIN, embeddedCheck(FOREIGN_ORIGIN), null)).toBe(
      false,
    )
  })

  it('denies a check that is not made on behalf of a document (no requesting URL)', () => {
    const details = { isMainFrame: true, embeddingOrigin: 'app://keyrec/' }
    expect(checkOf(handler, 'media', 'app://keyrec/', details)).toBe(false)
  })

  describe('when every signal Electron can send is present', () => {
    // The origin, the URL, the security origin and the embedding origin all name the app, and the
    // frame is the main frame. Changing any single one of them has to be enough to deny.
    const everySignal = (overrides: object = {}): CheckDetails => ({
      ...embeddedCheck(APP_PAGE),
      ...mediaCheck(APP_PAGE),
      ...overrides,
    })

    it('grants when they all agree', () => {
      expect(checkOf(handler, 'media', 'app://keyrec/', everySignal())).toBe(true)
    })

    it.each([
      ['requesting origin', FOREIGN_ORIGIN, {}],
      ['requesting origin, empty', '', {}],
      ['requesting origin, "null"', 'null', {}],
      ['requesting origin, missing', undefined, {}],
      ['requesting origin, not a string', 42, {}],
      ['requesting URL', 'app://keyrec/', { requestingUrl: FOREIGN_ORIGIN }],
      ['requesting URL, missing', 'app://keyrec/', { requestingUrl: undefined }],
      ['security origin', 'app://keyrec/', { securityOrigin: FOREIGN_ORIGIN }],
      ['security origin, not a string', 'app://keyrec/', { securityOrigin: null }],
      ['embedding origin', 'app://keyrec/', { embeddingOrigin: FOREIGN_ORIGIN }],
      ['embedding origin, not a string', 'app://keyrec/', { embeddingOrigin: 7 }],
      ['main frame flag, false', 'app://keyrec/', { isMainFrame: false }],
      ['main frame flag, missing', 'app://keyrec/', { isMainFrame: undefined }],
      ['main frame flag, "true"', 'app://keyrec/', { isMainFrame: 'true' }],
    ])('denies when one signal disagrees: %s', (_label, requestingOrigin, overrides) => {
      expect(checkOf(handler, 'media', requestingOrigin, everySignal(overrides))).toBe(false)
    })
  })

  it.each([undefined, null, 42, 'app://keyrec/', true, [], () => true])(
    'denies, without throwing, when the details are %o',
    (details) => {
      expect(checkOf(handler, 'media', 'app://keyrec/', details)).toBe(false)
    },
  )

  it('denies, without throwing, when reading the details throws', () => {
    expect(checkOf(handler, 'media', 'app://keyrec/', throwing())).toBe(false)
  })

  it.each([undefined, null, 42, {}, ['media'], () => 'media'])(
    'denies a permission that is not a string (%o)',
    (permission) => {
      expect(checkOf(handler, permission as string, 'app://keyrec/', embeddedCheck(APP_PAGE))).toBe(
        false,
      )
    },
  )
})

// -- Devices -------------------------------------------------------------------------------------

describe('denyDevicePermission', () => {
  it.each(['hid', 'serial', 'usb'] as const)(
    'denies %s devices of the app and of anyone else',
    (deviceType) => {
      for (const origin of ['app://keyrec', 'app://keyrec/', FOREIGN_ORIGIN, '', 'null']) {
        const details = { deviceType, origin, device: {} } as unknown as Parameters<
          typeof denyDevicePermission
        >[0]
        expect(denyDevicePermission(details)).toBe(false)
      }
    },
  )

  it('denies when it gets no details at all', () => {
    expect(denyDevicePermission(undefined as never)).toBe(false)
  })
})

// -- Installation --------------------------------------------------------------------------------

function fakePermissionSession() {
  return electron.makeSession()
}

/** The handlers that were installed, failing the test when one is missing or was cleared (null). */
function installedOn(target: ReturnType<typeof fakePermissionSession>) {
  const request = target.setPermissionRequestHandler.mock.calls.at(-1)?.[0]
  const check = target.setPermissionCheckHandler.mock.calls.at(-1)?.[0]
  const device = target.setDevicePermissionHandler.mock.calls.at(-1)?.[0]
  if (!request || !check || !device) throw new Error('a handler was not installed')
  return { request, check, device }
}

describe('installPermissionPolicy', () => {
  it('sets the request, check and device handlers once each', () => {
    const target = fakePermissionSession()
    installPermissionPolicy(target, { isAppOrigin })
    expect(target.setPermissionRequestHandler).toHaveBeenCalledOnce()
    expect(target.setPermissionCheckHandler).toHaveBeenCalledOnce()
    expect(target.setDevicePermissionHandler).toHaveBeenCalledOnce()
  })

  it('installs handlers that apply the policy', () => {
    const target = fakePermissionSession()
    installPermissionPolicy(target, { isAppOrigin })
    const { request, check, device } = installedOn(target)

    expect(ask(request, 'media', mediaRequest(APP_PAGE))).toBe(true)
    expect(ask(request, 'notifications', plainRequest(APP_PAGE))).toBe(false)
    expect(ask(request, 'media', mediaRequest(FOREIGN_ORIGIN))).toBe(false)
    expect(checkOf(check, 'display-capture', 'app://keyrec/', embeddedCheck(APP_PAGE))).toBe(true)
    expect(checkOf(check, 'geolocation', 'app://keyrec/', embeddedCheck(APP_PAGE))).toBe(false)
    expect(device({ deviceType: 'usb', origin: 'app://keyrec', device: {} as never })).toBe(false)
  })

  it('hands the reporter to the request handler', () => {
    const target = fakePermissionSession()
    const onRequestDenied = vi.fn<(denied: DeniedRequest) => void>()
    installPermissionPolicy(target, { isAppOrigin, onRequestDenied })
    ask(installedOn(target).request, 'midi', plainRequest(APP_PAGE))
    expect(onRequestDenied).toHaveBeenCalledExactlyOnceWith({
      permission: 'midi',
      origin: 'app://keyrec',
    })
  })
})

describe('createSessionGuard', () => {
  it('installs the policy on a session once, however often the session is passed in', () => {
    const guard = createSessionGuard({ isAppOrigin })
    const target = fakePermissionSession()
    guard(target)
    guard(target)
    guard(target)
    expect(target.setPermissionRequestHandler).toHaveBeenCalledOnce()
    expect(target.setPermissionCheckHandler).toHaveBeenCalledOnce()
    expect(target.setDevicePermissionHandler).toHaveBeenCalledOnce()
  })

  it('installs it on every different session', () => {
    const guard = createSessionGuard({ isAppOrigin })
    const [first, second] = [fakePermissionSession(), fakePermissionSession()]
    guard(first)
    guard(second)
    expect(first.setPermissionRequestHandler).toHaveBeenCalledOnce()
    expect(second.setPermissionRequestHandler).toHaveBeenCalledOnce()
  })

  it('tries again for a session whose installation failed', () => {
    const guard = createSessionGuard({ isAppOrigin })
    const target = fakePermissionSession()
    target.setPermissionCheckHandler.mockImplementationOnce(() => {
      throw new Error('session is going away')
    })
    expect(() => {
      guard(target)
    }).toThrow('session is going away')
    guard(target)
    expect(target.setPermissionRequestHandler).toHaveBeenCalledTimes(2)
    expect(target.setPermissionCheckHandler).toHaveBeenCalledTimes(2)
    expect(target.setDevicePermissionHandler).toHaveBeenCalledOnce()
  })
})

// -- The main-process module ---------------------------------------------------------------------

describe('the security-permissions module', () => {
  beforeEach(() => {
    vi.resetModules()
    electron.state.sessionCreated = []
    electron.state.defaultSession = electron.makeSession()
    electron.state.defaultSessionCreated = false
    electron.app.isPackaged = false
    electron.app.whenReady.mockReset().mockResolvedValue(undefined)
    electron.app.on.mockClear()
    electron.app.exit.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  /** Loads the module and runs it the way src/main/index.ts does, through the real lifecycle. */
  async function start() {
    const { runLifecycle } = await import('../lifecycle')
    const { default: securityPermissions } = await import('../modules/security-permissions')
    await runLifecycle({ './modules/security-permissions.ts': { default: securityPermissions } })
    return securityPermissions
  }

  function defaultHandlers() {
    return installedOn(electron.state.defaultSession)
  }

  it('is a valid main-process module that runs before the ordinary ones', async () => {
    const { collectModules, DEFAULT_ORDER } = await import('../lifecycle')
    const { default: securityPermissions } = await import('../modules/security-permissions')
    const [only] = collectModules({
      './modules/security-permissions.ts': { default: securityPermissions },
    })
    expect(only?.name).toBe('security-permissions')
    expect(only?.order).toBeLessThan(DEFAULT_ORDER)
  })

  it('installs the policy on the default session when the lifecycle runs it', async () => {
    await start()

    expect(electron.app.exit).not.toHaveBeenCalled()
    const { request, check, device } = defaultHandlers()
    expect(ask(request, 'media', mediaRequest(APP_PAGE))).toBe(true)
    expect(ask(request, 'display-capture', mediaRequest(APP_PAGE))).toBe(true)
    expect(ask(request, 'notifications', plainRequest(APP_PAGE))).toBe(false)
    expect(ask(request, 'media', mediaRequest(FOREIGN_ORIGIN))).toBe(false)
    expect(checkOf(check, 'media', 'app://keyrec/', embeddedCheck(APP_PAGE))).toBe(true)
    expect(checkOf(check, 'media', FOREIGN_ORIGIN, embeddedCheck(FOREIGN_ORIGIN))).toBe(false)
    expect(device({ deviceType: 'hid', origin: 'app://keyrec', device: {} as never })).toBe(false)
  })

  it('installs it once on the default session, which the event and the ready hook both find', async () => {
    await start()
    const target = electron.state.defaultSession
    expect(target.setPermissionRequestHandler).toHaveBeenCalledOnce()
    expect(target.setPermissionCheckHandler).toHaveBeenCalledOnce()
    expect(target.setDevicePermissionHandler).toHaveBeenCalledOnce()
  })

  it('listens for new sessions from init on, before the app is ready', async () => {
    let becomeReady: () => void = () => undefined
    electron.app.whenReady.mockReturnValue(
      new Promise<void>((resolve) => {
        becomeReady = resolve
      }),
    )
    const running = start()
    await vi.waitFor(() => {
      expect(electron.app.on).toHaveBeenCalledExactlyOnceWith(
        'session-created',
        expect.any(Function),
      )
    })
    expect(electron.state.defaultSession.setPermissionRequestHandler).not.toHaveBeenCalled()
    becomeReady()
    await running
    expect(electron.state.defaultSession.setPermissionRequestHandler).toHaveBeenCalledOnce()
  })

  it('protects a session created later, once, and leaves the others alone', async () => {
    await start()
    const [listener] = electron.state.sessionCreated
    if (listener === undefined) throw new Error('no session-created listener')

    const partition = electron.makeSession()
    listener(partition)
    listener(partition)

    expect(partition.setPermissionRequestHandler).toHaveBeenCalledOnce()
    const { request } = installedOn(partition)
    expect(ask(request, 'notifications', plainRequest(APP_PAGE))).toBe(false)
    expect(electron.state.defaultSession.setPermissionRequestHandler).toHaveBeenCalledOnce()
  })

  it('refuses to guard anything when ready runs without init', async () => {
    const { default: securityPermissions } = await import('../modules/security-permissions')
    expect(() => securityPermissions.ready?.()).toThrow(/before init/)
    expect(electron.state.defaultSession.setPermissionRequestHandler).not.toHaveBeenCalled()
  })

  it('logs a denied request (ARCH-20 logger), naming the permission and the origin only', async () => {
    await start()
    // Imported after `start`: the modules are reset for each test, so this is the hub the module logs to.
    const { defaultHub } = await import('../log/logger')
    const { MemorySink } = await import('../log/sinks')
    const sink = new MemorySink()
    const removeSink = defaultHub.addSink(sink)
    try {
      const { request, check } = defaultHandlers()
      const denials = () => sink.records.filter((record) => record.scope === 'security.permissions')

      ask(request, 'notifications', plainRequest('app://keyrec/private/page?token=secret'))
      expect(denials()).toEqual([
        expect.objectContaining({
          level: 'warn',
          msg: 'A permission request was denied',
          data: { permission: 'notifications', origin: 'app://keyrec' },
        }),
      ])

      sink.records.length = 0
      ask(request, 'media', mediaRequest(APP_PAGE))
      checkOf(check, 'notifications', 'app://keyrec/', embeddedCheck(APP_PAGE))
      expect(denials()).toEqual([])
      expect(console.warn).not.toHaveBeenCalled()
    } finally {
      removeSink()
    }
  })

  describe('the dev server origin', () => {
    const DEV_URL = 'http://localhost:5173'

    it('counts in development', async () => {
      vi.stubEnv('DEV', true)
      vi.stubEnv('ELECTRON_RENDERER_URL', DEV_URL)
      await start()
      const { request, check } = defaultHandlers()
      expect(ask(request, 'media', mediaRequest(`${DEV_URL}/`))).toBe(true)
      expect(checkOf(check, 'display-capture', `${DEV_URL}/`, embeddedCheck(`${DEV_URL}/`))).toBe(
        true,
      )
      expect(ask(request, 'media', mediaRequest('app://keyrec/'))).toBe(true)
      expect(ask(request, 'notifications', plainRequest(`${DEV_URL}/`))).toBe(false)
      expect(ask(request, 'media', mediaRequest('http://localhost:5174/'))).toBe(false)
    })

    it('does not count in a production build, whatever the environment says', async () => {
      vi.stubEnv('DEV', false)
      vi.stubEnv('ELECTRON_RENDERER_URL', DEV_URL)
      await start()
      const { request, check } = defaultHandlers()
      expect(ask(request, 'media', mediaRequest(`${DEV_URL}/`))).toBe(false)
      expect(checkOf(check, 'media', `${DEV_URL}/`, embeddedCheck(`${DEV_URL}/`))).toBe(false)
      expect(ask(request, 'media', mediaRequest('app://keyrec/'))).toBe(true)
    })

    it.each([undefined, ''])('is not needed when the variable is %j', async (value) => {
      vi.stubEnv('DEV', true)
      vi.stubEnv('ELECTRON_RENDERER_URL', value)
      await start()
      expect(electron.app.exit).not.toHaveBeenCalled()
      const { request } = defaultHandlers()
      expect(ask(request, 'media', mediaRequest(APP_PAGE))).toBe(true)
      expect(ask(request, 'media', mediaRequest(`${DEV_URL}/`))).toBe(false)
    })

    it('stops the app instead of running with a policy nobody can read', async () => {
      vi.stubEnv('DEV', true)
      vi.stubEnv('ELECTRON_RENDERER_URL', 'not a url')
      await start()
      expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(1)
      expect(electron.state.defaultSession.setPermissionRequestHandler).not.toHaveBeenCalled()
    })
  })
})
