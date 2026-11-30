import { vi, type Mock } from 'vitest'
import type { DirEntry, FileFacts, FileOps, WritableFile } from './paths-fs'
import { pathApi } from './paths-names'
import type { ShellActions } from './paths'

// Support code for the tests of PathsService (STO-03). Not part of the app: `*.testkit.ts` files are left
// out of the coverage measure and of every bundle.
//
// `MemoryFiles` is a file system in memory that works like the real one where PathsService looks:
// a file needs its folder, `wx` refuses a file that is there, a rename replaces a file but not a
// folder, a link leads somewhere else, and the errors are the system's (`ENOENT`, `EEXIST`, ...). It
// takes the platform whose paths it speaks, so that a test of the rules of Windows runs on any machine:
//
//   const files = new MemoryFiles('linux')
//   files.addFile('/rec/2026-11/a/video.webm', 'bytes')
//   files.addLink('/rec/out', '/etc')                       // `/rec/out/passwd` is `/etc/passwd`
//   files.fail('rename', fsError('EPERM'), { times: 2 })     // the next two renames fail
//   files.fail('writeFile', fsError('ENOSPC'), { torn: 4 })  // a write that puts 4 bytes down, then fails
//
// What it did is in `journal`, one line a call, and what it holds is in `read` and `tree`.
// `FakeShell` is the part of Electron's `shell` that PathsService uses, as mocks.

/** An error shaped like the ones Node raises for a failed system call: `code`, `errno`, `syscall`. */
export function fsError(code: string, syscall = 'open'): NodeJS.ErrnoException {
  const texts: Readonly<Record<string, string>> = {
    ENOENT: 'no such file or directory',
    EEXIST: 'file already exists',
    ENOTDIR: 'not a directory',
    EISDIR: 'illegal operation on a directory',
    EACCES: 'permission denied',
    EPERM: 'operation not permitted',
    EBUSY: 'resource busy or locked',
    ENOSPC: 'no space left on device',
    EROFS: 'read-only file system',
    EIO: 'i/o error',
    ELOOP: 'too many symbolic links',
  }
  return Object.assign(new Error(`${code}: ${texts[code] ?? 'injected failure'}, ${syscall}`), {
    code,
    errno: -1,
    syscall,
  })
}

export type FsCall =
  | 'makeFolders'
  | 'makeFolder'
  | 'open'
  | 'writeFile'
  | 'sync'
  | 'close'
  | 'rename'
  | 'remove'
  | 'stat'
  | 'realpath'
  | 'readFolder'
  | 'readText'
  | 'syncFolder'

export interface FaultOptions {
  /** Only calls about a path that ends with this text (`.partial`, `/video.webm`). Default: any. */
  readonly path?: string
  /** How many matching calls get the fault. Default: all. */
  readonly times?: number
  /** Let this many matching calls through first. Default: 0. */
  readonly after?: number
  /** For `writeFile`: put down this many bytes before failing, as a disk that fills up does. */
  readonly torn?: number
}

interface Fault {
  readonly call: FsCall
  readonly error: Error
  readonly options: FaultOptions
  seen: number
  applied: number
}

type Node =
  | { readonly kind: 'dir' }
  | { readonly kind: 'file'; data: Buffer; mtimeMs: number }
  | { readonly kind: 'link'; readonly target: string }

function toBuffer(data: string | Uint8Array): Buffer {
  return typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
}

async function tick(): Promise<void> {
  // Lets a call that started at the same time go first, so that a test that overlaps two writes
  // really overlaps their steps.
  await Promise.resolve()
}

export class MemoryFiles implements FileOps {
  /** One line for every call that worked, in order: `open video.webm.partial wx`, `rename a.partial a`. */
  readonly journal: string[] = []
  private readonly platform: NodeJS.Platform
  private readonly api: ReturnType<typeof pathApi>
  private readonly nodes = new Map<string, Node>()
  private readonly faults: Fault[] = []
  private clock = 1_000

  constructor(platform: NodeJS.Platform = 'linux') {
    this.platform = platform
    this.api = pathApi(platform)
  }

  // ---- setup and inspection ----------------------------------------------------------------

  /** Adds a file (and its folders). */
  addFile(path: string, data: string | Uint8Array = '', mtimeMs?: number): this {
    const key = this.key(path)
    this.addFolders(this.api.dirname(key))
    this.nodes.set(key, {
      kind: 'file',
      data: toBuffer(data),
      mtimeMs: mtimeMs ?? this.clock++,
    })
    return this
  }

  addFolder(path: string): this {
    this.addFolders(this.key(path))
    return this
  }

  /** `link` leads to `target`, as a symbolic link or a junction does. */
  addLink(link: string, target: string): this {
    const key = this.key(link)
    this.addFolders(this.api.dirname(key))
    this.nodes.set(key, { kind: 'link', target: this.key(target) })
    return this
  }

  /** The text of a file, or `undefined` when there is none. */
  read(path: string): string | undefined {
    const node = this.nodes.get(this.follow(path))
    return node?.kind === 'file' ? node.data.toString('utf8') : undefined
  }

  /** The bytes of a file, or `undefined` when there is none. */
  readBytes(path: string): Uint8Array | undefined {
    const node = this.nodes.get(this.follow(path))
    return node?.kind === 'file' ? new Uint8Array(node.data) : undefined
  }

  has(path: string): boolean {
    return this.nodes.has(this.follow(path))
  }

  /** Every file, sorted, as the paths were written. */
  tree(): string[] {
    return [...this.nodes.entries()]
      .filter(([, node]) => node.kind === 'file')
      .map(([key]) => key)
      .sort()
  }

  /** Makes the next calls of one kind fail. Faults apply in the order they were added. */
  fail(call: FsCall, error: Error, options: FaultOptions = {}): this {
    this.faults.push({ call, error, options, seen: 0, applied: 0 })
    return this
  }

  clearFaults(): void {
    this.faults.length = 0
  }

  // ---- FileOps -----------------------------------------------------------------------------

  async makeFolders(path: string): Promise<void> {
    await tick()
    this.gate('makeFolders', path)
    const key = this.follow(path)
    const existing = this.nodes.get(key)
    if (existing?.kind === 'file') throw fsError('EEXIST', 'mkdir')
    this.addFolders(key, true)
    this.journal.push(`makeFolders ${this.api.basename(key)}`)
  }

  async makeFolder(path: string): Promise<void> {
    await tick()
    this.gate('makeFolder', path)
    const key = this.key(path)
    this.requireFolder(this.api.dirname(key), 'mkdir')
    if (this.nodes.has(key)) throw fsError('EEXIST', 'mkdir')
    this.nodes.set(key, { kind: 'dir' })
    this.journal.push(`makeFolder ${this.api.basename(key)}`)
  }

  async open(path: string, flags: 'wx' | 'r+'): Promise<WritableFile> {
    await tick()
    this.gate('open', path)
    const key = this.follow(path)
    this.requireFolder(this.api.dirname(key), 'open')
    const existing = this.nodes.get(key)
    if (flags === 'wx') {
      if (existing !== undefined) throw fsError('EEXIST')
      this.nodes.set(key, { kind: 'file', data: Buffer.alloc(0), mtimeMs: this.clock++ })
    } else if (existing === undefined) {
      throw fsError('ENOENT')
    } else if (existing.kind !== 'file') {
      throw fsError('EISDIR')
    }
    this.journal.push(`open ${this.api.basename(key)} ${flags}`)
    return this.handle(key)
  }

  async rename(from: string, to: string): Promise<void> {
    await tick()
    this.gate('rename', to)
    const source = this.key(from)
    const target = this.key(to)
    const node = this.nodes.get(source)
    if (node === undefined) throw fsError('ENOENT', 'rename')
    this.requireFolder(this.api.dirname(target), 'rename')
    if (this.nodes.get(target)?.kind === 'dir') {
      throw fsError(this.platform === 'win32' ? 'EPERM' : 'EISDIR', 'rename')
    }
    this.nodes.delete(source)
    this.nodes.set(target, node)
    this.journal.push(`rename ${this.api.basename(source)} ${this.api.basename(target)}`)
  }

  async remove(path: string): Promise<void> {
    await tick()
    this.gate('remove', path)
    const key = this.key(path)
    const node = this.nodes.get(key)
    if (node === undefined) return
    if (node.kind === 'dir') throw fsError('EISDIR', 'rm')
    this.nodes.delete(key)
    this.journal.push(`remove ${this.api.basename(key)}`)
  }

  async stat(path: string): Promise<FileFacts> {
    await tick()
    this.gate('stat', path)
    const key = this.follow(path)
    const node = this.nodes.get(key) ?? this.rootNode(key)
    if (node === undefined || node.kind === 'link') throw fsError('ENOENT', 'stat')
    return {
      size: node.kind === 'file' ? node.data.length : 0,
      mtimeMs: node.kind === 'file' ? node.mtimeMs : 0,
      isFile: () => node.kind === 'file',
      isDirectory: () => node.kind === 'dir',
    }
  }

  async realpath(path: string): Promise<string> {
    await tick()
    this.gate('realpath', path)
    const key = this.follow(path)
    if (!this.nodes.has(key) && this.rootNode(key) === undefined)
      throw fsError('ENOENT', 'realpath')
    return key
  }

  async readFolder(path: string): Promise<DirEntry[]> {
    await tick()
    this.gate('readFolder', path)
    const key = this.follow(path)
    this.requireFolder(key, 'scandir')
    const entries: DirEntry[] = []
    for (const [candidate, node] of this.nodes) {
      if (candidate === key || this.api.dirname(candidate) !== key) continue
      entries.push({
        name: this.api.basename(candidate),
        isFile: () => node.kind === 'file',
        isDirectory: () => node.kind === 'dir',
      })
    }
    return entries
  }

  async readText(path: string): Promise<string> {
    await tick()
    this.gate('readText', path)
    const node = this.nodes.get(this.follow(path))
    if (node === undefined) throw fsError('ENOENT')
    if (node.kind !== 'file') throw fsError('EISDIR', 'read')
    return node.data.toString('utf8')
  }

  async syncFolder(path: string): Promise<void> {
    await tick()
    this.gate('syncFolder', path)
    this.journal.push(`syncFolder ${this.api.basename(this.key(path))}`)
  }

  // ---- inside ------------------------------------------------------------------------------

  private key(path: string): string {
    return this.api.resolve(path)
  }

  /** A drive or `/` is always there. */
  private rootNode(key: string): Node | undefined {
    return this.api.parse(key).root === key ? { kind: 'dir' } : undefined
  }

  /** `path` with every link in it resolved, whether or not it exists. */
  private follow(path: string): string {
    let current = this.key(path)
    for (let hops = 0; hops < 20; hops += 1) {
      const { root } = this.api.parse(current)
      const segments = current
        .slice(root.length)
        .split(this.api.sep)
        .filter((segment) => segment !== '')
      let prefix = root
      let next: string | undefined
      for (const [index, segment] of segments.entries()) {
        prefix = this.api.join(prefix, segment)
        const node = this.nodes.get(prefix)
        if (node?.kind === 'link') {
          next = this.api.join(node.target, ...segments.slice(index + 1))
          break
        }
      }
      if (next === undefined) return current
      current = next
    }
    throw fsError('ELOOP')
  }

  private addFolders(key: string, strict = false): void {
    const { root } = this.api.parse(key)
    const segments = key
      .slice(root.length)
      .split(this.api.sep)
      .filter((segment) => segment !== '')
    let prefix = root
    for (const segment of segments) {
      prefix = this.api.join(prefix, segment)
      const node = this.nodes.get(prefix)
      if (node === undefined) this.nodes.set(prefix, { kind: 'dir' })
      else if (strict && node.kind === 'file') throw fsError('ENOTDIR', 'mkdir')
    }
  }

  private requireFolder(key: string, syscall: string): void {
    const node = this.nodes.get(key) ?? this.rootNode(key)
    if (node === undefined) throw fsError('ENOENT', syscall)
    if (node.kind !== 'dir') throw fsError('ENOTDIR', syscall)
  }

  /** Throws the fault that is set for this call, if there is one. */
  private gate(call: FsCall, path: string, onTorn?: (bytes: number) => void): void {
    for (const fault of this.faults) {
      if (fault.call !== call) continue
      const { path: suffix, times = Number.POSITIVE_INFINITY, after = 0, torn } = fault.options
      if (suffix !== undefined && !this.key(path).endsWith(suffix)) continue
      fault.seen += 1
      if (fault.seen <= after || fault.applied >= times) continue
      fault.applied += 1
      if (torn !== undefined) onTorn?.(torn)
      throw fault.error
    }
  }

  private handle(key: string): WritableFile {
    const name = this.api.basename(key)
    const file = (): Extract<Node, { kind: 'file' }> => {
      const node = this.nodes.get(key)
      if (node?.kind !== 'file') throw fsError('ENOENT', 'write')
      return node
    }
    return {
      writeFile: async (data) => {
        await tick()
        const bytes = toBuffer(data)
        this.gate('writeFile', key, (torn) => {
          file().data = bytes.subarray(0, torn)
        })
        const node = file()
        node.data = bytes
        node.mtimeMs = this.clock++
        this.journal.push(`writeFile ${name} ${String(bytes.length)}`)
      },
      sync: async () => {
        await tick()
        this.gate('sync', key)
        this.journal.push(`sync ${name}`)
      },
      close: async () => {
        await tick()
        this.gate('close', key)
        this.journal.push(`close ${name}`)
      },
    }
  }
}

/** The part of Electron's `shell` that PathsService uses, as mocks that do what the system does when it works. */
export interface FakeShell extends ShellActions {
  openPath: Mock<(path: string) => Promise<string>>
  showItemInFolder: Mock<(fullPath: string) => void>
  trashItem: Mock<(path: string) => Promise<void>>
}

export function createFakeShell(): FakeShell {
  return {
    openPath: vi.fn<(path: string) => Promise<string>>(() => Promise.resolve('')),
    showItemInFolder: vi.fn<(fullPath: string) => void>(),
    trashItem: vi.fn<(path: string) => Promise<void>>(() => Promise.resolve()),
  }
}
