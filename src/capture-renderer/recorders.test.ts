import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChunkPipeline } from './chunks'
import { TrackRecorder } from './recorders'
import { FakeRecorder, FakeStream } from './session.testkit'

// One recorder and its pipeline: how it starts, pauses and stops, and how a stop that goes wrong ends.

interface Rig {
  readonly fake: FakeRecorder
  readonly recorder: TrackRecorder
  readonly sent: number[][]
  readonly errors: unknown[]
  readonly pipeline: ChunkPipeline
}

function rig(options: { sendFails?: boolean } = {}): Rig {
  const fake = new FakeRecorder(new FakeStream(), { mimeType: 'video/webm;codecs=vp9,opus' })
  const sent: number[][] = []
  const errors: unknown[] = []
  const pipeline = new ChunkPipeline({
    track: 'video',
    send: (_track, bytes) => {
      if (options.sendFails === true) return Promise.reject(new Error('IPC_E_HANDLER'))
      sent.push([...bytes])
      return Promise.resolve()
    },
    onFailure: () => undefined,
  })
  const recorder = new TrackRecorder({
    track: 'video',
    recorder: fake as unknown as MediaRecorder,
    mimeType: 'video/webm;codecs=vp9,opus',
    pipeline,
    onError: (error) => errors.push(error),
  })
  return { fake, recorder, sent, errors, pipeline }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('recording', () => {
  it('starts with a slice of the length it is given, pauses and resumes', () => {
    const { fake, recorder } = rig()
    recorder.start(1000)
    expect(fake.timeslice).toBe(1000)
    expect(recorder.state).toBe('recording')
    recorder.pause()
    expect(recorder.state).toBe('paused')
    recorder.resume()
    expect(recorder.state).toBe('recording')
    expect(fake.calls).toEqual(['start', 'pause', 'resume'])
  })

  it('names its track and the mime type that the manifest will carry', () => {
    const { recorder } = rig()
    expect(recorder.track).toBe('video')
    expect(recorder.mimeType).toBe('video/webm;codecs=vp9,opus')
  })

  it('sends every chunk that the recorder makes, in order', async () => {
    const { fake, recorder, sent, pipeline } = rig()
    recorder.start(1000)
    fake.emit(Uint8Array.of(1, 2))
    fake.emit(Uint8Array.of(3))
    await pipeline.idle()
    expect(sent).toEqual([[1, 2], [3]])
  })

  it('reports an encoder error with the error that the browser gave, and with the event when it gave none', () => {
    const { fake, recorder, errors } = rig()
    recorder.start(1000)
    const failure = new DOMException('encoder failed', 'EncodingError')
    fake.fail(failure)
    expect(errors).toEqual([failure])
    // An event without an `error` is reported as it is.
    const event = new Event('error')
    fake.onerror?.(event as unknown as { error: unknown })
    expect(errors[1]).toBe(event)
  })
})

describe('stopping', () => {
  it('flushes, stops, waits for the recorder to say so, and has sent every chunk when it returns', async () => {
    const { fake, recorder, sent } = rig()
    recorder.start(1000)
    fake.emit(Uint8Array.of(1))
    fake.finalChunk = Uint8Array.of(2, 3)

    const done = await recorder.stopAndDrain(5000)

    expect(done).toBe(true)
    // `requestData` first, and `stop` second, as docs/plan/02 section 4 says.
    expect(fake.calls).toEqual(['start', 'requestData', 'stop'])
    expect(sent).toEqual([[1], [2, 3]])
    expect(recorder.state).toBe('inactive')
  })

  it('stops a paused recorder as well', async () => {
    const { fake, recorder, sent } = rig()
    recorder.start(1000)
    recorder.pause()
    fake.finalChunk = Uint8Array.of(9)
    expect(await recorder.stopAndDrain(5000)).toBe(true)
    expect(fake.calls).toEqual(['start', 'pause', 'requestData', 'stop'])
    expect(sent).toEqual([[9]])
  })

  it('gives up on a recorder that never says it stopped, after the time it is given', async () => {
    const { fake, recorder } = rig()
    recorder.start(1000)
    fake.stopMode = 'silent'
    const pending = recorder.stopAndDrain(5000)
    await vi.advanceTimersByTimeAsync(4999)
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await pending).toBe(false)
    // No timer is left behind.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not wait out the time when the recorder answers at once', async () => {
    const { recorder } = rig()
    recorder.start(1000)
    expect(await recorder.stopAndDrain(60_000)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('says false, and does not throw, when the recorder cannot be stopped', async () => {
    const { fake, recorder } = rig()
    recorder.start(1000)
    fake.stopMode = 'throws'
    expect(await recorder.stopAndDrain(5000)).toBe(false)
  })

  it('says false when a chunk could not be sent, though the recorder stopped', async () => {
    const { fake, recorder } = rig({ sendFails: true })
    recorder.start(1000)
    fake.emit(Uint8Array.of(1))
    expect(await recorder.stopAndDrain(5000)).toBe(false)
  })

  it('has nothing to flush for a recorder that has already stopped by itself, and still drains', async () => {
    const { fake, recorder, sent, pipeline } = rig()
    recorder.start(1000)
    fake.emit(Uint8Array.of(5))
    // The encoder failed: the browser stopped the recorder.
    fake.fail(new Error('encoder'))
    expect(await recorder.stopAndDrain(5000)).toBe(true)
    expect(fake.calls).toEqual(['start'])
    await pipeline.idle()
    expect(sent).toEqual([[5]])
  })

  it('still stops when `requestData` throws', async () => {
    const { fake, recorder } = rig()
    recorder.start(1000)
    fake.requestData = () => {
      throw new DOMException('no', 'InvalidStateError')
    }
    expect(await recorder.stopAndDrain(5000)).toBe(true)
    expect(fake.state).toBe('inactive')
  })
})

describe('abort', () => {
  it('takes the listeners off first, so that a late chunk goes nowhere, and stops the recorder', async () => {
    const { fake, recorder, sent, pipeline, errors } = rig()
    recorder.start(1000)
    recorder.abort()
    expect(fake.state).toBe('inactive')
    expect(fake.ondataavailable).toBeNull()
    expect(fake.onstop).toBeNull()
    expect(fake.onerror).toBeNull()
    fake.emit(Uint8Array.of(1))
    await pipeline.idle()
    expect(sent).toEqual([])
    expect(errors).toEqual([])
  })

  it('may be called twice, and for a recorder that never started', () => {
    const { fake, recorder } = rig()
    recorder.abort()
    recorder.abort()
    expect(fake.calls).toEqual([])
  })

  it('does not throw when the recorder refuses to stop', () => {
    const { fake, recorder } = rig()
    recorder.start(1000)
    fake.stopMode = 'throws'
    expect(() => {
      recorder.abort()
    }).not.toThrow()
  })
})
