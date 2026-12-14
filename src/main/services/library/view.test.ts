import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { recordingSchema, searchHitSchema } from '../../../shared/ipc/library'
import type { Recording, SearchHit } from './types'
import { toLibraryRecording, toLibrarySearchHit } from './view'

const dir = join(process.cwd(), 'recordings', 'KEYREC_2026-11-28_14-03-22')

const recording: Recording = {
  id: 'rec-001',
  title: 'Weekly sync',
  createdAt: 1_788_339_600_000,
  updatedAt: 1_788_343_392_000,
  durationMs: 3_792_000,
  filePath: join(dir, 'video.webm'),
  fileSize: 412_345_678,
  container: 'webm',
  videoCodec: 'vp9',
  audioTracks: ['mic', 'system'],
  sourceKind: 'screen',
  sourceLabel: 'Display 1',
  thumbPath: join(dir, 'thumb.jpg'),
  compactPath: null,
  compactSize: null,
  audioPath: null,
  status: 'finalized',
  transcript: {
    recordingId: 'rec-001',
    status: 'done',
    model: 'base',
    language: 'en',
    durationMs: 3_792_000,
    wordCount: 51,
    createdAt: 1_788_343_512_000,
    jsonPath: join(dir, 'transcript.json'),
    error: null,
  },
}

describe('toLibraryRecording', () => {
  it('shows the name of the file and the facts of the recording', () => {
    expect(toLibraryRecording(recording)).toEqual({
      id: 'rec-001',
      title: 'Weekly sync',
      fileName: 'video.webm',
      createdAt: 1_788_339_600_000,
      updatedAt: 1_788_343_392_000,
      durationMs: 3_792_000,
      fileSize: 412_345_678,
      container: 'webm',
      videoCodec: 'vp9',
      audioTracks: ['mic', 'system'],
      sourceKind: 'screen',
      sourceLabel: 'Display 1',
      status: 'finalized',
      transcript: {
        status: 'done',
        model: 'base',
        language: 'en',
        durationMs: 3_792_000,
        wordCount: 51,
        createdAt: 1_788_343_512_000,
        error: null,
      },
    })
  })

  it('sends no path: not of the video, the thumbnail or the transcript', () => {
    const text = JSON.stringify(toLibraryRecording(recording))

    expect(text).not.toContain(dir)
    expect(text).not.toContain('thumb.jpg')
    expect(text).not.toContain('transcript.json')
    expect(text).not.toContain('filePath')
    expect(text).not.toContain('thumbPath')
    expect(text).not.toContain('jsonPath')
  })

  it('sends no path of an imported video either: not of its compact copy or its WAV', () => {
    const imported: Recording = {
      ...recording,
      filePath: join(dir, 'aula 3.mov'),
      container: 'mov',
      sourceKind: 'import',
      sourceLabel: 'aula 3.mov',
      compactPath: join(dir, 'aula 3-compact.webm'),
      compactSize: 1_234_567,
      audioPath: join(dir, 'audio-16k.wav'),
    }
    const view = toLibraryRecording(imported)
    const text = JSON.stringify(view)

    expect(text).not.toContain(dir)
    expect(text).not.toContain('compact')
    expect(text).not.toContain('audio-16k')
    expect(view).toMatchObject({
      fileName: 'aula 3.mov',
      sourceKind: 'import',
      fileSize: 412_345_678,
    })
    expect(recordingSchema.safeParse(view).success).toBe(true)
  })

  it('makes something the strict schema of the contract accepts, with or without a transcript', () => {
    const bare: Recording = {
      ...recording,
      container: null,
      videoCodec: null,
      audioTracks: [],
      sourceKind: null,
      sourceLabel: null,
      thumbPath: null,
      status: 'recording',
      transcript: null,
    }

    expect(recordingSchema.safeParse(toLibraryRecording(recording)).success).toBe(true)
    expect(recordingSchema.safeParse(toLibraryRecording(bare)).success).toBe(true)
    expect(toLibraryRecording(bare).transcript).toBeNull()
  })

  it('keeps the error code of a transcript that failed', () => {
    const failed: Recording = {
      ...recording,
      transcript: {
        ...(recording.transcript as NonNullable<Recording['transcript']>),
        status: 'error',
        error: 'TRX_E_WHISPER_FAILED',
        language: null,
      },
    }

    expect(toLibraryRecording(failed).transcript).toMatchObject({
      status: 'error',
      error: 'TRX_E_WHISPER_FAILED',
      language: null,
    })
  })

  it('does not send a deleted recording: a tombstone stays in main', () => {
    expect(() => toLibraryRecording({ ...recording, status: 'deleted' })).toThrow(
      /deleted recording/,
    )
  })

  it('copies the tracks, so that the answer shares nothing with the service', () => {
    const view = toLibraryRecording(recording)

    expect(view.audioTracks).not.toBe(recording.audioTracks)
    expect(view.audioTracks).toEqual(recording.audioTracks)
  })

  it('cuts a file name that is longer than the contract allows', () => {
    const long: Recording = { ...recording, filePath: join(dir, `${'n'.repeat(400)}.webm`) }

    const { fileName } = toLibraryRecording(long)

    expect(fileName).toHaveLength(300)
    expect(recordingSchema.safeParse(toLibraryRecording(long)).success).toBe(true)
  })
})

describe('toLibrarySearchHit', () => {
  const hit: SearchHit = {
    recording,
    snippet: [
      { text: '…the ', match: false },
      { text: 'budget', match: true },
      { text: ' was approved', match: false },
    ],
  }

  it('is the recording as the renderer sees it, and the pieces of the quotation', () => {
    expect(toLibrarySearchHit(hit)).toEqual({
      recording: toLibraryRecording(recording),
      snippet: [
        { text: '…the ', match: false },
        { text: 'budget', match: true },
        { text: ' was approved', match: false },
      ],
    })
    expect(searchHitSchema.safeParse(toLibrarySearchHit(hit)).success).toBe(true)
  })

  it('sends no path either', () => {
    expect(JSON.stringify(toLibrarySearchHit(hit))).not.toContain(dir)
  })
})
