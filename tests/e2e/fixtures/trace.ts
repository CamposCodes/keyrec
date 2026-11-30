// Which runs of a test are traced, and which traces are kept (TEST-03). The app fixture records a trace
// of its own (see `Run.startTracing` in launch.ts) and follows the `trace` option of Playwright Test, so
// that one switch in playwright.config.ts, or one `test.use({ trace })`, decides for both traces. The
// rules are those of the option (docs of `trace` in Playwright Test, 1.65). Nothing here imports
// Playwright, so a unit test loads it (tests/unit/e2e-fixtures/trace.test.ts).

export type TraceMode =
  | 'off'
  | 'on'
  | 'retain-on-failure'
  | 'on-first-retry'
  | 'on-all-retries'
  | 'retain-on-first-failure'
  | 'retain-on-failure-and-retries'

/**
 * The `trace` option of Playwright Test, as far as the app fixture reads it. `retry-with-trace` is the
 * deprecated name of `on-first-retry`.
 */
export type TraceOption = TraceMode | 'retry-with-trace' | { readonly mode: TraceMode }

export function traceMode(trace: TraceOption): TraceMode {
  if (trace === 'retry-with-trace') return 'on-first-retry'
  return typeof trace === 'string' ? trace : trace.mode
}

/** Whether a run of a test is traced: the rules of the `trace` option of Playwright Test. */
export function tracesAttempt(mode: TraceMode, retry: number): boolean {
  switch (mode) {
    case 'off':
      return false
    case 'on-first-retry':
      return retry === 1
    case 'on-all-retries':
      return retry > 0
    case 'retain-on-first-failure':
      return retry === 0
    default:
      return true
  }
}

/** Whether to keep the trace of a run that ended like this. */
export function keepsTrace(mode: TraceMode, failed: boolean, retry: number): boolean {
  switch (mode) {
    case 'retain-on-failure':
      return failed
    case 'retain-on-first-failure':
      // A retry was not recorded, so there is nothing to keep.
      return failed && retry === 0
    case 'retain-on-failure-and-retries':
      return failed || retry > 0
    default:
      return tracesAttempt(mode, retry)
  }
}
