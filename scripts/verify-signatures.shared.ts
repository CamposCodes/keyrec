// Shared pieces of the release scripts (task ARCH-17): the result of a check, how a program is
// started (so that tests can fake it) and a few small helpers. See scripts/verify-signatures.ts.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export type Env = Readonly<Record<string, string | undefined>>

export interface Check {
  name: string
  ok: boolean
  detail?: string
}

export function check(name: string, ok: boolean, detail?: string): Check {
  return { name, ok, ...(detail === undefined || detail === '' ? {} : { detail }) }
}

export interface RunResult {
  status: number | null
  stdout: string
  stderr: string
  /** Set when the program could not be started at all. */
  error?: string
}

/** Starts a program without a shell. Tests pass a fake. */
export type Run = (
  command: string,
  args: readonly string[],
  options?: { input?: string },
) => RunResult

export const runProgram: Run = (command, args, options) => {
  const result = spawnSync(command, [...args], {
    encoding: 'utf8',
    input: options?.input,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    ...(result.error === undefined ? {} : { error: result.error.message }),
  }
}

/** Whether a program ran and exited with 0. */
export function succeeded(result: RunResult): boolean {
  return result.status === 0 && result.error === undefined
}

/** The last lines of what a program wrote, for the detail of a failed check. */
export function tail(result: RunResult): string {
  return (
    result.error ??
    `${result.stdout}\n${result.stderr}`.trim().split('\n').slice(-3).join(' ').slice(0, 400)
  )
}

/** The one repository the app updates from (docs/plan/00-decisions.md, 2026-11-28). */
export const OFFICIAL_OWNER = 'CamposCodes'
export const OFFICIAL_REPO = 'keyrec'
export const OFFICIAL_REPOSITORY = `${OFFICIAL_OWNER}/${OFFICIAL_REPO}`
export const PRODUCT_NAME = 'KEYREC'

/** What the user did wrong on the command line. The CLI prints the usage text and exits with 2. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

/** "3 found, for example a; b; c": enough to see what went wrong without a page of paths. */
export function sample(items: readonly string[]): string {
  return items.length === 0
    ? ''
    : `${String(items.length)} found, for example ${items.slice(0, 3).join('; ')}`
}

/** Every file below a folder, sorted. A folder that does not exist has none. */
export function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...walk(full))
    else if (entry.isFile()) found.push(full)
  }
  return found.sort()
}

/** A path as the workflow log shows it on every OS: forward slashes. */
export function slash(path: string): string {
  return path.split('\\').join('/')
}
