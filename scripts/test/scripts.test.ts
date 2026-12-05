// node --test scripts/test/scripts.test.ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { markdown, tally } from './flaky-report.ts'
import { e2eScenarioIds, uncovered } from './scenario-coverage.ts'

void test('e2eScenarioIds keeps only rows whose layer has an E', () => {
  const md = [
    '| ID | What | L | Note |',
    '| --- | --- | --- | --- |',
    '| SM-01 | a | U E | x |',
    '| SM-17 | b | U I | |',
    '| FR-02 | c | E V | |',
  ].join('\n')
  assert.deepEqual(e2eScenarioIds(md), ['SM-01', 'FR-02'])
})

void test('uncovered matches whole IDs only', () => {
  assert.deepEqual(uncovered(['SM-01', 'SM-02', 'SM-1'], ["test('boot (SM-01)')", '// SM-020']), [
    'SM-02',
    'SM-1',
  ])
})

void test('tally marks pass-on-retry and mixed repetitions as flaky, not constant failures', () => {
  const t = (status: string) => ({ projectName: 'e2e', status, results: [] })
  const report = {
    suites: [
      {
        specs: [
          { title: 'retry', file: 'a.spec.ts', tests: [t('flaky')] },
          { title: 'repeat', file: 'a.spec.ts', tests: [t('expected'), t('unexpected')] },
          { title: 'broken', file: 'a.spec.ts', tests: [t('unexpected')] },
        ],
        suites: [
          { specs: [{ title: 'ok', file: 'b.spec.ts', tests: [t('expected'), t('skipped')] }] },
        ],
      },
    ],
  }
  const flaky = tally([report, report])
    .filter((entry) => entry.flaky)
    .map((entry) => [entry.key, entry.failedRuns, entry.runs])
  assert.deepEqual(flaky, [
    ['[e2e] a.spec.ts > repeat', 2, 4],
    ['[e2e] a.spec.ts > retry', 2, 2],
  ])
  assert.match(markdown(tally([report])), /\| \[e2e\] a\.spec\.ts > repeat \| 1\/2 \|/)
  assert.equal(markdown([]), '')
})
