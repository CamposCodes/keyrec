import type { RecorderTrack } from '../shared/capture/vocabulary'

// The road of the chunks from a MediaRecorder to main, one pipeline for each recorder.
//
// A chunk is a Blob, which does not cross the context bridge: `new Uint8Array(await blob.arrayBuffer())`
// does (docs/plan/CHANGE-REQUESTS.md, "From ARCH-12"). Reading a Blob takes a different time for each
// one, so two `dataavailable` events could finish their reads in the other order, and a chunk that
// overtakes another corrupts the file: the muxer's output is one growing stream that only works in
// order. So the read of a chunk starts at once (it does not wait for the one before), but the send is
// queued behind the previous send, and the next call is made only after the one before has returned.
// Main hands each chunk to the writer inside its handler (src/main/ipc/handlers/recorder.ts), so the
// order that the calls arrive in is the order that the bytes reach the file.
//
// What is left out. Only a slice of no bytes. A slice of one byte is real: at a timer tick Chromium
// cuts the stream wherever the muxer was, and the bytes that follow continue it (seen on Electron
// 45.5.0: the first slice of a recorder that was still waiting for its first video frame was one byte
// long). Every slice is part of the one file, so none may be skipped.
//
// A failed send is final. The bytes that follow it would leave a hole in the file, so nothing more
// is sent, the pipeline says so once (`onFailure`), and what is still queued is dropped. The
// recording machine is told, and it stops the recording and keeps what reached the disk.

export interface ChunkPipelineOptions {
  readonly track: RecorderTrack
  /** Sends one chunk. Its promise settles when main has the bytes. */
  readonly send: (track: RecorderTrack, bytes: Uint8Array<ArrayBuffer>) => Promise<void>
  /** Called once, with the first failure. */
  readonly onFailure: (error: unknown) => void
}

function ignore(): void {
  // Deliberately empty: the failure is handled where the read is awaited.
}

export class ChunkPipeline {
  private readonly track: RecorderTrack
  private readonly send: ChunkPipelineOptions['send']
  private readonly onFailure: ChunkPipelineOptions['onFailure']
  private tail: Promise<void> = Promise.resolve()
  private failure: unknown
  private failed = false
  private sentChunks = 0
  private sentBytes = 0

  constructor(options: ChunkPipelineOptions) {
    this.track = options.track
    this.send = options.send
    this.onFailure = options.onFailure
  }

  /** Queues a slice. It never throws. */
  push(blob: Blob): void {
    if (this.failed || blob.size === 0) return
    // The read starts now. It is awaited later, in its turn, so a failure of it is handled there.
    const read = blob.arrayBuffer()
    read.catch(ignore)
    this.tail = this.tail.then(async () => {
      if (this.failed) return
      try {
        const bytes = new Uint8Array(await read)
        await this.send(this.track, bytes)
        this.sentChunks += 1
        this.sentBytes += bytes.byteLength
      } catch (error) {
        this.failed = true
        this.failure = error
        this.onFailure(error)
      }
    })
  }

  /** Resolves when every slice pushed so far has been sent, or dropped after a failure. Never rejects. */
  idle(): Promise<void> {
    return this.tail
  }

  /** The first failure, if there was one. */
  get error(): unknown {
    return this.failure
  }

  get hasFailed(): boolean {
    return this.failed
  }

  get chunks(): number {
    return this.sentChunks
  }

  get bytes(): number {
    return this.sentBytes
  }
}
