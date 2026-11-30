import { describe, expect, it, vi } from 'vitest'
import { CaptureError } from './errors'
import type { CaptureRequest, Reply } from '../shared/ipc/recorder'
import { CommandRunner } from './commands'
import { CaptureSession } from './session'
import {
  command,
  containing,
  createFakeBridge,
  createFakeEnvironment,
  FakeStream,
  FakeTrack,
  refuses,
  type FakeEnvironmentOptions,
} from './session.testkit'

// The runner of the commands: what each command answers, the order they run in, and the two that do
// not wait for the others.

const REQUEST: CaptureRequest = {
  video: { frameRate: 30 },
  mic: { echoCancellation: false, gain: 1 },
  systemAudio: null,
}

function setup(options: FakeEnvironmentOptions = {}): {
  runner: CommandRunner
  session: CaptureSession
  replies: Reply[]
  failures: unknown[]
  replied: () => Promise<void>
} {
  const fake = createFakeEnvironment({
    display: new FakeStream([new FakeTrack('video', { width: 1280, height: 720, frameRate: 30 })]),
    ...options,
  })
  const bridge = createFakeBridge()
  const session = new CaptureSession({ env: fake.env, bridge: bridge.bridge, settleMs: 0 })
  const replies: Reply[] = []
  const failures: unknown[] = []
  const runner = new CommandRunner({
    session,
    reply: (reply) => {
      replies.push(reply)
      return Promise.resolve()
    },
    onReplyFailure: (error) => failures.push(error),
  })
  return {
    runner,
    session,
    replies,
    failures,
    replied: async () => {
      await vi.waitFor(() => {
        expect(replies.length).toBeGreaterThan(0)
      })
    },
  }
}

async function until(condition: () => boolean): Promise<void> {
  await vi.waitFor(() => {
    expect(condition()).toBe(true)
  })
}

describe('the answers', () => {
  it('answers a prepare with what the session found', async () => {
    const { runner, replies, replied } = setup()
    runner.handle(command('prepare', { request: REQUEST }, 'p1'))
    await replied()
    expect(replies).toEqual([
      {
        type: 'prepare',
        id: 'p1',
        prepared: {
          video: { width: 1280, height: 720, frameRate: 30 },
          mic: true,
          systemAudio: 'off',
          tracks: {
            video: { mimeType: 'video/webm;codecs=vp9,opus' },
            audio: { mimeType: 'audio/webm;codecs=opus' },
          },
        },
      },
    ])
  })

  it('answers start, pause, resume and stop with the time they took effect, and the stop with whether it is whole', async () => {
    const { runner, replies } = setup()
    runner.handle(command('prepare', { request: REQUEST }, 'p'))
    runner.handle(command('start', {}, 's'))
    runner.handle(command('pause', {}, 'a'))
    runner.handle(command('resume', {}, 'r'))
    runner.handle(command('stop', {}, 'x'))
    await until(() => replies.length === 5)
    expect(replies.map((reply) => [reply.type, reply.id])).toEqual([
      ['prepare', 'p'],
      ['start', 's'],
      ['pause', 'a'],
      ['resume', 'r'],
      ['stop', 'x'],
    ])
    const [, started, paused, resumed, stopped] = replies
    for (const reply of [started, paused, resumed]) {
      expect(reply).toMatchObject({ at: 1_764_000_000_000 })
    }
    expect(stopped).toMatchObject({ at: 1_764_000_000_000, complete: true })
  })

  it('answers a cancel and a gain change', async () => {
    const { runner, replies } = setup()
    runner.handle(command('prepare', { request: REQUEST }, 'p'))
    await until(() => replies.length === 1)
    runner.handle(command('setGain', { source: 'mic', gain: 2 }, 'g'))
    await until(() => replies.length === 2)
    runner.handle(command('cancel', {}, 'c'))
    await until(() => replies.length === 3)
    expect(replies.slice(1)).toEqual([
      { type: 'setGain', id: 'g' },
      { type: 'cancel', id: 'c' },
    ])
  })
})

describe('what fails', () => {
  it('answers with the registered code and a message, for the id of the command that failed', async () => {
    const { runner, replies, replied } = setup({
      mic: refuses(new DOMException('Permission denied', 'NotAllowedError')),
    })
    runner.handle(command('prepare', { request: REQUEST }, 'p9'))
    await replied()
    expect(replies).toEqual([
      {
        type: 'error',
        id: 'p9',
        error: {
          code: 'CAP_E_PERMISSION_MIC',
          message: containing('NotAllowedError: Permission denied'),
        },
      },
    ])
  })

  it('says that a screen was refused when the browser rejected it with an AbortError, and only then', async () => {
    const refused = setup({
      display: refuses(new DOMException('Invalid capture constraints', 'AbortError')),
    })
    refused.runner.handle(command('prepare', { request: REQUEST }, 'p1'))
    await refused.replied()
    expect(refused.replies).toEqual([
      {
        type: 'error',
        id: 'p1',
        error: {
          code: 'CAP_E_STREAM',
          message: containing('refused, or the picker was cancelled'),
          refused: true,
        },
      },
    ])

    const denied = setup({ display: refuses(new DOMException('no', 'NotAllowedError')) })
    denied.runner.handle(command('prepare', { request: REQUEST }, 'p2'))
    await denied.replied()
    expect(denied.replies[0]).toMatchObject({
      type: 'error',
      error: { code: 'CAP_E_PERMISSION_SCREEN' },
    })
    expect(denied.replies[0]).not.toHaveProperty('error.refused')
  })

  it('leaves the code out of a failure that has none, and keeps the message', async () => {
    const { runner, replies, replied } = setup()
    runner.handle(command('start', {}, 's'))
    await replied()
    expect(replies).toEqual([
      { type: 'error', id: 's', error: { message: containing('start() needs') } },
    ])
  })

  it('does not take the code of an error that is not one of ours: a DOMException has a number for it', async () => {
    const { runner, session, replies, replied } = setup()
    vi.spyOn(session, 'pause').mockImplementation(() => {
      throw new DOMException('no', 'InvalidStateError')
    })
    runner.handle(command('pause', {}, 'a'))
    await replied()
    const [reply] = replies
    expect(reply).toMatchObject({ type: 'error', id: 'a' })
    expect(reply).not.toHaveProperty('error.code')
  })

  it('clips a long message to what the contract allows', async () => {
    const { runner, session, replies, replied } = setup()
    vi.spyOn(session, 'start').mockRejectedValue(new CaptureError('CAP_E_STREAM', 'x'.repeat(900)))
    runner.handle(command('start', {}, 's'))
    await replied()
    const [reply] = replies
    expect(reply?.type === 'error' ? reply.error.message.length : -1).toBe(500)
  })

  it('answers a thrown value that is not an Error', async () => {
    const { runner, session, replies, replied } = setup()
    vi.spyOn(session, 'start').mockRejectedValue('plain text')
    runner.handle(command('start', {}, 's'))
    await replied()
    expect(replies[0]).toEqual({ type: 'error', id: 's', error: { message: 'plain text' } })
  })

  it('tells onReplyFailure when the answer itself cannot be sent, and goes on', async () => {
    const fake = createFakeEnvironment()
    const session = new CaptureSession({ env: fake.env, bridge: createFakeBridge().bridge })
    const failures: unknown[] = []
    const broken = new Error('the window is closing')
    const runner = new CommandRunner({
      session,
      reply: () => Promise.reject(broken),
      onReplyFailure: (error) => failures.push(error),
    })
    runner.handle(command('cancel', {}, 'c'))
    await until(() => failures.length === 1)
    expect(failures).toEqual([broken])
  })

  it('does nothing about a failed answer when nobody listens for it', async () => {
    const fake = createFakeEnvironment()
    const session = new CaptureSession({ env: fake.env, bridge: createFakeBridge().bridge })
    const reply = vi.fn(() => Promise.reject(new Error('gone')))
    const runner = new CommandRunner({ session, reply })
    runner.handle(command('cancel', {}, 'c'))
    await until(() => reply.mock.calls.length === 1)
    await Promise.resolve()
  })
})

describe('the order', () => {
  it('runs commands one at a time, in the order they came: a start does not begin before the prepare ends', async () => {
    let release: (stream: FakeStream) => void = () => undefined
    const picker = new Promise<FakeStream>((resolve) => {
      release = resolve
    })
    const { runner, replies } = setup({ display: () => picker })
    runner.handle(command('prepare', { request: REQUEST }, 'p'))
    runner.handle(command('start', {}, 's'))
    await new Promise((resolve) => setTimeout(resolve, 20))
    // The prepare waits for the picker, and the start waits for the prepare.
    expect(replies).toEqual([])

    release(new FakeStream([new FakeTrack('video', { width: 1280, height: 720, frameRate: 30 })]))
    await until(() => replies.length === 2)
    expect(replies.map((reply) => reply.type)).toEqual(['prepare', 'start'])
  })

  it('lets a cancel through at once, while a prepare waits for a picker', async () => {
    const picker = new Promise<FakeStream>(() => undefined)
    const { runner, replies } = setup({ display: () => picker })
    runner.handle(command('prepare', { request: REQUEST }, 'p'))
    runner.handle(command('cancel', {}, 'c'))
    await until(() => replies.length === 1)
    // The cancel was answered, and the prepare has not been, because it is still waiting.
    expect(replies).toEqual([{ type: 'cancel', id: 'c' }])
  })

  it('lets a gain change through at once as well', async () => {
    const picker = new Promise<FakeStream>(() => undefined)
    const { runner, replies } = setup({ display: () => picker })
    runner.handle(command('prepare', { request: REQUEST }, 'p'))
    runner.handle(command('setGain', { source: 'mic', gain: 1 }, 'g'))
    await until(() => replies.length === 1)
    // There is no mixer yet, so it fails: the point is that it was not queued behind the prepare.
    expect(replies[0]).toMatchObject({ type: 'error', id: 'g' })
  })

  it('goes on with the next command after one that failed', async () => {
    const { runner, replies } = setup()
    runner.handle(command('start', {}, 's1'))
    runner.handle(command('prepare', { request: REQUEST }, 'p'))
    await until(() => replies.length === 2)
    expect(replies.map((reply) => reply.type)).toEqual(['error', 'prepare'])
  })
})
