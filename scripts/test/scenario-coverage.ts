// Scenario coverage of the E2E suite (TEST-06, docs/plan/05-test-strategy.md section 7). Every row of
// the scenario matrix (section 4) whose layer column has an E must be named by at least one
// Playwright spec under tests/e2e (in a test title, a tag or a comment). E2E coverage is measured by
// these IDs, not by lcov.
//
// Usage: node scripts/test/scenario-coverage.ts [--report-only]
// Exit codes: 0 every E row covered (or --report-only), 1 an E row has no spec.
// Runs under Node's type stripping: erasable TypeScript only, no packages.

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** The IDs of matrix rows asserted in E2E: `| SM-01 | ... | U E | ... |` (layer is column 3). */
export function e2eScenarioIds(markdown: string): string[] {
  const ids: string[] = []
  for (const line of markdown.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim())
    // cells[0] is the empty string before the first pipe.
    if (cells.length < 4 || !/^[A-Z0-9]+-\d+$/.test(cells[1])) continue
    if (cells[3].split(/\s+/).includes('E')) ids.push(cells[1])
  }
  return ids
}

/** The IDs from `ids` that no text in `specs` mentions as a whole word. */
export function uncovered(ids: string[], specs: string[]): string[] {
  const text = specs.join('\n')
  return ids.filter((id) => !new RegExp(`(^|[^A-Z0-9-])${id}(?![0-9])`).test(text))
}

function specFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.spec.ts'))
    .map((entry) => join(entry.parentPath, entry.name))
}

if (import.meta.main) {
  const reportOnly = process.argv.includes('--report-only')
  const ids = e2eScenarioIds(readFileSync('docs/plan/05-test-strategy.md', 'utf8'))
  const missing = uncovered(
    ids,
    specFiles('tests/e2e').map((file) => readFileSync(file, 'utf8')),
  )
  console.log(`E2E scenarios: ${ids.length - missing.length}/${ids.length} covered by a spec.`)
  for (const id of missing) console.log(`${reportOnly ? '::warning::' : '::error::'}No E2E spec names ${id}`)
  if (missing.length > 0 && !reportOnly) process.exit(1)
}
