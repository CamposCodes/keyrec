import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createMemoryLogger } from '../../../src/main/log'
import { createFfmpegLocator } from '../../../src/main/ffmpeg/locate'
import { createFfmpegService } from '../../../src/main/ffmpeg/service'
import { openLibrary, type LibraryService } from '../../../src/main/services/library'
import { createWhisperBinaryResolver } from '../../../src/main/transcription/binary'
import { TranscriptionService, type JobOutcome } from '../../../src/main/transcription/service'
import { createInProcessTranscriber } from '../../../src/main/transcription/worker'
import { parseSrt } from '../../../src/shared/transcription/export/srt-parser.testkit'
import { parseVtt } from '../../../src/shared/transcription/export/vtt-parser.testkit'
import { transcriptSchema, type ModelInfo } from '../../../src/shared/transcription/types'
import { MEDIA, stubLaunch } from '../../unit/stubs/helpers'
import { makeTmpDir } from '../helpers/tmpdir'

// The whole transcription with the real whisper-cli and a real ggml model, down to the SRT and VTT
// files that the app exports, read back with the strict parsers of the export tests
// (CHANGE-REQUESTS, "From TEST-03": parseSrt and parseVtt against a real model). The input is
// media/speech-16k-mono.wav, the 11 s of "ask not what your country can do for you" of whisper.cpp.
//
// Tagged real-binary, and it also needs a model: KEYREC_WHISPER_MODEL is the path of a ggml model
// file of resources/models/models.json (the nightly downloads ggml-tiny.bin and checks its SHA-256).
// Without the variable it is skipped. ffmpeg is the stub: the WAV is already there, nothing is extracted.

const MODEL_FILE = process.env.KEYREC_WHISPER_MODEL
const repoRoot = join(__dirname, '..', '..', '..')

const libraries: LibraryService[] = []
afterEach(() => {
  for (const library of libraries.splice(0)) library.close()
})

const words = (text: string): string[] => text.toLowerCase().match(/[a-z]+/g) ?? []

describe.skipIf(MODEL_FILE === undefined)('a real model, end to end', () => {
  it(
    'transcribes the speech sample, and its SRT and VTT parse with the strict parsers',
    { tags: ['real-binary'], timeout: 300_000 },
    async () => {
      const modelPath = MODEL_FILE as string
      const dir = await makeTmpDir('keyrec-real-model-')
      const library = openLibrary({
        path: dir.join('library.db'),
        logger: createMemoryLogger().logger,
      })
      libraries.push(library)
      const model: ModelInfo = {
        name: 'base',
        bytes: 1,
        multilingual: true,
        quant: 'f16',
        status: 'installed',
        downloadedBytes: 1,
        error: null,
      }
      const root = process.env.KEYREC_WHISPER_REAL_ROOT ?? join(repoRoot, 'resources', 'whisper')
      const service = new TranscriptionService({
        worker: createInProcessTranscriber(),
        resolver: createWhisperBinaryResolver({ root }),
        models: {
          get: (name) => Promise.resolve(name === 'base' ? model : undefined),
          pathOf: (name) => Promise.resolve(name === 'base' ? modelPath : undefined),
        },
        library: () => library,
        ffmpeg: createFfmpegService({
          locator: createFfmpegLocator({
            override: {
              ffmpeg: stubLaunch('ffmpeg', { mode: 'ok' }),
              ffprobe: stubLaunch('ffprobe'),
            },
          }),
        }),
        emit: () => undefined,
        threads: 4,
        tempDir: dir.join('tmp'),
      })
      const outcomes: JobOutcome[] = []
      service.onJobEnd((_job, outcome) => outcomes.push(outcome))

      const video = await dir.write('jfk/video.webm', await readFile(join(MEDIA, 'sample.webm')))
      await copyFile(join(MEDIA, 'speech-16k-mono.wav'), dir.join('jfk', 'audio-16k.wav'))
      const id = library.createRecording({ filePath: video, title: 'jfk', durationMs: 11_000 }).id

      await service.start({
        recordingId: id,
        model: 'base',
        language: 'en',
        translate: false,
        vad: false,
        speakers: false,
      })
      const end = Date.now() + 280_000
      while (outcomes.length === 0 && Date.now() < end) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      expect(outcomes[0]).toMatchObject({ type: 'done' })

      const transcript = transcriptSchema.parse(
        JSON.parse(await readFile(dir.join('jfk', 'transcript.json'), 'utf8')),
      )
      const spoken = words(transcript.segments.map((segment) => segment.text).join(' '))
      for (const word of ['ask', 'not', 'what', 'your', 'country', 'can', 'do', 'for', 'you']) {
        expect(spoken).toContain(word)
      }

      const [srtPath, vttPath] = await service.export(id, ['srt', 'vtt'])
      const srt = parseSrt(await readFile(srtPath as string, 'utf8'))
      const vtt = parseVtt(await readFile(vttPath as string, 'utf8'))

      for (const cues of [srt, vtt.cues]) {
        expect(cues.length).toBeGreaterThan(0)
        let previousEnd = 0
        for (const cue of cues) {
          expect(cue.startMs).toBeGreaterThanOrEqual(previousEnd)
          expect(cue.endMs).toBeGreaterThan(cue.startMs)
          previousEnd = cue.endMs
        }
        // The sample is 11 s; whisper may round the last end up a little.
        expect(previousEnd).toBeLessThanOrEqual(12_000)
        expect(words(cues.flatMap((cue) => cue.lines).join(' '))).toEqual(spoken)
      }
    },
  )
})
