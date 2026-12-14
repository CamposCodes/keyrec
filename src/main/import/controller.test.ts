import { describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import { KeyrecError } from '../../shared/errors'
import type { ImportEnded, ImportProgressInfo } from '../../shared/ipc/video-import'
import { recordingMachine } from '../../shared/machine/recordingMachine'
import { createMemoryLogger } from '../log'
import { VideoImportController } from './controller'
import type { CompressionResult, ImportedRecording, PreparedImport } from './service'

// The controller between the import service and the recording session: the machine is the real one,
// the service a fake whose steps the test resolves by hand.

function deferred<Value>() {
  let resolve!: (value: Value) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<Value>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  return { promise, resolve, reject }
}

const PREPARED = {
  importId: 'imp-1',
  source: 'C:/Users/ana/Desktop/aula.mp4',
  fileName: 'aula.mp4',
  bytes: 1_000,
  inputFormat: 'mp4',
  container: 'mp4',
  probe: {},
} as unknown as PreparedImport

function cancelledError(): Error {
  return Object.assign(new Error('The import was cancelled'), { name: 'AbortError' })
}

function setup(from: 'idle' | 'done' | 'settings' | 'error' | 'recording' = 'idle') {
  const actor = createActor(recordingMachine, {
    snapshot: recordingMachine.resolveState({
      value: from,
      context: createActor(recordingMachine).getSnapshot().context,
    }),
  }).start()
  const steps = {
    prepare: deferred<PreparedImport>(),
    run: deferred<ImportedRecording>(),
    compress: deferred<CompressionResult>(),
  }
  const signals: Record<string, AbortSignal | undefined> = {}
  const service = {
    prepare: vi.fn((_file: string, options: { signal?: AbortSignal } = {}) => {
      signals.prepare = options.signal
      return steps.prepare.promise
    }),
    run: vi.fn((_prepared: PreparedImport, options: { signal?: AbortSignal } = {}) => {
      signals.run = options.signal
      return steps.run.promise
    }),
    compress: vi.fn((_id: string, options: { signal?: AbortSignal } = {}) => {
      signals.compress = options.signal
      return steps.compress.promise
    }),
  }
  const ended: ImportEnded[] = []
  const progress: ImportProgressInfo[] = []
  const memory = createMemoryLogger('controller-test')
  const controller = new VideoImportController({
    actor,
    service,
    emitProgress: (item) => progress.push(item),
    emitEnded: (item) => ended.push(item),
    log: memory.logger,
  })
  const state = (): unknown => actor.getSnapshot().value
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  return { actor, steps, signals, service, ended, progress, controller, state, settle, memory }
}

describe('VideoImportController', () => {
  it('checks the file without leaving Idle, then imports, transcribes and compacts it', async () => {
    const h = setup()
    const started = h.controller.start('C:/Users/ana/Desktop/aula.mp4')
    expect(h.state()).toBe('idle')
    expect(h.controller.busy()).toBe(true)

    h.steps.prepare.resolve(PREPARED)
    await expect(started).resolves.toBe('started')
    expect(h.state()).toBe('importing')
    expect(h.actor.getSnapshot().context.importId).toBe('imp-1')

    h.controller.progress({
      importId: 'imp-1',
      recordingId: null,
      stage: 'copying',
      pct: 41.6,
      fileName: 'aula.mp4',
      durationMs: 5_400_000.4,
    })
    expect(h.controller.current()).toEqual({
      importId: 'imp-1',
      recordingId: null,
      stage: 'copying',
      pct: 42,
      fileName: 'aula.mp4',
      durationMs: 5_400_000,
    })
    expect(h.progress).toHaveLength(1)

    h.steps.run.resolve({
      recordingId: 'rec-1',
      wavPath: 'C:/a/audio-16k.wav',
      compress: true,
      durationMs: 1,
    })
    await h.settle()
    expect(h.state()).toBe('transcribing')
    expect(h.actor.getSnapshot().context).toMatchObject({
      recordingId: 'rec-1',
      compressPending: true,
    })
    expect(h.service.compress).not.toHaveBeenCalled()

    h.actor.send({ type: 'transcribed' })
    expect(h.state()).toBe('compressing')
    expect(h.service.compress).toHaveBeenCalledWith('rec-1', {
      signal: expect.any(AbortSignal) as unknown,
      importId: 'imp-1',
      fileName: 'aula.mp4',
    })

    h.steps.compress.resolve({ outcome: 'saved', bytes: 300 })
    await h.settle()
    expect(h.state()).toBe('done')
    expect(h.ended).toEqual([
      {
        outcome: 'imported',
        importId: 'imp-1',
        recordingId: 'rec-1',
        compact: 'saved',
        compactBytes: 300,
      },
    ])
    expect(h.controller.busy()).toBe(false)
    expect(h.controller.current()).toBeNull()
  })

  it('a short video ends at Done after its transcription, told as imported without a copy', async () => {
    const h = setup('done')
    const started = h.controller.start('x.mp4')
    h.steps.prepare.resolve(PREPARED)
    await started
    h.steps.run.resolve({ recordingId: 'rec-1', wavPath: 'w.wav', compress: false, durationMs: 1 })
    await h.settle()
    expect(h.ended).toEqual([])
    h.actor.send({ type: 'transcribed' })
    expect(h.state()).toBe('done')
    expect(h.ended).toEqual([
      expect.objectContaining({ outcome: 'imported', compact: 'not-needed', compactBytes: null }),
    ])
    expect(h.service.compress).not.toHaveBeenCalled()
  })

  it('a CANCEL of the transcription ends the import there: no compact copy', async () => {
    const h = setup()
    const started = h.controller.start('x.mp4')
    h.steps.prepare.resolve(PREPARED)
    await started
    h.steps.run.resolve({ recordingId: 'rec-1', wavPath: 'w.wav', compress: true, durationMs: 1 })
    await h.settle()
    h.actor.send({ type: 'cancelled' })
    expect(h.state()).toBe('done')
    expect(h.service.compress).not.toHaveBeenCalled()
    expect(h.ended).toEqual([
      expect.objectContaining({ outcome: 'imported', compact: 'not-needed' }),
    ])
  })

  it('cancel during the compact copy aborts it, and its outcome is told', async () => {
    const h = setup()
    const started = h.controller.start('x.mp4')
    h.steps.prepare.resolve(PREPARED)
    await started
    h.steps.run.resolve({ recordingId: 'rec-1', wavPath: 'w.wav', compress: true, durationMs: 1 })
    await h.settle()
    h.actor.send({ type: 'notTranscribed', code: 'TRX_E_MODEL_MISSING' })
    expect(h.state()).toBe('compressing')

    h.controller.cancel()
    expect(h.signals.compress?.aborted).toBe(true)
    h.steps.compress.resolve({ outcome: 'cancelled', bytes: null })
    await h.settle()
    expect(h.state()).toBe('done')
    expect(h.actor.getSnapshot().context.transcriptError).toBe('TRX_E_MODEL_MISSING')
    expect(h.ended).toEqual([
      expect.objectContaining({ outcome: 'imported', compact: 'cancelled' }),
    ])
  })

  it('a compact copy that fails is told with its code', async () => {
    const h = setup()
    const started = h.controller.start('x.mp4')
    h.steps.prepare.resolve(PREPARED)
    await started
    h.steps.run.resolve({ recordingId: 'rec-1', wavPath: 'w.wav', compress: true, durationMs: 1 })
    await h.settle()
    h.actor.send({ type: 'transcribed' })
    h.steps.compress.reject(new KeyrecError('CAP_E_DISK', 'full'))
    await h.settle()
    expect(h.state()).toBe('done')
    expect(h.ended).toEqual([
      expect.objectContaining({ outcome: 'imported', compact: 'failed', code: 'CAP_E_DISK' }),
    ])
  })

  it('cancel during the copy goes back to Idle: cancelled, and nothing was added', async () => {
    const h = setup()
    const started = h.controller.start('x.mp4')
    h.steps.prepare.resolve(PREPARED)
    await started
    h.controller.cancel()
    expect(h.signals.run?.aborted).toBe(true)
    h.steps.run.reject(cancelledError())
    await h.settle()
    expect(h.state()).toBe('idle')
    expect(h.ended).toEqual([{ outcome: 'cancelled', importId: 'imp-1' }])
    expect(h.controller.busy()).toBe(false)
  })

  it('a copy or an audio extraction that fails goes back to Idle with its code', async () => {
    const h = setup()
    const started = h.controller.start('x.mp4')
    h.steps.prepare.resolve(PREPARED)
    await started
    h.steps.run.reject(new KeyrecError('IMP_E_COPY', 'copy failed'))
    await h.settle()
    expect(h.state()).toBe('idle')
    expect(h.ended).toEqual([{ outcome: 'failed', importId: 'imp-1', code: 'IMP_E_COPY' }])
  })

  it('a refused file changes nothing but a toast, and says what the disk needs', async () => {
    const h = setup('settings')
    const started = h.controller.start('x.mp4')
    h.steps.prepare.reject(
      new KeyrecError('IMP_E_DISK_LOW', 'disk', { details: { neededBytes: 9_000, freeBytes: 10 } }),
    )
    await expect(started).resolves.toBe('refused')
    expect(h.state()).toBe('settings')
    expect(h.ended).toEqual([
      { outcome: 'refused', code: 'IMP_E_DISK_LOW', neededBytes: 9_000, freeBytes: 10 },
    ])
    expect(h.service.run).not.toHaveBeenCalled()
    expect(h.controller.busy()).toBe(false)
  })

  it('IMP_E_BUSY while something records, and while another import runs', async () => {
    const recording = setup('recording')
    await expect(recording.controller.start('x.mp4')).resolves.toBe('refused')
    expect(recording.ended).toEqual([{ outcome: 'refused', code: 'IMP_E_BUSY' }])
    expect(recording.service.prepare).not.toHaveBeenCalled()
    expect(recording.state()).toBe('recording')

    const h = setup()
    const first = h.controller.start('a.mp4')
    await expect(h.controller.start('b.mp4')).resolves.toBe('refused')
    expect(h.ended).toEqual([{ outcome: 'refused', code: 'IMP_E_BUSY' }])
    h.steps.prepare.resolve(PREPARED)
    await expect(first).resolves.toBe('started')
    await expect(h.controller.start('c.mp4')).resolves.toBe('refused')
    expect(h.service.prepare).toHaveBeenCalledOnce()
  })

  it('IMP_E_BUSY when a recording started while the file was checked', async () => {
    const h = setup()
    const started = h.controller.start('x.mp4')
    h.actor.send({ type: 'prepared' })
    expect(h.state()).toBe('countdown')
    h.steps.prepare.resolve(PREPARED)
    await expect(started).resolves.toBe('refused')
    expect(h.state()).toBe('countdown')
    expect(h.ended).toEqual([{ outcome: 'refused', code: 'IMP_E_BUSY' }])
  })

  it('cancel while the file is checked: cancelled, and the session never moved', async () => {
    const h = setup()
    const started = h.controller.start('x.mp4')
    h.controller.cancel()
    expect(h.signals.prepare?.aborted).toBe(true)
    h.steps.prepare.reject(cancelledError())
    await expect(started).resolves.toBe('cancelled')
    expect(h.state()).toBe('idle')
    expect(h.ended).toEqual([])
  })

  it('ignores the progress of another import', () => {
    const h = setup()
    h.controller.progress({
      importId: 'other',
      recordingId: null,
      stage: 'copying',
      pct: 1,
      fileName: 'a.mp4',
      durationMs: null,
    })
    expect(h.progress).toEqual([])
    expect(h.controller.current()).toBeNull()
  })

  it('dispose cancels what runs and waits for it, and refuses what comes after', async () => {
    const h = setup()
    const started = h.controller.start('x.mp4')
    h.steps.prepare.resolve(PREPARED)
    await started
    const disposed = h.controller.dispose()
    expect(h.signals.run?.aborted).toBe(true)
    let finished = false
    void disposed.then(() => {
      finished = true
    })
    await h.settle()
    expect(finished).toBe(false)
    h.steps.run.reject(cancelledError())
    await disposed
    await expect(h.controller.start('y.mp4')).resolves.toBe('refused')
  })

  it('logs codes, never the file', async () => {
    const h = setup()
    const started = h.controller.start('C:/Users/ana/Desktop/Consulta sigilosa.mp4')
    h.steps.prepare.reject(new KeyrecError('IMP_E_NO_AUDIO', 'no audio'))
    await started
    const text = JSON.stringify(h.memory.records)
    expect(text).toContain('IMP_E_NO_AUDIO')
    expect(text).not.toContain('sigilosa')
  })
})
