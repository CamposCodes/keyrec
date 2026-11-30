import { describe, expect, it } from 'vitest'
import { keepsTrace, traceMode, tracesAttempt, type TraceMode } from '../../e2e/fixtures/trace'

// TEST-03: the app fixture traces a run, and keeps the trace, by the rules of the `trace` option of
// Playwright Test, so that one switch decides for the trace of the runner and the DOM trace of the app.

describe('traceMode', () => {
  it('reads a mode, the object form and the deprecated name', () => {
    expect(traceMode('on')).toBe('on')
    expect(traceMode({ mode: 'retain-on-failure' })).toBe('retain-on-failure')
    expect(traceMode('retry-with-trace')).toBe('on-first-retry')
  })
})

describe('tracesAttempt: is a run recorded', () => {
  const modes: [TraceMode, boolean[]][] = [
    // [mode, [first run, first retry, second retry]]
    ['off', [false, false, false]],
    ['on', [true, true, true]],
    ['retain-on-failure', [true, true, true]],
    ['retain-on-failure-and-retries', [true, true, true]],
    ['on-first-retry', [false, true, false]],
    ['on-all-retries', [false, true, true]],
    ['retain-on-first-failure', [true, false, false]],
  ]
  it.each(modes)('%s', (mode, expected) => {
    expect([0, 1, 2].map((retry) => tracesAttempt(mode, retry))).toEqual(expected)
  })
})

describe('keepsTrace: is the trace of a finished run kept', () => {
  // [mode, retry, kept when the run passed, kept when it failed]
  const cases: [TraceMode, number, boolean, boolean][] = [
    ['off', 0, false, false],
    ['on', 0, true, true],
    ['on', 2, true, true],
    ['retain-on-failure', 0, false, true],
    ['retain-on-failure', 1, false, true],
    ['retain-on-first-failure', 0, false, true],
    ['retain-on-first-failure', 1, false, false],
    ['retain-on-failure-and-retries', 0, false, true],
    ['retain-on-failure-and-retries', 1, true, true],
    ['on-first-retry', 0, false, false],
    ['on-first-retry', 1, true, true],
    ['on-first-retry', 2, false, false],
    ['on-all-retries', 0, false, false],
    ['on-all-retries', 2, true, true],
  ]
  it.each(cases)('%s, retry %i: passed -> %s, failed -> %s', (mode, retry, passed, failed) => {
    expect(keepsTrace(mode, false, retry)).toBe(passed)
    expect(keepsTrace(mode, true, retry)).toBe(failed)
  })
})
