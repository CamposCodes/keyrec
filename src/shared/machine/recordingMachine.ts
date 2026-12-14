import { assign, setup } from 'xstate'
import type { CaptureRegion } from '../capture/region'
import type { ErrorCode } from '../errors'

type NavigationState = 'idle' | 'sourceSelect' | 'done'
type RecordingEvent =
  | { type: 'permissionsRequired' | 'ready' | 'selectSource' | 'selectRegion' | 'back' }
  /** Windows and Linux, no model installed: the first-run model screen (DESIGN_SPEC 4.9). */
  | { type: 'modelRequired' }
  | { type: 'openSettings' | 'prepared' | 'cancelled' | 'newRecording' }
  | { type: 'started' | 'paused' | 'resumed' | 'stop' | 'trackEnded'; at: number }
  | { type: 'flushed'; complete: boolean }
  | {
      type: 'finalized'
      recordingId: string | null
      videoPath: string | null
      wavPath: string | null
      transcribe: boolean
    }
  | { type: 'transcribed' }
  | { type: 'notTranscribed'; code: ErrorCode }
  | { type: 'openRecording'; recordingId: string }
  | { type: 'failed'; code: ErrorCode }
  | { type: 'regionConfirmed'; region: CaptureRegion }
  | { type: 'forgetRegion' }
  | { type: 'micMuted'; muted: boolean }
  | { type: 'systemMuted'; muted: boolean }
  | { type: 'discarded' }
  /** The disk that blocked a start (`CAP_E_DISK_LOW`) has room again: Idle unlocks (3.7). */
  | { type: 'diskFreed' }
  /** An outside video was accepted and its import starts (the "Import video" feature). */
  | { type: 'importStarted'; importId: string }
  /** The video is copied, its audio extracted and it is in the library. */
  | { type: 'imported'; recordingId: string; wavPath: string | null; compress: boolean }
  /** The import failed or was cancelled before the video was in the library: nothing was added. */
  | { type: 'importFailed'; code: ErrorCode }
  | { type: 'importCancelled' }
  /** The compact copy of an imported video ended: saved, not made, failed or cancelled. */
  | { type: 'compressionEnded' }

interface RecordingContext {
  returnTo: NavigationState
  startedAt: number
  pauses: { wallStart: number; wallEnd: number | null; mediaOffset: number }[]
  partial: boolean
  videoPath: string | null
  wavPath: string | null
  recordingId: string | null
  /** Why the recording of `done` has no transcript (Done "not transcribed", Jornada 16), or null. */
  transcriptError: ErrorCode | null
  error: ErrorCode | null
  /**
   * The area confirmed in the region overlay (Enter). It is kept through Idle and Sources (Back, DONE,
   * a recording that ends) until another source is chosen (`forgetRegion`): the next start, from
   * Idle or from Sources, records it.
   */
  region: CaptureRegion | null
  /** Whether the microphone of the recording that runs is muted (the ⋯ menu of the pill). */
  micMuted: boolean
  /** Whether the system audio of the recording that runs is muted (Mute system, DESIGN_SPEC 4.4). */
  systemMuted: boolean
  /**
   * A start was refused for want of disk (`CAP_E_DISK_LOW`) and the disk has not had room since. It
   * outlives the session: leaving Idle (Sources, Settings, a recording of the library) and coming back
   * finds Idle blocked again, until `diskFreed` (DESIGN_SPEC 3.7, Jornada 06).
   */
  diskBlocked: boolean
  /** The import that runs (`importing`, then `transcribing` and `compressing` of it), or null. */
  importId: string | null
  /** The imported video gets a compact copy after its transcription. */
  compressPending: boolean
}

const initialContext = (): RecordingContext => ({
  returnTo: 'idle',
  startedAt: 0,
  pauses: [],
  partial: false,
  videoPath: null,
  wavPath: null,
  recordingId: null,
  transcriptError: null,
  error: null,
  region: null,
  micMuted: false,
  systemMuted: false,
  diskBlocked: false,
  importId: null,
  compressPending: false,
})

/** An import starts: a session of its own, with nothing of the one before but the region and the disk. */
const importStarted = assign<RecordingContext, RecordingEvent, undefined, RecordingEvent, never>(
  ({ context, event }) => ({
    ...initialContext(),
    region: context.region,
    diskBlocked: context.diskBlocked,
    importId: (event as Extract<RecordingEvent, { type: 'importStarted' }>).importId,
  }),
)

/**
 * Done for a recording of the library: its id, and nothing of the session that ended before. Only the
 * `openRecording` transitions run it, so the event is always that one.
 */
/** The disk has room again: Idle unlocks, and no other error is touched. */
const diskFreed = assign<RecordingContext, RecordingEvent, undefined, RecordingEvent, never>(
  ({ context }) => ({
    diskBlocked: false,
    error: context.error === 'CAP_E_DISK_LOW' ? null : context.error,
  }),
)

const openRecording = assign<RecordingContext, RecordingEvent, undefined, RecordingEvent, never>(
  ({ event }) => ({
    recordingId: (event as Extract<RecordingEvent, { type: 'openRecording' }>).recordingId,
    transcriptError: null,
    partial: false,
    videoPath: null,
    wavPath: null,
  }),
)

// The main process sends confirmations from the recorder. In particular, "prepared" means
// that the streams are open and "cancelled" means that their owner has released them.
// A transcription that fails or cannot start (no model, no whisper-cli) ends the session at `done`
// all the same, through "notTranscribed" with its code: the video is saved, and Done says why it has
// no transcript (Jornada 16). "openRecording" shows Done for a recording of the library (the tray,
// a row of the library), from the states where nothing records.
// Enter in the region overlay ("regionConfirmed") goes back to Sources with the area kept, and does not
// start: the next start records that area. Idle keeps it too; "forgetRegion" (another source was
// chosen) drops it. An import of an outside video ("importStarted", from the states where nothing
// records) copies it and extracts its audio (`importing`), is transcribed like a recording, and a long
// one is compacted after that (`compressing`); a CANCEL while it is transcribed ends the import there,
// without the compact copy. While a recording runs, "micMuted" and "systemMuted"
// follow the mutes of the pill (its mic button, the ⋯ menu, the controls kept open, the hotkey), and "discarded" (the recording was stopped and moved to the trash) returns to Idle.
export const recordingMachine = setup({
  // XState infers action context and event payloads from this compile-time declaration.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  types: {} as { context: RecordingContext; events: RecordingEvent },
  actions: {
    rememberView: assign({ returnTo: (_, params: { view: NavigationState }) => params.view }),
    forgetRegion: assign({ region: null }),
    closePause: assign(({ context, event }) => {
      const pause = context.pauses.at(-1)
      if (!pause || pause.wallEnd !== null || !('at' in event)) return {}
      return {
        pauses: [
          ...context.pauses.slice(0, -1),
          { ...pause, wallEnd: Math.max(pause.wallStart, event.at) },
        ],
      }
    }),
  },
}).createMachine({
  id: 'recordingSession',
  initial: 'boot',
  context: initialContext,
  on: {
    // The watch of main may see the room come back while the person is away from Idle.
    diskFreed: { actions: diskFreed },
    failed: [
      // Too little disk to start (DESIGN_SPEC 3.7, 4.1, Jornada 06 "Sem espaço para gravar"): back to
      // Idle, veiled, with the "Can't start recording" alert until the disk has room (`diskFreed`).
      {
        guard: ({ event }) => event.code === 'CAP_E_DISK_LOW',
        target: '.idle',
        reenter: true,
      },
      { target: '.error', actions: assign({ error: ({ event }) => event.code }) },
    ],
  },
  states: {
    boot: {
      on: { permissionsRequired: 'permissions', modelRequired: 'firstModel', ready: 'idle' },
    },
    permissions: { on: { ready: 'idle' } },
    firstModel: { on: { ready: 'idle' } },
    idle: {
      // A new session, with the region the person chose kept for it.
      // A start refused for want of disk blocks Idle until `diskFreed`, also after leaving and coming back.
      entry: assign(({ context, event }) => {
        const diskBlocked =
          context.diskBlocked || (event.type === 'failed' && event.code === 'CAP_E_DISK_LOW')
        return {
          ...initialContext(),
          region: context.region,
          diskBlocked,
          error: diskBlocked ? ('CAP_E_DISK_LOW' as const) : null,
        }
      }),
      on: {
        diskFreed: { actions: diskFreed },
        forgetRegion: { actions: 'forgetRegion' },
        selectSource: 'sourceSelect',
        prepared: 'countdown',
        openSettings: {
          target: 'settings',
          actions: { type: 'rememberView', params: { view: 'idle' } },
        },
        openRecording: { target: 'done', actions: openRecording },
        importStarted: { target: 'importing', actions: importStarted },
      },
    },
    sourceSelect: {
      on: {
        forgetRegion: { actions: 'forgetRegion' },
        back: 'idle',
        selectRegion: 'regionSelect',
        prepared: 'countdown',
        openSettings: {
          target: 'settings',
          actions: { type: 'rememberView', params: { view: 'sourceSelect' } },
        },
      },
    },
    regionSelect: {
      on: {
        cancelled: 'idle',
        back: 'sourceSelect',
        prepared: 'countdown',
        regionConfirmed: {
          target: 'sourceSelect',
          actions: assign({ region: ({ event }) => event.region }),
        },
      },
    },
    countdown: {
      on: {
        cancelled: 'idle',
        started: { target: 'recording', actions: assign({ startedAt: ({ event }) => event.at }) },
      },
    },
    recording: {
      on: {
        paused: {
          target: 'paused',
          actions: assign(({ context, event }) => {
            const previous = context.pauses.at(-1)
            const resumedAt = previous?.wallEnd ?? context.startedAt
            const wallStart = Math.max(event.at, resumedAt)
            const mediaOffset = (previous?.mediaOffset ?? 0) + wallStart - resumedAt
            return { pauses: [...context.pauses, { wallStart, wallEnd: null, mediaOffset }] }
          }),
        },
        stop: 'stopping',
        trackEnded: 'stopping',
        micMuted: { actions: assign({ micMuted: ({ event }) => event.muted }) },
        systemMuted: { actions: assign({ systemMuted: ({ event }) => event.muted }) },
        discarded: 'idle',
      },
    },
    paused: {
      on: {
        resumed: { target: 'recording', actions: 'closePause' },
        stop: { target: 'stopping', actions: 'closePause' },
        trackEnded: { target: 'stopping', actions: 'closePause' },
        micMuted: { actions: assign({ micMuted: ({ event }) => event.muted }) },
        systemMuted: { actions: assign({ systemMuted: ({ event }) => event.muted }) },
        discarded: 'idle',
      },
    },
    stopping: {
      on: {
        flushed: {
          target: 'finalizing',
          actions: assign({ partial: ({ event }) => !event.complete }),
        },
      },
    },
    finalizing: {
      on: {
        finalized: [
          {
            guard: ({ event }) => event.transcribe && event.wavPath !== null,
            target: 'transcribing',
            actions: assign(({ event }) => ({
              recordingId: event.recordingId,
              videoPath: event.videoPath,
              wavPath: event.wavPath,
            })),
          },
          {
            target: 'done',
            actions: assign(({ event }) => ({
              recordingId: event.recordingId,
              videoPath: event.videoPath,
              wavPath: event.wavPath,
            })),
          },
        ],
      },
    },
    importing: {
      on: {
        imported: [
          {
            guard: ({ event }) => event.wavPath !== null,
            target: 'transcribing',
            actions: assign(({ event }) => ({
              recordingId: event.recordingId,
              wavPath: event.wavPath,
              compressPending: event.compress,
            })),
          },
          {
            guard: ({ event }) => event.compress,
            target: 'compressing',
            actions: assign(({ event }) => ({ recordingId: event.recordingId })),
          },
          { target: 'done', actions: assign(({ event }) => ({ recordingId: event.recordingId })) },
        ],
        importFailed: 'idle',
        importCancelled: 'idle',
      },
    },
    transcribing: {
      on: {
        transcribed: [
          { guard: ({ context }) => context.compressPending, target: 'compressing' },
          { target: 'done' },
        ],
        // CANCEL ends what is left of an import too: no compact copy.
        cancelled: { target: 'done', actions: assign({ compressPending: false }) },
        notTranscribed: [
          {
            guard: ({ context }) => context.compressPending,
            target: 'compressing',
            actions: assign({ transcriptError: ({ event }) => event.code }),
          },
          {
            target: 'done',
            actions: assign({ transcriptError: ({ event }) => event.code }),
          },
        ],
      },
    },
    compressing: {
      on: {
        compressionEnded: { target: 'done', actions: assign({ compressPending: false }) },
      },
    },
    done: {
      on: {
        newRecording: 'idle',
        openRecording: { target: 'done', actions: openRecording },
        importStarted: { target: 'importing', actions: importStarted },
        openSettings: {
          target: 'settings',
          actions: { type: 'rememberView', params: { view: 'done' } },
        },
      },
    },
    error: {
      on: {
        back: 'idle',
        newRecording: 'idle',
        importStarted: { target: 'importing', actions: importStarted },
      },
    },
    settings: {
      on: {
        openRecording: { target: 'done', actions: openRecording },
        importStarted: { target: 'importing', actions: importStarted },
        back: [
          { guard: ({ context }) => context.returnTo === 'sourceSelect', target: 'sourceSelect' },
          { guard: ({ context }) => context.returnTo === 'done', target: 'done' },
          { target: 'idle' },
        ],
      },
    },
  },
})
