import { afterEach, describe, expect, it, vi } from 'vitest'
import { IpcError } from '../../../shared/ipc/core'
import { buildRegistry } from '../../../shared/ipc/core'
import * as recorderDomain from '../../../shared/ipc/recorder'
import {
  CaptureWindow,
  setCaptureWindow,
  type CaptureHost,
  type CaptureHostWindow,
  type ChunkSink,
} from '../../capture/capture-window'
import { loadHandlers } from '../router'
import handlers from './recorder'

// The handlers of the `recorder` domain: each one only passes the call on with the id of the sender,
// and the controller decides whether that sender is the capture window.

vi.mock('electron', () => ({ BrowserWindow: vi.fn(), ipcMain: {} }))

const context = (senderId: number): { channel: string; senderId: number; senderUrl: string } => ({
  channel: 'recorder.test',
  senderId,
  senderUrl: 'app://keyrec/capture.html',
})

function call(channel: string, payload: unknown, senderId: number): unknown {
  const handler = (
    handlers.handlers as Record<string, (payload: unknown, context: unknown) => unknown>
  )[channel]
  if (handler === undefined) throw new Error(`no handler for ${channel}`)
  return handler(payload, context(senderId))
}

/** A controller whose window is open and ready, with a sink for the chunks. */
async function recording(): Promise<{
  controller: CaptureWindow
  windowId: number
  chunks: number[][]
  sink: ChunkSink
}> {
  vi.useFakeTimers()
  const chunks: number[][] = []
  // The window and the host answer through the controller, which is made with them: they read it when
  // they are called, which is after it exists.
  const window: CaptureHostWindow = {
    id: 77,
    loaded: new Promise<void>(() => undefined),
    send(command) {
      queueMicrotask(() => {
        if (command.type === 'prepare') {
          controller.receiveReply(77, {
            type: 'prepare',
            id: command.id,
            prepared: {
              video: null,
              mic: true,
              systemAudio: 'off',
              tracks: { audio: { mimeType: 'audio/webm;codecs=opus' } },
            },
          })
        } else if (command.type === 'start') {
          controller.receiveReply(77, { type: 'start', id: command.id, at: 1 })
        }
      })
      return true
    },
    onGone: () => undefined,
    close: () => undefined,
  }
  const host: CaptureHost = {
    open: () => {
      queueMicrotask(() => {
        controller.receiveNotification(77, { type: 'ready' })
      })
      return window
    },
  }
  const controller = new CaptureWindow({ host })
  setCaptureWindow(controller)
  const sink: ChunkSink = { write: (_track, chunk) => void chunks.push([...chunk]) }
  await controller.prepare({ video: null, mic: {}, systemAudio: null })
  await controller.start(sink)
  return { controller, windowId: 77, chunks, sink }
}

afterEach(() => {
  setCaptureWindow(undefined)
  vi.useRealTimers()
})

describe('the handlers of the recorder domain', () => {
  it('implement every invoke channel of the contract, and nothing else', async () => {
    const registry = buildRegistry({ './recorder.ts': recorderDomain.contract })
    const loaded = await loadHandlers(
      { './handlers/recorder.ts': () => Promise.resolve({ default: handlers }) },
      registry,
    )
    expect([...loaded.keys()].sort()).toEqual([...registry.invoke.keys()].sort())
  })

  it('hand a chunk of the capture window to the sink, inside the call', async () => {
    const { windowId, chunks } = await recording()
    const result = call(
      'recorder.chunk',
      { track: 'audio', bytes: Uint8Array.of(1, 2, 3) },
      windowId,
    )
    // Synchronous, and with nothing to wait for: the router must be able to answer at once.
    expect(result).toBeUndefined()
    expect(chunks).toEqual([[1, 2, 3]])
  })

  it('refuse every call from a page that is not the capture window, and write nothing', async () => {
    const { chunks } = await recording()
    for (const [channel, payload] of [
      ['recorder.chunk', { track: 'audio', bytes: Uint8Array.of(1) }],
      ['recorder.levels', {}],
      ['recorder.notify', { type: 'ready' }],
      ['recorder.reply', { type: 'cancel', id: 'c1' }],
    ] as const) {
      let thrown: unknown
      try {
        call(channel, payload, 5)
      } catch (error) {
        thrown = error
      }
      expect(thrown, channel).toBeInstanceOf(IpcError)
      expect((thrown as IpcError).code).toBe('IPC_E_SENDER')
    }
    expect(chunks).toEqual([])
  })

  it('pass levels, notifications and replies to the controller', async () => {
    const { controller, windowId } = await recording()
    const levels: unknown[] = []
    const ended: unknown[] = []
    controller.onLevels((value) => levels.push(value))
    controller.onTrackEnded((value) => ended.push(value))
    call('recorder.levels', { mic: { rms: -20, peak: -20 } }, windowId)
    call('recorder.notify', { type: 'trackEnded', track: 'mic' }, windowId)
    // A reply that nobody waits for is dropped without a word.
    expect(call('recorder.reply', { type: 'cancel', id: 'nobody' }, windowId)).toBeUndefined()
    expect(levels).toEqual([{ mic: { rms: -20, peak: -20 } }])
    expect(ended).toEqual(['mic'])
  })

  it('look the controller up when they are called, and say so when the app has none', () => {
    setCaptureWindow(undefined)
    expect(() => call('recorder.levels', {}, 1)).toThrow(/no host yet/u)
  })
})
