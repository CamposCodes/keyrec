import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { KeyrecError } from '../../shared/errors'
import { createRedactor, type RedactorOptions } from './redact'

// Roots and case rules are passed explicitly, so the results do not depend on the OS the test runs on.
function redactor(options: RedactorOptions = {}) {
  return createRedactor({ caseInsensitive: false, ...options })
}

describe('redactor: home folders', () => {
  const generic = redactor()

  it.each([
    [
      'backslashes',
      String.raw`C:\Users\alice\Videos\KEYREC\a.webm`,
      String.raw`~\Videos\KEYREC\a.webm`,
    ],
    ['forward slashes', 'C:/Users/alice/Videos/a.webm', '~/Videos/a.webm'],
    [
      'escaped (doubled) backslashes',
      String.raw`C:\\Users\\alice\\AppData`,
      String.raw`~\\AppData`,
    ],
    ['a lower-case drive and folder', String.raw`c:\users\alice\x`, String.raw`~\x`],
    ['a file URL', 'file:///C:/Users/alice/app/index.html', 'file:///~/app/index.html'],
    ['an extended-length prefix', String.raw`\\?\C:\Users\alice\x`, String.raw`\\?\~\x`],
    [
      'an 8.3 short name',
      String.raw`C:\Users\ALICEB~1\AppData\Local\Temp`,
      String.raw`~\AppData\Local\Temp`,
    ],
    ['macOS', '/Users/alice/Movies/KEYREC', '~/Movies/KEYREC'],
    ['Linux', '/home/alice/Videos/KEYREC', '~/Videos/KEYREC'],
    [
      'a stack frame',
      'at run (/home/alice/app/out/main.js:10:5)',
      'at run (~/app/out/main.js:10:5)',
    ],
    ['a quoted path', `open '/home/alice/a.txt' failed`, `open '~/a.txt' failed`],
    [
      'a path inside a sentence',
      'cannot read C:\\Users\\alice because of EPERM',
      'cannot read ~ because of EPERM',
    ],
  ])('replaces the home folder of any account in %s', (_label, input, expected) => {
    expect(generic.string(input)).toBe(expected)
  })

  it('leaves paths that only look similar', () => {
    for (const text of [
      'https://example.com/home/page',
      '/mnt/home/data',
      'C:\\Program Files\\KEYREC',
      '/usr/share/home',
      'users and home',
    ]) {
      expect(generic.string(text), text).toBe(text)
    }
  })
})

describe('redactor: known folders', () => {
  const folders = redactor({
    roots: [
      { path: String.raw`C:\Users\John Smith`, label: '~' },
      { path: String.raw`C:\Users\John Smith\AppData\Roaming\KEYREC`, label: '<userData>' },
      { path: String.raw`C:\Users\John Smith\AppData\Local\Temp`, label: '<temp>' },
    ],
  })

  it('prefers the most specific folder, whatever order the roots were given in', () => {
    expect(
      folders.string(String.raw`C:\Users\John Smith\AppData\Roaming\KEYREC\logs\keyrec.log`),
    ).toBe(String.raw`<userData>\logs\keyrec.log`)
    expect(folders.string(String.raw`C:\Users\John Smith\AppData\Local\Temp\x.wav`)).toBe(
      String.raw`<temp>\x.wav`,
    )
    expect(folders.string(String.raw`C:\Users\John Smith\Videos\a.webm`)).toBe(
      String.raw`~\Videos\a.webm`,
    )
  })

  it('hides an account name that contains a space, which the generic rule cannot see', () => {
    expect(folders.string('C:/Users/John Smith/Videos')).toBe('~/Videos')
    expect(folders.string(String.raw`C:\\Users\\John Smith\\Videos`)).toBe(String.raw`~\\Videos`)
  })

  it('matches without regard to case when asked to, and not otherwise', () => {
    // A folder the generic home rules cannot see, so only the root decides.
    const roots = [{ path: '/srv/Ann', label: '<ann>' }]
    expect(createRedactor({ roots, caseInsensitive: true }).string('/SRV/ann/x')).toBe('<ann>/x')
    expect(createRedactor({ roots, caseInsensitive: false }).string('/SRV/ann/x')).toBe(
      '/SRV/ann/x',
    )
    expect(createRedactor({ roots, caseInsensitive: false }).string('/srv/Ann/x')).toBe('<ann>/x')
  })

  it('does not treat a longer name as the same folder', () => {
    const ann = redactor({ roots: [{ path: '/srv/ann', label: '<ann>' }] })
    expect(ann.string('/srv/ann/file')).toBe('<ann>/file')
    expect(ann.string('/srv/annabel/file')).toBe('/srv/annabel/file')
    expect(ann.string('/srv/ann.bak/file')).toBe('/srv/ann.bak/file')
    expect(ann.string('see /srv/ann.')).toBe('see <ann>.')
    expect(ann.string('/data/srv/ann/file')).toBe('/data/srv/ann/file')
  })

  it('accepts a root with a trailing slash or with mixed separators', () => {
    const mixed = redactor({ roots: [{ path: 'D:/Media/KEYREC/', label: '<out>' }] })
    expect(mixed.string(String.raw`D:\Media\KEYREC\2026-11\a.webm`)).toBe(
      String.raw`<out>\2026-11\a.webm`,
    )
    expect(mixed.string('D:/Media/KEYREC/2026-11/a.webm')).toBe('<out>/2026-11/a.webm')
  })

  it('refuses a root that would swallow every path', () => {
    const unsafe = redactor({
      roots: [
        { path: '/', label: '<root>' },
        { path: 'C:\\', label: '<drive>' },
        { path: 'C:', label: '<drive>' },
        { path: '', label: '<empty>' },
      ],
    })
    expect(unsafe.string('/etc/hosts and C:\\Windows')).toBe('/etc/hosts and C:\\Windows')
  })

  it('takes a root added later', () => {
    const later = redactor()
    expect(later.string('/media/clients/acme/a.webm')).toBe('/media/clients/acme/a.webm')
    later.addRoot({ path: '/media/clients/acme', label: '<recordings>' })
    expect(later.string('/media/clients/acme/a.webm')).toBe('<recordings>/a.webm')
  })

  it('escapes regex characters in a root', () => {
    const odd = redactor({ roots: [{ path: '/srv/a+b (x)/[c]', label: '<odd>' }] })
    expect(odd.string('/srv/a+b (x)/[c]/f')).toBe('<odd>/f')
    expect(odd.string('/srv/aab (x)/[c]/f')).toBe('/srv/aab (x)/[c]/f')
  })
})

describe('redactor: emails, account names and secrets', () => {
  const r = redactor({ usernames: ['alice', 'jo'] })

  it('replaces email addresses', () => {
    expect(r.string('sent to ann.lee+test@example.co.uk, bob@x.io;')).toBe(
      'sent to <email>, <email>;',
    )
    expect(r.string('mailto:ann@example.com?subject=x')).toBe('mailto:<email>?subject=x')
  })

  it('leaves package specifiers and versions that look a little like addresses', () => {
    for (const text of ['@vue/test-utils', 'better-sqlite3@13.2.0', 'pkg@1.2.3-beta.1', 'a @ b']) {
      expect(r.string(text), text).toBe(text)
    }
  })

  it('hides the account name as a whole word, ignoring case and very short names', () => {
    expect(r.string('user Alice logged in; alice-backup stays; alicebell stays')).toBe(
      'user <user> logged in; <user>-backup stays; alicebell stays',
    )
    expect(r.string('jo and jose')).toBe('jo and jose')
  })

  it('hides credentials in URLs, bearer tokens and key=value pairs', () => {
    expect(r.string('GET https://user:p%40ss@host.example/a')).toBe(
      'GET https://<redacted>@host.example/a',
    )
    expect(r.string('Authorization: Bearer abcdefghijklmnop123456==')).toBe(
      'Authorization: <redacted> <redacted>',
    )
    expect(r.string('Bearer abcdefghijklmnop')).toBe('Bearer <redacted>')
    expect(r.string('https://x.test/a?token=abc123&page=2')).toBe(
      'https://x.test/a?token=<redacted>&page=2',
    )
    expect(r.string('{"password":"hunter2","ok":true}')).toBe('{"password":"<redacted>","ok":true}')
    expect(r.string('api_key=sk-12345 secret: shh')).toBe('api_key=<redacted> secret: <redacted>')
  })

  it('does not touch words that merely contain a sensitive word', () => {
    for (const text of ['token_count 12', 'max tokens 128', 'passwords are hashed', 'secretary']) {
      expect(r.string(text), text).toBe(text)
    }
  })

  it('keeps the type of a data: URI and drops its content', () => {
    const page =
      'data:text/html;charset=utf-8,' + encodeURIComponent('<p>what a person typed</p>'.repeat(4))
    const dropped = r.string(page)
    expect(dropped).toMatch(/^data:text\/html;charset=utf-8,\[\d+ chars omitted\]$/)
    expect(dropped).not.toContain('person')

    const image = 'data:image/png;base64,' + 'iVBORw0KGgo'.repeat(10)
    expect(r.string(`inline ${image} end`)).toMatch(
      /^inline data:image\/png;base64,\[\d+ chars omitted\] end$/,
    )
    // A data URL that is cut by quotes and parentheses (an encoded script) is hidden whole.
    const script = `data:text/html,${encodeURIComponent("console.warn('secret text (here)')")}`
    expect(r.string(script)).not.toContain('secret')
  })

  it('leaves text that only looks like a data: URI', () => {
    for (const text of ['metadata: stays', 'data: stays', 'data:short,1234', 'update data:1,2']) {
      expect(r.string(text), text).toBe(text)
    }
  })

  it('is idempotent: redacting twice gives the same text', () => {
    const text =
      String.raw`C:\Users\alice\x a@b.co Bearer abcdefghijkl token=zzz alice ` +
      'https://u:p@h.io/ data:text/plain,' +
      'z'.repeat(60)
    const once = r.string(text)
    expect(r.string(once)).toBe(once)
  })
})

describe('redactor: size limits', () => {
  it('cuts long text after redaction and says how much was cut', () => {
    const r = redactor({ maxStringLength: 20 })
    expect(r.string('x'.repeat(50))).toBe(`${'x'.repeat(20)}…[+30 chars]`)
    expect(r.string('short')).toBe('short')
    // Redaction shrinks the text first, so a long path does not eat the budget.
    expect(r.string('C:\\Users\\alice\\' + 'y'.repeat(18))).toBe('~\\' + 'y'.repeat(18))
  })

  it('stays fast on large blobs shaped to make a regex rescan itself', () => {
    const r = redactor({
      usernames: ['alice'],
      roots: [
        { path: '/srv/ann', label: '<ann>' },
        { path: String.raw`C:\Users\Ann`, label: '~' },
      ],
    })
    const blobs = [
      'a'.repeat(60_000) + ' ' + 'b.'.repeat(5_000) + '@',
      'a@' + 'b.'.repeat(30_000),
      '/home/' + 'x'.repeat(60_000),
      // A long dotted string without `://`, and long runs of separators: each used to be quadratic.
      'a.'.repeat(30_000),
      'x:' + '/'.repeat(60_000),
      '\\'.repeat(60_000),
      'C:' + '\\'.repeat(60_000) + 'Users',
      'a:'.repeat(30_000),
      'token='.repeat(10_000),
      'data:'.repeat(12_000),
      'data:x,'.repeat(9_000),
    ]
    const started = performance.now()
    for (const blob of blobs) r.string(blob)
    // Quadratic behaviour takes many seconds on these. The bound is generous for a busy machine.
    expect(performance.now() - started).toBeLessThan(2_000)
  })

  it('cuts at 64 KiB before it runs the expressions, and still reports what was cut', () => {
    const r = redactor({ maxStringLength: 100_000 })
    const out = r.string('z'.repeat(200_000))
    expect(out).toBe(`${'z'.repeat(64 * 1024)}…[+${String(200_000 - 64 * 1024)} chars]`)
  })
})

describe('redactor: values', () => {
  const r = redactor({ usernames: ['alice'] })

  it('passes plain data through and redacts the strings in it', () => {
    expect(
      r.value({ n: 1, ok: true, none: null, list: ['a@b.co', 2], nested: { p: '/home/alice/x' } }),
    ).toEqual({ n: 1, ok: true, none: null, list: ['<email>', 2], nested: { p: '~/x' } })
  })

  it('makes primitives JSON-safe', () => {
    const out = r.value({
      nan: Number.NaN,
      inf: Number.POSITIVE_INFINITY,
      big: 10n,
      sym: Symbol('s'),
      fn: function namedFunction() {
        return 1
      },
      anon: (
        () => () =>
          1
      )(),
      undef: undefined,
    })
    expect(JSON.parse(JSON.stringify(out))).toEqual({
      nan: 'NaN',
      inf: 'Infinity',
      big: '10n',
      sym: 'Symbol(s)',
      fn: '[Function namedFunction]',
      anon: '[Function anonymous]',
    })
  })

  it('hides the value of a key that names a secret or a person’s content', () => {
    expect(
      r.value({
        password: 'x',
        apiKey: 'x',
        accessToken: 'x',
        Authorization: 'x',
        'set-cookie': 'x',
        text: 'hello world',
        transcript: 'hello',
        segments: [{ text: 'a' }],
        prompt: 'p',
        windowTitle: 'Inbox - ann@x.com',
        sourceName: 'Screen 1',
        tokens: 12,
        textColor: 'red',
      }),
    ).toEqual({
      password: '<redacted>',
      apiKey: '<redacted>',
      accessToken: '<redacted>',
      Authorization: '<redacted>',
      'set-cookie': '<redacted>',
      text: '<omitted>',
      transcript: '<omitted>',
      segments: '<omitted>',
      prompt: '<omitted>',
      windowTitle: '<omitted>',
      sourceName: '<omitted>',
      tokens: 12,
      textColor: 'red',
    })
  })

  it('redacts keys too, because a map keyed by path would leak it', () => {
    expect(r.value({ '/home/alice/a.webm': 100 })).toEqual({ '~/a.webm': 100 })
  })

  it('serializes an error with its stack, system fields and cause chain, redacted', () => {
    const cause = Object.assign(new Error("ENOENT: no such file, open '/home/alice/a.wav'"), {
      code: 'ENOENT',
      errno: -2,
      syscall: 'open',
      path: '/home/alice/a.wav',
    })
    const error = new KeyrecError('CAP_E_FFMPEG_FAILED', 'job wav16k failed for ann@x.com', {
      cause,
      details: { exit: 1, token: 'secret' },
    })
    const out = r.value(error) as Record<string, unknown>
    expect(out).toMatchObject({
      name: 'KeyrecError',
      message: 'job wav16k failed for <email>',
      code: 'CAP_E_FFMPEG_FAILED',
      details: { exit: 1, token: '<redacted>' },
      cause: {
        name: 'Error',
        message: "ENOENT: no such file, open '~/a.wav'",
        code: 'ENOENT',
        errno: -2,
        syscall: 'open',
        path: '~/a.wav',
      },
    })
    expect(typeof out.stack).toBe('string')
    expect(JSON.stringify(out)).not.toMatch(/alice|ann@x/)
  })

  it('recognises an Error from another realm', () => {
    const foreign: unknown = runInNewContext('new Error("from elsewhere")')
    expect(foreign instanceof Error).toBe(false)
    expect(r.value(foreign)).toMatchObject({ name: 'Error', message: 'from elsewhere' })
  })

  it('cuts a long stack and keeps the first lines', () => {
    const error = new Error('deep')
    error.stack = [
      'Error: deep',
      ...Array.from({ length: 100 }, (_, i) => `    at f${String(i)} (/home/alice/x.js:1:1)`),
    ].join('\n')
    const stack = (r.value(error) as { stack: string }).stack
    const lines = stack.split('\n')
    expect(lines.length).toBeLessThan(45)
    expect(lines[1]).toBe('    at f0 (~/x.js:1:1)')
    expect(stack).toContain('… 61 more lines')
  })

  it('names the kinds of object it will not walk', () => {
    expect(
      r.value({
        date: new Date(Date.UTC(2026, 10, 27, 12, 0, 0)),
        badDate: new Date(Number.NaN),
        url: new URL('https://x.test/a?token=abc12345&n=1'),
        re: new RegExp('ann@example.com', 'u'),
        map: new Map([[1, 2]]),
        set: new Set([1, 2, 3]),
        buffer: Buffer.from('secret audio'),
        bytes: new Uint8Array(4),
        ab: new ArrayBuffer(8),
        promise: Promise.resolve(1),
      }),
    ).toEqual({
      date: '2026-11-27T12:00:00.000Z',
      badDate: 'Invalid Date',
      url: 'https://x.test/a?token=<redacted>&n=1',
      re: '/<email>/u',
      map: '[Map(1)]',
      set: '[Set(3)]',
      buffer: '[Buffer 12 bytes]',
      bytes: '[Uint8Array 4 bytes]',
      ab: '[ArrayBuffer 8 bytes]',
      promise: '[Promise]',
    })
  })

  it('breaks cycles but keeps a value that is shared, not circular', () => {
    const shared = { v: 1 }
    const cyclic: Record<string, unknown> = { a: shared, b: shared }
    cyclic.self = cyclic
    expect(r.value(cyclic)).toEqual({ a: { v: 1 }, b: { v: 1 }, self: '[Circular]' })
  })

  it('limits depth, keys and array items, and says what it left out', () => {
    const limited = redactor({ maxDepth: 3, maxEntries: 3 })
    expect(limited.value({ a: { b: { c: { d: 1 } } } })).toEqual({ a: { b: { c: '[Object]' } } })
    expect(limited.value({ a: [[[1]]] })).toEqual({ a: [['[Array(1)]']] })
    expect(limited.value({ k1: 1, k2: 2, k3: 3, k4: 4, k5: 5 })).toEqual({
      k1: 1,
      k2: 2,
      k3: 3,
      '…': '2 more keys',
    })
    expect(limited.value([1, 2, 3, 4, 5])).toEqual([1, 2, 3, '…2 more items'])
  })

  it('never runs a getter', () => {
    let called = false
    const withGetter = {
      get risky(): string {
        called = true
        return 'x'
      },
      plain: 1,
    }
    expect(r.value(withGetter)).toEqual({ risky: '[Getter]', plain: 1 })
    expect(called).toBe(false)
  })

  it('survives a revoked proxy and an object whose keys throw', () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(r.value({ proxy })).toEqual({ proxy: '[Unreadable]' })
    const hostile = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error('no keys for you')
        },
      },
    )
    expect(r.value(hostile)).toBe('[Unreadable]')
    const errorWithThrowingMessage = Object.defineProperty(new Error('x'), 'message', {
      get() {
        throw new Error('getter')
      },
    })
    expect(r.value(errorWithThrowingMessage)).toMatchObject({ message: '[Unreadable]' })
  })

  it('keeps a hostile __proto__ key as data', () => {
    const parsed: unknown = JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}')
    const out = r.value(parsed) as Record<string, unknown>
    expect(Object.keys(out).sort()).toEqual(['__proto__', 'ok'])
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('does not modify its input', () => {
    const input = Object.freeze({
      path: '/home/alice/a',
      nested: Object.freeze({ list: Object.freeze(['a@b.co']) }),
    })
    expect(r.value(input)).toEqual({ path: '~/a', nested: { list: ['<email>'] } })
    expect(input).toEqual({ path: '/home/alice/a', nested: { list: ['a@b.co'] } })
  })
})
