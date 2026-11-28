import type { CustomScheme, Protocol, Session } from 'electron'
import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { CONTENT_SECURITY_POLICY } from './csp'

// The `app://` protocol (ARCH-08, checklist items 1 and 17 of docs/plan/01 section 4). Production
// windows load the renderer from `app://keyrec/<page>.html` instead of `file://`: the page then has
// a real origin, a secure context, and every response carries the Content-Security-Policy header.
//
// Nothing here imports electron at run time (only types), so the handler can be tested without
// mocking it. The wiring into Electron is src/main/modules/security-protocol.ts.

export const APP_SCHEME = 'app'
export const APP_HOST = 'keyrec'
/** Origin of every production renderer page, and what `event.senderFrame.url` starts with. */
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`

const INDEX_FILE = 'index.html'

/**
 * Privileges of the `app` scheme. `protocol.registerSchemesAsPrivileged` can be called only once,
 * before `ready`, so a second custom scheme has to be added to the array in
 * `registerAppScheme`, not registered by another module.
 *
 * Left off on purpose: `bypassCSP` (the policy has to apply), `corsEnabled` (only the app origin
 * talks to the scheme, and the same-origin module loads of a Vite build work without it),
 * `allowServiceWorkers`, `stream`, `codeCache` and `allowExtensions`.
 */
export const APP_SCHEME_REGISTRATION: CustomScheme = {
  scheme: APP_SCHEME,
  privileges: {
    // Relative URLs and a real origin (`app://keyrec`), so that `<script type="module"
    // crossorigin>` is a same-origin request. Also enables localStorage and friends.
    standard: true,
    // A secure context. getDisplayMedia, getUserMedia and AudioWorklet need one.
    secure: true,
    // fetch() and XHR may read `app://` URLs from the app origin.
    supportFetchAPI: true,
  },
}

/** Call from the `init` phase of a main module (before `app` is ready), once. */
export function registerAppScheme(protocol: Pick<Protocol, 'registerSchemesAsPrivileged'>): void {
  protocol.registerSchemesAsPrivileged([APP_SCHEME_REGISTRATION])
}

function isAppOrigin(url: URL): boolean {
  // `url.origin` is "null" for a non-special scheme in Node, so compare the parts. The host is not
  // case-folded either. Chromium lowercases it before a request reaches the handler.
  return (
    url.protocol === `${APP_SCHEME}:` &&
    url.host.toLowerCase() === APP_HOST &&
    url.username === '' &&
    url.password === ''
  )
}

/** URL of a renderer page in a production build, for example `app://keyrec/index.html`. */
export function appUrl(page = INDEX_FILE): string {
  const url = new URL(page, `${APP_ORIGIN}/`)
  if (!isAppOrigin(url)) throw new RangeError(`Not a page of the app: ${page}`)
  return url.href
}

/**
 * Address of the Vite dev server, or `undefined` in a production build. `import.meta.env.DEV` is
 * fixed at build time, so a production bundle never reads the variable and cannot be pointed at
 * another origin through the environment.
 */
export function currentDevServerUrl(): string | undefined {
  if (!import.meta.env.DEV) return undefined
  const url = process.env.ELECTRON_RENDERER_URL
  return url === undefined || url === '' ? undefined : url
}

/**
 * Where a window loads a renderer page from: the dev server in development, `app://keyrec/` in a
 * build. Use it for every window (`window.loadURL(rendererUrl('index.html'))`), never `loadFile`.
 */
export function rendererUrl(page: string, devServerUrl = currentDevServerUrl()): string {
  if (devServerUrl === undefined) return appUrl(page)
  const { origin } = new URL(devServerUrl)
  const url = new URL(page, `${origin}/`)
  // Same rule as appUrl: a page name never leads to another origin.
  if (url.origin !== origin) throw new RangeError(`Not a page of the dev server: ${page}`)
  return url.href
}

// ---------------------------------------------------------------------------------------------
// Path resolution
// ---------------------------------------------------------------------------------------------

// Path separators of every OS, the drive letter / NTFS stream colon, and the characters Windows
// does not allow in a name. Rejecting them everywhere keeps the three platforms consistent. A
// build output has no such file name, so nothing legitimate is lost.
const FORBIDDEN_CHARACTERS = /[\\/:*?"<>|]/u
const TRAILING_DOT_OR_SPACE = /[. ]$/u
const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])$/iu

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/** Why a decoded path segment cannot name a file of the app, or `undefined` when it can. */
function unsafeSegmentReason(segment: string): string | undefined {
  if (segment === '') return 'empty segment'
  if (hasControlCharacter(segment)) return 'control character'
  // `.` and `..`, and dotfiles. Vite never emits a file whose name starts with a dot.
  if (segment.startsWith('.')) return 'dot segment or hidden file'
  if (FORBIDDEN_CHARACTERS.test(segment)) return 'path separator or reserved character'
  // Windows drops trailing dots and spaces, so `index.html.` would name `index.html`.
  if (TRAILING_DOT_OR_SPACE.test(segment)) return 'trailing dot or space'
  // `con`, `nul.txt`, `COM1`... open a device on Windows instead of a file.
  const dot = segment.indexOf('.')
  const base = dot === -1 ? segment : segment.slice(0, dot)
  if (WINDOWS_DEVICE_NAME.test(base.trimEnd())) return 'Windows device name'
  return undefined
}

type SegmentsResult =
  { readonly segments: readonly string[] } | { readonly status: 400 | 404; readonly reason: string }

/**
 * Splits the pathname of an `app://` URL into decoded file-name segments, or says why it is not a
 * path inside the app.
 *
 * The URL parser has already removed `.` and `..` segments (also the percent-encoded forms), but it
 * leaves `%2f`, `%5c` and literal backslashes alone. Each segment is decoded exactly once, and a
 * decoded segment may not contain a separator, so `..%2f..%2fsecret`, `%5C%5Cserver%5Cshare` and
 * `//server/share` (UNC) are all refused.
 */
function splitPathname(pathname: string): SegmentsResult {
  if (pathname === '' || pathname === '/') return { segments: [INDEX_FILE] }
  if (!pathname.startsWith('/')) return { status: 400, reason: 'the path does not start with /' }
  const parts = pathname.slice(1).split('/')
  const last = parts.length - 1
  const segments: string[] = []
  for (const [index, part] of parts.entries()) {
    // `/assets/`: a directory. Nothing lists directories, and only `/` maps to the index page.
    if (index === last && part === '' && index > 0) return { status: 404, reason: 'directory' }
    let decoded: string
    try {
      decoded = decodeURIComponent(part)
    } catch {
      return { status: 400, reason: 'malformed percent-encoding' }
    }
    const reason = unsafeSegmentReason(decoded)
    if (reason !== undefined) return { status: 400, reason }
    segments.push(decoded)
  }
  return { segments }
}

export type AppFileResolution =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly status: 400 | 403 | 404; readonly reason: string }

/** The part of `node:fs/promises` the handler uses, so a test can inject a failure. */
export interface AppFileSystem {
  readonly realpath: (path: string) => Promise<string>
  readonly stat: (path: string) => Promise<{ isFile: () => boolean }>
  readonly readFile: (path: string) => Promise<Uint8Array<ArrayBuffer>>
}

const nodeFileSystem: AppFileSystem = {
  realpath: (path) => realpath(path),
  stat: (path) => stat(path),
  readFile: (path) => readFile(path),
}

// Errors that mean "there is no such file" rather than "something is broken".
const MISSING_FILE_CODES: ReadonlySet<string> = new Set([
  'ENOENT',
  'ENOTDIR',
  'ELOOP',
  'ENAMETOOLONG',
  'EINVAL',
])

function isMissingFile(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    MISSING_FILE_CODES.has(error.code)
  )
}

function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return path !== '' && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)
}

/**
 * Maps the pathname of an `app://` URL to a file below `root`.
 *
 * After the lexical checks in `splitPathname`, the file's real path (symbolic links and Windows
 * junctions followed) must still lie inside the real path of `root`, so a link that points out of
 * the renderer folder is refused. Only a regular file is served.
 */
export async function resolveAppFile(
  root: string,
  pathname: string,
  fs: Pick<AppFileSystem, 'realpath' | 'stat'> = nodeFileSystem,
): Promise<AppFileResolution> {
  const split = splitPathname(pathname)
  if (!('segments' in split)) return { ok: false, status: split.status, reason: split.reason }
  try {
    const realRoot = await fs.realpath(root)
    const real = await fs.realpath(join(root, ...split.segments))
    if (!isInside(realRoot, real)) {
      return { ok: false, status: 403, reason: 'resolves outside the renderer folder' }
    }
    if (!(await fs.stat(real)).isFile()) return { ok: false, status: 404, reason: 'not a file' }
    return { ok: true, path: real }
  } catch (error) {
    if (isMissingFile(error)) return { ok: false, status: 404, reason: 'not found' }
    throw error
  }
}

// ---------------------------------------------------------------------------------------------
// The protocol handler
// ---------------------------------------------------------------------------------------------

// Every type a Vite build emits. A file with another extension is served as
// application/octet-stream, which a browser neither executes nor renders.
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
}

function contentTypeOf(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
}

/** A request the handler refused for a security reason (not a plain 404). */
export interface DeniedRequest {
  readonly status: number
  readonly reason: string
  /** The request's path, as sent. */
  readonly path: string
}

export interface AppProtocolOptions {
  /** The renderer build folder (`out/renderer`). Everything served lies below it. */
  readonly root: string
  /** Header value sent with every response. Defaults to the production policy. */
  readonly csp?: string
  /** Called once per refused request. Defaults to a `console.warn` line. */
  readonly onDenied?: (denied: DeniedRequest) => void
  readonly fs?: AppFileSystem
}

function logDenied({ status, reason, path }: DeniedRequest): void {
  console.warn(`[keyrec] app:// request refused (${status}, ${reason}): ${JSON.stringify(path)}`)
}

/**
 * `request.initiatorOrigin` (Electron 45) is the origin of the page that issued the request: absent
 * when the browser itself started it (a window's `loadURL`), `"null"` for an opaque origin. Unlike
 * `request.referrer` the page cannot choose it. It is not in the `Request` type.
 */
function initiatorOriginOf(request: Request): string | undefined {
  const origin: unknown = Reflect.get(request, 'initiatorOrigin')
  return typeof origin === 'string' ? origin : undefined
}

type FailureStatus = 400 | 403 | 404 | 405 | 500

const STATUS_TEXT: Readonly<Record<FailureStatus, string>> = {
  400: 'Bad Request',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  500: 'Internal Server Error',
}

/**
 * The handler for `protocol.handle('app', ...)`. Serves GET and HEAD requests for the files below
 * `options.root` and nothing else:
 *   - the host must be `keyrec`, without port or credentials, otherwise 404;
 *   - a request made by another origin (`<script src="app://keyrec/...">` on a web page) is a 403;
 *   - a path that is not a plain relative file path, or whose real path leaves `root`, is refused
 *     (400 or 403) and logged; a missing file is a 404.
 * Every response, errors included, carries the Content-Security-Policy and `nosniff`.
 *
 * Chromium has already canonicalized the URL when it gets here (checked in Electron 45.5.0): it
 * lowercases the host, drops a port, collapses `.` and `..` segments (also `%2e`), and reads
 * `app:///x` as host `x`. A URL with credentials never gets here, because Electron cannot build a
 * Request from one. The checks below do not depend on any of that: they also cover a caller that
 * hands over a URL of its own, and a later Chromium that canonicalizes less.
 */
export function createAppProtocolHandler(
  options: AppProtocolOptions,
): (request: Request) => Promise<Response> {
  const root = resolve(options.root)
  const csp = options.csp ?? CONTENT_SECURITY_POLICY
  const onDenied = options.onDenied ?? logDenied
  const fs = options.fs ?? nodeFileSystem

  function respond(status: number, contentType: string, body?: Uint8Array<ArrayBuffer>): Response {
    const headers = new Headers({
      'Content-Type': contentType,
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
    })
    if (status === 405) headers.set('Allow', 'GET, HEAD')
    return new Response(body ?? null, { status, headers })
  }

  function failure(status: FailureStatus, path?: string, reason?: string): Response {
    // A 404 is routine (a favicon request, a stale link), the others are worth a log line.
    if (status !== 404 && path !== undefined && reason !== undefined) {
      onDenied({ status, reason, path })
    }
    return respond(
      status,
      'text/plain; charset=utf-8',
      new TextEncoder().encode(STATUS_TEXT[status]),
    )
  }

  return async (request) => {
    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return failure(400, request.url, 'malformed URL')
    }
    const method = request.method.toUpperCase()
    if (method !== 'GET' && method !== 'HEAD') {
      return failure(405, url.pathname, `method ${method}`)
    }
    if (!isAppOrigin(url)) return failure(404)
    const initiator = initiatorOriginOf(request)
    if (initiator !== undefined && initiator !== APP_ORIGIN) {
      return failure(403, url.pathname, `requested by ${initiator}`)
    }

    try {
      const resolved = await resolveAppFile(root, url.pathname, fs)
      if (!resolved.ok) return failure(resolved.status, url.pathname, resolved.reason)
      const contentType = contentTypeOf(resolved.path)
      return respond(
        200,
        contentType,
        method === 'GET' ? await fs.readFile(resolved.path) : undefined,
      )
    } catch (error) {
      if (isMissingFile(error)) return failure(404)
      console.error('[keyrec] app:// could not read a file:', error)
      return failure(500)
    }
  }
}

/**
 * Serves the renderer build from `session` (the default session, unless a window uses another
 * partition: a protocol handler belongs to one session). Throws if the scheme already has a
 * handler, which stops the app at startup rather than leaving it half secured.
 */
export function installAppProtocol(
  session: { readonly protocol: Pick<Session['protocol'], 'handle'> },
  options: AppProtocolOptions,
): void {
  session.protocol.handle(APP_SCHEME, createAppProtocolHandler(options))
}
