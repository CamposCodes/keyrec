import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import { Patches } from '../patch'

// The `faults` seam (docs/plan/05-test-strategy.md, section 5.2): things that go wrong on purpose.
// A test lists them in `testConfig.faults`, or adds one while the app runs (`faults.add` on the
// bridge). The grammar, one string per fault:
//
//   enospc@chunk:N        the N-th chunk the ChunkWriter writes fails with ENOSPC (N from 1)
//   statfs:free=50MB      `fs.statfs` says that only this much is free (B, KB, MB, GB, TB, 1024 based)
//   trackEnded@2000       2000 ms into a recording the screen track ends, as when the OS stops sharing
//   micEnded@2000         2000 ms into a recording the microphone track ends, as when it is unplugged
//   ffmpegFail:remux      the ffmpeg stub fails this job (remux, recover, wav16k, exportMp4, probe, compressVp9, or all)
//   stopTimeout           the capture renderer never answers the stop, so the 5 s timeout runs
//
// Who acts on a fault.
//   statfs        this file. It replaces `fs.statfs`, `fs.statfsSync` and `fs.promises.statfs`, so
//                 whatever asks for free space (the disk guard, the model downloader) is told.
//   ffmpegFail    the `binaries` seam, which starts the ffmpeg stub in its `fail:<job>` mode.
//   the others    the capture, which owns the behaviour (src/main/capture/test-faults.ts). The
//                 registry is handed to it with `setCaptureFaults` (./install.ts): CaptureWindow skips
//                 the `stop` for `stopTimeout`, ends the screen track for `trackEnded@ms` and the
//                 microphone track for `micEnded@ms`, and the
//                 ChunkWriter gets an `fs` whose N-th chunk write fails for `enospc@chunk:N`.

export const FFMPEG_JOBS = [
  'remux',
  'recover',
  'wav16k',
  'exportMp4',
  'probe',
  'compressVp9',
] as const
export type FfmpegJob = (typeof FFMPEG_JOBS)[number]

export type Fault =
  | { readonly kind: 'enospc'; readonly chunk: number }
  | { readonly kind: 'statfs'; readonly freeBytes: number }
  | { readonly kind: 'trackEnded'; readonly afterMs: number }
  | { readonly kind: 'micEnded'; readonly afterMs: number }
  | { readonly kind: 'ffmpegFail'; readonly job: FfmpegJob | 'all' }
  | { readonly kind: 'stopTimeout' }

export type FaultKind = Fault['kind']

export const FAULT_GRAMMAR: readonly string[] = [
  'enospc@chunk:N',
  'statfs:free=<bytes>',
  'trackEnded@<ms>',
  'micEnded@<ms>',
  `ffmpegFail:<${[...FFMPEG_JOBS, 'all'].join('|')}>`,
  'stopTimeout',
]

const UNITS: Readonly<Record<string, number>> = {
  b: 1,
  kb: 1024,
  kib: 1024,
  mb: 1024 ** 2,
  mib: 1024 ** 2,
  gb: 1024 ** 3,
  gib: 1024 ** 3,
  tb: 1024 ** 4,
  tib: 1024 ** 4,
}

/** `50MB`, `1.5 GiB` and `4096` as a number of bytes. Throws on anything else. */
export function parseBytes(text: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*([a-z]+)?$/i.exec(text.trim())
  const unit = (match?.[2] ?? 'b').toLowerCase()
  const factor = UNITS[unit]
  if (match === null || factor === undefined) {
    throw new Error(`"${text}" is not a size (use bytes, or B, KB, MB, GB, TB, 1024 based)`)
  }
  return Math.floor(Number(match[1]) * factor)
}

function syntaxError(text: string): Error {
  return new Error(`"${text}" is not a fault. Faults are: ${FAULT_GRAMMAR.join(', ')}`)
}

export function parseFault(text: string): Fault {
  const trimmed = text.trim()
  let match = /^enospc@chunk:(\d+)$/.exec(trimmed)
  if (match !== null) {
    const chunk = Number(match[1])
    if (chunk < 1) throw new Error(`"${text}": chunks are counted from 1`)
    return { kind: 'enospc', chunk }
  }
  match = /^statfs:free=(.+)$/.exec(trimmed)
  if (match !== null) return { kind: 'statfs', freeBytes: parseBytes(match[1] ?? '') }
  match = /^trackEnded@(\d+)$/.exec(trimmed)
  if (match !== null) return { kind: 'trackEnded', afterMs: Number(match[1]) }
  match = /^micEnded@(\d+)$/.exec(trimmed)
  if (match !== null) return { kind: 'micEnded', afterMs: Number(match[1]) }
  match = /^ffmpegFail:(\w+)$/.exec(trimmed)
  if (match !== null) {
    const job = match[1] ?? ''
    if (job === 'all' || (FFMPEG_JOBS as readonly string[]).includes(job)) {
      return { kind: 'ffmpegFail', job: job as FfmpegJob | 'all' }
    }
    throw new Error(`"${text}": the ffmpeg jobs are ${[...FFMPEG_JOBS, 'all'].join(', ')}`)
  }
  if (trimmed === 'stopTimeout') return { kind: 'stopTimeout' }
  throw syntaxError(text)
}

export function formatFault(fault: Fault): string {
  switch (fault.kind) {
    case 'enospc':
      return `enospc@chunk:${fault.chunk}`
    case 'statfs':
      return `statfs:free=${fault.freeBytes}`
    case 'trackEnded':
      return `trackEnded@${fault.afterMs}`
    case 'micEnded':
      return `micEnded@${fault.afterMs}`
    case 'ffmpegFail':
      return `ffmpegFail:${fault.job}`
    case 'stopTimeout':
      return 'stopTimeout'
  }
}

/** The faults that are active now. One fault per kind: adding one replaces the one it names. */
export class FaultRegistry {
  private readonly faults = new Map<FaultKind, Fault>()
  private readonly listeners = new Set<() => void>()

  constructor(initial: readonly string[] = []) {
    for (const text of initial) this.add(text)
  }

  add(text: string): Fault {
    const fault = parseFault(text)
    this.faults.set(fault.kind, fault)
    this.changed()
    return fault
  }

  /** Removes the fault of a kind (all of them without one). Returns how many there were. */
  remove(kind?: FaultKind): number {
    const before = this.faults.size
    if (kind === undefined) this.faults.clear()
    else this.faults.delete(kind)
    this.changed()
    return before - this.faults.size
  }

  list(): string[] {
    return [...this.faults.values()].map(formatFault)
  }

  has(kind: FaultKind): boolean {
    return this.faults.has(kind)
  }

  /** The N of `enospc@chunk:N`: the chunk that fails, counted from 1. */
  enospcChunk(): number | undefined {
    const fault = this.faults.get('enospc')
    return fault?.kind === 'enospc' ? fault.chunk : undefined
  }

  statfsFreeBytes(): number | undefined {
    const fault = this.faults.get('statfs')
    return fault?.kind === 'statfs' ? fault.freeBytes : undefined
  }

  trackEndedAfterMs(): number | undefined {
    const fault = this.faults.get('trackEnded')
    return fault?.kind === 'trackEnded' ? fault.afterMs : undefined
  }

  micEndedAfterMs(): number | undefined {
    const fault = this.faults.get('micEnded')
    return fault?.kind === 'micEnded' ? fault.afterMs : undefined
  }

  /** The job the ffmpeg stub must fail, `all` for every job, `undefined` for none. */
  ffmpegFailJob(): FfmpegJob | 'all' | undefined {
    const fault = this.faults.get('ffmpegFail')
    return fault?.kind === 'ffmpegFail' ? fault.job : undefined
  }

  stopTimeout(): boolean {
    return this.faults.has('stopTimeout')
  }

  /** Calls `listener` after every change. Returns the unsubscribe. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private changed(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

// ---------------------------------------------------------------------------------------------
// statfs
// ---------------------------------------------------------------------------------------------

const BLOCK_SIZE = 4096
/** The disk the fault pretends to have: 1 TiB, so that "free" is the small number a test asked for. */
const TOTAL_BYTES = 1024 ** 4

/** What `fs.statfs` returns for a disk with `freeBytes` free. */
export function fakeStatFs(
  freeBytes: number,
  bigint: boolean,
): Record<'type' | 'bsize' | 'blocks' | 'bfree' | 'bavail' | 'files' | 'ffree', number | bigint> {
  const free = Math.floor(freeBytes / BLOCK_SIZE)
  const blocks = Math.floor(TOTAL_BYTES / BLOCK_SIZE)
  const values = {
    type: 0,
    bsize: BLOCK_SIZE,
    blocks,
    bfree: free,
    bavail: free,
    files: 1_000_000,
    ffree: 900_000,
  }
  if (!bigint) return values
  return {
    type: BigInt(values.type),
    bsize: BigInt(values.bsize),
    blocks: BigInt(values.blocks),
    bfree: BigInt(values.bfree),
    bavail: BigInt(values.bavail),
    files: BigInt(values.files),
    ffree: BigInt(values.ffree),
  }
}

/** The three ways Node answers "how much is free": the parts of `node:fs` that the fault replaces. */
export interface StatfsHost {
  statfs(...args: unknown[]): unknown
  statfsSync(...args: unknown[]): unknown
  readonly promises: { statfs(...args: unknown[]): Promise<unknown> }
}

function wantsBigint(options: unknown): boolean {
  return (
    typeof options === 'object' &&
    options !== null &&
    (options as { bigint?: unknown }).bigint === true
  )
}

/**
 * Makes `fs.statfs`, `fs.statfsSync` and `fs.promises.statfs` report the free space of an active
 * `statfs:free=` fault, whatever the path, and answer as before while there is none.
 */
export function installStatfsFault(
  host: StatfsHost,
  registry: FaultRegistry,
  patches: Patches,
  log: CallLog,
): void {
  const faked = (path: unknown, options: unknown): unknown => {
    const free = registry.statfsFreeBytes()
    if (free === undefined) return undefined
    log.record('faults', 'statfs', { path, freeBytes: free })
    return fakeStatFs(free, wantsBigint(options))
  }

  const originalSync = host.statfsSync.bind(host)
  patches.replace(host, 'statfsSync', (path: unknown, options?: unknown) => {
    return faked(path, options) ?? originalSync(path, options)
  })

  const originalPromise = host.promises.statfs.bind(host.promises)
  patches.replace(host.promises, 'statfs', async (path: unknown, options?: unknown) => {
    return (await Promise.resolve(faked(path, options))) ?? (await originalPromise(path, options))
  })

  const originalCallback = host.statfs.bind(host)
  patches.replace(host, 'statfs', (path: unknown, ...rest: unknown[]) => {
    // statfs(path, callback) or statfs(path, options, callback)
    const callback = rest.at(-1)
    const options = rest.length > 1 ? rest[0] : undefined
    const answer = faked(path, options)
    if (answer === undefined || typeof callback !== 'function') {
      return originalCallback(path, ...rest)
    }
    queueMicrotask(() => {
      ;(callback as (error: Error | null, stats: unknown) => void)(null, answer)
    })
    return undefined
  })
}

/** What the `faults` seam hands to the bridge. */
export interface FaultsHandle {
  readonly tag: string
  /** The active faults, as strings. */
  list(): string[]
  /** Adds a fault (replacing one of its kind) and returns its normal form. */
  add(fault: string): string
  /** Removes the fault of a kind, or all of them. Returns how many were removed. */
  remove(kind?: FaultKind): number
  has(kind: FaultKind): boolean
  enospcChunk(): number | null
  statfsFreeBytes(): number | null
  trackEndedAfterMs(): number | null
  micEndedAfterMs(): number | null
  ffmpegFailJob(): string | null
  stopTimeout(): boolean
}

export function createFaultsHandle(registry: FaultRegistry, log: CallLog): FaultsHandle {
  return {
    tag: `${TEST_SEAM_MARKER}:faults`,
    list: () => registry.list(),
    add(text) {
      const fault = registry.add(text)
      const normal = formatFault(fault)
      log.record('faults', 'add', { fault: normal })
      return normal
    },
    remove(kind) {
      const removed = registry.remove(kind)
      log.record('faults', 'remove', { kind: kind ?? 'all', removed })
      return removed
    },
    has: (kind) => registry.has(kind),
    enospcChunk: () => registry.enospcChunk() ?? null,
    statfsFreeBytes: () => registry.statfsFreeBytes() ?? null,
    trackEndedAfterMs: () => registry.trackEndedAfterMs() ?? null,
    micEndedAfterMs: () => registry.micEndedAfterMs() ?? null,
    ffmpegFailJob: () => registry.ffmpegFailJob() ?? null,
    stopTimeout: () => registry.stopTimeout(),
  }
}
