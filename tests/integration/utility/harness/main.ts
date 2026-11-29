import { app } from 'electron'
import { writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryLogger, type LogRecord } from '../../../../src/main/log'
import {
  createUtilityProcess,
  disposeAllUtilityProcesses,
  isUtilityProcessError,
  type UtilityStatus,
} from '../../../../src/main/utility/spawn'
import { transcriberContract } from '../../../../src/utility/transcriber/contract'
import transcriberPath from '../../../../src/utility/transcriber/index?modulePath'
import { harnessContract } from './contract'
import type { HarnessOutput, RecordedFailure, RecordedLog, ScenarioResult } from './results'
import workerPath from './worker?modulePath'

// The harness of the ARCH-13 integration test. It runs inside a real Electron main process
// (tests/integration/utility/electron.ts builds it with electron-vite and launches it), forks real
// utility processes through the real spawner, and records what happens. It decides nothing: the
// test (../spawn.integration.test.ts) reads the JSON that this writes and makes the assertions.
//
// `?modulePath` is the way that production code reaches a utility entry, so importing the
// transcriber stub like this also checks that the convention works for it.

const resultFile = process.env.KEYREC_IT_RESULT
if (resultFile === undefined) throw new Error('KEYREC_IT_RESULT is not set')

// Records go to a memory log with the default redactor (home folder, temp folder, account name),
// the same redaction that the app's log applies.
const memory = createMemoryLogger('harness', { level: 'debug' })
const loggerFor = (name: string): ReturnType<typeof memory.hub.logger> =>
  memory.hub.logger(`utility.${name}`)

const scenarios: Record<string, ScenarioResult> = {}
let aborted: string | undefined
let finished = false

function write(): void {
  const output: HarnessOutput = {
    mainPid: process.pid,
    electron: process.versions.electron,
    node: process.versions.node,
    platform: process.platform,
    scenarios,
    ...(aborted === undefined ? {} : { aborted }),
    finished,
  }
  writeFileSync(resultFile ?? '', JSON.stringify(output, null, 2))
}

function describeError(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}\n${error.stack ?? ''}`
    : String(error)
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/**
 * How long a scenario waits for something that is only a matter of time. Electron reports the exit
 * of a utility process, and the close of its channel, when it gets to it: on a machine under load
 * that has taken several seconds (a process killed from outside, a worker that is being stopped).
 * Waiting costs nothing when the wait is short, so this is generous.
 */
const PATIENCE_MS = 45_000

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

async function waitUntil(
  what: string,
  condition: () => boolean,
  timeoutMs = PATIENCE_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline)
      throw new Error(`Timed out after ${String(timeoutMs)} ms waiting for ${what}`)
    await sleep(25)
  }
}

/** Whether a process with this id exists. */
function isAlive(pid: number | undefined): boolean {
  if (pid === undefined) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it exists and belongs to someone else. ESRCH: it does not exist.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function recorded(record: LogRecord): RecordedLog {
  return {
    scope: record.scope,
    level: record.level,
    msg: record.msg,
    ...(record.code === undefined ? {} : { code: record.code }),
    ...(record.data === undefined ? {} : { data: record.data }),
    ...(record.err === undefined ? {} : { err: record.err }),
  }
}

/** The log records of a process and of its parts (`utility.worker`, `utility.worker.stderr`, ...). */
function logsOf(scope: string): RecordedLog[] {
  return memory.records
    .filter((record) => record.scope === scope || record.scope.startsWith(`${scope}.`))
    .map(recorded)
}

async function failureOf(promise: Promise<unknown>): Promise<RecordedFailure> {
  try {
    await promise
  } catch (error) {
    if (isUtilityProcessError(error)) {
      return {
        kind: error.kind,
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      }
    }
    return { kind: 'other', code: '', message: describeError(error) }
  }
  throw new Error('The promise resolved, but a failure was expected')
}

interface StatusWatch {
  readonly statuses: UtilityStatus[]
  /** The first status from index `from` on that matches. Waits for it. */
  waitFor(predicate: (status: UtilityStatus) => boolean, from?: number): Promise<UtilityStatus>
}

function watch(handle: {
  onStatus(listener: (status: UtilityStatus) => void): () => void
}): StatusWatch {
  const statuses: UtilityStatus[] = []
  handle.onStatus((status) => statuses.push(status))
  return {
    statuses,
    async waitFor(predicate, from = 0) {
      let found: UtilityStatus | undefined
      await waitUntil('a status', () => {
        found = statuses.slice(from).find(predicate)
        return found !== undefined
      })
      if (found === undefined) throw new Error('unreachable')
      return found
    },
  }
}

function worker(name: string, extra: { stopGraceMs?: number } = {}) {
  return createUtilityProcess(
    {
      name,
      modulePath: workerPath,
      contract: harnessContract,
      errorCode: 'TRX_E_WHISPER_FAILED',
      ...extra,
    },
    { logger: loggerFor(name), logLevel: 'debug' },
  )
}

// ---------------------------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------------------------

const transcriber = createUtilityProcess(
  {
    name: 'transcriber',
    modulePath: transcriberPath,
    contract: transcriberContract,
    errorCode: 'TRX_E_WHISPER_FAILED',
  },
  { logger: loggerFor('transcriber'), logLevel: 'debug' },
)
const transcriberStatus = watch(transcriber)

const harness = worker('worker')
const harnessStatus = watch(harness)

async function stubPing(): Promise<unknown> {
  await transcriber.start()
  const pong = await transcriber.request('ping', { echo: 'hello' })
  return { pong, handlePid: transcriber.pid, state: transcriber.state, mainPid: process.pid }
}

async function stubProgress(): Promise<unknown> {
  const progress: unknown[] = []
  const off = transcriber.onEvent('progress', (payload) => progress.push(payload))
  const result = await transcriber.request('work', { jobId: 'job-1', steps: 5, intervalMs: 20 })
  off()
  return { result, progress }
}

async function stubAbort(): Promise<unknown> {
  const pidBefore = transcriber.pid
  const controller = new AbortController()
  let seen = 0
  const off = transcriber.onEvent('progress', (payload) => {
    if (payload.jobId !== 'job-2') return
    seen += 1
    if (seen === 2) controller.abort()
  })
  const failure = await failureOf(
    transcriber.request(
      'work',
      { jobId: 'job-2', steps: 200, intervalMs: 20 },
      { signal: controller.signal },
    ),
  )
  off()
  // The process was told to stop the job; it is still there, and answers.
  const pong = await transcriber.request('ping')
  return {
    failure,
    progressBeforeAbort: seen,
    samePid: pong.pid === pidBefore,
    abortLogged: logsOf('utility.transcriber').some((record) => record.msg === 'Stub job aborted'),
  }
}

async function stubCrash(): Promise<unknown> {
  const pidBefore = transcriber.pid
  const from = transcriberStatus.statuses.length
  let started: () => void = () => undefined
  const firstProgress = new Promise<void>((resolve) => {
    started = resolve
  })
  const off = transcriber.onEvent('progress', (payload) => {
    if (payload.jobId === 'job-3') started()
  })
  const t0 = Date.now()
  const marks: Record<string, number> = {}
  const job = failureOf(transcriber.request('work', { jobId: 'job-3', steps: 500, intervalMs: 20 }))
  await firstProgress
  marks.firstProgress = Date.now() - t0
  off()
  // An outside kill, as the operating system does to a process that runs out of memory.
  process.kill(pidBefore ?? 0, 'SIGKILL')
  marks.killed = Date.now() - t0

  const failure = await job
  marks.jobRejected = Date.now() - t0
  const crashed = await transcriberStatus.waitFor((status) => status.type === 'crashed', from)
  const ready = await transcriberStatus.waitFor(
    (status) => status.type === 'ready' && status.restarted,
    from,
  )
  marks.ready = Date.now() - t0
  const pong = await transcriber.request('ping')
  marks.pong = Date.now() - t0
  return {
    marks,
    pidBefore,
    pidAfter: transcriber.pid,
    pongPid: pong.pid,
    failure,
    crashed,
    ready,
    state: transcriber.state,
    crashRecord: logsOf('utility.transcriber').find(
      (record) => record.msg === 'The utility process crashed',
    ),
  }
}

async function stubStop(): Promise<unknown> {
  const pidBefore = transcriber.pid
  const from = transcriberStatus.statuses.length
  await transcriber.stop()
  const stateAfterStop = transcriber.state
  const pidAfterStop = transcriber.pid
  await waitUntil('the process to be gone', () => !isAlive(pidBefore), PATIENCE_MS)
  const statusTypes = transcriberStatus.statuses.slice(from).map((status) => status.type)
  // And it can be started again.
  await transcriber.start()
  const pong = await transcriber.request('ping')
  return {
    stateAfterStop,
    pidAfterStop,
    statusTypes,
    pidRestarted: transcriber.pid,
    pongPid: pong.pid,
    restartedIsNew: transcriber.pid !== pidBefore,
  }
}

async function workerLogs(): Promise<unknown> {
  await harness.start()
  const path = join(homedir(), 'KEYREC', 'meeting.wav')
  await harness.request('logs', { path, email: 'ann@example.com' })
  await harness.request('print')
  await waitUntil(
    'the lines that the worker printed',
    () => logsOf('utility.worker.stderr').some((record) => record.msg === 'hello from stderr'),
    PATIENCE_MS,
  )
  return { home: homedir(), records: logsOf('utility.worker') }
}

async function workerUncaught(): Promise<unknown> {
  const from = harnessStatus.statuses.length
  const pidBefore = harness.pid
  const failure = await failureOf(harness.request('explode'))
  const crashed = await harnessStatus.waitFor((status) => status.type === 'crashed', from)
  await harnessStatus.waitFor((status) => status.type === 'ready' && status.restarted, from)
  const pong = await harness.request('ping')
  await waitUntil(
    'the stack of the exception on stderr',
    () =>
      logsOf('utility.worker.stderr').some((record) => record.msg.includes('boom from the worker')),
    PATIENCE_MS,
  )
  return {
    failure,
    crashed,
    newPid: pong.pid !== pidBefore,
    stderr: logsOf('utility.worker.stderr').map((record) => record.msg),
  }
}

async function workerQuit(): Promise<unknown> {
  const from = harnessStatus.statuses.length
  const failure = await failureOf(harness.request('quit', { code: 3 }))
  const crashed = await harnessStatus.waitFor((status) => status.type === 'crashed', from)
  await harnessStatus.waitFor((status) => status.type === 'ready' && status.restarted, from)
  return { failure, crashed }
}

async function workerFail(): Promise<unknown> {
  return {
    registered: await failureOf(harness.request('fail', { code: 'TRX_E_BAD_OUTPUT' })),
    unregistered: await failureOf(harness.request('fail', { code: 'ENOENT' })),
  }
}

async function workerAbort(): Promise<unknown> {
  const controller = new AbortController()
  const events: unknown[] = []
  harness.onEvent('aborted', (payload) => events.push(payload))
  const pending = failureOf(
    harness.request('waitForAbort', undefined, { signal: controller.signal }),
  )
  // Messages on the channel are in order: once the ping is answered, the worker is waiting.
  await harness.request('ping')
  controller.abort()
  const failure = await pending
  await waitUntil('the worker to report the abort', () => events.length > 0, PATIENCE_MS)
  return { failure, events }
}

async function spinThenStop(): Promise<unknown> {
  const spinner = worker('spinner', { stopGraceMs: 500 })
  await spinner.start()
  const pid = spinner.pid
  const spinning = failureOf(spinner.request('spin', undefined, { timeoutMs: 60_000 }))
  await sleep(300)
  const startedAt = Date.now()
  await spinner.stop()
  const elapsedMs = Date.now() - startedAt
  const failure = await spinning
  await waitUntil('the spinning process to be gone', () => !isAlive(pid), PATIENCE_MS)
  return {
    elapsedMs,
    state: spinner.state,
    failure,
    warnings: logsOf('utility.spinner')
      .filter((record) => record.level === 'warn')
      .map((record) => record.msg),
  }
}

async function missingModule(): Promise<unknown> {
  const missing = createUtilityProcess(
    {
      name: 'missing',
      modulePath: join(tmpdir(), 'keyrec-it-there-is-no-such-worker.js'),
      contract: harnessContract,
      errorCode: 'TRX_E_WHISPER_FAILED',
    },
    { logger: loggerFor('missing'), logLevel: 'debug' },
  )
  const failure = await failureOf(missing.start())
  await waitUntil(
    'the error that Node printed',
    () =>
      logsOf('utility.missing.stderr').some((record) => record.msg.includes('Cannot find module')),
    PATIENCE_MS,
  )
  return {
    failure,
    state: missing.state,
    stderr: logsOf('utility.missing.stderr').map((record) => record.msg),
    crash: logsOf('utility.missing').find((record) => record.msg === 'The utility process crashed'),
  }
}

async function disposeAll(): Promise<unknown> {
  const pids = [harness.pid, transcriber.pid]
  await disposeAllUtilityProcesses()
  await waitUntil('every process to be gone', () => pids.every((pid) => !isAlive(pid)), PATIENCE_MS)
  return { states: [harness.state, transcriber.state], pids: pids.length }
}

// ---------------------------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------------------------

type Scenario = readonly [name: string, run: () => Promise<unknown>]

// Each group runs its scenarios one after the other, because they share a process (the stub, the
// test worker). The groups do not share anything, so they run side by side: starting a utility
// process takes about a second, and the scenarios mostly wait for one.
const groups: readonly (readonly Scenario[])[] = [
  [
    ['stubPing', stubPing],
    ['stubProgress', stubProgress],
    ['stubAbort', stubAbort],
    ['stubCrash', stubCrash],
    ['stubStop', stubStop],
  ],
  [
    ['workerLogs', workerLogs],
    ['workerUncaught', workerUncaught],
    ['workerQuit', workerQuit],
    ['workerFail', workerFail],
    ['workerAbort', workerAbort],
  ],
  [['spinThenStop', spinThenStop]],
  [['missingModule', missingModule]],
]

async function runGroup(group: readonly Scenario[]): Promise<void> {
  for (const [name, run] of group) {
    const startedAt = Date.now()
    try {
      scenarios[name] = { ok: true, data: await run(), ms: Date.now() - startedAt }
    } catch (error) {
      scenarios[name] = { ok: false, error: describeError(error), ms: Date.now() - startedAt }
    }
    write()
  }
}

// No window, no dock icon, no GPU: nothing here draws.
app.disableHardwareAcceleration()
if (process.platform === 'darwin') app.dock?.hide()

void app.whenReady().then(async () => {
  const watchdog = setTimeout(() => {
    aborted = 'The harness did not finish within 200 s'
    write()
    app.exit(3)
  }, 200_000)

  await Promise.all(groups.map(runGroup))
  // After the others: it is about the processes that they left running.
  await runGroup([['disposeAll', disposeAll]])

  clearTimeout(watchdog)
  finished = true
  write()
  // Whatever a scenario left running is not this process's to keep alive.
  await disposeAllUtilityProcesses()
  app.exit(0)
})
