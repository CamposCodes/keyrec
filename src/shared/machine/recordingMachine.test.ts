import { createActor } from 'xstate'
import { describe, expect, it } from 'vitest'
import { recordingMachine } from './recordingMachine'

describe('recording session', () => {
  it('stops a restored paused session with an empty pause history', () => {
    const snapshot = recordingMachine.resolveState({
      value: 'paused',
      context: createActor(recordingMachine).getSnapshot().context,
    })
    const actor = createActor(recordingMachine, { snapshot }).start()
    actor.send({ type: 'stop', at: 500 })
    expect(actor.getSnapshot().value).toBe('stopping')
    expect(actor.getSnapshot().context.pauses).toEqual([])
    actor.stop()
  })

  it('returns to the source picker after settings, region cancellation or denied permissions', () => {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'permissionsRequired' })
    expect(actor.getSnapshot().value).toBe('permissions')
    actor.send({ type: 'failed', code: 'CAP_E_PERMISSION_MIC' })
    expect(actor.getSnapshot().context.error).toBe('CAP_E_PERMISSION_MIC')
    actor.send({ type: 'back' })
    actor.send({ type: 'selectSource' })
    actor.send({ type: 'openSettings' })
    actor.send({ type: 'back' })
    expect(actor.getSnapshot().value).toBe('sourceSelect')
    actor.send({ type: 'selectRegion' })
    actor.send({ type: 'back' })
    expect(actor.getSnapshot().value).toBe('sourceSelect')
    actor.send({ type: 'prepared' })
    actor.send({ type: 'cancelled' })
    expect(actor.getSnapshot().value).toBe('idle')
    actor.stop()
  })

  it.each([true, false])(
    'keeps the capture files and the pause map (transcription %s)',
    (transcribe) => {
      const actor = createActor(recordingMachine).start()
      actor.send({ type: 'ready' })
      actor.send({ type: 'prepared' })
      actor.send({ type: 'started', at: 100 })
      actor.send({ type: 'openSettings' })
      expect(actor.getSnapshot().value).toBe('recording')
      actor.send({ type: 'paused', at: 400 })
      actor.send({ type: 'openSettings' })
      expect(actor.getSnapshot().value).toBe('paused')
      actor.send({ type: 'resumed', at: 800 })
      actor.send({ type: 'paused', at: 900 })
      actor.send({ type: 'trackEnded', at: 950 })
      expect(actor.getSnapshot().context.pauses).toEqual([
        { wallStart: 400, wallEnd: 800, mediaOffset: 300 },
        { wallStart: 900, wallEnd: 950, mediaOffset: 400 },
      ])
      actor.send({ type: 'flushed', complete: false })
      expect(actor.getSnapshot().context.partial).toBe(true)
      actor.send({
        type: 'finalized',
        recordingId: 'rec-1',
        videoPath: 'recording.webm',
        wavPath: 'audio.wav',
        transcribe,
      })
      if (transcribe) {
        expect(actor.getSnapshot().value).toBe('transcribing')
        actor.send({ type: 'cancelled' })
      }
      actor.send({ type: 'openSettings' })
      actor.send({ type: 'back' })
      expect(actor.getSnapshot().value).toBe('done')
      expect(actor.getSnapshot().context.videoPath).toBe('recording.webm')
      actor.send({ type: 'newRecording' })
      expect(actor.getSnapshot().context).toMatchObject({
        videoPath: null,
        pauses: [],
        partial: false,
      })
      actor.stop()
    },
  )
})

describe('Done without a transcript, and Done of a recording of the library', () => {
  function finalizedForTranscription() {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'stop', at: 2 })
    actor.send({ type: 'flushed', complete: true })
    actor.send({
      type: 'finalized',
      recordingId: 'rec-1',
      videoPath: 'v',
      wavPath: 'w',
      transcribe: true,
    })
    return actor
  }

  it('ends a failed transcription at done with its code, not at the error view', () => {
    const actor = finalizedForTranscription()
    actor.send({ type: 'notTranscribed', code: 'TRX_E_MODEL_MISSING' })
    expect(actor.getSnapshot().value).toBe('done')
    expect(actor.getSnapshot().context).toMatchObject({
      recordingId: 'rec-1',
      transcriptError: 'TRX_E_MODEL_MISSING',
      error: null,
    })
    actor.send({ type: 'newRecording' })
    expect(actor.getSnapshot().context.transcriptError).toBeNull()
    actor.stop()
  })

  it('opens Done for a recording id from idle, done and settings, and forgets the last session', () => {
    const actor = finalizedForTranscription()
    actor.send({ type: 'notTranscribed', code: 'TRX_E_WHISPER_FAILED' })
    actor.send({ type: 'openRecording', recordingId: 'older' })
    expect(actor.getSnapshot().value).toBe('done')
    expect(actor.getSnapshot().context).toMatchObject({
      recordingId: 'older',
      transcriptError: null,
      videoPath: null,
      partial: false,
    })
    actor.send({ type: 'openSettings' })
    actor.send({ type: 'openRecording', recordingId: 'from-library' })
    expect(actor.getSnapshot().value).toBe('done')
    expect(actor.getSnapshot().context.recordingId).toBe('from-library')
    actor.stop()
  })

  it('never leaves a recording to open Done', () => {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'openRecording', recordingId: 'older' })
    expect(actor.getSnapshot().value).toBe('recording')
    expect(actor.getSnapshot().context.recordingId).toBeNull()
    actor.stop()
  })
})

describe('the region, the mute and the discard', () => {
  const region = {
    displayId: 1,
    x: 10,
    y: 20,
    width: 640,
    height: 360,
    displayWidth: 1920,
    displayHeight: 1080,
    scaleFactor: 1,
  }

  it('Enter in the overlay goes back to Sources with the area kept, and Idle keeps it', () => {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'selectSource' })
    actor.send({ type: 'selectRegion' })
    actor.send({ type: 'regionConfirmed', region })
    expect(actor.getSnapshot().value).toBe('sourceSelect')
    expect(actor.getSnapshot().context.region).toEqual(region)
    actor.send({ type: 'prepared' })
    expect(actor.getSnapshot().value).toBe('countdown')
    expect(actor.getSnapshot().context.region).toEqual(region)
    actor.send({ type: 'cancelled' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.region).toEqual(region)
    actor.stop()
  })

  it('keeps the area through Back, DONE and a whole recording, until another source is chosen', () => {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'selectSource' })
    actor.send({ type: 'selectRegion' })
    actor.send({ type: 'regionConfirmed', region })
    // Back (and DONE, the same event) to Idle, and Sources again.
    actor.send({ type: 'back' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.region).toEqual(region)
    actor.send({ type: 'selectSource' })
    actor.send({ type: 'back' })
    expect(actor.getSnapshot().context.region).toEqual(region)
    // A recording from Idle, to Done and New rec: a new session, with the same area.
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'stop', at: 2 })
    actor.send({ type: 'flushed', complete: true })
    actor.send({
      type: 'finalized',
      recordingId: 'r',
      videoPath: 'v',
      wavPath: 'w',
      transcribe: false,
    })
    actor.send({ type: 'newRecording' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context).toMatchObject({ region, recordingId: null, startedAt: 0 })
    // Another source, chosen in Sources or from Idle, forgets it.
    actor.send({ type: 'selectSource' })
    actor.send({ type: 'forgetRegion' })
    expect(actor.getSnapshot().value).toBe('sourceSelect')
    expect(actor.getSnapshot().context.region).toBeNull()
    actor.send({ type: 'selectRegion' })
    actor.send({ type: 'regionConfirmed', region })
    actor.send({ type: 'back' })
    actor.send({ type: 'forgetRegion' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.region).toBeNull()
    actor.stop()
  })

  it('follows the mute while recording and paused, and a new session starts unmuted', () => {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'micMuted', muted: true })
    expect(actor.getSnapshot().context.micMuted).toBe(true)
    actor.send({ type: 'paused', at: 2 })
    actor.send({ type: 'micMuted', muted: false })
    expect(actor.getSnapshot().context.micMuted).toBe(false)
    actor.send({ type: 'micMuted', muted: true })
    actor.send({ type: 'discarded' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.micMuted).toBe(false)
    actor.stop()
  })

  it('follows the system mute like the mic one, and a new session starts with both live', () => {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'systemMuted', muted: true })
    expect(actor.getSnapshot().context.systemMuted).toBe(true)
    expect(actor.getSnapshot().context.micMuted).toBe(false)
    actor.send({ type: 'paused', at: 2 })
    actor.send({ type: 'systemMuted', muted: false })
    expect(actor.getSnapshot().context.systemMuted).toBe(false)
    actor.send({ type: 'systemMuted', muted: true })
    actor.send({ type: 'discarded' })
    expect(actor.getSnapshot().context.systemMuted).toBe(false)
    actor.stop()
  })

  it('ignores the mute where nothing records', () => {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'micMuted', muted: true })
    expect(actor.getSnapshot().context.micMuted).toBe(false)
    actor.stop()
  })
})

// Every (state, event) pair the machine declares has a row here, and the row says where it lands.
// The walk below fails when the machine gains a transition without a row, or a row goes stale.
type Row = readonly [from: string, event: Record<string, unknown> & { type: string }, to: string]
const fin = { recordingId: 'r', videoPath: 'v', wavPath: 'w' }
const TRANSITIONS: readonly Row[] = [
  ['boot', { type: 'permissionsRequired' }, 'permissions'],
  ['boot', { type: 'ready' }, 'idle'],
  ['boot', { type: 'modelRequired' }, 'firstModel'],
  ['permissions', { type: 'ready' }, 'idle'],
  ['firstModel', { type: 'ready' }, 'idle'],
  ['idle', { type: 'forgetRegion' }, 'idle'],
  ['idle', { type: 'diskFreed' }, 'idle'],
  ['idle', { type: 'selectSource' }, 'sourceSelect'],
  ['idle', { type: 'prepared' }, 'countdown'],
  ['idle', { type: 'openSettings' }, 'settings'],
  ['idle', { type: 'openRecording', recordingId: 'r' }, 'done'],
  ['idle', { type: 'importStarted', importId: 'i' }, 'importing'],
  ['sourceSelect', { type: 'forgetRegion' }, 'sourceSelect'],
  ['sourceSelect', { type: 'back' }, 'idle'],
  ['sourceSelect', { type: 'selectRegion' }, 'regionSelect'],
  ['sourceSelect', { type: 'prepared' }, 'countdown'],
  ['sourceSelect', { type: 'openSettings' }, 'settings'],
  ['regionSelect', { type: 'cancelled' }, 'idle'],
  ['regionSelect', { type: 'back' }, 'sourceSelect'],
  ['regionSelect', { type: 'prepared' }, 'countdown'],
  ['regionSelect', { type: 'regionConfirmed', region: null }, 'sourceSelect'],
  ['countdown', { type: 'cancelled' }, 'idle'],
  ['countdown', { type: 'started', at: 1 }, 'recording'],
  ['recording', { type: 'paused', at: 2 }, 'paused'],
  ['recording', { type: 'stop', at: 2 }, 'stopping'],
  ['recording', { type: 'trackEnded', at: 2 }, 'stopping'],
  ['recording', { type: 'micMuted', muted: true }, 'recording'],
  ['recording', { type: 'systemMuted', muted: true }, 'recording'],
  ['recording', { type: 'discarded' }, 'idle'],
  ['paused', { type: 'resumed', at: 3 }, 'recording'],
  ['paused', { type: 'stop', at: 3 }, 'stopping'],
  ['paused', { type: 'trackEnded', at: 3 }, 'stopping'],
  ['paused', { type: 'micMuted', muted: true }, 'paused'],
  ['paused', { type: 'systemMuted', muted: true }, 'paused'],
  ['paused', { type: 'discarded' }, 'idle'],
  ['stopping', { type: 'flushed', complete: true }, 'finalizing'],
  ['finalizing', { type: 'finalized', ...fin, transcribe: true }, 'transcribing'],
  ['finalizing', { type: 'finalized', ...fin, transcribe: false }, 'done'],
  [
    'importing',
    { type: 'imported', recordingId: 'r', wavPath: 'w', compress: false },
    'transcribing',
  ],
  ['importing', { type: 'importFailed', code: 'IMP_E_COPY' }, 'idle'],
  ['importing', { type: 'importCancelled' }, 'idle'],
  ['transcribing', { type: 'transcribed' }, 'done'],
  ['transcribing', { type: 'cancelled' }, 'done'],
  ['transcribing', { type: 'notTranscribed', code: 'TRX_E_MODEL_MISSING' }, 'done'],
  ['compressing', { type: 'compressionEnded' }, 'done'],
  ['done', { type: 'newRecording' }, 'idle'],
  ['done', { type: 'importStarted', importId: 'i' }, 'importing'],
  ['done', { type: 'openSettings' }, 'settings'],
  ['done', { type: 'openRecording', recordingId: 'r' }, 'done'],
  ['error', { type: 'back' }, 'idle'],
  ['error', { type: 'newRecording' }, 'idle'],
  ['error', { type: 'importStarted', importId: 'i' }, 'importing'],
  ['settings', { type: 'back' }, 'idle'],
  ['settings', { type: 'openRecording', recordingId: 'r' }, 'done'],
  ['settings', { type: 'importStarted', importId: 'i' }, 'importing'],
]

function landing(from: string, event: Row[1]): string {
  const context = createActor(recordingMachine).getSnapshot().context
  const snapshot = recordingMachine.resolveState({ value: from, context })
  const actor = createActor(recordingMachine, { snapshot }).start()
  actor.send(event as never)
  const value = actor.getSnapshot().value
  actor.stop()
  return value
}

describe('every declared transition', () => {
  it.each(TRANSITIONS)('%s --%o--> %s', (from, event, to) => {
    expect(landing(from, event)).toBe(to)
  })

  it.each(RECORDING_STATES_LIST())('%s fails to error on any failure', (state) => {
    expect(landing(state, { type: 'failed', code: 'CAP_E_STREAM' })).toBe('error')
  })

  it('goes back to a blocked Idle when a start is refused for want of disk (DESIGN_SPEC 3.7)', () => {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'failed', code: 'CAP_E_DISK_LOW' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.error).toBe('CAP_E_DISK_LOW')
    actor.send({ type: 'selectSource' })
    actor.send({ type: 'failed', code: 'CAP_E_DISK_LOW' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.error).toBe('CAP_E_DISK_LOW')
    actor.send({ type: 'diskFreed' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.error).toBeNull()
    actor.stop()
  })

  it('keeps Idle blocked for want of disk after leaving it and coming back, until diskFreed', () => {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'failed', code: 'CAP_E_DISK_LOW' })
    expect(actor.getSnapshot().context.diskBlocked).toBe(true)

    // Sources and back, Settings and back: Idle is still blocked.
    actor.send({ type: 'selectSource' })
    actor.send({ type: 'back' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.error).toBe('CAP_E_DISK_LOW')
    actor.send({ type: 'openSettings' })
    actor.send({ type: 'back' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.error).toBe('CAP_E_DISK_LOW')

    // The disk has room while the person is in Sources: Idle comes back unlocked.
    actor.send({ type: 'selectSource' })
    actor.send({ type: 'diskFreed' })
    expect(actor.getSnapshot().value).toBe('sourceSelect')
    expect(actor.getSnapshot().context.diskBlocked).toBe(false)
    actor.send({ type: 'back' })
    expect(actor.getSnapshot().value).toBe('idle')
    expect(actor.getSnapshot().context.error).toBeNull()
    actor.stop()
  })

  it('has a row for each (state, event) of the definition', () => {
    const declared = new Set<string>()
    for (const [name, node] of Object.entries(recordingMachine.config.states ?? {}))
      for (const event of Object.keys(node.on ?? {})) declared.add(`${name}:${event}`)
    const covered = new Set(TRANSITIONS.map(([from, event]) => `${from}:${event.type}`))
    expect([...declared].sort()).toEqual([...covered].sort())
  })

  it('settings goes back to the view it was opened from', () => {
    for (const view of ['sourceSelect', 'done'] as const) {
      const actor = createActor(recordingMachine, {
        snapshot: recordingMachine.resolveState({
          value: 'settings',
          context: { ...createActor(recordingMachine).getSnapshot().context, returnTo: view },
        }),
      }).start()
      actor.send({ type: 'back' })
      expect(actor.getSnapshot().value).toBe(view)
      actor.stop()
    }
  })
})

describe('the import of a video', () => {
  function importing(compress: boolean) {
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'openRecording', recordingId: 'earlier' })
    actor.send({ type: 'importStarted', importId: 'imp-1' })
    expect(actor.getSnapshot().value).toBe('importing')
    expect(actor.getSnapshot().context).toMatchObject({
      importId: 'imp-1',
      recordingId: null,
      compressPending: false,
    })
    actor.send({ type: 'imported', recordingId: 'rec-1', wavPath: 'C:/a/audio-16k.wav', compress })
    return actor
  }

  it('is transcribed with its WAV, then compacted, then done', () => {
    const actor = importing(true)
    expect(actor.getSnapshot().value).toBe('transcribing')
    expect(actor.getSnapshot().context).toMatchObject({
      recordingId: 'rec-1',
      wavPath: 'C:/a/audio-16k.wav',
      compressPending: true,
    })
    actor.send({ type: 'transcribed' })
    expect(actor.getSnapshot().value).toBe('compressing')
    actor.send({ type: 'compressionEnded' })
    expect(actor.getSnapshot().value).toBe('done')
    expect(actor.getSnapshot().context).toMatchObject({
      recordingId: 'rec-1',
      compressPending: false,
    })
    actor.stop()
  })

  it('a short video is done after its transcription', () => {
    const actor = importing(false)
    actor.send({ type: 'transcribed' })
    expect(actor.getSnapshot().value).toBe('done')
    actor.stop()
  })

  it('a transcription that fails still leads to the compact copy, and Done says why', () => {
    const actor = importing(true)
    actor.send({ type: 'notTranscribed', code: 'TRX_E_MODEL_MISSING' })
    expect(actor.getSnapshot().value).toBe('compressing')
    actor.send({ type: 'compressionEnded' })
    expect(actor.getSnapshot().value).toBe('done')
    expect(actor.getSnapshot().context.transcriptError).toBe('TRX_E_MODEL_MISSING')
    actor.stop()
  })

  it('CANCEL while it is transcribed ends it there: no compact copy', () => {
    const actor = importing(true)
    actor.send({ type: 'cancelled' })
    expect(actor.getSnapshot().value).toBe('done')
    expect(actor.getSnapshot().context.compressPending).toBe(false)
    actor.stop()
  })

  it('without a WAV goes to the compact copy, or to Done', () => {
    for (const [compress, to] of [
      [true, 'compressing'],
      [false, 'done'],
    ] as const) {
      const actor = createActor(recordingMachine).start()
      actor.send({ type: 'ready' })
      actor.send({ type: 'importStarted', importId: 'imp-2' })
      actor.send({ type: 'imported', recordingId: 'rec-2', wavPath: null, compress })
      expect(actor.getSnapshot().value).toBe(to)
      expect(actor.getSnapshot().context.recordingId).toBe('rec-2')
      actor.stop()
    }
  })

  it('a failed or cancelled import goes back to Idle, and nothing records meanwhile', () => {
    for (const ending of [
      { type: 'importFailed', code: 'IMP_E_COPY' },
      { type: 'importCancelled' },
    ] as const) {
      const actor = createActor(recordingMachine).start()
      actor.send({ type: 'ready' })
      actor.send({ type: 'importStarted', importId: 'imp-3' })
      actor.send({ type: 'prepared' })
      actor.send({ type: 'openSettings' })
      expect(actor.getSnapshot().value).toBe('importing')
      actor.send(ending)
      expect(actor.getSnapshot().value).toBe('idle')
      expect(actor.getSnapshot().context.importId).toBeNull()
      actor.stop()
    }
  })

  it('is not started while a recording runs or a copy is compacted', () => {
    for (const from of ['recording', 'paused', 'countdown', 'transcribing', 'compressing']) {
      expect(landing(from, { type: 'importStarted', importId: 'x' })).toBe(from)
    }
  })
})

function RECORDING_STATES_LIST(): string[] {
  return Object.keys(recordingMachine.config.states ?? {})
}
