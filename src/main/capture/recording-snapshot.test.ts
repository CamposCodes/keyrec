import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getRecordingSnapshot,
  onRecordingSnapshot,
  resetRecordingSnapshot,
  setRecordingInputs,
} from './recording-snapshot'

// What the pill's mute buttons act on (DESIGN_SPEC 4.4): the recording commands say whether the
// recording that runs has a microphone that works and system audio, and the snapshot carries it.

afterEach(() => {
  resetRecordingSnapshot()
})

describe('the inputs of the recording that runs', () => {
  it('are both there until the commands say otherwise, and nothing is muted', () => {
    expect(getRecordingSnapshot()).toMatchObject({
      micMuted: false,
      systemMuted: false,
      micAvailable: true,
      systemAvailable: true,
    })
  })

  it('say when the mic is off or went away, so the mic button is unavailable', () => {
    const listener = vi.fn()
    const stop = onRecordingSnapshot(listener)
    const before = getRecordingSnapshot().revision

    const next = setRecordingInputs({ micAvailable: false, systemAvailable: true })

    expect(next).toMatchObject({ micAvailable: false, systemAvailable: true })
    expect(next.revision).toBe(before + 1)
    expect(listener).toHaveBeenCalledWith(next)
    stop()
  })
})
