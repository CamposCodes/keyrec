import { basename } from 'node:path'
import {
  LIBRARY_LIMITS,
  type LibraryRecording,
  type LibrarySearchHit,
} from '../../../shared/ipc/library'
import { truncate } from './text'
import type { Recording, SearchHit } from './types'

// What the renderer is allowed to see of the library (STO-02): the shapes of the `library` IPC domain
// (src/shared/ipc/library.ts), made from the service's. The one rule is in the contract: no file
// path leaves main. The service's `Recording` has `filePath`, `thumbPath` and the path of the
// transcript.json; these functions turn the first into the `fileName` that is shown and drop the
// others. The response schemas are strict, so a field added to one side and forgotten here is an
// `IPC_E_RESPONSE`, not a leak.

export function toLibraryRecording(recording: Recording): LibraryRecording {
  const { transcript, status } = recording
  // A tombstone never reaches a renderer: the handlers do not ask for one, and this is the last stop.
  if (status === 'deleted') throw new Error('a deleted recording is not sent to a renderer')
  return {
    id: recording.id,
    title: recording.title,
    fileName: truncate(basename(recording.filePath), LIBRARY_LIMITS.fileNameLength),
    createdAt: recording.createdAt,
    updatedAt: recording.updatedAt,
    durationMs: recording.durationMs,
    fileSize: recording.fileSize,
    container: recording.container,
    videoCodec: recording.videoCodec,
    audioTracks: [...recording.audioTracks],
    sourceKind: recording.sourceKind,
    sourceLabel: recording.sourceLabel,
    status,
    transcript:
      transcript === null
        ? null
        : {
            status: transcript.status,
            model: transcript.model,
            language: transcript.language,
            durationMs: transcript.durationMs,
            wordCount: transcript.wordCount,
            createdAt: transcript.createdAt,
            error: transcript.error,
          },
  }
}

export function toLibrarySearchHit(hit: SearchHit): LibrarySearchHit {
  return {
    recording: toLibraryRecording(hit.recording),
    snippet: hit.snippet.map((part) => ({ text: part.text, match: part.match })),
  }
}
