import { app, shell, webContents, type WebContents } from 'electron'
import { createLogger, type Logger } from '../log'
import { APP_ORIGIN } from './protocol'

// Navigation, window-open, <webview> and openExternal guards (ARCH-09). They implement items 11 to
// 14 of the security checklist in docs/plan/01-architecture-security.md section 4, and the test
// rows SEC-11 to SEC-14 of docs/plan/05-test-strategy.md.
//
// KEYREC loads no remote content, so a window has no reason to leave the app origin and nothing it
// does may reach the network or the OS by way of a link:
//   - Navigation: every navigation that a page starts (link click, `location` change, form submit,
//     server redirect) is cancelled unless it targets the app origin. This covers the main frame
//     and every subframe.
//   - New windows: `window.open`, `target="_blank"` and the like never create a window. A URL that
//     passes the https allowlist is handed to the user's browser instead.
//   - <webview>: never attached, even if a window is configured with `webviewTag`.
//   - shell.openExternal: a URL that comes from a page reaches it only through
//     `openExternalSafely`, which passes vetted https URLs and nothing else. A link that main
//     itself writes (an OS settings deep link) is not page input and does not need it.
//
// Every webContents is guarded, including windows made by code that never heard of this file,
// because the guards hang off `app`'s `web-contents-created` event (see `installNavigationGuards`).
// `setWindowOpenHandler` keeps one handler per webContents and the last one set wins, so no other
// code may call it (the window factory, ARCH-07, leaves it to this file).
//
// Every refusal is logged as a warning under the `security.navigation` scope (src/main/log). A
// record carries the scheme and host of the URL and nothing else: a path or a query string can hold
// a file name or a token.
//
// The app origin is `APP_ORIGIN` of ./protocol.ts (ARCH-08), the `app://` protocol that serves the
// renderer. The dev server joins it in development (see `createNavigationPolicy`).

/**
 * Hosts a link may open in the system browser, over https only (see `vetExternalUrl`). Releases
 * are published on GitHub (docs/plan/00-decisions.md: updates through GitHub Releases). A feature
 * that links somewhere else asks ARCH-09 to add the host here.
 */
export const EXTERNAL_LINK_HOSTS: readonly string[] = ['github.com']

/** `shell.openExternal` documents a limit of 2081 characters for a URL on Windows. */
export const MAX_EXTERNAL_URL_LENGTH = 2048

/** What the guards report to. A `Logger` from src/main/log fits, and so does a test double. */
export type GuardLogger = Pick<Logger, 'warn'>

export interface NavigationPolicy {
  /** `scheme://host[:port]` of every page a window may navigate to. */
  readonly appOrigins: readonly string[]
  /** Hostnames that `window.open` and `openExternalSafely` may send to the system browser. */
  readonly externalHosts: readonly string[]
  /** Where refusals are reported. */
  readonly log: GuardLogger
}

export interface PolicyOptions {
  /**
   * URL of the Vite dev server (`ELECTRON_RENDERER_URL`). Only development passes it: a window
   * loaded from the dev server must be able to reload itself.
   */
  readonly devServerUrl?: string | undefined
  /** Default: the app logger, scope `security.navigation`. */
  readonly log?: GuardLogger | undefined
}

/** The part of a navigation event the guards read. */
interface NavigationDetails {
  readonly url: string
  readonly preventDefault: () => void
}

const appLog = createLogger('security.navigation')

function parseUrl(raw: string): URL | undefined {
  try {
    return new URL(raw)
  } catch {
    return undefined
  }
}

/**
 * `scheme://host[:port]`. `URL.origin` cannot be used because it is the string "null" for a custom
 * scheme such as `app:`.
 */
function originOf(url: URL): string {
  return `${url.protocol}//${url.host}`
}

/** Scheme and host of a URL, for the log: what is left once the path and the query are dropped. */
function describeUrl(raw: string): string {
  const url = parseUrl(raw)
  if (url === undefined) return '(not a URL)'
  return url.host === '' ? url.protocol : originOf(url)
}

function report(log: GuardLogger, message: string, raw: string): void {
  log.warn(message, { target: describeUrl(raw) })
}

/** The policy of the running app: the `app://` origin, plus the dev server when there is one. */
export function createNavigationPolicy(options: PolicyOptions = {}): NavigationPolicy {
  const appOrigins = [APP_ORIGIN]
  const devServer = options.devServerUrl === undefined ? undefined : parseUrl(options.devServerUrl)
  if (
    devServer !== undefined &&
    (devServer.protocol === 'http:' || devServer.protocol === 'https:')
  ) {
    appOrigins.push(originOf(devServer))
  }
  return { appOrigins, externalHosts: EXTERNAL_LINK_HOSTS, log: options.log ?? appLog }
}

/**
 * Whether `raw` is a page of the app: same scheme and host (and port) as one of `appOrigins`, and
 * no credentials. The URL is parsed rather than compared as a string, because
 * `app://keyrec.evil.example` and `app://keyrec@evil.example` both start with the app origin.
 * Anything that does not parse is not an app URL.
 */
export function isAppUrl(raw: string, appOrigins: readonly string[] = [APP_ORIGIN]): boolean {
  const url = parseUrl(raw)
  if (url === undefined || url.host === '' || url.username !== '' || url.password !== '') {
    return false
  }
  return appOrigins.includes(originOf(url))
}

/**
 * Returns the URL to open in the system browser, or `undefined` when it must not be opened. Only
 * an https URL with an exact host from `hosts`, no credentials, no explicit port and at most
 * `MAX_EXTERNAL_URL_LENGTH` characters passes.
 *
 * The result is the parser's normalised form (`URL.href`), not the input. What gets opened is then
 * exactly what was checked: the parser has already dropped the tabs, newlines and surrounding
 * spaces that browsers and the OS may treat differently.
 */
export function vetExternalUrl(
  raw: string,
  hosts: readonly string[] = EXTERNAL_LINK_HOSTS,
): string | undefined {
  if (raw.length > MAX_EXTERNAL_URL_LENGTH) return undefined
  const url = parseUrl(raw)
  if (url === undefined || url.protocol !== 'https:') return undefined
  if (url.username !== '' || url.password !== '' || url.port !== '') return undefined
  if (!hosts.includes(url.hostname)) return undefined
  return url.href.length > MAX_EXTERNAL_URL_LENGTH ? undefined : url.href
}

const DEFAULT_EXTERNAL_LINKS: Pick<NavigationPolicy, 'externalHosts' | 'log'> = {
  externalHosts: EXTERNAL_LINK_HOSTS,
  log: appLog,
}

/**
 * The only way KEYREC hands a web link to the OS: `shell.openExternal` runs for vetted URLs only
 * (see `vetExternalUrl`). Resolves to whether the URL was handed over. It never rejects, so a
 * caller that has nothing to do about a refusal can ignore the result. Without a policy it uses
 * the default hosts and the app logger, which is what code outside this file wants.
 */
export async function openExternalSafely(
  raw: string,
  policy: Pick<NavigationPolicy, 'externalHosts' | 'log'> = DEFAULT_EXTERNAL_LINKS,
): Promise<boolean> {
  const url = vetExternalUrl(raw, policy.externalHosts)
  if (url === undefined) {
    report(policy.log, 'Blocked an external link', raw)
    return false
  }
  try {
    await shell.openExternal(url)
    return true
  } catch {
    // The OS has no handler, or refused. Its message can hold the whole URL, so it is not logged.
    report(policy.log, 'The system could not open an external link', url)
    return false
  }
}

// A webContents is guarded once, whichever way it is found.
const guarded = new WeakSet<WebContents>()

/**
 * Installs the guards on one webContents. Idempotent. `installNavigationGuards` calls it for every
 * webContents, so only tests need to call it directly.
 */
export function guardWebContents(contents: WebContents, policy: NavigationPolicy): void {
  if (guarded.has(contents)) return
  guarded.add(contents)

  // Electron emits these only for navigations that the page (or the user) starts. A window that
  // main loads itself (`loadURL`, `loadFile`, `reload`) never gets here, and neither does an
  // in-page change such as `location.hash`. For the main frame `will-frame-navigate` is emitted
  // first, and `will-navigate` after it only if nobody cancelled. Both are registered so that the
  // main frame stays covered whichever of them an Electron release changes. A subframe only ever
  // raises `will-frame-navigate`, and `will-redirect` is the only event that sees a server
  // redirect: cancelling it cancels the whole navigation, not just the redirect.
  const denyOutsideApp = (details: NavigationDetails): void => {
    if (isAppUrl(details.url, policy.appOrigins)) return
    details.preventDefault()
    report(policy.log, 'Blocked a navigation', details.url)
  }
  contents.on('will-frame-navigate', denyOutsideApp)
  contents.on('will-navigate', denyOutsideApp)
  contents.on('will-redirect', denyOutsideApp)

  // Emitted on the window that hosts the tag. Cancelling destroys the guest page. The tag is
  // already inert while `webviewTag` is false (the default, and what the window factory sets),
  // so this only matters if a window is ever configured otherwise.
  contents.on('will-attach-webview', (event, _webPreferences, params) => {
    event.preventDefault()
    report(policy.log, 'Blocked a <webview>', params.src ?? '')
  })

  // No window is ever created. The URL goes to the system browser if it is a vetted https link.
  // Electron's security guide defers the call so that the handler returns first.
  contents.setWindowOpenHandler((details) => {
    setImmediate(() => {
      void openExternalSafely(details.url, policy)
    })
    return { action: 'deny' }
  })
}

/**
 * Guards every webContents: the ones that exist now and each one created later (windows,
 * WebContentsViews and the guests of a <webview>).
 */
export function installNavigationGuards(policy: NavigationPolicy): void {
  app.on('web-contents-created', (_event, contents) => {
    guardWebContents(contents, policy)
  })
  for (const contents of webContents.getAllWebContents()) guardWebContents(contents, policy)
}
