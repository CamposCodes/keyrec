import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import { Patches } from '../patch'

// The `network` seam (docs/plan/05-test-strategy.md, section 5.2): the model download base URL
// points at the fixture HTTP server, and every other egress is denied. A test run must not depend on
// Hugging Face being up, and must not leak a request to a real host.
//
// How. `protocol.handle('https', ...)` and `protocol.handle('http', ...)` on the session. Chromium's
// network stack asks the handler before anything leaves the machine, for `net.request` and `net.fetch`
// (which is what the downloader, docs/plan/03 section 4, uses), for `session.fetch` and for a page's
// own `fetch`. Checked on Electron 45.5.0: the handler sees all four, answers `Range` requests with
// a 206, and a redirect (Hugging Face answers a download with a 302 to its CDN) comes back to the
// handler as a second request. Node's own `fetch` does not go through Chromium, so `globalThis.fetch`
// gets the same rule by being wrapped.
//
// What it does NOT use: `session.webRequest`. Each of its events keeps one listener per session, and
// two parts of the app's tests already own one: `onBeforeRequest` is used by the redirect test of
// tests/e2e/security/navigation.spec.ts (it installs a listener and removes it again, which would
// silently remove the seam's), and `onHeadersReceived` is the development CSP hook of ARCH-08
// (src/main/security/csp.ts). A protocol handler is a different mechanism and clashes with neither.
//
// The rule, in this order, for a URL with the scheme http or https:
//   1. a host on this machine (127.0.0.1, ::1, localhost) is let through
//   2. a host in `allow` is let through
//   3. a host with a mapping (`redirects`, or the Hugging Face hosts when `modelBaseUrl` is set) is
//      sent to the local server instead, keeping the path and the query
//   4. anything else fails with net::ERR_FAILED (a rejected `fetch`)
// Other schemes (app:, file:, data:, blob:) are not network traffic and are not looked at.

export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  )
}

/** The hosts that model files come from, and the CDNs they redirect to, all pointed at one server. */
export function modelRedirects(base: string): Record<string, string> {
  return {
    'huggingface.co': base,
    '*.huggingface.co': base,
    '*.hf.co': base,
  }
}

export type NetworkDecision =
  | { readonly action: 'allow'; readonly url: string }
  | { readonly action: 'rewrite'; readonly url: string; readonly from: string }
  | { readonly action: 'deny'; readonly url: string; readonly reason: string }

export interface NetworkPolicyOptions {
  /** Host to base URL. A key `*.example.com` stands for every sub-domain. */
  readonly redirects: Readonly<Record<string, string>>
  readonly allow: readonly string[]
}

export interface NetworkPolicy {
  decide(url: string): NetworkDecision
  describe(): { redirects: Record<string, string>; allow: string[] }
}

export function createNetworkPolicy(options: NetworkPolicyOptions): NetworkPolicy {
  const redirects = Object.entries(options.redirects).map(([host, base]) => ({
    host: host.toLowerCase(),
    base: new URL(base),
  }))
  const allow = new Set(options.allow.map((host) => host.toLowerCase()))

  const mappingOf = (host: string): URL | undefined => {
    for (const entry of redirects) {
      if (entry.host === host) return entry.base
    }
    for (const entry of redirects) {
      if (entry.host.startsWith('*.') && host.endsWith(entry.host.slice(1))) return entry.base
    }
    return undefined
  }

  return {
    decide(text) {
      let url: URL
      try {
        url = new URL(text)
      } catch {
        return { action: 'deny', url: text, reason: 'not a URL' }
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return { action: 'allow', url: text }
      }
      const host = url.hostname.toLowerCase()
      if (isLoopbackHost(host) || allow.has(host)) return { action: 'allow', url: text }
      const base = mappingOf(host)
      if (base === undefined) {
        return {
          action: 'deny',
          url: text,
          reason: `egress to ${host} is not allowed in a test run`,
        }
      }
      const prefix = base.pathname.replace(/\/+$/, '')
      return {
        action: 'rewrite',
        url: `${base.origin}${prefix}${url.pathname}${url.search}`,
        from: host,
      }
    },
    describe: () => ({
      redirects: Object.fromEntries(redirects.map((entry) => [entry.host, entry.base.href])),
      allow: [...allow],
    }),
  }
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

type ProtocolHandler = (request: Request) => Response | Promise<Response>

/** The part of Electron's `protocol` (a session's) that the seam uses. */
export interface ProtocolLike {
  handle(scheme: string, handler: ProtocolHandler): void
  unhandle(scheme: string): void
}

const HOP_BY_HOP = ['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade']

/**
 * The handler for http and https: forwards what the policy lets through to the local server with
 * `fetch`, and fails the rest. `redirect: 'manual'` hands a 3xx back as it is, so the client follows
 * it and the next hop meets the policy again.
 */
export function createProtocolHandler(
  policy: NetworkPolicy,
  fetchImpl: FetchLike,
  log: CallLog,
): ProtocolHandler {
  return async (request) => {
    const decision = policy.decide(request.url)
    log.record('network', 'request', {
      via: 'protocol',
      method: request.method,
      url: request.url,
      action: decision.action,
      target: decision.action === 'rewrite' ? decision.url : undefined,
    })
    if (decision.action === 'deny') return Response.error()

    const headers = new Headers(request.headers)
    for (const name of HOP_BY_HOP) headers.delete(name)
    const init: RequestInit & { duplex?: 'half' } = {
      method: request.method,
      headers,
      redirect: 'manual',
      signal: request.signal,
    }
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null) {
      init.body = request.body
      init.duplex = 'half'
    }
    try {
      return await fetchImpl(decision.url, init)
    } catch (error) {
      log.record('network', 'failed', { url: decision.url, error })
      return Response.error()
    }
  }
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === 'string') return input
  return input instanceof URL ? input.href : input.url
}

export interface NetworkHandle {
  readonly tag: string
  /** Every request the seam saw, oldest first, and what it did with it. */
  requests(): {
    seq: number
    via: string
    method: string
    url: string
    action: string
    target?: string
  }[]
  /** The requests that were refused. */
  denied(): string[]
  describe(): { redirects: Record<string, string>; allow: string[] }
  clear(): void
}

export interface NetworkDeps {
  /** The protocol of the default session. */
  readonly protocol: ProtocolLike
  /** Tells the seam about sessions made later. Returns the unsubscribe. */
  readonly onSessionCreated?: (listener: (protocol: ProtocolLike) => void) => () => void
  /** `globalThis`: the holder of Node's `fetch`. */
  readonly fetchHost: { fetch: FetchLike }
  readonly log: CallLog
}

export interface InstalledNetwork {
  readonly handle: NetworkHandle
  dispose(): void
}

export function installNetworkSeam(
  options: NetworkPolicyOptions,
  deps: NetworkDeps,
): InstalledNetwork {
  const policy = createNetworkPolicy(options)
  const originalFetch: FetchLike = deps.fetchHost.fetch.bind(deps.fetchHost)
  const handler = createProtocolHandler(policy, originalFetch, deps.log)
  const patches = new Patches()
  const attached: ProtocolLike[] = []

  const attach = (protocol: ProtocolLike): void => {
    for (const scheme of ['https', 'http']) {
      try {
        protocol.handle(scheme, handler)
      } catch (error) {
        throw new Error(
          `${TEST_SEAM_MARKER}: the network seam could not take over the ${scheme} protocol, which another part of the app handles: ${String(error)}`,
          { cause: error },
        )
      }
    }
    attached.push(protocol)
  }
  attach(deps.protocol)
  const unsubscribe = deps.onSessionCreated?.((protocol) => {
    attach(protocol)
  })

  patches.replace(
    deps.fetchHost,
    'fetch',
    async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const decision = policy.decide(urlOf(input))
      deps.log.record('network', 'request', {
        via: 'fetch',
        method: input instanceof Request ? input.method : (init?.method ?? 'GET'),
        url: urlOf(input),
        action: decision.action,
        target: decision.action === 'rewrite' ? decision.url : undefined,
      })
      if (decision.action === 'deny') {
        throw new TypeError('fetch failed', { cause: new Error(decision.reason) })
      }
      if (decision.action === 'rewrite') {
        return originalFetch(
          input instanceof Request ? new Request(decision.url, input) : decision.url,
          init,
        )
      }
      return originalFetch(input, init)
    },
  )

  const requests = (): ReturnType<NetworkHandle['requests']> =>
    deps.log.list({ seam: 'network', name: 'request' }).map((entry) => {
      const data = entry.data as {
        via: string
        method: string
        url: string
        action: string
        target?: string
      }
      return { seq: entry.seq, ...data }
    })

  return {
    handle: {
      tag: `${TEST_SEAM_MARKER}:network`,
      requests,
      denied: () =>
        requests()
          .filter((entry) => entry.action === 'deny')
          .map((entry) => entry.url),
      describe: () => policy.describe(),
      clear: () => {
        deps.log.clear('network')
      },
    },
    dispose() {
      unsubscribe?.()
      for (const protocol of attached) {
        for (const scheme of ['https', 'http']) {
          try {
            protocol.unhandle(scheme)
          } catch {
            // The session is gone already.
          }
        }
      }
      patches.restoreAll()
    },
  }
}
