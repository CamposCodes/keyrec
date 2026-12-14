import { createReadStream } from 'node:fs'
import { open, rm, stat } from 'node:fs/promises'
import { KeyrecError, isKeyrecError } from '../../shared/errors'
import { partialPathFor } from '../services/paths-names'

// The copy of the original into the folder of an import: 1 MiB at a time into `<name>.partial`, then
// flushed to the disk and given its name in one step (PathsService.finalizePartial). A copy that is
// cancelled or fails leaves nothing behind. The file of the person is only read.

export const COPY_CHUNK_BYTES = 1024 * 1024

export interface CopyOptions {
  readonly signal?: AbortSignal
  /** Called after every chunk with the bytes copied so far and the size of the source. */
  readonly onProgress?: (copiedBytes: number, totalBytes: number) => void
  /** Gives the finished `.partial` its name. Default: `PathsService.finalizePartial`. */
  readonly finalize: (partial: string, target: string) => Promise<string>
}

/**
 * Copies `source` to `target`, which must not exist. Rejects with an AbortError when the signal
 * is aborted (with its reason when that is a KeyrecError), and with IMP_E_COPY when the source cannot
 * be read, the copy cannot be written or the size of the copy is not the size of the source.
 */
export async function copyIntoFolder(
  source: string,
  target: string,
  options: CopyOptions,
): Promise<number> {
  const partial = partialPathFor(target)
  const { signal } = options
  let copied = 0
  try {
    signal?.throwIfAborted()
    const totalBytes = (await stat(source)).size
    const file = await open(partial, 'wx')
    try {
      const stream = createReadStream(source, {
        highWaterMark: COPY_CHUNK_BYTES,
        ...(signal === undefined ? {} : { signal }),
      })
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        await file.write(chunk)
        copied += chunk.length
        options.onProgress?.(copied, totalBytes)
      }
      signal?.throwIfAborted()
      await file.sync()
    } finally {
      await file.close()
    }
    if (copied !== totalBytes || (await stat(partial)).size !== totalBytes) {
      throw new KeyrecError('IMP_E_COPY', 'The copy is not the size of the original', {
        details: { copied, expected: totalBytes },
      })
    }
    await options.finalize(partial, target)
    return copied
  } catch (error) {
    await rm(partial, { force: true }).catch(() => undefined)
    if (signal?.aborted === true) {
      throw isKeyrecError(signal.reason) ? signal.reason : abortError(signal.reason)
    }
    if (isKeyrecError(error)) throw error
    throw new KeyrecError('IMP_E_COPY', undefined, { cause: error })
  }
}

function abortError(reason: unknown): Error {
  return reason instanceof Error && reason.name === 'AbortError'
    ? reason
    : new DOMException('The import was cancelled', 'AbortError')
}
