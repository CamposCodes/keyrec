import type { Session } from 'electron'

// Content-Security-Policy of every KEYREC renderer page (ARCH-08, checklist item 7 of
// docs/plan/01 section 4). Nothing here imports electron at run time, so the policy can be unit
// tested without mocking it.
//
// The policy is sent as a response header: by the `app://` protocol handler in production
// (./protocol.ts) and, in development, by the session hook below. A `<meta http-equiv>` tag is not
// used, because `frame-ancestors` is ignored in a meta tag.
//
// What the policy rules out, and what that means for renderer code:
//   - Inline scripts, inline event handlers, `javascript:` URLs, eval(), new Function(). A build
//     must contain none of them (the vue runtime-only build compiles templates ahead of time).
//   - Inline styles written as markup: a `style="..."` attribute in HTML, or a `<style>` element.
//     Setting `element.style.x = ...` from script is not covered by CSP and stays fine, so Vue's
//     `:style` and `v-show` work. A static `style="..."` in a template is fine too, unless Vue's
//     compiler folds a large static block (20 nodes or more) into one HTML string: that is markup,
//     and the style is dropped in production. Use a class there (renderer-build.test.ts finds it).
//   - Anything that is not a file of the app itself: no remote scripts, styles, fonts or frames,
//     no network requests from the page. The page only talks to main through the preload bridge.
//   - Workers, worklets and module scripts are allowed from the app origin only (`worker-src` falls
//     back to `script-src 'self'`), so the meter AudioWorklet loads as a normal asset. Workers
//     built from a blob: URL are refused.

type Directive = readonly [name: string, sources: readonly string[]]

/** The production policy. The order is the order of the header. */
const DIRECTIVES: readonly Directive[] = [
  ['default-src', ["'none'"]],
  ['script-src', ["'self'"]],
  ['style-src', ["'self'"]],
  ['img-src', ["'self'", 'data:', 'blob:']],
  ['media-src', ["'self'", 'blob:', 'mediastream:']],
  ['connect-src', ["'self'"]],
  ['font-src', ["'self'"]],
  ['base-uri', ["'none'"]],
  ['form-action', ["'none'"]],
  ['frame-ancestors', ["'none'"]],
]

export interface CspOptions {
  /**
   * Address of the Vite dev server, for example `http://localhost:5173`. Only for development:
   * the policy then also allows what the dev server needs (see `developmentDirectives`).
   */
  readonly devServerUrl?: string
}

interface DevServer {
  /** `ws://localhost:5173`, or `wss://` when the dev server is served over https. */
  readonly websocketOrigin: string
}

function parseDevServer(devServerUrl: string): DevServer {
  const url = new URL(devServerUrl)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TypeError(`The dev server URL must use http or https: ${devServerUrl}`)
  }
  return { websocketOrigin: `${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}` }
}

/**
 * What a development session adds to the production policy, and nothing else:
 *   - the dev server's websocket in `connect-src`, for hot updates. (Chromium 156 already lets
 *     `'self'` cover a websocket of the same host and port, so this is belt and braces.)
 *   - `'unsafe-inline'` for `<style>` ELEMENTS only, through `style-src-elem`. Vite applies every
 *     imported stylesheet by creating a <style> element, so without it no CSS loads in development
 *     (verified with Electron 45.5.0 and Vite 8.4.0). Production builds extract CSS into files and
 *     need none of this. `style-src` itself stays `'self'`, so a `style="..."` attribute in markup
 *     is refused in development just as in production. That matters for Vue: its compiler turns a
 *     large static block into an HTML string (`createStaticVNode`), inline styles included.
 */
function developmentDirectives(
  directives: readonly Directive[],
  devServer: DevServer,
): Directive[] {
  return directives.flatMap(([name, sources]): Directive[] => {
    switch (name) {
      case 'connect-src':
        return [[name, [...sources, devServer.websocketOrigin]]]
      case 'style-src':
        return [
          [name, sources],
          ['style-src-elem', [...sources, "'unsafe-inline'"]],
        ]
      default:
        return [[name, sources]]
    }
  })
}

/** Builds the policy as a header value. Without options it is the production policy. */
export function buildCsp(options: CspOptions = {}): string {
  const devServer =
    options.devServerUrl === undefined ? undefined : parseDevServer(options.devServerUrl)
  const directives =
    devServer === undefined ? DIRECTIVES : developmentDirectives(DIRECTIVES, devServer)
  return directives.map(([name, sources]) => [name, ...sources].join(' ')).join('; ')
}

/** The production policy, sent with every response of the `app://` protocol. */
export const CONTENT_SECURITY_POLICY: string = buildCsp()

/**
 * Development only: the renderer is served by the Vite dev server over http, not by the `app://`
 * protocol, so the header is added to its responses here. Without this, development would run
 * without a policy and a violation would only show up in a production build.
 *
 * `webRequest.onHeadersReceived` keeps one listener per session: registering another one for the
 * same session replaces this one.
 */
export function installDevCsp(session: Pick<Session, 'webRequest'>, devServerUrl: string): void {
  const policy = buildCsp({ devServerUrl })
  const { origin } = new URL(devServerUrl)
  session.webRequest.onHeadersReceived({ urls: [`${origin}/*`] }, (details, callback) => {
    const responseHeaders: Record<string, string[]> = {}
    for (const [name, values] of Object.entries(details.responseHeaders ?? {})) {
      // Header names are case-insensitive. Replace any policy the server sent rather than add one.
      if (name.toLowerCase() !== 'content-security-policy') responseHeaders[name] = values
    }
    responseHeaders['Content-Security-Policy'] = [policy]
    callback({ responseHeaders })
  })
}
