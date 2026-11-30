import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  ALLOWED_PERMISSIONS,
  createOriginMatcher,
  createPermissionCheckHandler,
  createPermissionRequestHandler,
  createSessionGuard,
  denyDevicePermission,
  installPermissionPolicy,
  type PermissionCheckHandler,
  type PermissionRequestHandler,
  type PermissionSession,
} from '../../../src/main/security/permissions'
import { APP_ORIGIN } from '../../../src/main/security/protocol'
import { EXPECTED_PERMISSIONS } from './policy'

// ARCH-18, item 5 of the Electron security checklist (docs/plan/01-architecture-security.md, section
// 4): the session answers `media` and `display-capture` for the main frame of an app page, and denies
// everything else, whatever the permission is called and whoever asks. Electron grants every request
// when no handler is set, so this is what stands between a page and the notification, geolocation, USB
// and clipboard prompts of the OS.
//
// permissions.ts imports Electron for its types only, so nothing is mocked. The wiring (a handler on
// every session that Electron makes) is wiring.test.ts, and that the display-media handler of CAP-05
// has one place is source-policy.test.ts.

const APP_PAGE = `${APP_ORIGIN}/index.html`
const isAppOrigin = createOriginMatcher([APP_ORIGIN])

// ---------------------------------------------------------------------------------------------------
// Every permission name of the pinned Electron, read from its typings, so that a name that an upgrade
// adds is in the matrix without anyone remembering to add it.
// ---------------------------------------------------------------------------------------------------

function electronPermissionNames(): string[] {
  const typings = readFileSync(
    join(dirname(createRequire(import.meta.url).resolve('electron/package.json')), 'electron.d.ts'),
    'utf8',
  )
  const union =
    /setPermissionRequestHandler\(handler: \(\(webContents: WebContents, permission: ([^,]+?), callback:/u.exec(
      typings,
    )?.[1]
  return [...(union ?? '').matchAll(/'([^']+)'/gu)].map((match) => match[1] ?? '')
}

const ELECTRON_PERMISSIONS = electronPermissionNames()

// Names that Electron does not report, but that a caller could send. None may match by accident.
const ODD_PERMISSIONS: unknown[] = [
  '',
  ' media',
  'media ',
  'MEDIA',
  'Display-Capture',
  'media\0',
  'media,display-capture',
  '__proto__',
  'constructor',
  'toString',
  'hasOwnProperty',
  undefined,
  null,
  0,
  true,
  {},
  ['media'],
  Symbol('media'),
]

interface Frame {
  readonly isMainFrame?: unknown
  readonly requestingUrl?: unknown
  readonly securityOrigin?: unknown
  readonly embeddingOrigin?: unknown
}

const mainFrame: Frame = {
  isMainFrame: true,
  requestingUrl: APP_PAGE,
  securityOrigin: `${APP_ORIGIN}/`,
}

/** What the request handler answers, and how often it answered. */
function requested(
  permission: unknown,
  details: unknown,
): { granted: boolean; answers: boolean[] } {
  const answers: boolean[] = []
  const handler: PermissionRequestHandler = createPermissionRequestHandler(isAppOrigin)
  handler(
    undefined as never,
    permission as never,
    (granted) => answers.push(granted),
    details as never,
  )
  return { granted: answers[0] === true, answers }
}

function checked(permission: unknown, origin: unknown, details: unknown): boolean {
  const handler: PermissionCheckHandler = createPermissionCheckHandler(isAppOrigin)
  return handler(null, permission as never, origin as never, details as never)
}

const checkFrame = (frame: Frame): Frame => ({ ...frame, embeddingOrigin: `${APP_ORIGIN}/` })

describe('SEC-05 the permissions that a page of the app may use', () => {
  it('reads the permission names of the installed Electron, so that the matrix below is complete', () => {
    expect(ELECTRON_PERMISSIONS.length).toBeGreaterThan(30)
    for (const name of [
      'media',
      'display-capture',
      'notifications',
      'geolocation',
      'clipboard-read',
      'hid',
      'usb',
      'serial',
      'openExternal',
    ]) {
      expect(ELECTRON_PERMISSIONS, name).toContain(name)
    }
  })

  it('is exactly media and display-capture', () => {
    expect([...ALLOWED_PERMISSIONS].sort()).toEqual([...EXPECTED_PERMISSIONS].sort())
  })

  describe('requests (setPermissionRequestHandler)', () => {
    it.each(ELECTRON_PERMISSIONS.map((name) => [name] as const))(
      'from the main frame of an app page, %s is granted only if it is media or display-capture',
      (name) => {
        expect(requested(name, mainFrame).granted).toBe(EXPECTED_PERMISSIONS.includes(name))
      },
    )

    it('grants nothing that is not exactly a permission of the list, however it is spelled', () => {
      for (const permission of ODD_PERMISSIONS) {
        expect(requested(permission, mainFrame).granted, String(permission)).toBe(false)
      }
    })

    it.each([
      ['another host', 'https://evil.example/'],
      ['a host that starts with the app host', 'app://keyrec.evil.example/'],
      ['the app host as a user name', 'app://keyrec@evil.example/'],
      ['credentials on the app host', 'app://user:pw@keyrec/'],
      ['another port', 'app://keyrec:8080/'],
      ['another scheme', 'https://keyrec/'],
      ['the dev server of a build that has none', 'http://localhost:5173/'],
      ['a file', 'file:///C:/Users/someone/page.html'],
      ['about:blank', 'about:blank'],
      ['a data URL', 'data:text/html,<script>1</script>'],
      ['a blob', 'blob:app://keyrec/5d1c6e0a-0d0b-4a6c-9c55-0d1f9a1a7c11'],
      ['a javascript URL', 'javascript:1'],
      ['devtools', 'devtools://devtools/bundled/inspector.html'],
      ['an extension', 'chrome-extension://abcdefgh/page.html'],
      ['an empty URL', ''],
      ['text that is not a URL', 'not a url'],
    ])('does not grant media or display-capture to %s', (_label, url) => {
      for (const permission of EXPECTED_PERMISSIONS) {
        const asked = { ...mainFrame, requestingUrl: url, securityOrigin: url }
        expect(
          requested(permission, asked).granted,
          `${permission}: the frame URL and its origin`,
        ).toBe(false)
        expect(
          requested(permission, { ...mainFrame, securityOrigin: url }).granted,
          `${permission}: the origin`,
        ).toBe(false)
        expect(
          requested(permission, { ...mainFrame, requestingUrl: url }).granted,
          `${permission}: the URL`,
        ).toBe(false)
        expect(
          requested(permission, { ...mainFrame, embeddingOrigin: url }).granted,
          `${permission}: the embedder`,
        ).toBe(false)
      }
    })

    it('does not grant a frame inside a page, even an app frame: the app has no frames', () => {
      for (const permission of EXPECTED_PERMISSIONS) {
        expect(requested(permission, { ...mainFrame, isMainFrame: false }).granted).toBe(false)
        expect(requested(permission, { ...mainFrame, isMainFrame: undefined }).granted).toBe(false)
        expect(requested(permission, { ...mainFrame, isMainFrame: 'true' }).granted).toBe(false)
      }
    })

    it('refuses what it cannot read: no details, details of the wrong shape, getters that throw', () => {
      const throwing = {
        get isMainFrame(): boolean {
          throw new Error('frame is gone')
        },
      }
      const unreadable: [string, unknown][] = [
        ['undefined', undefined],
        ['null', null],
        ['a number', 0],
        ['a string', 'app://keyrec/'],
        ['an array', []],
        ['an empty object', {}],
        ['a getter that throws', throwing],
      ]
      for (const [label, details] of unreadable) {
        expect(requested('media', details).granted, label).toBe(false)
      }
    })

    it('answers every request exactly once, because a request that is never answered hangs the page', () => {
      const cases: [unknown, unknown][] = [
        ['media', mainFrame],
        ['media', undefined],
        ['notifications', mainFrame],
        [undefined, mainFrame],
        ['media', { ...mainFrame, requestingUrl: 'https://evil.example/' }],
      ]
      for (const [permission, details] of cases) {
        expect(requested(permission, details).answers, String(permission)).toHaveLength(1)
      }
    })

    it('answers before it reports, so that a log that throws cannot keep the answer back', () => {
      const answers: boolean[] = []
      const handler = createPermissionRequestHandler(isAppOrigin, () => {
        throw new Error('the log is broken')
      })
      expect(() => {
        handler(
          undefined as never,
          'notifications',
          (granted) => answers.push(granted),
          mainFrame as never,
        )
      }).not.toThrow()
      expect(answers).toEqual([false])
    })
  })

  describe('checks (setPermissionCheckHandler)', () => {
    // Chromium asks far more often than it requests, for example before it shows device labels.
    it.each(ELECTRON_PERMISSIONS.map((name) => [name] as const))(
      'for the main frame of an app page, %s is true only if it is media or display-capture',
      (name) => {
        expect(checked(name, `${APP_ORIGIN}/`, checkFrame(mainFrame))).toBe(
          EXPECTED_PERMISSIONS.includes(name),
        )
      },
    )

    it('is false for a name that is not exactly one of the list', () => {
      for (const permission of ODD_PERMISSIONS) {
        expect(
          checked(permission, `${APP_ORIGIN}/`, checkFrame(mainFrame)),
          String(permission),
        ).toBe(false)
      }
    })

    it.each([
      'https://evil.example/',
      'app://keyrec.evil.example/',
      'app://keyrec@evil.example/',
      'app://keyrec:8080/',
      'http://localhost:5173/',
      'file:///C:/page.html',
      'about:blank',
      '',
      undefined,
      null,
    ])('is false for the requesting origin %j', (origin) => {
      for (const permission of EXPECTED_PERMISSIONS) {
        expect(checked(permission, origin, checkFrame(mainFrame)), permission).toBe(false)
        expect(
          checked(
            permission,
            `${APP_ORIGIN}/`,
            checkFrame({ ...mainFrame, requestingUrl: origin }),
          ),
          `${permission}: the URL`,
        ).toBe(false)
      }
    })

    it('is false for a frame inside a page, and for details it cannot read', () => {
      for (const permission of EXPECTED_PERMISSIONS) {
        expect(
          checked(permission, `${APP_ORIGIN}/`, checkFrame({ ...mainFrame, isMainFrame: false })),
        ).toBe(false)
        for (const details of [undefined, null, {}, 'x']) {
          expect(checked(permission, `${APP_ORIGIN}/`, details), JSON.stringify(details)).toBe(
            false,
          )
        }
      }
    })
  })

  describe('devices (setDevicePermissionHandler)', () => {
    it.each(['hid', 'serial', 'usb', 'bluetooth', ''])('denies every %s device', (deviceType) => {
      const details = { deviceType, origin: `${APP_ORIGIN}/`, device: { deviceId: 1 } }
      expect(denyDevicePermission(details as never)).toBe(false)
    })
  })

  describe('installation', () => {
    function fakeSession(): PermissionSession & {
      request: ReturnType<typeof vi.fn>
      check: ReturnType<typeof vi.fn>
      device: ReturnType<typeof vi.fn>
    } {
      const request = vi.fn()
      const check = vi.fn()
      const device = vi.fn()
      return {
        setPermissionRequestHandler: request,
        setPermissionCheckHandler: check,
        setDevicePermissionHandler: device,
        request,
        check,
        device,
      }
    }

    it('puts all three handlers on a session, and the device handler is the one that denies', () => {
      const session = fakeSession()
      installPermissionPolicy(session, { isAppOrigin })
      expect(session.request).toHaveBeenCalledOnce()
      expect(session.check).toHaveBeenCalledOnce()
      expect(session.device).toHaveBeenCalledExactlyOnceWith(denyDevicePermission)
    })

    it('installs handlers that apply the policy above, not looser ones', () => {
      const session = fakeSession()
      installPermissionPolicy(session, { isAppOrigin })
      const answers: boolean[] = []
      const requestHandler = session.request.mock.calls[0]?.[0] as PermissionRequestHandler
      const checkHandler = session.check.mock.calls[0]?.[0] as PermissionCheckHandler
      requestHandler(
        undefined as never,
        'notifications',
        (granted) => answers.push(granted),
        mainFrame as never,
      )
      requestHandler(
        undefined as never,
        'media',
        (granted) => answers.push(granted),
        mainFrame as never,
      )
      expect(answers).toEqual([false, true])
      expect(
        checkHandler(null, 'geolocation', `${APP_ORIGIN}/`, checkFrame(mainFrame) as never),
      ).toBe(false)
      expect(checkHandler(null, 'media', `${APP_ORIGIN}/`, checkFrame(mainFrame) as never)).toBe(
        true,
      )
    })

    it('sets up a session once, however many times it is found, and every other session too', () => {
      const guard = createSessionGuard({ isAppOrigin })
      const first = fakeSession()
      const second = fakeSession()
      guard(first)
      guard(first)
      guard(second)
      expect(first.request).toHaveBeenCalledOnce()
      expect(second.request).toHaveBeenCalledOnce()
    })

    it('matches only the origins it is given, and cannot be given one that is not an origin', () => {
      expect(isAppOrigin(APP_PAGE)).toBe(true)
      expect(isAppOrigin('http://localhost:5173/')).toBe(false)
      expect(
        createOriginMatcher([APP_ORIGIN, 'http://localhost:5173'])('http://localhost:5173/x'),
      ).toBe(true)
      for (const bad of [
        'file:///C:/x',
        'data:text/html,x',
        'about:blank',
        'javascript:1',
        '',
        'keyrec',
      ]) {
        expect(() => createOriginMatcher([bad]), bad).toThrow()
      }
    })
  })
})
