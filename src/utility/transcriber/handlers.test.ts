import { getEventListeners } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UtilityLogger } from '../../shared/utility/protocol'
import type { RequestContext } from '../runtime'
import type { transcriberContract } from './contract'
import { createTranscriberHandlers, sleep } from './handlers'

// ARCH-13: the handlers of the transcriber stub, called directly. The same handlers run in a real
// utility process in tests/integration/utility.

type Context = RequestContext<typeof transcriberContract>

function fakeContext(signal: AbortSignal = new AbortController().signal) {
  const log: UtilityLogger = {
    scope: '',
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => log,
  }
  const emit = vi.fn()
  const context: Context = { id: 1, type: 'work', signal, emit, log }
  return { context, emit, log }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('sleep', () => {
  it('resolves true once the time has passed', async () => {
    const controller = new AbortController()
    const slept = sleep(100, controller.signal)
    await vi.advanceTimersByTimeAsync(99)
    let done = false
    void slept.then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(slept).resolves.toBe(true)
  })

  it('resolves false at once when the signal aborts, and stops its timer', async () => {
    const controller = new AbortController()
    const slept = sleep(10_000, controller.signal)
    controller.abort()
    await expect(slept).resolves.toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('resolves false without waiting when the signal is already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(sleep(10_000, controller.signal)).resolves.toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not leave a listener behind on a signal that outlives it', async () => {
    const controller = new AbortController()
    const slept = sleep(10, controller.signal)
    await vi.advanceTimersByTimeAsync(10)
    await slept
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
  })
})

describe('ping', () => {
  const { ping } = createTranscriberHandlers()

  it('answers with the process id', () => {
    const { context } = fakeContext()
    expect(ping(undefined, context)).toEqual({ pong: true, pid: process.pid })
    expect(ping({}, context)).toEqual({ pong: true, pid: process.pid })
  })

  it('echoes what it was sent', () => {
    const { context } = fakeContext()
    expect(ping({ echo: 'hello' }, context)).toEqual({
      pong: true,
      pid: process.pid,
      echo: 'hello',
    })
  })
})

describe('work', () => {
  const { work } = createTranscriberHandlers()
  const job = { jobId: 'job-1', steps: 4, intervalMs: 25 }

  it('reports progress after every step and finishes with the count', async () => {
    const { context, emit } = fakeContext()
    const done = work(job, context)
    await vi.advanceTimersByTimeAsync(100)
    await expect(done).resolves.toEqual({ jobId: 'job-1', completedSteps: 4, cancelled: false })
    expect(emit.mock.calls).toEqual([
      ['progress', { jobId: 'job-1', stage: 'loading-model', pct: null }],
      ['progress', { jobId: 'job-1', stage: 'transcribing', pct: 25 }],
      ['progress', { jobId: 'job-1', stage: 'transcribing', pct: 50 }],
      ['progress', { jobId: 'job-1', stage: 'transcribing', pct: 75 }],
      ['progress', { jobId: 'job-1', stage: 'transcribing', pct: 100 }],
    ])
  })

  it('rounds the percent down, and ends at 100', async () => {
    const { context, emit } = fakeContext()
    const done = work({ jobId: 'j', steps: 3, intervalMs: 0 }, context)
    // Every step sets its timer only after the one before it has fired.
    await vi.runAllTimersAsync()
    await done
    expect(emit.mock.calls.map(([, payload]) => (payload as { pct: number | null }).pct)).toEqual([
      null,
      33,
      66,
      100,
    ])
  })

  it('stops when it is aborted, and says how far it got', async () => {
    const controller = new AbortController()
    const { context, emit } = fakeContext(controller.signal)
    const done = work(job, context)
    await vi.advanceTimersByTimeAsync(50)
    controller.abort()
    await expect(done).resolves.toEqual({ jobId: 'job-1', completedSteps: 2, cancelled: true })
    // The two steps that finished reported progress; the one that was cut short did not.
    expect(
      emit.mock.calls.filter(
        ([, payload]) => (payload as { stage: string }).stage === 'transcribing',
      ),
    ).toHaveLength(2)
  })

  it('does nothing when it is aborted before it starts', async () => {
    const controller = new AbortController()
    controller.abort()
    const { context } = fakeContext(controller.signal)
    await expect(work(job, context)).resolves.toEqual({
      jobId: 'job-1',
      completedSteps: 0,
      cancelled: true,
    })
  })

  it('logs when it starts, finishes and is aborted', async () => {
    const finished = fakeContext()
    const done = work({ jobId: 'j', steps: 1, intervalMs: 0 }, finished.context)
    await vi.runAllTimersAsync()
    await done
    expect(finished.log.info).toHaveBeenCalledWith('Stub job started', { jobId: 'j', steps: 1 })
    expect(finished.log.info).toHaveBeenCalledWith('Stub job finished', {
      jobId: 'j',
      completedSteps: 1,
    })

    const controller = new AbortController()
    controller.abort()
    const aborted = fakeContext(controller.signal)
    await work({ jobId: 'j', steps: 1, intervalMs: 0 }, aborted.context)
    expect(aborted.log.info).toHaveBeenCalledWith('Stub job aborted', {
      jobId: 'j',
      completedSteps: 0,
    })
  })
})
