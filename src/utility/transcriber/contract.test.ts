import { describe, expect, it } from 'vitest'
import { TRX_STAGES } from '../../shared/transcription/types'
import { progressSchema, TRANSCRIBER_STAGES, transcriberContract } from './contract'

// ARCH-13: the contract of the transcriber stub, and what ties it to the rest of the app.

describe('the transcriber contract', () => {
  it('uses the stages of a transcription job, so that progress can be forwarded as it is', () => {
    expect(TRANSCRIBER_STAGES).toEqual(TRX_STAGES)
  })

  it('declares ping, work and the progress event', () => {
    expect(Object.keys(transcriberContract.requests)).toEqual(['ping', 'work', 'transcribe'])
    expect(Object.keys(transcriberContract.events)).toEqual(['progress'])
  })

  describe('ping', () => {
    const { request, response } = transcriberContract.requests.ping

    it('takes nothing, or something to echo', () => {
      expect(request.safeParse(undefined).success).toBe(true)
      expect(request.safeParse({}).success).toBe(true)
      expect(request.safeParse({ echo: 'hi' }).success).toBe(true)
    })

    it('refuses an echo that is not text or is too long, and unknown keys', () => {
      expect(request.safeParse({ echo: 1 }).success).toBe(false)
      expect(request.safeParse({ echo: 'x'.repeat(201) }).success).toBe(false)
      expect(request.safeParse({ extra: true }).success).toBe(false)
    })

    it('answers with its process id', () => {
      expect(response.safeParse({ pong: true, pid: 12 }).success).toBe(true)
      expect(response.safeParse({ pong: true, pid: 12, echo: 'hi' }).success).toBe(true)
      expect(response.safeParse({ pong: false, pid: 12 }).success).toBe(false)
      expect(response.safeParse({ pong: true, pid: -1 }).success).toBe(false)
    })
  })

  describe('work', () => {
    const { request, response } = transcriberContract.requests.work
    const job = { jobId: 'job-1', steps: 5, intervalMs: 10 }

    it('takes a job of a few steps', () => {
      expect(request.safeParse(job).success).toBe(true)
      expect(request.safeParse({ ...job, intervalMs: 0 }).success).toBe(true)
    })

    it.each([
      ['no job id', { ...job, jobId: '' }],
      ['a job id that is too long', { ...job, jobId: 'j'.repeat(101) }],
      ['no steps', { ...job, steps: 0 }],
      ['too many steps', { ...job, steps: 1_001 }],
      ['half a step', { ...job, steps: 1.5 }],
      ['a negative interval', { ...job, intervalMs: -1 }],
      ['an interval that is too long', { ...job, intervalMs: 10_001 }],
      ['an unknown key', { ...job, model: 'base' }],
    ])('refuses %s', (_label, payload) => {
      expect(request.safeParse(payload).success).toBe(false)
    })

    it('answers with how far it got and whether it was cancelled', () => {
      expect(
        response.safeParse({ jobId: 'job-1', completedSteps: 5, cancelled: false }).success,
      ).toBe(true)
      expect(response.safeParse({ jobId: 'job-1', completedSteps: 5 }).success).toBe(false)
    })
  })

  describe('the progress event', () => {
    const progress = { jobId: 'job-1', stage: 'transcribing', pct: 42 }

    it('takes a stage and a whole percent, or no percent', () => {
      expect(progressSchema.safeParse(progress).success).toBe(true)
      expect(progressSchema.safeParse({ ...progress, pct: null }).success).toBe(true)
      expect(progressSchema.safeParse({ ...progress, pct: 0 }).success).toBe(true)
      expect(progressSchema.safeParse({ ...progress, pct: 100 }).success).toBe(true)
    })

    it.each([
      ['a percent above 100', { ...progress, pct: 101 }],
      ['a negative percent', { ...progress, pct: -1 }],
      ['a fractional percent', { ...progress, pct: 42.5 }],
      ['a stage that does not exist', { ...progress, stage: 'uploading' }],
      ['no job id', { ...progress, jobId: '' }],
      ['an unknown key', { ...progress, etaMs: 1 }],
    ])('refuses %s', (_label, payload) => {
      expect(progressSchema.safeParse(payload).success).toBe(false)
    })
  })
})
