import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RendererErrorReport } from '../shared/errors'
import type { KeyrecApi } from '../shared/ipc/core'
import type { Command, Reply } from '../shared/ipc/recorder'
import { startCapturePage } from './boot'
import { command, createFakeEnvironment, FakeStream, FakeTrack } from './session.testkit'

// Starting the page: the order of what it does, the errors it forwards, and how it answers main.

type RecorderApi = KeyrecApi['recorder']

interface Rig {
  readonly keyrec: KeyrecApi
  readonly window: Window
  readonly calls: string[]
  readonly replies: Reply[]
  readonly reports: RendererErrorReport[]
  readonly send: (command: Command) => void
  readonly unsubscribed: () => boolean
  failReady(error: Error): void
  /** Makes every `reply` call fail. */
  failReply(error: Error): void
}

function rig(): Rig {
  const calls: string[] = []
  const replies: Reply[] = []
  const reports: RendererErrorReport[] = []
  let listener: ((command: Command) => void) | undefined
  let unsubscribed = false
  let readyFailure: Error | undefined
  let replyFailure: Error | undefined

  const recorder: RecorderApi = {
    chunk: () => Promise.resolve(),
    levels: () => Promise.resolve(),
    notify: (notification) => {
      calls.push(`notify:${notification.type}`)
      return readyFailure === undefined ? Promise.resolve() : Promise.reject(readyFailure)
    },
    reply: (reply) => {
      calls.push(`reply:${reply.type}`)
      if (replyFailure !== undefined) return Promise.reject(replyFailure)
      replies.push(reply)
      return Promise.resolve()
    },
    onCommand: (next) => {
      calls.push('onCommand')
      listener = next
      return () => {
        unsubscribed = true
      }
    },
  }
  const keyrec = {
    recorder,
    log: {
      rendererError: (report: RendererErrorReport) => {
        reports.push(report)
        return Promise.resolve()
      },
    },
  } as unknown as KeyrecApi
  return {
    keyrec,
    window: window,
    calls,
    replies,
    reports,
    send: (next) => listener?.(next),
    unsubscribed: () => unsubscribed,
    failReady: (error) => {
      readyFailure = error
    },
    failReply: (error) => {
      replyFailure = error
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('starting the page', () => {
  it('listens for commands first, and only then says it is ready', () => {
    const { keyrec, calls } = rig()
    startCapturePage({ window, keyrec, env: createFakeEnvironment().env })
    // A command that arrived before the listener would be lost.
    expect(calls).toEqual(['onCommand', 'notify:ready'])
  })

  it('answers the commands of main through the bridge, one reply for each', async () => {
    const { keyrec, send, replies } = rig()
    startCapturePage({
      window,
      keyrec,
      env: createFakeEnvironment({
        display: new FakeStream([
          new FakeTrack('video', { width: 800, height: 600, frameRate: 30 }),
        ]),
      }).env,
    })
    send(
      command(
        'prepare',
        { request: { video: { frameRate: 30 }, mic: null, systemAudio: null } },
        'p1',
      ),
    )
    await vi.waitFor(() => {
      expect(replies).toHaveLength(1)
    })
    expect(replies[0]).toMatchObject({ type: 'prepare', id: 'p1' })
  })

  it('stops listening when it is disposed', () => {
    const { keyrec, unsubscribed } = rig()
    const page = startCapturePage({ window, keyrec, env: createFakeEnvironment().env })
    expect(unsubscribed()).toBe(false)
    page.dispose()
    expect(unsubscribed()).toBe(true)
  })

  it('uses the browser when it is given no environment, without touching it until a command comes', () => {
    const { keyrec } = rig()
    const page = startCapturePage({ window, keyrec })
    expect(page.session.state).toBe('idle')
    page.dispose()
  })
})

describe('errors', () => {
  it('forwards an uncaught error of the page to the main log, with the path of the page', async () => {
    const { keyrec, reports } = rig()
    const page = startCapturePage({ window, keyrec, env: createFakeEnvironment().env })
    window.dispatchEvent(
      new ErrorEvent('error', { error: new TypeError('x is not a function'), message: 'x' }),
    )
    await vi.waitFor(() => {
      expect(reports).toHaveLength(1)
    })
    expect(reports[0]).toMatchObject({
      kind: 'error',
      name: 'TypeError',
      message: 'x is not a function',
      page: window.location.pathname,
    })
    page.dispose()
  })

  it('forwards an unhandled rejection too', async () => {
    const { keyrec, reports } = rig()
    const page = startCapturePage({ window, keyrec, env: createFakeEnvironment().env })
    const event = new Event('unhandledrejection')
    Object.assign(event, { reason: new Error('nobody caught this'), promise: Promise.resolve() })
    window.dispatchEvent(event)
    await vi.waitFor(() => {
      expect(reports).toHaveLength(1)
    })
    expect(reports[0]).toMatchObject({ kind: 'unhandledrejection', message: 'nobody caught this' })
    page.dispose()
  })

  it('stops forwarding when it is disposed', () => {
    const { keyrec, reports } = rig()
    const page = startCapturePage({ window, keyrec, env: createFakeEnvironment().env })
    page.dispose()
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('late'), message: 'late' }))
    expect(reports).toEqual([])
  })

  it('forwards a meter that failed, and a ready that could not be sent, as errors of the page', async () => {
    const failure = new Error('the worklet module could not be loaded')
    const fake = createFakeEnvironment({
      display: new FakeStream([new FakeTrack('video', { width: 800, height: 600, frameRate: 30 })]),
      metersFail: failure,
    })
    const { keyrec, send, reports, replies, failReady } = rig()
    failReady(new Error('IPC_E_SENDER: not the capture window'))
    const page = startCapturePage({ window, keyrec, env: fake.env })
    await vi.waitFor(() => {
      expect(reports).toHaveLength(1)
    })
    expect(reports[0]).toMatchObject({
      kind: 'error',
      message: 'IPC_E_SENDER: not the capture window',
      info: 'recorder ready',
    })

    send(
      command(
        'prepare',
        {
          request: {
            video: null,
            mic: { echoCancellation: false, gain: 1 },
            systemAudio: null,
          },
        },
        'p1',
      ),
    )
    await vi.waitFor(() => {
      expect(replies).toHaveLength(1)
    })
    // The prepare succeeded without meters, and the failure went to the log.
    expect(replies[0]).toMatchObject({ type: 'prepare' })
    expect(reports.at(-1)).toMatchObject({
      message: 'the worklet module could not be loaded',
      info: 'capture session',
    })
    page.dispose()
  })

  it('forwards a reply that could not be sent', async () => {
    const { keyrec, send, reports, failReply } = rig()
    failReply(new Error('the window is closing'))
    const page = startCapturePage({ window, keyrec, env: createFakeEnvironment().env })
    send(command('cancel', {}, 'c1'))
    await vi.waitFor(() => {
      expect(reports).toHaveLength(1)
    })
    expect(reports[0]).toMatchObject({ message: 'the window is closing', info: 'recorder reply' })
    page.dispose()
  })
})
