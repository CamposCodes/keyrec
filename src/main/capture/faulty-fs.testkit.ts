import * as nodeFs from 'node:fs/promises'
import { basename } from 'node:path'
import type { ChunkWriterFs } from './chunk-writer'
import { TRACK_FILES, type WritableFile } from './manifest'

// Test support for the ChunkWriter and the manifest (CAP-03). It wraps the real file system, so
// the files are real, and adds what a test needs and a real disk will not give on demand:
//
//   - faults: make the n-th write fail with ENOSPC, cut a write short, make `fdatasync` fail, make
//     a rename fail twice and then work. `failChunk(n)` is the one that the test seam calls
//     `enospc@chunk:N` (src/main/testing/seams/faults.ts): the n-th chunk of the recording, from 1;
//   - delays: hold an operation until the test lets it go, to line up a queue or a race;
//   - a journal of every operation that succeeded, in order, and counters of what was written and
//     what a flush has covered, so that a test can check what a crash would have left;
//   - a way to kill the process at an exact point (a `run` effect), for the crash tests.
//
//   const fs = new FaultyFs()
//   fs.inject({ kind: 'write', file: 'video.part.webm', nth: 3 }, { error: fsError('ENOSPC') })
//   const writer = await ChunkWriter.open({ dir, fs, ... })
//
// It runs in the tests' own process and in the child process of the crash tests, which loads it
// through Node's type stripping: no enums, no parameter properties. Nothing in the app imports it.

/** One call to the file system, as a rule or a hook sees it. `path` is the file the call is about. */
export type FsOp =
  | { readonly kind: 'mkdir' | 'stat' | 'readFile' | 'rm' | 'rmdir'; readonly path: string }
  | { readonly kind: 'open'; readonly path: string; readonly flags: string }
  | {
      readonly kind: 'write'
      readonly path: string
      /** Bytes asked for. */
      readonly length: number
      /** 0 for the first write on this file, 1 for the next, and so on. */
      readonly call: number
    }
  | { readonly kind: 'datasync' | 'sync' | 'close'; readonly path: string }
  | { readonly kind: 'rename'; readonly path: string; readonly from: string }

export interface FaultMatch {
  /** Default: any call. */
  readonly kind?: FsOp['kind']
  /** Base name of the file, for example `video.part.webm`. For a rename, the name it gets. */
  readonly file?: string
  /** Only the n-th call (from 0) among those that match `kind` and `file`. Default: every one. */
  readonly nth?: number
}

export type FaultEffect =
  /** The call fails with this error and does nothing. */
  | { readonly error: Error }
  /** A write takes only the first `short` bytes (0 gives the "accepted no bytes" case). */
  | { readonly short: number }
  /** The call waits for this promise first. */
  | { readonly wait: Promise<unknown> }
  /** Runs this before the call. It may throw, which fails the call, or end the process. */
  | { readonly run: (op: FsOp) => void }

export interface FaultOptions {
  /** How many of the matching calls get the effect. Default: all of them. */
  readonly times?: number
}

interface Rule {
  readonly match: FaultMatch
  readonly effect: FaultEffect
  readonly times: number
  seen: number
  applied: number
}

/** An error shaped like the ones Node raises for a failed system call: `code`, `errno`, `syscall`. */
export function fsError(
  code: string,
  syscall = 'write',
): Error & { code: string; errno: number; syscall: string } {
  const texts: Readonly<Record<string, string>> = {
    ENOSPC: 'no space left on device',
    EDQUOT: 'disk quota exceeded',
    EIO: 'i/o error',
    EFBIG: 'file too large',
    EPERM: 'operation not permitted',
    EACCES: 'permission denied',
    EBUSY: 'resource busy or locked',
    EINVAL: 'invalid argument',
    ENOTSUP: 'operation not supported',
    ENOENT: 'no such file or directory',
    EEXIST: 'file already exists',
  }
  return Object.assign(new Error(`${code}: ${texts[code] ?? 'injected failure'}, ${syscall}`), {
    code,
    errno: -1,
    syscall,
  })
}

export class FaultyFs implements ChunkWriterFs {
  /** Every call that succeeded, in order: `write video.part.webm 1024`, `rename manifest.json.tmp manifest.json`. */
  readonly journal: string[] = []
  /** Bytes written to each file, by base name. */
  readonly written = new Map<string, number>()
  /** Bytes of each file that the last successful `datasync` or `sync` covered: what survives a power cut. */
  readonly synced = new Map<string, number>()
  /** Runs before every call, after the rules. It may be async, throw, or end the process. */
  before: ((op: FsOp) => unknown) | undefined
  /** Runs after every call that succeeded and has been journaled. It may be async or throw. */
  after: ((op: FsOp) => unknown) | undefined

  private readonly base: ChunkWriterFs
  private readonly realFlush: boolean
  private readonly rules: Rule[] = []
  private readonly writeCalls = new Map<string, number>()

  /**
   * `realFlush: false` keeps the journal and the `synced` counters of a flush but does not ask the
   * disk to do it. A real flush takes tens of milliseconds on some systems, which adds up in a test
   * that makes hundreds. Leave it on where the flush itself is what is tested.
   */
  constructor(base: ChunkWriterFs = nodeFs, options: { readonly realFlush?: boolean } = {}) {
    this.base = base
    this.realFlush = options.realFlush ?? true
  }

  /** Adds a fault. Rules apply in the order they were added. */
  inject(match: FaultMatch, effect: FaultEffect, options: FaultOptions = {}): void {
    this.rules.push({
      match,
      effect,
      times: options.times ?? Number.POSITIVE_INFINITY,
      seen: 0,
      applied: 0,
    })
  }

  /** Removes every fault. The journal and the counters stay. */
  clearFaults(): void {
    this.rules.length = 0
  }

  /**
   * Makes the n-th chunk that is written fail with `error` (ENOSPC by default), the way the test seam's
   * `enospc@chunk:N` does: n counts from 1, over both tracks together, and the writes of the manifest's
   * temp file do not count. Nothing of that chunk is written. A chunk is one `write` call, unless a
   * short write is injected as well.
   */
  failChunk(n: number, error: Error = fsError('ENOSPC')): void {
    const trackFiles = new Set<string>(Object.values(TRACK_FILES))
    let chunks = 0
    this.inject(
      { kind: 'write' },
      {
        run: (op) => {
          if (!trackFiles.has(basename(op.path))) return
          chunks += 1
          if (chunks === n) throw error
        },
      },
    )
  }

  /**
   * Holds the matching calls until `release()`. `reached` settles when the first one arrives, so
   * that a test can wait until the writer is really blocked.
   */
  block(match: FaultMatch): { release: () => void; reached: Promise<void> } {
    let release: () => void = () => undefined
    let reached: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const arrived = new Promise<void>((resolve) => {
      reached = resolve
    })
    this.inject(match, {
      run: () => {
        reached()
      },
    })
    this.inject(match, { wait: gate })
    return { release, reached: arrived }
  }

  // ---- ChunkWriterFs ----------------------------------------------------------------------

  mkdir(path: string, options: { recursive: true; mode: number }): Promise<unknown> {
    return this.run({ kind: 'mkdir', path }, `mkdir ${basename(path)}`, () =>
      this.base.mkdir(path, options),
    )
  }

  async open(path: string, flags: string, mode?: number): Promise<WritableFile> {
    const file = await this.run(
      { kind: 'open', path, flags },
      `open ${basename(path)} ${flags}`,
      () => this.base.open(path, flags, mode),
    )
    return this.wrap(path, file)
  }

  rename(from: string, to: string): Promise<void> {
    return this.run(
      { kind: 'rename', path: to, from },
      `rename ${basename(from)} ${basename(to)}`,
      () => this.base.rename(from, to),
    )
  }

  rm(path: string, options: { force: true }): Promise<void> {
    return this.run({ kind: 'rm', path }, `rm ${basename(path)}`, () => this.base.rm(path, options))
  }

  rmdir(path: string): Promise<void> {
    return this.run({ kind: 'rmdir', path }, `rmdir ${basename(path)}`, () => this.base.rmdir(path))
  }

  readFile(path: string, encoding: 'utf8'): Promise<string> {
    return this.run({ kind: 'readFile', path }, `readFile ${basename(path)}`, () =>
      this.base.readFile(path, encoding),
    )
  }

  stat(path: string): Promise<{ size: number }> {
    return this.run({ kind: 'stat', path }, `stat ${basename(path)}`, () => this.base.stat(path))
  }

  // ---- internals --------------------------------------------------------------------------

  /** Applies the rules and the `before` hook. Returns the length a write is cut to, if a rule says so. */
  private async gate(op: FsOp): Promise<number | undefined> {
    let short: number | undefined
    const name = basename(op.path)
    for (const rule of this.rules) {
      if (rule.match.kind !== undefined && rule.match.kind !== op.kind) continue
      if (rule.match.file !== undefined && rule.match.file !== name) continue
      const index = rule.seen
      rule.seen += 1
      if (rule.match.nth !== undefined && rule.match.nth !== index) continue
      if (rule.applied >= rule.times) continue
      rule.applied += 1
      const effect = rule.effect
      if ('error' in effect) throw effect.error
      if ('short' in effect) short = effect.short
      if ('wait' in effect) await effect.wait
      if ('run' in effect) effect.run(op)
    }
    await this.before?.(op)
    return short
  }

  private async run<T>(op: FsOp, note: string, action: () => Promise<T>): Promise<T> {
    await this.gate(op)
    const result = await action()
    this.journal.push(note)
    await this.after?.(op)
    return result
  }

  private wrap(path: string, file: WritableFile): WritableFile {
    const name = basename(path)
    const flush = async (kind: 'datasync' | 'sync'): Promise<void> => {
      await this.run({ kind, path }, `${kind} ${name}`, async () => {
        if (this.realFlush) {
          if (kind === 'datasync') await file.datasync()
          else await file.sync()
        }
        this.synced.set(name, this.written.get(name) ?? 0)
      })
    }
    return {
      write: async (buffer, offset, length, position) => {
        const call = this.writeCalls.get(path) ?? 0
        this.writeCalls.set(path, call + 1)
        const op: FsOp = { kind: 'write', path, length, call }
        const short = await this.gate(op)
        const cut = short === undefined ? length : Math.min(length, Math.max(0, short))
        const result = await file.write(buffer, offset, cut, position)
        this.written.set(name, (this.written.get(name) ?? 0) + result.bytesWritten)
        this.journal.push(`write ${name} ${String(result.bytesWritten)}`)
        await this.after?.(op)
        return result
      },
      datasync: () => flush('datasync'),
      sync: () => flush('sync'),
      close: async () => {
        try {
          await this.run({ kind: 'close', path }, `close ${name}`, () => file.close())
        } catch (error) {
          // A close that fails still frees the descriptor, and an open handle that is dropped is an
          // error in Node. If the real close was the one that failed, this second one is harmless.
          await file.close().catch(() => undefined)
          throw error
        }
      },
    }
  }
}
