// The record of what the seams did, shared by all of them. A seam writes one entry per call it
// intercepts (`shell.openExternal`, a dialog that was answered, a hotkey that was registered), and a
// test reads them back through `globalThis.__keyrecTest` with `electronApp.evaluate`. Entries are
// plain JSON, because that is all `evaluate` can bring back from the main process.

export interface TestEvent {
  /** 1, 2, 3, ... in the order the seams recorded them. */
  readonly seq: number
  /** Wall clock, ms since the epoch. */
  readonly at: number
  /** The seam: `shell`, `dialogs`, `hotkeys`, ... */
  readonly seam: string
  /** What happened: `openExternal`, `register`, ... */
  readonly name: string
  readonly data: unknown
}

export interface EventFilter {
  readonly seam?: string
  readonly name?: string
}

const MAX_DEPTH = 6
const MAX_STRING = 2_000
const MAX_ENTRIES = 200

/**
 * A JSON-safe copy of a value: functions, symbols and class instances that are not plain data become
 * a short description, cycles and very deep values are cut, and an Error keeps its name and message.
 * It never throws, because a seam must not fail while it is merely taking notes.
 */
export function toJsonSafe(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  switch (typeof value) {
    case 'string':
      return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}...` : value
    case 'number':
      return Number.isFinite(value) ? value : String(value)
    case 'boolean':
    case 'undefined':
      return value
    case 'bigint':
      return value.toString()
    case 'symbol':
      return value.toString()
    case 'function':
      return '[function]'
    default:
  }
  if (value === null) return null
  const object = value as object
  if (seen.has(object)) return '[circular]'
  if (depth >= MAX_DEPTH) return '[too deep]'
  seen.add(object)
  try {
    if (object instanceof Error) return { name: object.name, message: object.message }
    if (Array.isArray(object)) {
      return object.slice(0, MAX_ENTRIES).map((item: unknown) => toJsonSafe(item, depth + 1, seen))
    }
    if (object instanceof Uint8Array)
      return `[${object.constructor.name} of ${object.byteLength} bytes]`
    const prototype = Object.getPrototypeOf(object) as unknown
    if (prototype !== Object.prototype && prototype !== null) {
      // A BrowserWindow, a NativeImage, a WebContents: say what it is and leave it at that.
      return `[${object.constructor.name}]`
    }
    const copy: Record<string, unknown> = {}
    for (const key of Object.keys(object).slice(0, MAX_ENTRIES)) {
      copy[key] = toJsonSafe((object as Record<string, unknown>)[key], depth + 1, seen)
    }
    return copy
  } catch {
    return '[unreadable]'
  } finally {
    seen.delete(object)
  }
}

export class CallLog {
  private readonly entries: TestEvent[] = []
  private sequence = 0

  constructor(private readonly now: () => number = Date.now) {}

  /** Adds an entry. `data` is copied as JSON, so a later change to it does not rewrite history. */
  record(seam: string, name: string, data?: unknown): TestEvent {
    this.sequence += 1
    const entry: TestEvent = {
      seq: this.sequence,
      at: this.now(),
      seam,
      name,
      data: toJsonSafe(data),
    }
    this.entries.push(entry)
    return entry
  }

  list(filter: EventFilter = {}): TestEvent[] {
    return this.entries.filter(
      (entry) =>
        (filter.seam === undefined || entry.seam === filter.seam) &&
        (filter.name === undefined || entry.name === filter.name),
    )
  }

  /** Forgets the entries of one seam, or of all of them. The sequence numbers keep counting. */
  clear(seam?: string): void {
    if (seam === undefined) {
      this.entries.length = 0
      return
    }
    for (let index = this.entries.length - 1; index >= 0; index -= 1) {
      if (this.entries[index]?.seam === seam) this.entries.splice(index, 1)
    }
  }
}
