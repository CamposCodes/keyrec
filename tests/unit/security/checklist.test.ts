import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHECKLIST } from './policy'
import { parseSource, testCalls, type TestCall } from './scan'

// ARCH-18 acceptance: "each checklist item maps to a named test". The items are the 19 of
// docs/plan/01-architecture-security.md section 4, which docs/plan/05-test-strategy.md section 4.4 calls
// SEC-01 to SEC-19, and a test is named for an item by starting its title with the ID. This file reads
// the other test files of the folder, so that the map cannot go stale in silence: an item whose test is
// deleted, renamed or switched off is a hole in the suite, and it fails here.

const folder = import.meta.dirname

function suiteFiles(): string[] {
  return readdirSync(folder)
    .filter((name) => name.endsWith('.test.ts') && name !== 'checklist.test.ts')
    .sort()
}

interface Named extends TestCall {
  readonly file: string
}

function callsOfSuite(): Named[] {
  return suiteFiles().flatMap((file) => {
    const text = readFileSync(join(folder, file), 'utf8')
    return testCalls(parseSource(file, text)).map((call) => ({ ...call, file }))
  })
}

// A modifier that makes a test not run, or run alone, or only sometimes. A security test that can be
// switched off by the environment is one that is off on the machine that matters.
const SWITCHES_OFF = ['skip', 'skipIf', 'runIf', 'todo', 'fails', 'only']

const calls = callsOfSuite()

function idsOf(call: TestCall): string[] {
  return [...call.title.matchAll(/\bSEC-\d{2}\b/gu)].map((match) => match[0])
}

describe('SEC-01..19 each item of the checklist maps to a named test', () => {
  it('has the 19 items of the plan, numbered 1 to 19 without a gap', () => {
    expect(CHECKLIST.map((item) => item.id)).toEqual(
      Array.from({ length: 19 }, (_, index) => `SEC-${String(index + 1).padStart(2, '0')}`),
    )
  })

  it.each(CHECKLIST.map((item) => [item.id, item.control] as const))('%s has a test: %s', (id) => {
    const named = calls.filter((call) => idsOf(call).includes(id))
    expect(
      named.map((call) => `${call.file}:${String(call.line)}`),
      `tests named ${id}`,
    ).not.toHaveLength(0)
  })

  it('names no item that the checklist does not have', () => {
    const known = new Set(CHECKLIST.map((item) => item.id))
    const unknown = calls.flatMap((call) =>
      idsOf(call)
        .filter((id) => !known.has(id))
        .map((id) => `${call.file}:${String(call.line)} ${id}`),
    )
    expect(unknown).toEqual([])
  })

  it('has no test of this folder switched off: no skip, no todo, no only, no condition', () => {
    const off = calls
      .filter((call) => call.modifiers.some((modifier) => SWITCHES_OFF.includes(modifier)))
      .map((call) => `${call.file}:${String(call.line)} ${call.modifiers.join('.')} ${call.title}`)
    expect(off).toEqual([])
  })

  it('reads the test files that are there: a rename of the folder or of a pattern cannot empty the map', () => {
    expect(suiteFiles().length).toBeGreaterThanOrEqual(8)
    expect(calls.length).toBeGreaterThan(100)
  })
})

describe('the change requests that name ARCH-18 each have a test', () => {
  // docs/plan/CHANGE-REQUESTS.md, in the order of its sections. The titles are matched by what they are
  // about, so that a test that is renamed to something else is noticed.
  const titles = calls.map((call) => call.title)
  const has = (pattern: RegExp): boolean => titles.some((title) => pattern.test(title))

  it.each([
    [
      'ARCH-07: windows are made by the factory only, however the class is named',
      /createWindow\(\) makes a window/u,
    ],
    [
      'ARCH-13: utility processes and ports are made by src\\/main\\/utility\\/ only',
      /src\/main\/utility\/ only/u,
    ],
    ['ARCH-14: shell.openExternal gets three constants from the permissions service', /shell/u],
    ['ARCH-14: the three OS settings links', /exactly three links/u],
    ['TEST-02: src/main/testing/** is outside the scans', /leaves out src\/main\/testing/u],
    ['CAP-07: child_process only from the allowlist', /child_process, from the allowlist only/u],
    [
      'CAP-05: setDisplayMediaRequestHandler has one place',
      /setDisplayMediaRequestHandler in src\/main\/capture\/display-media\.ts/u,
    ],
  ])('%s', (_label, pattern) => {
    expect(has(pattern)).toBe(true)
  })
})
