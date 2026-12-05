// Flaky-test report (TEST-06, docs/plan/05-test-strategy.md section 12). Reads one or more Playwright
// JSON reports (one per OS, from PLAYWRIGHT_JSON_OUTPUT_NAME) and prints a Markdown list of the tests
// that both passed and failed: a pass on retry in a PR run, or any failed repetition of the nightly
// `--repeat-each=5` hunt (a test failing at least 1 of its 15 runs across the 3 OSes is flaky).
// A test that failed every run is a plain failure, which the run itself already reports.
//
// Usage: node scripts/test/flaky-report.ts <report.json>... [--out <file.md>]
// Prints the Markdown (empty when nothing is flaky) and exits 0; it reports, it does not gate.
// Runs under Node's type stripping: erasable TypeScript only, no packages.

import { readFileSync, writeFileSync } from 'node:fs'

type Result = { status: string }
type Test = { projectName: string; status: string; results: Result[] }
type Spec = { title: string; file: string; tests: Test[] }
type Suite = { specs?: Spec[]; suites?: Suite[] }
export type Report = { suites?: Suite[] }

export type Tally = { key: string; runs: number; failedRuns: number; flaky: boolean }

function* specs(suites: Suite[] = []): Generator<Spec> {
  for (const suite of suites) {
    yield* suite.specs ?? []
    yield* specs(suite.suites)
  }
}

/** One tally per project + file + title, summed over every report and repetition. */
export function tally(reports: Report[]): Tally[] {
  const byKey = new Map<string, Tally & { passedRuns: number }>()
  for (const report of reports) {
    for (const spec of specs(report.suites)) {
      for (const test of spec.tests) {
        if (test.status === 'skipped') continue
        const key = `[${test.projectName}] ${spec.file} > ${spec.title}`
        const entry = byKey.get(key) ?? { key, runs: 0, failedRuns: 0, passedRuns: 0, flaky: false }
        entry.runs += 1
        // "flaky" = failed then passed on retry; "unexpected" = failed every attempt.
        if (test.status !== 'expected') entry.failedRuns += 1
        if (test.status !== 'unexpected') entry.passedRuns += 1
        byKey.set(key, entry)
      }
    }
  }
  return [...byKey.values()]
    .map(({ passedRuns, ...entry }) => ({
      ...entry,
      flaky: entry.failedRuns > 0 && passedRuns > 0,
    }))
    .sort((a, b) => a.key.localeCompare(b.key))
}

export function markdown(tallies: Tally[]): string {
  const flaky = tallies.filter((entry) => entry.flaky)
  if (flaky.length === 0) return ''
  const rows = flaky.map(
    (entry) => `| ${entry.key.replaceAll('|', '\\|')} | ${entry.failedRuns}/${entry.runs} |`,
  )
  return [
    `## Flaky tests (${flaky.length})`,
    '',
    '| Test | Failed runs |',
    '| --- | --- |',
    ...rows,
    '',
  ].join('\n')
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const outIndex = args.indexOf('--out')
  const out = outIndex >= 0 ? args.splice(outIndex, 2)[1] : undefined
  if (args.length === 0) {
    console.error('Usage: node scripts/test/flaky-report.ts <report.json>... [--out <file.md>]')
    process.exit(2)
  }
  const text = markdown(tally(args.map((file) => JSON.parse(readFileSync(file, 'utf8')) as Report)))
  if (out) writeFileSync(out, text)
  console.log(text || 'No flaky tests.')
}
