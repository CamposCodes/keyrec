import { describe, expect, expectTypeOf, it } from 'vitest'
import { TRACK_IDS } from '../../main/capture/manifest'
import { ERROR_CODES } from '../errors'
import { buildRegistry, checkSamples, expectedApiKeys, type KeyrecApi } from './core'
import { registry } from './index'
import * as recorderDomain from './recorder'
import {
  AUDIO_SOURCES,
  MAX_CHUNK_BYTES,
  RECORDER_TRACKS,
  SOURCE_TRACKS,
  captureRequestSchema,
  chunkSchema,
  commandSchema,
  levelsSchema,
  notificationSchema,
  preparedCaptureSchema,
  replySchema,
  type Command,
  type Reply,
} from './recorder'

// The `recorder` IPC domain (CAP-06). The generic contract suite (TEST-05) checks every domain; this
// is the check for this one with the checker that ARCH-06 ships, plus what no generic suite knows:
// the shape of a chunk, the limits, and the pairing of a reply with its command.

describe('the recorder IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './recorder.ts': recorderDomain })).toEqual([])
  })

  it('declares four notifications that the capture window makes and one command event', () => {
    const own = buildRegistry({ './recorder.ts': recorderDomain.contract })
    expect([...own.invoke.keys()].sort()).toEqual([
      'recorder.chunk',
      'recorder.levels',
      'recorder.notify',
      'recorder.reply',
    ])
    expect([...own.events.keys()]).toEqual(['recorder.command'])
    expect(expectedApiKeys(own)).toEqual({
      recorder: ['chunk', 'levels', 'notify', 'onCommand', 'reply'],
    })
    for (const info of own.invoke.values()) {
      // A notification answers with nothing.
      expect(info.response.safeParse(undefined).success).toBe(true)
      expect(info.response.safeParse({}).success).toBe(false)
    }
  })

  it('is part of the registry of the app, and its names clash with no other domain', () => {
    expect(registry.domains.has('recorder')).toBe(true)
    expect(registry.invoke.has('recorder.chunk')).toBe(true)
    expect(registry.events.has('recorder.command')).toBe(true)
  })

  it('types the window API: onCommand hands over the command, chunk takes bytes', () => {
    type Api = KeyrecApi['recorder']
    expectTypeOf<Parameters<Api['chunk']>[0]>().toEqualTypeOf<{
      track: 'video' | 'audio'
      bytes: Uint8Array<ArrayBuffer>
    }>()
    expectTypeOf<Parameters<Parameters<Api['onCommand']>[0]>[0]>().toEqualTypeOf<Command>()
    expectTypeOf<Api['reply']>().parameter(0).toEqualTypeOf<Reply>()
  })

  it('names the tracks the way the manifest does', () => {
    // A mismatch would make a chunk go to a file that does not exist.
    expect([...RECORDER_TRACKS]).toEqual([...TRACK_IDS])
  })

  it('names the sources that can end, and the two that are mixed', () => {
    expect([...SOURCE_TRACKS]).toEqual(['video', 'mic', 'system'])
    expect([...AUDIO_SOURCES]).toEqual(['mic', 'system'])
  })
})

describe('a chunk', () => {
  it('is a Uint8Array of any size from one byte to the limit', () => {
    expect(chunkSchema.safeParse({ track: 'video', bytes: new Uint8Array(1) }).success).toBe(true)
    expect(
      chunkSchema.safeParse({ track: 'audio', bytes: new Uint8Array(MAX_CHUNK_BYTES) }).success,
    ).toBe(true)
  })

  it('refuses one over the limit, and does not cut it', () => {
    const result = chunkSchema.safeParse({
      track: 'video',
      bytes: new Uint8Array(MAX_CHUNK_BYTES + 1),
    })
    expect(result.success).toBe(false)
  })

  it('accepts a Node Buffer, which is a Uint8Array, and keeps the very same bytes', () => {
    const bytes = Buffer.from([1, 2, 3])
    const result = chunkSchema.safeParse({ track: 'video', bytes })
    expect(result.success).toBe(true)
    // The parsed value is the value that went in: nothing copied, nothing converted.
    if (result.success) expect(result.data.bytes).toBe(bytes)
  })

  it.each([
    ['an ArrayBuffer', new ArrayBuffer(4)],
    ['a typed array of another kind', new Uint16Array(4)],
    ['a plain array', [1, 2, 3]],
    ['a string', 'bytes'],
    ['an object that looks like bytes (what a Blob becomes on the bridge)', { size: 4, type: '' }],
  ])('refuses %s', (_name, bytes) => {
    expect(chunkSchema.safeParse({ track: 'video', bytes }).success).toBe(false)
  })

  it('refuses a track that has no file', () => {
    expect(chunkSchema.safeParse({ track: 'mic', bytes: new Uint8Array(1) }).success).toBe(false)
  })
})

describe('levels', () => {
  it('take the range of the meter: -100 for silence up to 100', () => {
    expect(levelsSchema.safeParse({ mic: { rms: -100, peak: -100 } }).success).toBe(true)
    expect(levelsSchema.safeParse({ mic: { rms: 100, peak: 100 } }).success).toBe(true)
    // No `.max(0)`: a signal pushed past full scale reads above it (CHANGE-REQUESTS, "From CAP-04").
    expect(levelsSchema.safeParse({ system: { rms: -3, peak: 2.5 } }).success).toBe(true)
  })

  it('refuse what is not a level', () => {
    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -100.1,
      100.1,
    ]) {
      expect(levelsSchema.safeParse({ mic: { rms: bad, peak: -20 } }).success).toBe(false)
    }
  })

  it('may leave out a source that is not open', () => {
    expect(levelsSchema.safeParse({}).success).toBe(true)
    expect(levelsSchema.safeParse({ system: { rms: -20, peak: -20 } }).success).toBe(true)
  })
})

describe('what to capture', () => {
  const mic = { echoCancellation: false, gain: 1 }

  it('needs at least one source', () => {
    expect(
      captureRequestSchema.safeParse({ video: null, mic: null, systemAudio: null }).success,
    ).toBe(false)
    expect(
      captureRequestSchema.safeParse({ video: { frameRate: 30 }, mic: null, systemAudio: null })
        .success,
    ).toBe(true)
    expect(captureRequestSchema.safeParse({ video: null, mic, systemAudio: null }).success).toBe(
      true,
    )
    expect(
      captureRequestSchema.safeParse({ video: null, mic: null, systemAudio: { gain: 1 } }).success,
    ).toBe(true)
  })

  it('names every source, with null for the ones that are not recorded', () => {
    expect(captureRequestSchema.safeParse({ video: { frameRate: 30 } }).success).toBe(false)
  })

  it('bounds the frame rate and the gains', () => {
    const video = (frameRate: number): unknown => ({
      video: { frameRate },
      mic: null,
      systemAudio: null,
    })
    expect(captureRequestSchema.safeParse(video(1)).success).toBe(true)
    expect(captureRequestSchema.safeParse(video(60)).success).toBe(true)
    expect(captureRequestSchema.safeParse(video(0)).success).toBe(false)
    expect(captureRequestSchema.safeParse(video(61)).success).toBe(false)
    expect(captureRequestSchema.safeParse(video(29.97)).success).toBe(false)
    const gain = (value: number): unknown => ({
      video: null,
      mic: { echoCancellation: false, gain: value },
      systemAudio: null,
    })
    expect(captureRequestSchema.safeParse(gain(0)).success).toBe(true)
    expect(captureRequestSchema.safeParse(gain(4)).success).toBe(true)
    expect(captureRequestSchema.safeParse(gain(-0.1)).success).toBe(false)
    expect(captureRequestSchema.safeParse(gain(4.1)).success).toBe(false)
  })
})

describe('the answer of a prepare', () => {
  const tracks = { audio: { mimeType: 'audio/webm;codecs=opus' } }

  it('says what is open, with the size of the screen only when the browser reported it', () => {
    for (const video of [null, {}, { width: 2560, height: 1440 }, { frameRate: 29.97 }]) {
      expect(
        preparedCaptureSchema.safeParse({ video, mic: true, systemAudio: 'off', tracks }).success,
      ).toBe(true)
    }
  })

  it('holds at least one recorder', () => {
    expect(
      preparedCaptureSchema.safeParse({ video: null, mic: true, systemAudio: 'off', tracks: {} })
        .success,
    ).toBe(false)
  })

  it('knows three states of the system audio and no other', () => {
    for (const systemAudio of ['active', 'unavailable', 'off']) {
      expect(
        preparedCaptureSchema.safeParse({ video: null, mic: false, systemAudio, tracks }).success,
      ).toBe(true)
    }
    expect(
      preparedCaptureSchema.safeParse({ video: null, mic: false, systemAudio: 'denied', tracks })
        .success,
    ).toBe(false)
  })
})

describe('commands and their replies', () => {
  it('give every command a reply of the same type, and an error reply for any of them', () => {
    const commandTypes = commandSchema.options.map((option) => option.shape.type.value).sort()
    const replyTypes = replySchema.options.map((option) => option.shape.type.value).sort()
    expect(replyTypes).toEqual([...commandTypes, 'error'].sort())
  })

  it('ties a reply to its command by an id', () => {
    expect(commandSchema.safeParse({ type: 'start' }).success).toBe(false)
    expect(replySchema.safeParse({ type: 'start', at: 1 }).success).toBe(false)
    expect(commandSchema.safeParse({ type: 'start', id: 'x'.repeat(65) }).success).toBe(false)
  })

  it('carries an error code only if it is registered', () => {
    const reply = (code: string): unknown => ({
      type: 'error',
      id: 'c1',
      error: { code, message: 'm' },
    })
    for (const code of ['CAP_E_STREAM', 'CAP_E_PERMISSION_MIC', 'CAP_E_PERMISSION_SCREEN']) {
      expect(ERROR_CODES).toContain(code)
      expect(replySchema.safeParse(reply(code)).success).toBe(true)
    }
    expect(replySchema.safeParse(reply('CAP_E_MADE_UP')).success).toBe(false)
  })

  it('says a screen was refused with a flag that says yes or says nothing', () => {
    const error = (refused: unknown): unknown => ({
      type: 'error',
      id: 'c1',
      error: { code: 'CAP_E_STREAM', message: 'm', refused },
    })
    expect(replySchema.safeParse(error(true)).success).toBe(true)
    expect(replySchema.safeParse(error(undefined)).success).toBe(true)
    expect(replySchema.safeParse(error(false)).success).toBe(false)
    expect(replySchema.safeParse(error('yes')).success).toBe(false)
  })

  it('does not let a message grow without bound', () => {
    expect(
      replySchema.safeParse({ type: 'error', id: 'c1', error: { message: 'x'.repeat(501) } })
        .success,
    ).toBe(false)
  })
})

describe('notifications', () => {
  it('name the source that ended', () => {
    for (const track of SOURCE_TRACKS) {
      expect(notificationSchema.safeParse({ type: 'trackEnded', track }).success).toBe(true)
    }
    expect(notificationSchema.safeParse({ type: 'trackEnded', track: 'audio' }).success).toBe(false)
  })
})
