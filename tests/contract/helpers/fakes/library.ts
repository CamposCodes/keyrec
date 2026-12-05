import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clearRecovered, noteRecovered } from '../../../../src/main/capture/recovery-notice'
import { createMemoryLogger } from '../../../../src/main/log'
import {
  closeLibrary,
  MEMORY,
  openLibrary,
  setActiveLibrary,
  type LibraryService,
} from '../../../../src/main/services/library'
import { createPathsService, setPathsService } from '../../../../src/main/services/paths'
import { createFakeShell, MemoryFiles } from '../../../../src/main/services/paths.testkit'
import { defineDomainFake, type Scenario } from '../domain-fake'

// The `library` domain (STO-02, and STO-03 for the actions on files). The handlers ask
// `requireLibrary()`, which is whatever `setActiveLibrary` was given: here the real service over a
// real SQLite database in memory (the migrations run, FTS5 is on), so the answers are built by the same
// code and the same SQL as in the app. `library.open`, `library.reveal` and `library.trash` also go
// through PathsService, which gets a file system in memory (the files of the recordings are in it, in the
// output folder) and a `shell` whose calls succeed, so nothing on the machine is opened or moved.
//
// Two scenarios. A library with recordings has rows, transcripts and files, so the response schemas are
// checked against real data and every action succeeds. An empty library is what a first run has: the
// reads answer with nothing, and the actions answer `STO_E_FILE_MISSING`, which the contract lists for
// "no such recording" and which is declared for that scenario only.
//
// `library.discardRecovered` acts only on a recording that this run recovered: the library with
// recordings says that its sample recordings were (src/main/capture/recovery-notice.ts), the empty one
// has none, and answers `STO_E_FILE_MISSING` as for the other actions.
//
// The ids are the ones that the samples of src/shared/ipc/library.ts use.

const BASE = join(tmpdir(), 'keyrec-contract-suite')
const OUTPUT = join(BASE, 'Videos', 'KEYREC')
const MONTH = join(OUTPUT, '2026-11')

const REPORT_ID = '6f1b2c8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f'
const SESSION_ID = 'session_2026-11-28'
const STANDUP_ID = 'rec-001'

function open(): LibraryService {
  let tick = 1_764_331_200_000
  return openLibrary({
    path: MEMORY,
    logger: createMemoryLogger('library').logger,
    // A clock that moves, so that every row has a time of its own.
    now: () => (tick += 1_000),
  })
}

/** The files of the recordings, in a file system that exists only in memory. */
function filesOf(...paths: string[]): MemoryFiles {
  const files = new MemoryFiles(process.platform)
  files.addFolder(OUTPUT)
  for (const path of paths) files.addFile(path, 'not really a recording')
  return files
}

function seeded(): { library: LibraryService; files: MemoryFiles } {
  const library = open()
  const report = join(MONTH, 'KEYREC_2026-11-28_10-00-00', 'video.webm')
  const note = join(MONTH, 'KEYREC_2026-11-28_11-00-00', 'audio.webm')
  const standup = join(MONTH, 'KEYREC_2026-11-28_12-00-00', 'video.webm')

  library.createRecording({
    id: REPORT_ID,
    title: 'Q4 planning',
    filePath: report,
    createdAt: 1_764_000_000_000,
    durationMs: 61_000,
    fileSize: 1_048_576,
    container: 'webm',
    videoCodec: 'vp9',
    audioTracks: ['mic', 'system'],
    sourceKind: 'screen',
    sourceLabel: 'Screen 1',
  })
  library.saveTranscript(REPORT_ID, {
    model: 'base',
    language: 'pt',
    segments: [
      { startMs: 0, endMs: 4_000, text: 'Vamos falar do lançamento do produto', speaker: 'me' },
      {
        startMs: 4_000,
        endMs: 9_000,
        text: 'The budget for Q4 AND the hiring plan',
        speaker: 'others',
      },
    ],
  })

  library.createRecording({
    id: SESSION_ID,
    title: 'Voice note',
    filePath: note,
    createdAt: 1_764_100_000_000,
    durationMs: 12_000,
    fileSize: 90_112,
    container: 'webm',
    audioTracks: ['mic'],
    sourceKind: 'audio',
  })

  library.createRecording({
    id: STANDUP_ID,
    title: 'Standup',
    filePath: standup,
    createdAt: 1_764_150_000_000,
    durationMs: 900_000,
    container: 'webm',
    videoCodec: 'vp9',
    audioTracks: ['mic'],
    sourceKind: 'window',
    sourceLabel: 'Meet',
  })

  // A recording whose file is gone, with a transcript run that failed.
  library.createRecording({
    id: 'lost-recording',
    title: 'Lost window',
    filePath: join(MONTH, 'KEYREC_2026-11-28_13-00-00', 'video.webm'),
    createdAt: 1_764_200_000_000,
    status: 'missing',
    sourceKind: 'window',
    sourceLabel: 'Notes',
  })
  library.saveTranscript('lost-recording', {
    model: 'base',
    status: 'error',
    error: 'TRX_E_WHISPER_FAILED',
    segments: [],
  })
  return { library, files: filesOf(report, note, standup) }
}

function scenario(
  name: string,
  make: () => { library: LibraryService; files: MemoryFiles; recovered?: readonly string[] },
  extra: Pick<Scenario, 'expectedErrors'> = {},
): Scenario {
  return {
    name,
    ...extra,
    setup() {
      const { library, files, recovered = [] } = make()
      setActiveLibrary(library)
      noteRecovered(
        recovered.map((id) => ({
          dir: '',
          recovered: true,
          videoPath: null,
          wavPath: null,
          durationMs: 1_000,
          truncated: false,
          recordingId: id,
        })),
      )
      setPathsService(
        createPathsService({
          platform: process.platform,
          files,
          shell: createFakeShell(),
          outputDirSetting: () => OUTPUT,
          videosDir: () => join(BASE, 'Videos'),
          homeDir: () => join(BASE, 'home'),
          userDataDir: () => join(BASE, 'userData'),
          logger: createMemoryLogger('paths').logger,
        }),
      )
      return () => {
        closeLibrary()
        setPathsService(undefined)
        clearRecovered()
      }
    },
  }
}

const NO_SUCH_RECORDING = ['STO_E_FILE_MISSING'] as const

export default defineDomainFake({
  scenarios: [
    scenario('a library with recordings', () => ({
      ...seeded(),
      recovered: [REPORT_ID, STANDUP_ID],
    })),
    scenario('an empty library', () => ({ library: open(), files: filesOf() }), {
      expectedErrors: {
        'library.open': NO_SUCH_RECORDING,
        'library.reveal': NO_SUCH_RECORDING,
        'library.trash': NO_SUCH_RECORDING,
        'library.discardRecovered': NO_SUCH_RECORDING,
      },
    }),
  ],
})
