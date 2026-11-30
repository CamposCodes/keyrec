import { describe, expect, it, vi } from 'vitest'
import type { RecorderTrack } from '../shared/capture/vocabulary'
import { ChunkPipeline } from './chunks'
import { blobOf } from './session.testkit'

// The road of the chunks from a recorder to main: in order, whole, and stopped by a failure.

function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values)
}

interface Sent {
  readonly track: RecorderTrack
  readonly bytes: number[]
}

function pipelineOf(options: { send?: (sent: Sent) => Promise<void> } = {}): {
  pipeline: ChunkPipeline
  sent: Sent[]
  failures: unknown[]
} {
  const sent: Sent[] = []
  const failures: unknown[] = []
  const pipeline = new ChunkPipeline({
    track: 'video',
    send: async (track, data) => {
      const entry = { track, bytes: [...data] }
      await options.send?.(entry)
      sent.push(entry)
    },
    onFailure: (error) => failures.push(error),
  })
  return { pipeline, sent, failures }
}

/** Lets every promise that is ready run, whatever the number of steps it takes. */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

/** A promise that a test settles by hand. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('order', () => {
  it('sends chunks in the order they were made, though the reads finish the other way round', async () => {
    const { pipeline, sent } = pipelineOf()
    const first = deferred()
    const second = deferred()
    // The first chunk takes longest to read.
    pipeline.push(blobOf(bytes(1), first.promise))
    pipeline.push(blobOf(bytes(2), second.promise))
    pipeline.push(blobOf(bytes(3)))
    second.resolve()
    await settle()
    // The later chunks are ready, and the first is not: nothing may overtake it.
    expect(sent).toEqual([])
    first.resolve()
    await pipeline.idle()
    expect(sent.map((entry) => entry.bytes)).toEqual([[1], [2], [3]])
  })

  it('starts the read of a chunk at once, without waiting for the one before it', async () => {
    const { pipeline } = pipelineOf()
    const slow = deferred()
    const reads: number[] = []
    const watched = (value: number, wait?: Promise<void>): Blob => {
      const blob = blobOf(bytes(value), wait) as unknown as {
        arrayBuffer: () => Promise<ArrayBuffer>
      }
      const read = blob.arrayBuffer.bind(blob)
      blob.arrayBuffer = () => {
        reads.push(value)
        return read()
      }
      return blob as unknown as Blob
    }
    pipeline.push(watched(1, slow.promise))
    pipeline.push(watched(2))
    expect(reads).toEqual([1, 2])
    slow.resolve()
    await pipeline.idle()
  })

  it('makes the next call only after the one before has returned', async () => {
    const gates = [deferred(), deferred()]
    let calls = 0
    const { pipeline, sent } = pipelineOf({
      send: async () => {
        const gate = gates[calls]
        calls += 1
        await gate?.promise
      },
    })
    pipeline.push(blobOf(bytes(1)))
    pipeline.push(blobOf(bytes(2)))
    await settle()
    expect(calls).toBe(1)
    gates[0]?.resolve()
    await settle()
    expect(calls).toBe(2)
    gates[1]?.resolve()
    await pipeline.idle()
    expect(sent).toHaveLength(2)
  })
})

describe('what is sent', () => {
  it('sends the bytes of the chunk, tagged with the track of the pipeline', async () => {
    const { pipeline, sent } = pipelineOf()
    pipeline.push(blobOf(bytes(0x1a, 0x45, 0xdf, 0xa3)))
    await pipeline.idle()
    expect(sent).toEqual([{ track: 'video', bytes: [0x1a, 0x45, 0xdf, 0xa3] }])
  })

  it('hands over a Uint8Array, not the Blob, which does not cross the bridge', async () => {
    const received: unknown[] = []
    const pipeline = new ChunkPipeline({
      track: 'audio',
      send: (_track, data) => {
        received.push(data)
        return Promise.resolve()
      },
      onFailure: () => undefined,
    })
    pipeline.push(blobOf(bytes(1, 2, 3)))
    await pipeline.idle()
    expect(received[0]).toBeInstanceOf(Uint8Array)
  })

  it('sends a chunk of one byte: the first slice of a recorder can be that short, and the file needs it', async () => {
    const { pipeline, sent } = pipelineOf()
    pipeline.push(blobOf(bytes(0x1a)))
    pipeline.push(blobOf(bytes(0x45, 0xdf, 0xa3)))
    await pipeline.idle()
    expect(sent.map((entry) => entry.bytes)).toEqual([[0x1a], [0x45, 0xdf, 0xa3]])
  })

  it('leaves out a slice of no bytes, and only that', async () => {
    const { pipeline, sent } = pipelineOf()
    pipeline.push(blobOf(bytes()))
    pipeline.push(blobOf(bytes(7)))
    await pipeline.idle()
    expect(sent.map((entry) => entry.bytes)).toEqual([[7]])
  })

  it('counts what it sent', async () => {
    const { pipeline } = pipelineOf()
    pipeline.push(blobOf(bytes(1, 2, 3)))
    pipeline.push(blobOf(bytes(4, 5)))
    await pipeline.idle()
    expect(pipeline.chunks).toBe(2)
    expect(pipeline.bytes).toBe(5)
    expect(pipeline.hasFailed).toBe(false)
    expect(pipeline.error).toBeUndefined()
  })
})

describe('a failure', () => {
  it('is final: the chunk that failed is not skipped, and nothing after it is sent', async () => {
    const boom = new Error('IPC_E_HANDLER: the handler failed')
    const { pipeline, sent, failures } = pipelineOf({
      send: (entry) => {
        if (entry.bytes[0] === 2) return Promise.reject(boom)
        return Promise.resolve()
      },
    })
    pipeline.push(blobOf(bytes(1)))
    pipeline.push(blobOf(bytes(2)))
    pipeline.push(blobOf(bytes(3)))
    await pipeline.idle()
    expect(sent.map((entry) => entry.bytes)).toEqual([[1]])
    expect(pipeline.hasFailed).toBe(true)
    expect(pipeline.error).toBe(boom)
    // Said once, with the first failure.
    expect(failures).toEqual([boom])
  })

  it('drops what is pushed afterwards, without reading it', async () => {
    const { pipeline, sent, failures } = pipelineOf({ send: () => Promise.reject(new Error('x')) })
    pipeline.push(blobOf(bytes(1)))
    await pipeline.idle()
    const read = vi.fn(() => Promise.resolve(new ArrayBuffer(1)))
    pipeline.push({ size: 1, arrayBuffer: read } as unknown as Blob)
    await pipeline.idle()
    expect(read).not.toHaveBeenCalled()
    expect(sent).toEqual([])
    expect(failures).toHaveLength(1)
  })

  it('counts a blob that cannot be read as a failure', async () => {
    const { pipeline, failures } = pipelineOf()
    const unreadable = {
      size: 3,
      arrayBuffer: () => Promise.reject(new Error('the blob is gone')),
    } as unknown as Blob
    pipeline.push(unreadable)
    await pipeline.idle()
    expect(pipeline.hasFailed).toBe(true)
    expect(failures).toHaveLength(1)
  })

  it('lets idle() resolve, and never rejects', async () => {
    const { pipeline } = pipelineOf({ send: () => Promise.reject(new Error('x')) })
    pipeline.push(blobOf(bytes(1)))
    await expect(pipeline.idle()).resolves.toBeUndefined()
  })
})
