// Redaction of what goes into the log (ARCH-20; docs/plan/02-capture.md section 8: "Log no PII;
// relativize paths"). Every record passes through a Redactor before any sink sees it.
//
// What it removes or shortens, in this order:
//   0. The payload of a `data:` URI, which is content, not an address.
//   1. Known folders become a label: the user's home -> `~`, userData -> `<userData>`, and so on.
//   2. The home folder of any account (`C:\Users\<name>`, `/Users/<name>`, `/home/<name>`) -> `~`.
//   3. Credentials in URLs, bearer tokens and `token=...` style pairs.
//   4. Email addresses -> `<email>`.
//   5. The account name of the current user, wherever it still appears as a word -> `<user>`.
// In objects, the value of a key that names a secret becomes `<redacted>`, and the value of a key
// that names content (transcript text, prompts, window titles) becomes `<omitted>`.
//
// Not covered, on purpose: IP addresses (the app never logs the user's own, and four-part version
// numbers look the same) and free text that merely mentions a person. Call sites must not log
// what a person said or typed. This is a safety net, not a licence.

export interface RedactionRoot {
  /** Absolute folder path. Trailing separators and either kind of slash are accepted. */
  readonly path: string
  /** What replaces the folder in the output, for example `<userData>`. */
  readonly label: string
}

export interface RedactorOptions {
  /** Folders shown as a label. The most specific folder wins. */
  readonly roots?: readonly RedactionRoot[]
  /** Account names to hide as whole words. Names shorter than 3 characters are ignored. */
  readonly usernames?: readonly string[]
  /** Match roots without regard to case. Defaults to true on Windows and macOS. */
  readonly caseInsensitive?: boolean
  /** Longest string kept, after redaction. Longer text is cut and marked. Default 4000. */
  readonly maxStringLength?: number
  /** Objects nested deeper than this are summarized. Default 5. */
  readonly maxDepth?: number
  /** Keys per object and items per array kept. Default 40. */
  readonly maxEntries?: number
}

export interface Redactor {
  /** Redacts and truncates text. */
  string(text: string): string
  /** A JSON-safe, redacted copy of any value. Never throws and never modifies the input. */
  value(input: unknown): unknown
  /** Registers one more folder, for example the recordings folder once settings are loaded. */
  addRoot(root: RedactionRoot): void
}

const REDACTED = '<redacted>'
const OMITTED = '<omitted>'
const EMAIL = '<email>'
const USER = '<user>'
const HOME = '~'

/** Text longer than this is cut before the regexes run, so a huge blob cannot stall the logger. */
const HARD_TEXT_LIMIT = 64 * 1024
const MIN_USERNAME_LENGTH = 3
const MAX_STACK_LINES = 40

/**
 * A run of path separators of either kind: also matches the doubled backslashes of escaped JSON.
 * The run is bounded, because an unbounded one is quadratic on a long run of slashes.
 */
const SEPARATORS = String.raw`[\\/]{1,8}`
/** A path segment such as an account name. Stops at spaces and at punctuation that ends a path. */
const NAME = String.raw`[^\\/:*?"<>|\s'` + '`' + String.raw`),;\]}]+`

const WINDOWS_HOME = new RegExp(
  String.raw`(?<![A-Za-z0-9])[A-Za-z]:${SEPARATORS}Users${SEPARATORS}${NAME}`,
  'gi',
)
const POSIX_HOME = new RegExp(String.raw`(?<![\w.~-])/(?:Users|home)/${NAME}`, 'g')

// The lookbehind starts a match only at the beginning of a run of address characters, which keeps
// the scan linear on long blobs that contain no `@`.
const EMAIL_ADDRESS =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g

// The scheme is bounded: an unbounded `[a-z0-9+.-]*` rescans a long dotted string from every dot.
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]{0,31}:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi

// A data: URI carries its content in the URL: an inline page, an image. The payload is dropped
// and only the type kept. It runs to the next whitespace, which may swallow a little text after
// it in a JSON string; that errs on the side of hiding. `\bdata:` skips words such as "metadata:".
// The header (media type and parameters) is bounded, or text like `data:data:data:...` would be
// rescanned from every `data:`.
const DATA_URI = /\bdata:([^\s,]{0,100}),[^\s]{32,}/gi
const AUTH_SCHEME = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]{8,}=*/gi
const SECRET_PAIR =
  /\b((?:access|refresh|id|auth|api|client|session)[_-]?(?:token|key|secret)|token|secret|password|passwd|pwd|authorization)(["']?\s*[:=]\s*["']?)([^\s"'&,;]+)/gi

/** Keys whose value is a credential. */
const SECRET_KEY =
  /^(?:pass(?:word|wd)?|pwd|secret|(?:access|refresh|id|auth|api|client|session|private)[_-]?(?:token|key|secret)|token|authorization|cookie|set-cookie|credentials?)$/i
/** Keys whose value is what a person said, typed or has open: never logged. */
const CONTENT_KEY =
  /^(?:text|transcript|transcription|segments|words|prompt|glossary|captions?|title|window[_-]?title|source[_-]?name)$/i

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

interface CompiledRoot {
  readonly length: number
  readonly pattern: RegExp
  readonly label: string
}

function compileRoot(root: RedactionRoot, caseInsensitive: boolean): CompiledRoot | undefined {
  const trimmed = root.path.replace(/[\\/]+$/, '')
  // Refuse a root that would swallow everything: `/`, `C:`, an empty path.
  if (trimmed === '' || /^[A-Za-z]:$/.test(trimmed)) return undefined
  const body = trimmed
    .split(/[\\/]+/)
    .map(escapeRegExp)
    .join(SEPARATORS)
  return {
    length: trimmed.length,
    // Not preceded by a name character, and not followed by one: `/home/ann` is not `/home/annabel`.
    pattern: new RegExp(`(?<![\\w.~-])${body}(?![\\w-]|\\.\\w)`, caseInsensitive ? 'gi' : 'g'),
    label: root.label,
  }
}

function compileUsernames(names: readonly string[]): RegExp | undefined {
  const usable = [...new Set(names.filter((name) => name.length >= MIN_USERNAME_LENGTH))]
  if (usable.length === 0) return undefined
  const alternatives = usable.map(escapeRegExp).join('|')
  return new RegExp(`(?<![A-Za-z0-9_])(?:${alternatives})(?![A-Za-z0-9_])`, 'gi')
}

function readProperty(object: object, key: string): unknown {
  try {
    return (object as Record<string, unknown>)[key]
  } catch {
    return '[Unreadable]'
  }
}

interface Entries {
  readonly entries: readonly (readonly [string, unknown])[]
  /** How many there were before the limit. */
  readonly total: number
}

/**
 * The first `limit` own enumerable properties. Only data properties are read: an accessor is
 * reported as `[Getter]`, so logging an object never runs code that belongs to it.
 */
function ownEntries(object: object, limit: number): Entries {
  const keys = Object.keys(object)
  const entries: [string, unknown][] = []
  for (const key of keys.slice(0, limit)) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key)
    if (descriptor === undefined) continue
    entries.push([key, 'value' in descriptor ? (descriptor.value as unknown) : '[Getter]'])
  }
  return { entries, total: keys.length }
}

/**
 * An Error, including one from another realm (a `vm` context), where `instanceof` fails. The brand
 * is that of a real Error object, whatever its class. (`util.types.isNativeError` says the same
 * and is deprecated in favour of `Error.isError`, which TypeScript's ES2025 library lacks.)
 * Throws on a revoked proxy, so call it inside a `try`.
 */
function isError(value: object): value is Error {
  return value instanceof Error || Object.prototype.toString.call(value) === '[object Error]'
}

/** `out[key] = value` would reshape `out` for the key `__proto__`. */
function setOwn(out: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true })
}

export function createRedactor(options: RedactorOptions = {}): Redactor {
  const caseInsensitive =
    options.caseInsensitive ?? (process.platform === 'win32' || process.platform === 'darwin')
  const maxString = options.maxStringLength ?? 4_000
  const maxDepth = options.maxDepth ?? 5
  const maxEntries = options.maxEntries ?? 40

  const rootSpecs: RedactionRoot[] = [...(options.roots ?? [])]
  let roots: CompiledRoot[] = []
  const compileRoots = (): void => {
    roots = rootSpecs
      .map((root) => compileRoot(root, caseInsensitive))
      .filter((root): root is CompiledRoot => root !== undefined)
      // The longest folder first, so `<userData>` wins over the home folder that contains it.
      .sort((a, b) => b.length - a.length)
  }
  compileRoots()
  const usernames = compileUsernames(options.usernames ?? [])

  const redactText = (text: string): string => {
    const beyondHardLimit = Math.max(0, text.length - HARD_TEXT_LIMIT)
    let out = beyondHardLimit > 0 ? text.slice(0, HARD_TEXT_LIMIT) : text
    out = out.replace(
      DATA_URI,
      (match, header: string) => `data:${header},[${String(match.length)} chars omitted]`,
    )
    for (const root of roots) out = out.replace(root.pattern, () => root.label)
    out = out.replace(WINDOWS_HOME, HOME).replace(POSIX_HOME, HOME)
    // Credentials in a URL go before emails: `https://user:pass@host.com` also looks like one.
    out = out
      .replace(URL_CREDENTIALS, `$1${REDACTED}@`)
      .replace(AUTH_SCHEME, `$1 ${REDACTED}`)
      .replace(SECRET_PAIR, `$1$2${REDACTED}`)
      .replace(EMAIL_ADDRESS, EMAIL)
    if (usernames !== undefined) out = out.replace(usernames, USER)
    const omitted = Math.max(0, out.length - maxString) + beyondHardLimit
    if (omitted === 0) return out
    return `${out.slice(0, maxString)}…[+${String(omitted)} chars]`
  }

  const trimStack = (stack: string): string => {
    const lines = stack.split('\n')
    return lines.length > MAX_STACK_LINES
      ? `${lines.slice(0, MAX_STACK_LINES).join('\n')}\n    … ${String(lines.length - MAX_STACK_LINES)} more lines`
      : stack
  }

  const walkEntries = (
    { entries, total }: Entries,
    depth: number,
    seen: WeakSet<object>,
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    for (const [key, value] of entries) {
      const safeKey = redactText(key)
      if (SECRET_KEY.test(key)) setOwn(out, safeKey, REDACTED)
      else if (CONTENT_KEY.test(key)) setOwn(out, safeKey, OMITTED)
      else setOwn(out, safeKey, walk(value, depth + 1, seen))
    }
    if (total > entries.length) setOwn(out, '…', `${String(total - entries.length)} more keys`)
    return out
  }

  const walkError = (
    error: Error,
    depth: number,
    seen: WeakSet<object>,
  ): Record<string, unknown> => {
    const fields: [string, unknown][] = [
      ['name', readProperty(error, 'name')],
      ['message', readProperty(error, 'message')],
    ]
    const stack = readProperty(error, 'stack')
    if (typeof stack === 'string') fields.push(['stack', trimStack(stack)])
    const own = ownEntries(error, maxEntries)
    for (const entry of own.entries) {
      if (!['name', 'message', 'stack'].includes(entry[0])) fields.push([entry[0], entry[1]])
    }
    // `cause` and `errors` (AggregateError) are own but not enumerable.
    for (const key of ['cause', 'errors']) {
      if (fields.some(([existing]) => existing === key)) continue
      const value = readProperty(error, key)
      if (value !== undefined) fields.push([key, value])
    }
    return walkEntries({ entries: fields, total: fields.length }, depth, seen)
  }

  const walkObject = (object: object, depth: number, seen: WeakSet<object>): unknown => {
    // Everything that inspects the object sits inside the `try`: `instanceof` and `Array.isArray`
    // throw on a revoked proxy.
    try {
      if (object instanceof Date) {
        return Number.isNaN(object.getTime()) ? 'Invalid Date' : object.toISOString()
      }
      if (object instanceof RegExp) return redactText(String(object))
      if (object instanceof URL) return redactText(object.href)
      if (object instanceof Map) return `[Map(${String(object.size)})]`
      if (object instanceof Set) return `[Set(${String(object.size)})]`
      if (object instanceof Promise) return '[Promise]'
      if (object instanceof ArrayBuffer) return `[ArrayBuffer ${String(object.byteLength)} bytes]`
      if (ArrayBuffer.isView(object)) {
        return `[${object.constructor.name} ${String(object.byteLength)} bytes]`
      }
      if (seen.has(object)) return '[Circular]'
      if (depth >= maxDepth) {
        return Array.isArray(object) ? `[Array(${String(object.length)})]` : '[Object]'
      }
      seen.add(object)
      if (isError(object)) return walkError(object, depth, seen)
      if (Array.isArray(object)) {
        const items = object.slice(0, maxEntries).map((item) => walk(item, depth + 1, seen))
        if (object.length > maxEntries) {
          items.push(`…${String(object.length - maxEntries)} more items`)
        }
        return items
      }
      return walkEntries(ownEntries(object, maxEntries), depth, seen)
    } catch {
      // A revoked proxy, or an exotic object that throws when it is inspected.
      return '[Unreadable]'
    } finally {
      seen.delete(object)
    }
  }

  function walk(input: unknown, depth: number, seen: WeakSet<object>): unknown {
    if (input === null) return null
    switch (typeof input) {
      case 'string':
        return redactText(input)
      case 'number':
        return Number.isFinite(input) ? input : String(input)
      case 'boolean':
        return input
      case 'bigint':
        return `${String(input)}n`
      case 'symbol':
        return redactText(input.toString())
      case 'function':
        return `[Function ${input.name === '' ? 'anonymous' : redactText(input.name)}]`
      case 'object':
        return walkObject(input, depth, seen)
      default:
        return undefined
    }
  }

  return {
    string: redactText,
    value: (input) => walk(input, 0, new WeakSet()),
    addRoot: (root) => {
      rootSpecs.push(root)
      compileRoots()
    },
  }
}
