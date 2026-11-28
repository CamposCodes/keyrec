import * as nodeFs from 'node:fs'
import { join } from 'node:path'

/** The part of `node:fs` the writer uses. Tests pass a wrapper that injects faults. */
export type RotatingFileSystem = Pick<
  typeof nodeFs,
  'mkdirSync' | 'openSync' | 'closeSync' | 'writeSync' | 'renameSync' | 'rmSync' | 'fstatSync'
>

export interface RotatingFileOptions {
  readonly dir: string
  /** `keyrec` gives `keyrec.log`, then the archives `keyrec.1.log` (newest) to `keyrec.<keep>.log`. */
  readonly baseName?: string
  /** A file is rotated before a line would take it past this size. Default 2 MiB. */
  readonly maxBytes?: number
  /** Archives kept besides the current file. Default 4, so the log never takes more than ~10 MiB. */
  readonly keep?: number
  readonly fs?: RotatingFileSystem
  /** Milliseconds, for the retry delay after a failed rotation. */
  readonly now?: () => number
  /** Told about a failure that the writer recovered from or gave up on. Must not throw. */
  readonly onError?: (error: unknown) => void
}

export const DEFAULT_MAX_BYTES = 2 * 1024 * 1024
export const DEFAULT_KEEP = 4

/** After a rotation fails (on Windows, usually because another program holds the file), wait this long before trying again. */
const ROTATION_RETRY_MS = 1_000

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/**
 * An append-only text file that rotates by size. Writes are synchronous: a line is in the OS
 * buffers when `write` returns, so nothing is lost when the process dies right afterwards, and
 * the order of lines is the order of calls. The volume is low (events and errors, not frames).
 *
 * The writer never throws from `write`. A failed write is retried once on a fresh handle, which
 * also heals a deleted folder; if that fails too the line is dropped and counted.
 */
export class RotatingFile {
  private readonly dir: string
  private readonly baseName: string
  private readonly maxBytes: number
  private readonly keep: number
  private readonly fs: RotatingFileSystem
  private readonly now: () => number
  private readonly onError: (error: unknown) => void

  private fd: number | undefined
  private size = 0
  private dropped = 0
  private rotationRetryAt = 0

  constructor(options: RotatingFileOptions) {
    this.dir = options.dir
    this.baseName = options.baseName ?? 'keyrec'
    this.maxBytes = Math.max(1, options.maxBytes ?? DEFAULT_MAX_BYTES)
    this.keep = Math.max(0, Math.floor(options.keep ?? DEFAULT_KEEP))
    this.fs = options.fs ?? nodeFs
    this.now = options.now ?? Date.now
    this.onError = options.onError ?? (() => undefined)
  }

  /** The file lines are appended to. */
  get path(): string {
    return join(this.dir, `${this.baseName}.log`)
  }

  /** `archivePath(1)` is the newest rotated file. */
  archivePath(index: number): string {
    return join(this.dir, `${this.baseName}.${String(index)}.log`)
  }

  /** Lines lost so far because they could not be written. */
  get droppedCount(): number {
    return this.dropped
  }

  /**
   * Creates the folder (owner-only) and opens the file. Throws when that is impossible, so the
   * caller can fall back before relying on the file. `write` opens on demand as well.
   */
  open(): void {
    if (this.fd !== undefined) return
    this.fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    const fd = this.fs.openSync(this.path, 'a', 0o600)
    try {
      this.size = this.fs.fstatSync(fd).size
    } catch (error) {
      this.fs.closeSync(fd)
      throw error
    }
    this.fd = fd
  }

  /**
   * Appends `line` (which must end with a newline). Returns whether it was written. A line that
   * could not be written is counted in `droppedCount` unless `countDrop` is false.
   */
  write(line: string, countDrop = true): boolean {
    const bytes = Buffer.byteLength(line)
    try {
      this.open()
      if (this.size > 0 && this.size + bytes > this.maxBytes) this.rotate()
      this.append(line, bytes)
      return true
    } catch (error) {
      this.onError(error)
    }
    // One more try on a fresh handle: the folder or the file may have been removed meanwhile.
    try {
      this.closeHandle()
      this.open()
      this.append(line, bytes)
      return true
    } catch (error) {
      this.onError(error)
      if (countDrop) this.dropped += 1
      return false
    }
  }

  close(): void {
    this.closeHandle()
  }

  private append(line: string, bytes: number): void {
    if (this.fd === undefined) throw new Error('The log file is not open')
    const written = this.fs.writeSync(this.fd, line)
    this.size += written
    if (written !== bytes) {
      // A short write leaves half a line. End it, so the next line starts clean.
      this.fs.writeSync(this.fd, '\n')
      this.size += 1
      throw new Error(`Short write to the log file: ${String(written)} of ${String(bytes)} bytes`)
    }
  }

  private closeHandle(): void {
    const fd = this.fd
    this.fd = undefined
    if (fd === undefined) return
    try {
      this.fs.closeSync(fd)
    } catch (error) {
      this.onError(error)
    }
  }

  /** Shifts `base.log` to `base.1.log`, `base.1.log` to `base.2.log` and so on, dropping the oldest. */
  private rotate(): void {
    if (this.now() < this.rotationRetryAt) return
    this.closeHandle()
    try {
      if (this.keep === 0) {
        this.fs.rmSync(this.path, { force: true })
      } else {
        this.fs.rmSync(this.archivePath(this.keep), { force: true })
        for (let index = this.keep - 1; index >= 1; index -= 1) {
          this.renameIfPresent(this.archivePath(index), this.archivePath(index + 1))
        }
        this.renameIfPresent(this.path, this.archivePath(1))
      }
    } catch (error) {
      // Typically EBUSY or EPERM while another program has the file open. Keep appending to the
      // current file and try again later, instead of losing the line or the file.
      this.rotationRetryAt = this.now() + ROTATION_RETRY_MS
      this.onError(error)
    }
    this.open()
  }

  private renameIfPresent(from: string, to: string): void {
    try {
      this.fs.renameSync(from, to)
    } catch (error) {
      if (!isNotFound(error)) throw error
    }
  }
}
