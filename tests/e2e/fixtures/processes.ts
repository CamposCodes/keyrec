import type { ElectronApplication } from '@playwright/test'
import { spawnSync, type ChildProcess } from 'node:child_process'
import { readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { repoRoot } from './build'

// Making sure that no Electron process of a test outlives the run. Three layers:
//  1. the fixtures close every app they start, and kill its process tree when the close hangs
//     (`closeApp`, `killTree`, Run.close in launch.ts);
//  2. a worker that exits with apps still running kills them on its way out (`track`);
//  3. the global teardown kills what is left (`killLeftovers`, global-teardown.ts).
//
// The run tag. playwright.config.ts sets KEYREC_E2E_RUN once, in the runner, and the workers inherit
// it. The temp folders of a run carry it (`keyrec-e2e-<tag>-...`), and so does the
// `--user-data-dir` of every app that the run starts, so the teardown can tell the processes and
// folders of this run from those of another run that is still going.

/** The prefix of every temp folder of the E2E runs. */
export const TEMP_PREFIX = 'keyrec-e2e-'

/** The tag of this run (see above). */
export function runTag(): string {
  return process.env.KEYREC_E2E_RUN ?? 'untagged'
}

/** The prefix of the temp folders of this run, for `mkdtemp(join(tmpdir(), runPrefix(...)))`. */
export function runPrefix(kind?: string): string {
  return `${TEMP_PREFIX}${runTag()}-${kind === undefined ? '' : `${kind}-`}`
}

/** The promise, or `undefined` after `ms`. The timer does not outlive the promise. */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined)
    }, ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

function exited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

/** Kills a process and its children. On Windows Electron's helpers are processes of their own. */
export function killTree(child: ChildProcess): void {
  if (exited(child)) return
  if (process.platform === 'win32' && child.pid !== undefined) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    })
  }
  if (!exited(child)) child.kill('SIGKILL')
}

const running = new Set<ChildProcess>()

/** Kills a process when this worker exits, unless it has ended by then. */
export function track(child: ChildProcess): void {
  if (running.size === 0) process.once('exit', killTracked)
  running.add(child)
  child.once('exit', () => running.delete(child))
}

function killTracked(): void {
  for (const child of running) killTree(child)
  running.clear()
}

/** Quits an app and kills its process tree if the quit fails or takes longer than `ms`. */
export async function closeApp(app: ElectronApplication, ms = 30_000): Promise<void> {
  let child: ChildProcess | undefined
  try {
    child = app.process()
  } catch {
    // The app has closed already.
  }
  try {
    await within(
      app.close().catch(() => undefined),
      ms,
    )
  } finally {
    if (child !== undefined) killTree(child)
  }
}

// ---------------------------------------------------------------------------------------------
// What the global teardown kills
// ---------------------------------------------------------------------------------------------

interface ProcessEntry {
  readonly pid: number
  readonly ppid: number
  readonly name: string
  readonly commandLine: string
}

function listWindows(): ProcessEntry[] {
  const script =
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'
  const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0 || result.stdout.trim() === '') return []
  const parsed = JSON.parse(result.stdout) as unknown
  const rows = (Array.isArray(parsed) ? parsed : [parsed]) as {
    ProcessId: number
    ParentProcessId: number
    Name: string | null
    CommandLine: string | null
  }[]
  return rows.map((row) => ({
    pid: row.ProcessId,
    ppid: row.ParentProcessId,
    name: row.Name ?? '',
    commandLine: row.CommandLine ?? '',
  }))
}

function listPosix(): ProcessEntry[] {
  const result = spawnSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' })
  if (result.status !== 0) return []
  const entries: ProcessEntry[] = []
  for (const line of result.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/u.exec(line)
    if (match === null) continue
    const [, pid = '', ppid = '', args = ''] = match
    const name = args.split(' ')[0]?.split('/').pop() ?? ''
    entries.push({ pid: Number(pid), ppid: Number(ppid), name, commandLine: args })
  }
  return entries
}

/**
 * The Electron processes that a test run left behind. A process is ours when its command line names
 * an E2E temp folder, or the build or the visual harness of this checkout. It is left behind when it
 * carries the tag of this run (every worker has exited when the teardown runs), or when its parent is
 * gone (an orphan of an earlier run). A process of another run that is still going has a live parent
 * and no tag of ours, so it is spared, and so is any Electron that is not ours (a `npm run dev` app,
 * an editor).
 */
export function findLeftovers(tag = runTag()): ProcessEntry[] {
  const all = process.platform === 'win32' ? listWindows() : listPosix()
  const alive = new Set(all.map((entry) => entry.pid))
  const root = repoRoot.toLowerCase()
  const markers = [TEMP_PREFIX, join(root, 'out') + sep, join(root, 'tests', 'visual')]
  const ours = (entry: ProcessEntry): boolean => {
    const line = entry.commandLine.toLowerCase().replaceAll('/', sep)
    return markers.some((marker) => line.includes(marker))
  }
  const tagged = `${TEMP_PREFIX}${tag}-`.toLowerCase()
  return all.filter(
    (entry) =>
      /^electron(?:\.exe)?$/iu.test(entry.name) &&
      ours(entry) &&
      (entry.commandLine.toLowerCase().includes(tagged) ||
        entry.ppid === 1 ||
        !alive.has(entry.ppid)),
  )
}

/** Kills the processes of `findLeftovers`. Answers how many there were. */
export function killLeftovers(tag = runTag()): number {
  const leftovers = findLeftovers(tag)
  for (const { pid } of leftovers) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
    } else {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // It has ended already.
      }
    }
  }
  return leftovers.length
}

/**
 * Removes the temp folders of this run. The fixtures copy what a failed test needs into its output
 * folder before they remove their own, so a folder that is still here is one that a teardown never
 * reached. Folders of other runs are not touched.
 */
export async function removeRunFolders(tag = runTag()): Promise<void> {
  const prefix = `${TEMP_PREFIX}${tag}-`
  const names = await readdir(tmpdir()).catch(() => [])
  await Promise.all(
    names
      .filter((name) => name.startsWith(prefix))
      .map((name) =>
        rm(join(tmpdir(), name), {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 200,
        }).catch(() => undefined),
      ),
  )
}
