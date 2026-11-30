import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => '/the/app' } }))

import { KeyrecError } from '../../shared/errors'
import { createFfmpegService, getFfmpegService, setFfmpegService } from '../ffmpeg/service'
import type { FfmpegLocation } from '../ffmpeg/locate'
import { collectModules, DEFAULT_ORDER } from '../lifecycle'
import { createMemoryLogger, defaultHub, type LogRecord } from '../log'
import ffmpegModule from './ffmpeg'

let records: LogRecord[]
let detach: () => void

beforeEach(() => {
  records = []
  detach = defaultHub.addSink({
    write: (record) => {
      records.push(record)
    },
  })
  setFfmpegService(undefined)
})

afterEach(async () => {
  await ffmpegModule.dispose?.()
  setFfmpegService(undefined)
  detach()
})

const LOCATION: FfmpegLocation = {
  target: 'linux-x64',
  dir: '/resources/bin/linux-x64',
  ffmpeg: {
    source: 'bundled',
    launch: { command: '/resources/bin/linux-x64/ffmpeg', args: [], cwd: '/r', env: {} },
  },
  ffprobe: {
    source: 'bundled',
    launch: { command: '/resources/bin/linux-x64/ffprobe', args: [], cwd: '/r', env: {} },
  },
}

describe('the ffmpeg module', () => {
  it('is a main module that runs before the ones with the default order', () => {
    expect(ffmpegModule.name).toBe('ffmpeg')
    expect(ffmpegModule.order).toBeLessThan(DEFAULT_ORDER)
    expect(collectModules({ './modules/ffmpeg.ts': { default: ffmpegModule } })).toEqual([
      ffmpegModule,
    ])
  })

  it('looks for the programs when the app is ready, and logs where they are, without waiting for the answer', async () => {
    let answer: (location: FfmpegLocation) => void = () => undefined
    const locate = vi.fn(
      () =>
        new Promise<FfmpegLocation>((resolve) => {
          answer = resolve
        }),
    )
    setFfmpegService(
      createFfmpegService({
        locator: { locate, reset: () => undefined },
        log: createMemoryLogger('x').logger,
      }),
    )

    // `ready` returns at once: a hook that waits for the disk delays the window.
    expect(ffmpegModule.ready?.()).toBeUndefined()
    expect(locate).toHaveBeenCalledTimes(1)
    expect(records).toEqual([])

    answer(LOCATION)
    await vi.waitFor(() => {
      expect(records.find((record) => record.scope === 'ffmpeg')).toMatchObject({
        level: 'info',
        msg: 'ffmpeg is ready',
        data: { target: 'linux-x64' },
      })
    })
  })

  it('does not stop the app when the programs are missing: it logs the code and carries on', async () => {
    const missing = new KeyrecError('CAP_E_FFMPEG_MISSING', 'ffmpeg is missing')
    setFfmpegService(
      createFfmpegService({
        locator: { locate: () => Promise.reject(missing), reset: () => undefined },
        log: createMemoryLogger('x').logger,
      }),
    )

    expect(() => ffmpegModule.ready?.()).not.toThrow()

    await vi.waitFor(() => {
      expect(records.find((record) => record.level === 'error')).toMatchObject({
        scope: 'ffmpeg',
        code: 'CAP_E_FFMPEG_MISSING',
        msg: 'ffmpeg cannot be used: recordings cannot be finished',
      })
    })
  })

  it('shuts the service down when the app quits, and the next use makes a new one', async () => {
    const service = getFfmpegService()
    const dispose = vi.spyOn(service, 'dispose')

    await ffmpegModule.dispose?.()

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(getFfmpegService()).not.toBe(service)
  })

  it('can be disposed when nothing was started, and twice', async () => {
    await expect(Promise.resolve(ffmpegModule.dispose?.())).resolves.toBeUndefined()
    await expect(Promise.resolve(ffmpegModule.dispose?.())).resolves.toBeUndefined()
  })
})
