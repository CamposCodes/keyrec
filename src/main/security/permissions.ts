import type { Session } from 'electron'

// Session permission policy (ARCH-10, docs/plan/01 section 4 item 5).
//
// Electron approves every permission request by default: notifications, geolocation, MIDI,
// fullscreen, local fonts and so on, for any page the session loads. The handlers built here turn
// that around. Only `media` (microphone, camera) and `display-capture` (screen capture, through
// getDisplayMedia or a chromeMediaSource constraint) are allowed, and only to the main frame of a
// page served from the app's own origin. Everything else is denied: any other permission name, a
// foreign origin, a sub frame, and every hid/serial/usb device.
//
// Which source a getDisplayMedia call gets is not decided here: `setDisplayMediaRequestHandler`
// belongs to CAP-05. This policy only decides whether the page may ask at all.
//
// What the handlers receive, recorded on Electron 45.5.0 (Windows, a standard custom scheme):
//   - `webContents` is the TOP-LEVEL page, even when a foreign iframe asks. The policy never reads
//     it, otherwise a foreign iframe inside an app page would inherit the app's URL. The frame's
//     own `requestingUrl`, `securityOrigin` and `isMainFrame` decide.
//   - A check's `requestingOrigin` ends in a slash (`app://keyrec/`), `requestingUrl` is the full
//     document URL. Main-frame checks also carry `embeddingOrigin`, although the typings say
//     "cross-origin sub frames only", so its presence says nothing: it has to be the app's origin.
//   - `isMainFrame` and `requestingUrl` come with every `media` and `display-capture` request and
//     check, so requiring them costs the app nothing.

// The origin of the app's own pages, `APP_ORIGIN` (the `app://` protocol of ARCH-08, docs/plan/01
// section 3), is owned by ./protocol.ts and is not named here: this file only matches the origins
// it is given (`createOriginMatcher`), and src/main/modules/security-permissions.ts passes it in.

/**
 * Permission names a page of the app may use. Anything else is denied, whether Electron knows the
 * name or not.
 */
export const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['media', 'display-capture'])

// -- Origins -------------------------------------------------------------------------------------

/** Tells whether a URL or origin string belongs to the app. Never throws. */
export type OriginMatcher = (url: unknown) => boolean

interface ParsedOrigin {
  readonly protocol: string
  readonly hostname: string
  readonly port: string
}

// `URL.origin` is the string "null" for every custom scheme, so scheme, host and port are compared
// one by one.
function parseOrigin(url: string): ParsedOrigin | undefined {
  if (!URL.canParse(url)) return undefined
  const { protocol, hostname, port, username, password } = new URL(url)
  // `app://keyrec@evil.test` and its relatives: credentials never belong to an app URL.
  if (username !== '' || password !== '') return undefined
  // Chromium canonicalizes the host of a standard scheme to lower case, the URL parser does not.
  return { protocol, hostname: hostname.toLowerCase(), port }
}

/**
 * Builds the matcher for a set of origins. Scheme, host and port must be equal; the path, query and
 * a trailing slash do not matter, so `app://keyrec`, `app://keyrec/` and `app://keyrec/index.html`
 * all match `app://keyrec`. Credentials and anything that is not a string never match.
 *
 * Throws on an origin that has no host, so that `file:`, `data:` and `about:` URLs can never be
 * configured as "the app".
 */
export function createOriginMatcher(origins: readonly string[]): OriginMatcher {
  const allowed = origins.map((origin) => {
    const parsed = parseOrigin(origin)
    if (parsed === undefined || parsed.hostname === '') {
      throw new Error(`Not an origin with a scheme and a host: "${origin}"`)
    }
    return parsed
  })
  return (url) => {
    if (typeof url !== 'string') return false
    const candidate = parseOrigin(url)
    return (
      candidate !== undefined &&
      allowed.some(
        (origin) =>
          origin.protocol === candidate.protocol &&
          origin.hostname === candidate.hostname &&
          origin.port === candidate.port,
      )
    )
  }
}

/** Scheme and host only, for log lines: a path or query string can hold something private. */
function describeOrigin(url: unknown): string {
  if (typeof url !== 'string' || !URL.canParse(url)) return '(none)'
  const { protocol, host } = new URL(url)
  return host === '' ? protocol : `${protocol}//${host}`
}

function describePermission(permission: unknown): string {
  return typeof permission === 'string' ? permission : '(not a string)'
}

// -- Decisions -----------------------------------------------------------------------------------

// The arguments come from native code and this is a security boundary, so nothing about their shape
// is taken on trust. A getter that throws, a missing field or a field of the wrong type all end in
// a denial.
function property(source: unknown, key: string): unknown {
  return typeof source === 'object' && source !== null ? Reflect.get(source, key) : undefined
}

function isAbsentOrApp(value: unknown, isAppOrigin: OriginMatcher): boolean {
  return value === undefined || isAppOrigin(value)
}

function isAppMainFrame(details: unknown, isAppOrigin: OriginMatcher): boolean {
  return (
    // The app has no frames (its CSP allows none), so a frame asking is never legitimate.
    property(details, 'isMainFrame') === true &&
    isAppOrigin(property(details, 'requestingUrl')) &&
    isAbsentOrApp(property(details, 'securityOrigin'), isAppOrigin) &&
    isAbsentOrApp(property(details, 'embeddingOrigin'), isAppOrigin)
  )
}

function isAllowedPermission(permission: unknown): boolean {
  return typeof permission === 'string' && ALLOWED_PERMISSIONS.has(permission)
}

/**
 * Decision for `setPermissionRequestHandler`. `details` is Electron's permission-request object.
 * Total: it returns false instead of throwing.
 */
export function isPermissionRequestAllowed(
  permission: unknown,
  details: unknown,
  isAppOrigin: OriginMatcher,
): boolean {
  try {
    return isAllowedPermission(permission) && isAppMainFrame(details, isAppOrigin)
  } catch {
    return false
  }
}

/**
 * Decision for `setPermissionCheckHandler`. Chromium asks a lot more often than it requests, for
 * example to decide whether `enumerateDevices` may show device labels. Total: it returns false
 * instead of throwing.
 */
export function isPermissionCheckAllowed(
  permission: unknown,
  requestingOrigin: unknown,
  details: unknown,
  isAppOrigin: OriginMatcher,
): boolean {
  try {
    return (
      isAllowedPermission(permission) &&
      isAppOrigin(requestingOrigin) &&
      isAppMainFrame(details, isAppOrigin)
    )
  } catch {
    return false
  }
}

// -- Handlers ------------------------------------------------------------------------------------

export type PermissionRequestHandler = NonNullable<
  Parameters<Session['setPermissionRequestHandler']>[0]
>
export type PermissionCheckHandler = NonNullable<
  Parameters<Session['setPermissionCheckHandler']>[0]
>
export type DevicePermissionHandler = NonNullable<
  Parameters<Session['setDevicePermissionHandler']>[0]
>

/** A denied permission request, described without the path or query of the URL. */
export interface DeniedRequest {
  readonly permission: string
  readonly origin: string
}

/**
 * Handler for `setPermissionRequestHandler`. It always answers exactly once, because a request
 * that never gets an answer leaves the page's promise pending for good.
 *
 * `onRequestDenied` is called after the answer, and what it does (or throws) cannot change it. Only
 * requests are reported: checks and device queries are passive, and Chromium repeats them often.
 */
export function createPermissionRequestHandler(
  isAppOrigin: OriginMatcher,
  onRequestDenied?: (denied: DeniedRequest) => void,
): PermissionRequestHandler {
  return (_webContents, permission, callback, details) => {
    const allowed = isPermissionRequestAllowed(permission, details, isAppOrigin)
    callback(allowed)
    if (allowed || onRequestDenied === undefined) return
    try {
      onRequestDenied({
        permission: describePermission(permission),
        origin: describeOrigin(property(details, 'requestingUrl')),
      })
    } catch {
      // A failing log line must not matter to the page or to the app.
    }
  }
}

/** Handler for `setPermissionCheckHandler`. */
export function createPermissionCheckHandler(isAppOrigin: OriginMatcher): PermissionCheckHandler {
  return (_webContents, permission, requestingOrigin, details) =>
    isPermissionCheckAllowed(permission, requestingOrigin, details, isAppOrigin)
}

/** Handler for `setDevicePermissionHandler`: no page may use a hid, serial or usb device. */
export const denyDevicePermission: DevicePermissionHandler = () => false

// -- Installation --------------------------------------------------------------------------------

/** The part of an Electron `Session` that the policy needs. */
export type PermissionSession = Pick<
  Session,
  'setPermissionRequestHandler' | 'setPermissionCheckHandler' | 'setDevicePermissionHandler'
>

export interface PermissionPolicyOptions {
  readonly isAppOrigin: OriginMatcher
  readonly onRequestDenied?: (denied: DeniedRequest) => void
}

/** Installs the request, check and device handlers on a session. */
export function installPermissionPolicy(
  target: PermissionSession,
  { isAppOrigin, onRequestDenied }: PermissionPolicyOptions,
): void {
  target.setPermissionRequestHandler(createPermissionRequestHandler(isAppOrigin, onRequestDenied))
  target.setPermissionCheckHandler(createPermissionCheckHandler(isAppOrigin))
  target.setDevicePermissionHandler(denyDevicePermission)
}

/**
 * Returns a function that installs the policy on a session once, however often it is called for
 * it. A session found twice (once through `session-created`, once by name) is not set up twice.
 */
export function createSessionGuard(
  options: PermissionPolicyOptions,
): (target: PermissionSession) => void {
  const guarded = new WeakSet<PermissionSession>()
  return (target) => {
    if (guarded.has(target)) return
    installPermissionPolicy(target, options)
    guarded.add(target)
  }
}
