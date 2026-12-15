import fs from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { CallLog } from '../../../src/main/testing/log'
import { Patches } from '../../../src/main/testing/patch'
import {
  FAULT_GRAMMAR,
  FaultRegistry,
  createFaultsHandle,
  fakeStatFs,
  formatFault,
  installStatfsFault,
  parseBytes,
  parseFault,
  type StatfsHost,
} from '../../../src/main/testing/seams/faults'

describe('parseFault', () => {
  it.each([
    ['enospc@chunk:5', { kind: 'enospc', chunk: 5 }],
    ['statfs:free=50MB', { kind: 'statfs', freeBytes: 50 * 1024 * 1024 }],
    ['statfs:free=4096', { kind: 'statfs', freeBytes: 4096 }],
    ['trackEnded@2000', { kind: 'trackEnded', afterMs: 2000 }],
    ['trackEnded@0', { kind: 'trackEnded', afterMs: 0 }],
    ['micEnded@1500', { kind: 'micEnded', afterMs: 1500 }],
    ['ffmpegFail:remux', { kind: 'ffmpegFail', job: 'remux' }],
    ['ffmpegFail:wav16k', { kind: 'ffmpegFail', job: 'wav16k' }],
    ['ffmpegFail:exportMp4', { kind: 'ffmpegFail', job: 'exportMp4' }],
    ['ffmpegFail:all', { kind: 'ffmpegFail', job: 'all' }],
    ['stopTimeout', { kind: 'stopTimeout' }],
    ['  stopTimeout  ', { kind: 'stopTimeout' }],
  ])('reads %s', (text, expected) => {
    expect(parseFault(text)).toEqual(expected)
  })

  it.each([
    'enospc',
    'enospc@chunk:',
    'enospc@chunk:x',
    'statfs:free=',
    'statfs:free=lots',
    'trackEnded@soon',
    'ffmpegFail:',
    'stop',
    '',
    'ENOSPC@chunk:1',
  ])('refuses %j and says what the faults are', (text) => {
    expect(() => parseFault(text)).toThrow(/enospc@chunk:N|size|ffmpeg jobs|not a fault/)
  })

  it('counts chunks from 1', () => {
    expect(() => parseFault('enospc@chunk:0')).toThrow(/from 1/)
  })

  it('names an unknown ffmpeg job', () => {
    expect(() => parseFault('ffmpegFail:transcode')).toThrow(
      /remux, recover, wav16k, exportMp4, probe, compressVp9, all/,
    )
  })

  it('has one line of grammar for every kind of fault', () => {
    expect(FAULT_GRAMMAR).toHaveLength(6)
  })

  it('formats a fault so that it parses back to the same thing', () => {
    for (const text of [
      'enospc@chunk:3',
      'statfs:free=1024',
      'trackEnded@750',
      'micEnded@250',
      'ffmpegFail:recover',
      'stopTimeout',
    ]) {
      expect(formatFault(parseFault(text))).toBe(text)
    }
  })
})

describe('parseBytes', () => {
  it.each([
    ['0', 0],
    ['1', 1],
    ['10B', 10],
    ['1KB', 1024],
    ['1 KiB', 1024],
    ['50MB', 50 * 1024 ** 2],
    ['2mib', 2 * 1024 ** 2],
    ['1.5GB', 1.5 * 1024 ** 3],
    ['1TB', 1024 ** 4],
  ])('%s is %d bytes', (text, bytes) => {
    expect(parseBytes(text)).toBe(bytes)
  })

  it.each(['', 'MB', '-5MB', '5 parsecs', '1e3'])('refuses %j', (text) => {
    expect(() => parseBytes(text)).toThrow(/is not a size/)
  })
})

describe('FaultRegistry', () => {
  it('starts with the faults of the config', () => {
    const registry = new FaultRegistry(['enospc@chunk:2', 'stopTimeout'])
    expect(registry.list()).toEqual(['enospc@chunk:2', 'stopTimeout'])
    expect(registry.enospcChunk()).toBe(2)
    expect(registry.stopTimeout()).toBe(true)
  })

  it('answers undefined for a fault that is not there', () => {
    const registry = new FaultRegistry()
    expect(registry.enospcChunk()).toBeUndefined()
    expect(registry.statfsFreeBytes()).toBeUndefined()
    expect(registry.trackEndedAfterMs()).toBeUndefined()
    expect(registry.micEndedAfterMs()).toBeUndefined()
    expect(registry.ffmpegFailJob()).toBeUndefined()
    expect(registry.stopTimeout()).toBe(false)
  })

  it('holds one fault per kind: a second one replaces the first', () => {
    const registry = new FaultRegistry(['enospc@chunk:2'])
    registry.add('enospc@chunk:9')
    expect(registry.list()).toEqual(['enospc@chunk:9'])
  })

  it('removes a kind or everything, and says how many it removed', () => {
    const registry = new FaultRegistry(['enospc@chunk:2', 'statfs:free=1MB', 'stopTimeout'])
    expect(registry.remove('statfs')).toBe(1)
    expect(registry.remove('statfs')).toBe(0)
    expect(registry.remove()).toBe(2)
    expect(registry.list()).toEqual([])
  })

  it('tells a listener about every change', () => {
    const registry = new FaultRegistry()
    const listener = vi.fn()
    const stop = registry.onChange(listener)
    registry.add('stopTimeout')
    registry.remove('stopTimeout')
    stop()
    registry.add('stopTimeout')
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('rejects a bad fault without changing anything', () => {
    const registry = new FaultRegistry(['stopTimeout'])
    expect(() => registry.add('nonsense')).toThrow(/not a fault/)
    expect(registry.list()).toEqual(['stopTimeout'])
  })
})

describe('fakeStatFs', () => {
  it('reports the free space as blocks, whatever the unit asked', () => {
    const stats = fakeStatFs(50 * 1024 ** 2, false)
    expect(Number(stats.bavail) * Number(stats.bsize)).toBe(50 * 1024 ** 2)
    expect(stats.bfree).toBe(stats.bavail)
    expect(typeof stats.blocks).toBe('number')
  })

  it('gives bigints when asked', () => {
    const stats = fakeStatFs(8192, true)
    expect(typeof stats.bavail).toBe('bigint')
    expect(stats.bavail).toBe(2n)
  })
})

describe('installStatfsFault', () => {
  function makeHost(): StatfsHost & { calls: string[] } {
    const calls: string[] = []
    return {
      calls,
      statfsSync: vi.fn((path: unknown) => {
        calls.push(`sync ${String(path)}`)
        return { real: 'sync' }
      }),
      statfs: vi.fn((path: unknown, ...rest: unknown[]) => {
        calls.push(`callback ${String(path)}`)
        const callback = rest.at(-1) as (error: Error | null, stats: unknown) => void
        callback(null, { real: 'callback' })
      }),
      promises: {
        statfs: vi.fn((path: unknown) => {
          calls.push(`promise ${String(path)}`)
          return Promise.resolve({ real: 'promise' })
        }),
      },
    }
  }

  it('answers as before while no statfs fault is active', async () => {
    const host = makeHost()
    const registry = new FaultRegistry()
    installStatfsFault(host, registry, new Patches(), new CallLog())

    expect(host.statfsSync('/data')).toEqual({ real: 'sync' })
    expect(await host.promises.statfs('/data')).toEqual({ real: 'promise' })
    const viaCallback = await new Promise((resolve) => {
      host.statfs('/data', (_error: unknown, stats: unknown) => {
        resolve(stats)
      })
    })
    expect(viaCallback).toEqual({ real: 'callback' })
  })

  it('reports the configured free space in all three forms, for any path', async () => {
    const host = makeHost()
    const registry = new FaultRegistry(['statfs:free=50MB'])
    const log = new CallLog()
    installStatfsFault(host, registry, new Patches(), log)
    const free = (stats: unknown): number => {
      const value = stats as { bavail: number; bsize: number }
      return value.bavail * value.bsize
    }

    expect(free(host.statfsSync('/anywhere'))).toBe(50 * 1024 ** 2)
    expect(free(await host.promises.statfs('/anywhere'))).toBe(50 * 1024 ** 2)
    const stats = await new Promise((resolve) => {
      host.statfs('/anywhere', {}, (_error: unknown, answer: unknown) => {
        resolve(answer)
      })
    })
    expect(free(stats)).toBe(50 * 1024 ** 2)
    expect(host.calls).toEqual([]) // the real functions were not asked
    expect(log.list({ seam: 'faults', name: 'statfs' })).toHaveLength(3)
  })

  it('answers bigints when the caller asks for them', async () => {
    const host = makeHost()
    installStatfsFault(host, new FaultRegistry(['statfs:free=8192']), new Patches(), new CallLog())
    const stats = (await host.promises.statfs('/x', { bigint: true })) as { bavail: bigint }
    expect(stats.bavail).toBe(2n)
  })

  it('follows a fault that is added and removed while the app runs', () => {
    const host = makeHost()
    const registry = new FaultRegistry()
    installStatfsFault(host, registry, new Patches(), new CallLog())
    expect(host.statfsSync('/x')).toEqual({ real: 'sync' })
    registry.add('statfs:free=1MB')
    expect((host.statfsSync('/x') as { bavail: number }).bavail).toBe(256)
    registry.remove('statfs')
    expect(host.statfsSync('/x')).toEqual({ real: 'sync' })
  })

  it('puts the real functions back', () => {
    const host = makeHost()
    const originals = [host.statfs, host.statfsSync, host.promises.statfs]
    const patches = new Patches()
    installStatfsFault(host, new FaultRegistry(), patches, new CallLog())
    expect([host.statfs, host.statfsSync, host.promises.statfs]).not.toEqual(originals)
    patches.restoreAll()
    expect([host.statfs, host.statfsSync, host.promises.statfs]).toEqual(originals)
  })

  it('works on the real node:fs, and leaves it as it was', async () => {
    const before = [fs.statfs, fs.statfsSync, fs.promises.statfs]
    const patches = new Patches()
    const registry = new FaultRegistry(['statfs:free=3MB'])
    installStatfsFault(fs, registry, patches, new CallLog())
    const stats = await fs.promises.statfs('.')
    expect(stats.bavail * stats.bsize).toBe(3 * 1024 ** 2)
    expect(fs.statfsSync('.').bavail * fs.statfsSync('.').bsize).toBe(3 * 1024 ** 2)
    patches.restoreAll()
    expect([fs.statfs, fs.statfsSync, fs.promises.statfs]).toEqual(before)
    const real = await fs.promises.statfs('.')
    expect(real.bsize).toBeGreaterThan(0)
  })
})

describe('createFaultsHandle', () => {
  it('shows the faults to a test with null for the ones that are absent', () => {
    const registry = new FaultRegistry(['enospc@chunk:4'])
    const handle = createFaultsHandle(registry, new CallLog())
    expect(handle.list()).toEqual(['enospc@chunk:4'])
    expect(handle.enospcChunk()).toBe(4)
    expect(handle.statfsFreeBytes()).toBeNull()
    expect(handle.trackEndedAfterMs()).toBeNull()
    expect(handle.micEndedAfterMs()).toBeNull()
    expect(handle.ffmpegFailJob()).toBeNull()
    expect(handle.stopTimeout()).toBe(false)
    expect(handle.has('enospc')).toBe(true)
    expect(handle.tag).toContain('__KEYREC_TEST_SEAM__')
  })

  it('adds and removes faults and records it', () => {
    const log = new CallLog()
    const handle = createFaultsHandle(new FaultRegistry(), log)
    expect(handle.add(' trackEnded@1500 ')).toBe('trackEnded@1500')
    expect(handle.trackEndedAfterMs()).toBe(1500)
    expect(handle.remove('trackEnded')).toBe(1)
    expect(handle.add('micEnded@900')).toBe('micEnded@900')
    expect(handle.micEndedAfterMs()).toBe(900)
    expect(log.list({ seam: 'faults' }).map((entry) => entry.name)).toEqual([
      'add',
      'remove',
      'add',
    ])
  })
})
