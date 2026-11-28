import { describe, expect, it, vi } from 'vitest'
import { buildCsp, CONTENT_SECURITY_POLICY, installDevCsp } from './csp'

// The policy written out in full, on purpose: docs/plan/01 section 4 item 7. A change to csp.ts
// has to change this string too, so a policy edit is always a visible, reviewed decision.
const EXACT_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
  "media-src 'self' blob: mediastream:; connect-src 'self'; font-src 'self'; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors 'none'"

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split('; ').map((directive) => {
      const [name = '', ...sources] = directive.split(' ')
      return [name, sources]
    }),
  )
}

describe('CONTENT_SECURITY_POLICY (SEC-07)', () => {
  it('is exactly the policy of docs/plan/01 section 4 item 7', () => {
    expect(CONTENT_SECURITY_POLICY).toBe(EXACT_POLICY)
    expect(buildCsp()).toBe(EXACT_POLICY)
  })

  it('allows nothing by default and scripts only from the app itself', () => {
    const policy = directives(CONTENT_SECURITY_POLICY)
    expect(policy.get('default-src')).toEqual(["'none'"])
    expect(policy.get('script-src')).toEqual(["'self'"])
  })

  it('has no way to run inline or generated code, and no remote or wildcard source', () => {
    for (const keyword of [
      "'unsafe-inline'",
      "'unsafe-eval'",
      "'wasm-unsafe-eval'",
      "'unsafe-hashes'",
    ]) {
      expect(CONTENT_SECURITY_POLICY).not.toContain(keyword)
    }
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/(?:^|\s)(?:\*|https?:|wss?:|ftp:)/u)
    expect(CONTENT_SECURITY_POLICY).not.toContain('nonce-')
  })

  it('forbids framing, <base> and form posts', () => {
    const policy = directives(CONTENT_SECURITY_POLICY)
    expect(policy.get('frame-ancestors')).toEqual(["'none'"])
    expect(policy.get('base-uri')).toEqual(["'none'"])
    expect(policy.get('form-action')).toEqual(["'none'"])
  })

  it('has every directive once, separated by "; ", without a trailing separator', () => {
    const names = CONTENT_SECURITY_POLICY.split('; ').map((directive) => directive.split(' ')[0])
    expect(new Set(names).size).toBe(names.length)
    expect(CONTENT_SECURITY_POLICY.endsWith(';')).toBe(false)
  })
})

describe('buildCsp for the dev server', () => {
  const devPolicy = buildCsp({ devServerUrl: 'http://localhost:5173' })

  it('adds the websocket to connect-src and unsafe-inline to style-src-elem, nothing else', () => {
    const production = directives(CONTENT_SECURITY_POLICY)
    const development = directives(devPolicy)

    // Everything of the production policy is still there, in the same order. The one new
    // directive, style-src-elem, comes right after style-src.
    const expectedNames = [...production.keys()]
    expectedNames.splice(expectedNames.indexOf('style-src') + 1, 0, 'style-src-elem')
    expect([...development.keys()]).toEqual(expectedNames)

    for (const [name, sources] of production) {
      const expected = name === 'connect-src' ? [...sources, 'ws://localhost:5173'] : sources
      expect(development.get(name), name).toEqual(expected)
    }
    expect(development.get('style-src-elem')).toEqual(["'self'", "'unsafe-inline'"])
  })

  it('keeps inline style attributes and every script restriction as in production', () => {
    const development = directives(devPolicy)
    // style-src governs style="..." attributes (style-src-attr falls back to it): still 'self'.
    expect(development.get('style-src')).toEqual(["'self'"])
    expect(development.get('script-src')).toEqual(["'self'"])
    expect(devPolicy).not.toContain("'unsafe-eval'")
    // 'unsafe-inline' appears once, and only for <style> elements.
    expect(devPolicy.match(/'unsafe-inline'/gu)).toHaveLength(1)
    expect(devPolicy).toContain("style-src-elem 'self' 'unsafe-inline'")
  })

  it('uses wss for an https dev server and keeps its port', () => {
    const policy = directives(buildCsp({ devServerUrl: 'https://localhost:8443/' }))
    expect(policy.get('connect-src')).toEqual(["'self'", 'wss://localhost:8443'])
  })

  it('refuses a dev server address that is not http(s)', () => {
    expect(() => buildCsp({ devServerUrl: 'file:///etc/passwd' })).toThrow(/http or https/u)
    expect(() => buildCsp({ devServerUrl: 'not a url' })).toThrow(TypeError)
  })

  it('leaves the production policy untouched when asked for it afterwards', () => {
    expect(buildCsp()).toBe(EXACT_POLICY)
  })
})

describe('installDevCsp', () => {
  type Details = { responseHeaders?: Record<string, string[]> }
  type Listener = (
    details: Details,
    callback: (response: { responseHeaders?: object }) => void,
  ) => void

  function install(devServerUrl = 'http://localhost:5173/') {
    const onHeadersReceived = vi.fn<(filter: { urls: string[] }, listener: Listener) => void>()
    installDevCsp({ webRequest: { onHeadersReceived } } as never, devServerUrl)
    const call = onHeadersReceived.mock.calls[0]
    if (call === undefined) throw new Error('no listener registered')
    return { onHeadersReceived, filter: call[0], listener: call[1] }
  }

  function respond(listener: Listener, details: Details): Record<string, string[]> {
    let sent: Record<string, string[]> = {}
    listener(details, (response) => {
      sent = (response.responseHeaders ?? {}) as Record<string, string[]>
    })
    return sent
  }

  it('hooks the responses of the dev server origin only, once', () => {
    const { onHeadersReceived, filter } = install('http://localhost:5173/some/path')
    expect(onHeadersReceived).toHaveBeenCalledOnce()
    expect(filter).toEqual({ urls: ['http://localhost:5173/*'] })
  })

  it('adds the development policy and keeps the other headers', () => {
    const { listener } = install()
    const headers = respond(listener, {
      responseHeaders: { 'Content-Type': ['text/html'], 'Cache-Control': ['no-cache'] },
    })
    expect(headers['Content-Security-Policy']).toEqual([
      buildCsp({ devServerUrl: 'http://localhost:5173' }),
    ])
    expect(headers['Content-Type']).toEqual(['text/html'])
    expect(headers['Cache-Control']).toEqual(['no-cache'])
  })

  it('replaces a policy the server sent, whatever the case of the header name', () => {
    const { listener } = install()
    const headers = respond(listener, {
      responseHeaders: { 'content-security-policy': ['default-src *'], 'X-Other': ['1'] },
    })
    expect(Object.keys(headers).filter((name) => /content-security-policy/iu.test(name))).toEqual([
      'Content-Security-Policy',
    ])
    expect(headers['Content-Security-Policy']).toEqual([
      buildCsp({ devServerUrl: 'http://localhost:5173' }),
    ])
    expect(headers['X-Other']).toEqual(['1'])
  })

  it('copes with a response that has no headers at all', () => {
    const { listener } = install()
    expect(Object.keys(respond(listener, {}))).toEqual(['Content-Security-Policy'])
  })
})
