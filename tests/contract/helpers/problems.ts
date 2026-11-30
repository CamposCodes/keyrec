import { inspect } from 'node:util'

// What the checks of the IPC contract suite (TEST-05, docs/plan/05 section 6) report. A check never
// asserts: it returns the problems it found, and the suite expects the list to be empty. That keeps
// the checks usable twice, on the real domains (ipc.contract.test.ts) and on fixture domains with a
// defect put in on purpose (meta.contract.test.ts), which is how the suite proves it can fail.

/**
 * The checks, numbered as in 05 section 6 where the plan numbers them:
 *
 *  - `schemas`   (1) request, response and payload exist and are zod schemas
 *  - `samples`   (2) every channel has valid and invalid samples, and the schema agrees with each
 *  - `handlers`  (3) a handler for every invoke channel, and none without a contract
 *  - `key-tree`  (4) `window.keyrec` has exactly the keys of the contract
 *  - `sender`    (5) a call from a frame that is not an app page is refused, and logged IPC_E_SENDER
 *  - `response`  (6) what a handler returns for a valid sample passes the response schema
 *  - `payload`   an invalid sample is refused with IPC_E_PAYLOAD before any handler runs
 *  - `events`    an event reaches an app page as its payload alone, and an invalid one is not sent
 */
export const CHECKS = [
  'schemas',
  'samples',
  'handlers',
  'key-tree',
  'sender',
  'response',
  'payload',
  'events',
] as const

export type CheckId = (typeof CHECKS)[number]

export interface Problem {
  readonly check: CheckId
  /** The domain (the file name in src/shared/ipc), or `*` when the problem is about the whole app. */
  readonly domain: string
  /** The channel, or what else the problem is about (`*` for the whole domain). */
  readonly channel: string
  readonly detail: string
}

export function problem(check: CheckId, domain: string, channel: string, detail: string): Problem {
  return { check, domain, channel, detail }
}

/** One line per problem, which is what a failing `expect(...).toEqual([])` prints. */
export function describeProblems(problems: readonly Problem[]): string[] {
  return problems.map((item) => `[${item.check}] ${item.domain} ${item.channel}: ${item.detail}`)
}

/** The problems of the given checks. */
export function ofCheck(problems: readonly Problem[], ...checks: readonly CheckId[]): Problem[] {
  return problems.filter((item) => checks.includes(item.check))
}

/** A short, safe rendering of a sample (it may hold bytes, NaN or a long string) for a message. */
export function preview(value: unknown): string {
  const text = inspect(value, {
    depth: 3,
    breakLength: Infinity,
    maxArrayLength: 4,
    maxStringLength: 48,
    compact: true,
  })
  return text.length > 140 ? `${text.slice(0, 139)}…` : text
}

/** `error.message` for an Error, and what `String` makes of anything else. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
