import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { electronAvailability, repoRoot, runHarness, type HarnessRun } from './electron'
import type { RecordedFailure, RecordedLog } from './harness/results'

// ARCH-13 integration test: the spawner and the runtime in a REAL Electron, with real utility
// processes. The scenarios run in one Electron launch (tests/integration/utility/harness/main.ts);
// this file reads what they recorded and decides whether it is right.
//
//   ping, progress     the transcriber stub answers a ping and reports progress over the MessagePort
//   crash and restart  a process killed from outside is reported, its job fails, a new one takes over
//   the rest           stop, abort, logs and printed lines reaching the main log (redacted), a worker
//                      that throws, exits, hangs or is missing, and disposing everything
//
// The test needs the Electron binary, and on Linux a display or xvfb-run (see ./electron.ts).
// Without them it is skipped and says why; KEYREC_REQUIRE_ELECTRON=1 makes that a failure.

const availability = electronAvailability()
const required = process.env.KEYREC_REQUIRE_ELECTRON === '1'

describe.skipIf(!availability.available)('utility processes in a real Electron (ARCH-13)', () => {
  let run: HarnessRun | undefined

  beforeAll(async () => {
    if (!availability.available) return
    run = await runHarness(availability)
    const timings = Object.entries(run.output.scenarios)
      .map(([name, result]) => `${name} ${String(result.ms)}`)
      .join(', ')
    console.info(
      `[keyrec] the utility harness ran in ${String(run.durationMs)} ms on Electron ${run.output.electron} (Node ${run.output.node}, ${run.output.platform}). Scenarios, in ms: ${timings}`,
    )
  }, 300_000)

  afterAll(async () => {
    await run?.dispose()
  })

  /**
   * What a scenario recorded. A scenario that threw inside Electron fails here, with its stack. The
   * caller states the shape that the harness recorded, so the type parameter is the point.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  function scenario<T>(name: string): T {
    if (run === undefined) throw new Error('the harness did not run')
    const result = run.output.scenarios[name]
    if (result === undefined) {
      throw new Error(
        `The scenario "${name}" never ran.\n--- stdout ---\n${run.stdout}\n--- stderr ---\n${run.stderr}`,
      )
    }
    if (!result.ok)
      throw new Error(`The scenario "${name}" failed inside Electron:\n${result.error ?? ''}`)
    return result.data as T
  }

  it('runs every scenario to the end, in the Electron of this repository, and exits cleanly', () => {
    expect(run?.output.aborted).toBeUndefined()
    expect(run?.output.finished).toBe(true)
    expect(run?.exitCode).toBe(0)
    const { version } = JSON.parse(
      readFileSync(join(repoRoot, 'node_modules', 'electron', 'package.json'), 'utf8'),
    ) as {
      version: string
    }
    expect(run?.output.electron).toBe(version)
    expect(Object.values(run?.output.scenarios ?? {}).filter((result) => !result.ok)).toEqual([])
  })

  describe('the transcriber stub (src/utility/transcriber)', () => {
    it('answers a ping from a real process, with its own process id', () => {
      const data = scenario<{
        pong: { pong: boolean; pid: number; echo: string }
        handlePid: number
        mainPid: number
        state: string
      }>('stubPing')
      expect(data.pong.pong).toBe(true)
      expect(data.pong.echo).toBe('hello')
      // The pid that the process reports is the one that Electron forked, and is not the main process.
      expect(data.pong.pid).toBe(data.handlePid)
      expect(data.pong.pid).not.toBe(data.mainPid)
      expect(data.state).toBe('ready')
    })

    it('reports progress over the MessagePort while a job runs, and finishes with the result', () => {
      const data = scenario<{
        result: { jobId: string; completedSteps: number; cancelled: boolean }
        progress: { jobId: string; stage: string; pct: number | null }[]
      }>('stubProgress')
      expect(data.result).toEqual({ jobId: 'job-1', completedSteps: 5, cancelled: false })
      expect(data.progress).toEqual([
        { jobId: 'job-1', stage: 'loading-model', pct: null },
        ...[20, 40, 60, 80, 100].map((pct) => ({ jobId: 'job-1', stage: 'transcribing', pct })),
      ])
    })

    it('stops a job when the caller aborts it, and keeps running', () => {
      const data = scenario<{
        failure: RecordedFailure
        progressBeforeAbort: number
        samePid: boolean
        abortLogged: boolean
      }>('stubAbort')
      expect(data.failure.kind).toBe('aborted')
      expect(data.progressBeforeAbort).toBe(2)
      expect(data.samePid).toBe(true)
      // The process got the abort, stopped the job, and said so in a log line that reached main.
      expect(data.abortLogged).toBe(true)
    })

    it('reports a crash, fails the running job, and starts a new process that works', () => {
      const data = scenario<{
        pidBefore: number
        pidAfter: number
        pongPid: number
        failure: RecordedFailure
        crashed: { type: string; cause: string; inFlight: number; restartInMs: number }
        ready: { type: string; pid: number; restarted: boolean }
        state: string
        crashRecord?: RecordedLog
      }>('stubCrash')
      // The job that was running is lost, and the error says why.
      expect(data.failure).toMatchObject({ kind: 'crashed', code: 'TRX_E_WHISPER_FAILED' })
      // The crash is reported, with what is needed to understand it.
      expect(data.crashed).toMatchObject({
        type: 'crashed',
        cause: 'exit',
        inFlight: 1,
        restartInMs: 250,
      })
      expect(data.crashRecord).toMatchObject({
        scope: 'utility.transcriber',
        level: 'error',
        code: 'TRX_E_WHISPER_FAILED',
        data: { cause: 'exit', inFlight: 1, restartInMs: 250 },
      })
      // The process was started again: another process, said to be ready, answering requests.
      expect(data.ready).toMatchObject({ type: 'ready', restarted: true })
      expect(data.pidAfter).not.toBe(data.pidBefore)
      expect(data.ready.pid).toBe(data.pidAfter)
      expect(data.pongPid).toBe(data.pidAfter)
      expect(data.state).toBe('ready')
    })

    it('stops on request without calling it a crash, and can be started again', () => {
      const data = scenario<{
        stateAfterStop: string
        pidAfterStop?: number
        statusTypes: string[]
        pidRestarted: number
        pongPid: number
        restartedIsNew: boolean
      }>('stubStop')
      expect(data.stateAfterStop).toBe('stopped')
      expect(data.pidAfterStop).toBeUndefined()
      expect(data.statusTypes).toEqual(['stopped'])
      expect(data.pongPid).toBe(data.pidRestarted)
      expect(data.restartedIsNew).toBe(true)
    })
  })

  describe('what a process says reaches the main log', () => {
    const records = (): RecordedLog[] => scenario<{ records: RecordedLog[] }>('workerLogs').records
    const find = (msg: string): RecordedLog | undefined =>
      records().find((record) => record.msg === msg)

    it('arrives with its level, scope and fields', () => {
      expect(find('a debug line')).toMatchObject({
        scope: 'utility.worker.logs',
        level: 'debug',
        data: { step: 1 },
      })
      expect(find('an info line')).toMatchObject({
        scope: 'utility.worker.logs',
        level: 'info',
        data: { jobId: 'job-1' },
      })
      expect(find('a nested line')).toMatchObject({
        scope: 'utility.worker.logs.deep',
        level: 'info',
      })
    })

    it('keeps the error of a line, with its registered code', () => {
      expect(find('an error line')).toMatchObject({
        level: 'error',
        code: 'CAP_E_DISK',
        err: { name: 'KeyrecError', message: 'the disk is full', code: 'CAP_E_DISK' },
      })
    })

    it('is redacted: the home folder and the email address are gone', () => {
      const { home } = scenario<{ home: string }>('workerLogs')
      const everything = JSON.stringify(records())
      expect(everything).not.toContain(JSON.stringify(home).slice(1, -1))
      expect(everything).not.toContain('ann@example.com')
      expect(find('a warn line')).toMatchObject({
        level: 'warn',
        data: { path: expect.stringContaining('~') as string },
      })
      expect(find('an error line')).toMatchObject({ data: { email: '<email>' } })
    })

    it('includes what the process printed: stdout as info, stderr as warn', () => {
      expect(find('hello from stdout')).toMatchObject({
        scope: 'utility.worker.stdout',
        level: 'info',
      })
      expect(find('hello from stderr')).toMatchObject({
        scope: 'utility.worker.stderr',
        level: 'warn',
      })
    })
  })

  describe('a worker that misbehaves', () => {
    it('crashes on an uncaught exception: its stack is in the log, and a new process takes over', () => {
      const data = scenario<{
        failure: RecordedFailure
        crashed: { cause: string; exitCode: number }
        newPid: boolean
        stderr: string[]
      }>('workerUncaught')
      expect(data.failure).toMatchObject({ kind: 'crashed', code: 'TRX_E_WHISPER_FAILED' })
      expect(data.crashed.cause).toBe('exit')
      expect(data.crashed.exitCode).not.toBe(0)
      // What Node printed to stderr before the process died is what explains the crash.
      expect(data.stderr.some((line) => line.includes('boom from the worker'))).toBe(true)
      expect(data.newPid).toBe(true)
    })

    it('reports the exit code of a process that calls process.exit', () => {
      const data = scenario<{ failure: RecordedFailure; crashed: { exitCode: number } }>(
        'workerQuit',
      )
      expect(data.failure.kind).toBe('crashed')
      expect(data.failure.message).toContain('exit code 3')
      expect(data.crashed.exitCode).toBe(3)
    })

    it('carries the registered code of a handler error, and falls back to the code of the definition', () => {
      const data = scenario<{ registered: RecordedFailure; unregistered: RecordedFailure }>(
        'workerFail',
      )
      expect(data.registered).toMatchObject({
        kind: 'handler',
        code: 'TRX_E_BAD_OUTPUT',
        message: 'the worker says no',
      })
      expect(data.unregistered).toMatchObject({
        kind: 'handler',
        code: 'TRX_E_WHISPER_FAILED',
        details: { remoteCode: 'ENOENT' },
      })
    })

    it('tells the handler in the process that its request was aborted', () => {
      const data = scenario<{ failure: RecordedFailure; events: unknown[] }>('workerAbort')
      expect(data.failure.kind).toBe('aborted')
      expect(data.events).toEqual([{ reason: 'signal' }])
    })

    it('is killed when it hangs and cannot hear the request to stop', () => {
      const data = scenario<{
        elapsedMs: number
        state: string
        failure: RecordedFailure
        warnings: string[]
      }>('spinThenStop')
      expect(data.state).toBe('stopped')
      expect(data.failure.kind).toBe('stopped')
      // It waited for the grace period (500 ms) before it killed the process. The most it can wait
      // after that is bounded by the spawner (about 2 s), whatever Electron is slow to report.
      expect(data.elapsedMs).toBeGreaterThanOrEqual(450)
      expect(data.elapsedMs).toBeLessThan(20_000)
      expect(data.warnings).toContain('The utility process did not exit when asked; killing it')
    })

    it('fails to start when its module is missing, and shows the error that Node printed', () => {
      const data = scenario<{
        failure: RecordedFailure
        state: string
        stderr: string[]
        crash?: RecordedLog
      }>('missingModule')
      expect(data.failure).toMatchObject({ kind: 'start-failed', code: 'TRX_E_WHISPER_FAILED' })
      expect(data.state).toBe('failed')
      expect(data.stderr.some((line) => line.includes('Cannot find module'))).toBe(true)
      // Not retried: it would fail the same way.
      expect(data.crash).toMatchObject({ level: 'error', data: { cause: 'exit' } })
      expect(data.crash?.data).not.toHaveProperty('restartInMs')
    })
  })

  it('stops every live process when everything is disposed, and leaves none running', () => {
    expect(scenario<{ states: string[] }>('disposeAll').states).toEqual(['stopped', 'stopped'])
  })
})

it.skipIf(availability.available)(
  `needs a runnable Electron, and has none: ${availability.available ? '' : availability.reason}`,
  () => {
    expect(true).toBe(true)
  },
)

it.runIf(required && !availability.available)(
  'has the Electron that KEYREC_REQUIRE_ELECTRON=1 asks for',
  () => {
    throw new Error(availability.available ? '' : availability.reason)
  },
)
