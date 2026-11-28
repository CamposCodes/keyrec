import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LevelEmitter, attachMeters, type LevelReading } from './meter'
import { METER_MAX_RATE_HZ, METER_PROCESSOR_NAME, METER_STOP_MESSAGE, MIN_DBFS } from './meter-core'

function reading(rms: number, peak = rms): LevelReading {
  return { rms, peak }
}

/** Fake timers also drive Date.now(), so emissions can be stamped in milliseconds since setup. */
function emissionsOf<K extends string>(
  keys: readonly K[],
): {
  emitter: LevelEmitter<K>
  calls: { at: number; levels: Readonly<Record<K, LevelReading>> }[]
} {
  const start = Date.now()
  const calls: { at: number; levels: Readonly<Record<K, LevelReading>> }[] = []
  const emitter = new LevelEmitter(keys, (levels) => {
    calls.push({ at: Date.now() - start, levels })
  })
  return { emitter, calls }
}

function gapsBetween(times: readonly number[]): number[] {
  return times.slice(1).map((time, index) => time - (times[index] ?? 0))
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('LevelEmitter rate', () => {
  it('emits at most 20 times a second, however fast the readings arrive', () => {
    const { emitter, calls } = emissionsOf(['mic'])

    // A reading every millisecond for 3 seconds: 50 times what the cap allows.
    for (let ms = 0; ms < 3000; ms++) {
      emitter.push('mic', reading(-20))
      vi.advanceTimersByTime(1)
    }

    const times = calls.map((call) => call.at)
    // The rule: no two emissions closer than 50 ms. It implies at most 20 in any second.
    for (const gap of gapsBetween(times))
      expect(gap).toBeGreaterThanOrEqual(1000 / METER_MAX_RATE_HZ)
    for (const start of times) {
      const inThatSecond = times.filter((time) => time >= start && time < start + 1000)
      expect(inThatSecond.length).toBeLessThanOrEqual(METER_MAX_RATE_HZ)
    }
    // And a steady flood runs it at the cap: one emission every 50 ms, the first at once.
    expect(times.filter((time) => time < 3000)).toHaveLength(3 * METER_MAX_RATE_HZ)
  })

  it('keeps to 20 a second for several sources together, not 20 each', () => {
    const { emitter, calls } = emissionsOf(['mic', 'system'])

    for (let ms = 0; ms < 2000; ms++) {
      emitter.push('mic', reading(-20))
      emitter.push('system', reading(-30))
      vi.advanceTimersByTime(1)
    }

    const times = calls.map((call) => call.at)
    for (const gap of gapsBetween(times))
      expect(gap).toBeGreaterThanOrEqual(1000 / METER_MAX_RATE_HZ)
    expect(times.filter((time) => time < 2000)).toHaveLength(2 * METER_MAX_RATE_HZ)
  })

  it('passes readings straight through when they already arrive slower than the cap', () => {
    const { emitter, calls } = emissionsOf(['mic'])

    // The processor's own cadence: 19 blocks of 128 frames at 48 kHz, about 50.67 ms.
    for (let reading_ = 0; reading_ < 100; reading_++) {
      emitter.push('mic', reading(-20 - reading_))
      vi.advanceTimersByTime(51)
    }

    expect(calls).toHaveLength(100)
    // Each went out on arrival, with nothing folded into it.
    expect(calls.map((call) => call.at)).toEqual(Array.from({ length: 100 }, (_, i) => i * 51))
    expect(calls.map((call) => call.levels.mic.rms)).toEqual(
      Array.from({ length: 100 }, (_, i) => -20 - i),
    )
  })

  it('emits a first reading at once, with no delay', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(-20, -12))
    expect(calls).toEqual([{ at: 0, levels: { mic: reading(-20, -12) } }])
  })

  it('emits nothing until a reading arrives', () => {
    const { calls } = emissionsOf(['mic'])
    vi.advanceTimersByTime(5000)
    expect(calls).toHaveLength(0)
  })

  it('goes quiet again once nothing arrives: no timer is left running', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(-20))
    vi.advanceTimersByTime(50)
    expect(vi.getTimerCount()).toBe(0)
    expect(calls).toHaveLength(1)
  })

  it('sends a reading that finds it idle at once, even right after the cooldown ended', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(-20))
    vi.advanceTimersByTime(1000)
    emitter.push('mic', reading(-25))
    expect(calls.map((call) => call.at)).toEqual([0, 1000])
  })
})

describe('LevelEmitter folding', () => {
  it('folds the readings of one cooldown into one: RMS as mean power, peak as maximum', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(-20, -20)) // goes out at once and starts the cooldown
    vi.advanceTimersByTime(10)
    emitter.push('mic', reading(-20, -30))
    vi.advanceTimersByTime(10)
    emitter.push('mic', reading(-20, -6))
    vi.advanceTimersByTime(10)
    emitter.push('mic', reading(-10, -15))
    vi.advanceTimersByTime(20)

    expect(calls).toHaveLength(2)
    const folded = calls[1]
    expect(folded?.at).toBe(50)
    // Mean of 0.01, 0.01 and 0.1 is 0.04, which is -13.98 dB. Averaging the dB values would give -16.67.
    expect(folded?.levels.mic.rms).toBeCloseTo(10 * Math.log10(0.04), 6)
    expect(folded?.levels.mic.peak).toBe(-6)
  })

  it('sends a lone reading from a cooldown exactly as it came, with no rounding from the fold', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(-20))
    vi.advanceTimersByTime(10)
    emitter.push('mic', reading(-17.123456789, -9.87654321))
    vi.advanceTimersByTime(40)
    expect(calls[1]?.levels.mic).toEqual(reading(-17.123456789, -9.87654321))
  })

  it('turns a burst delivered in one go into one emission, not one per reading', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(-20))
    vi.advanceTimersByTime(200) // the page was busy: nothing arrived, then everything did
    for (let i = 0; i < 4; i++) emitter.push('mic', reading(-20 - i, -20 + i))

    // The first of the burst finds it idle and goes out at once, the other three wait together.
    expect(calls.map((call) => call.at)).toEqual([0, 200])
    vi.advanceTimersByTime(50)
    expect(calls.map((call) => call.at)).toEqual([0, 200, 250])
    // The three that waited: RMS -21, -22, -23 dBFS and peak -19, -18, -17 dBFS.
    const meanPower = [-21, -22, -23].reduce((sum, db) => sum + 10 ** (db / 10), 0) / 3
    expect(calls[2]?.levels.mic.rms).toBeCloseTo(10 * Math.log10(meanPower), 6)
    expect(calls[2]?.levels.mic.peak).toBe(-17)
  })

  it('never loses a clip: the peak of a folded reading is the highest peak', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(-40, -40))
    for (const peak of [-30, 3, -25]) emitter.push('mic', reading(-30, peak))
    vi.advanceTimersByTime(50)
    expect(calls[1]?.levels.mic.peak).toBe(3)
  })

  it('stays finite when silent windows are folded in', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(MIN_DBFS))
    emitter.push('mic', reading(MIN_DBFS))
    emitter.push('mic', reading(MIN_DBFS))
    vi.advanceTimersByTime(50)
    expect(calls[1]?.levels.mic.rms).toBeCloseTo(MIN_DBFS, 6)
  })
})

describe('LevelEmitter sources', () => {
  it('starts every source at silence, so the first emission has all of them', () => {
    const { emitter, calls } = emissionsOf(['mic', 'system'])
    emitter.push('mic', reading(-20, -10))
    expect(calls[0]?.levels).toEqual({ mic: reading(-20, -10), system: reading(MIN_DBFS) })
  })

  it('keeps a source at its last level while it sends nothing new', () => {
    const { emitter, calls } = emissionsOf(['mic', 'system'])
    emitter.push('system', reading(-30, -25))
    vi.advanceTimersByTime(50)
    emitter.push('mic', reading(-20))
    vi.advanceTimersByTime(50)
    emitter.push('mic', reading(-21))

    expect(calls.map((call) => call.levels)).toEqual([
      { mic: reading(MIN_DBFS), system: reading(-30, -25) },
      { mic: reading(-20), system: reading(-30, -25) },
      { mic: reading(-21), system: reading(-30, -25) },
    ])
  })

  it('hands out a fresh object each time, so a consumer can keep what it was given', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(-20))
    vi.advanceTimersByTime(50)
    emitter.push('mic', reading(-30))
    expect(calls[0]?.levels).toEqual({ mic: reading(-20) })
    expect(calls[1]?.levels).toEqual({ mic: reading(-30) })
    expect(calls[0]?.levels).not.toBe(calls[1]?.levels)
  })
})

describe('LevelEmitter dispose and failures', () => {
  it('cancels the pending emission and ignores later readings', () => {
    const { emitter, calls } = emissionsOf(['mic'])
    emitter.push('mic', reading(-20))
    emitter.push('mic', reading(-21)) // waiting for the cooldown to end

    emitter.dispose()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(1000)
    emitter.push('mic', reading(-22))
    vi.advanceTimersByTime(1000)

    expect(calls).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('may be disposed twice', () => {
    const { emitter } = emissionsOf(['mic'])
    emitter.dispose()
    expect(() => {
      emitter.dispose()
    }).not.toThrow()
  })

  it('stays within the rate when the callback throws', () => {
    let throwing = true
    const calls: number[] = []
    const emitter = new LevelEmitter(['mic'], () => {
      calls.push(Date.now())
      if (throwing) throw new Error('consumer failed')
    })

    expect(() => {
      emitter.push('mic', reading(-20))
    }).toThrow('consumer failed')
    throwing = false
    emitter.push('mic', reading(-21)) // inside the cooldown: it must not go out at once
    expect(calls).toHaveLength(1)

    vi.advanceTimersByTime(50)
    expect(calls).toHaveLength(2)
  })
})

describe('attachMeters', () => {
  /** Stands in for the AudioWorkletNode of a meter. */
  class FakeNode {
    static created: FakeNode[] = []
    /** The node number (1-based) whose constructor throws, as when the context has been closed. */
    static failAt: number | undefined
    readonly context: unknown
    readonly name: string
    readonly options: unknown
    readonly port = {
      onmessage: null as ((event: { data: unknown }) => void) | null,
      postMessage: vi.fn<(message: unknown) => void>(),
    }
    onprocessorerror: ((event: { message: string; error: unknown }) => void) | null = null

    constructor(context: unknown, name: string, options: unknown) {
      if (FakeNode.created.length + 1 === FakeNode.failAt) throw new Error('node creation failed')
      this.context = context
      this.name = name
      this.options = options
      FakeNode.created.push(this)
    }

    /** What the processor does: post a message to the window. */
    receive(data: unknown): void {
      this.port.onmessage?.({ data })
    }
  }

  function fakeSource(): {
    connect: ReturnType<typeof vi.fn>
    disconnect: ReturnType<typeof vi.fn>
  } {
    return { connect: vi.fn(), disconnect: vi.fn() }
  }

  function fakeContext(): {
    context: BaseAudioContext
    addModule: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>
  } {
    const addModule = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined)
    const context = { audioWorklet: { addModule } } as unknown as BaseAudioContext
    return { context, addModule }
  }

  function asNode(source: ReturnType<typeof fakeSource>): AudioNode {
    return source as unknown as AudioNode
  }

  function nodeAt(index: number): FakeNode {
    const node = FakeNode.created[index]
    if (node === undefined) throw new Error(`no meter node ${String(index)}`)
    return node
  }

  beforeEach(() => {
    FakeNode.created = []
    FakeNode.failAt = undefined
    vi.stubGlobal('AudioWorkletNode', FakeNode)
  })

  it('loads the processor module once, from the bundled URL unless told otherwise', async () => {
    const { context, addModule } = fakeContext()
    await attachMeters(context, { mic: asNode(fakeSource()) }, vi.fn())
    expect(addModule).toHaveBeenCalledTimes(1)
    expect(addModule).toHaveBeenCalledWith(expect.any(String))

    const other = fakeContext()
    await attachMeters(other.context, { mic: asNode(fakeSource()) }, vi.fn(), {
      moduleUrl: '/elsewhere/processor.js',
    })
    expect(other.addModule).toHaveBeenCalledWith('/elsewhere/processor.js')
  })

  it('makes one output-less meter node per source and feeds it from that source', async () => {
    const { context } = fakeContext()
    const mic = fakeSource()
    const system = fakeSource()
    await attachMeters(context, { mic: asNode(mic), system: asNode(system) }, vi.fn())

    expect(FakeNode.created).toHaveLength(2)
    for (const node of FakeNode.created) {
      expect(node.context).toBe(context)
      expect(node.name).toBe(METER_PROCESSOR_NAME)
      expect(node.options).toEqual({ numberOfInputs: 1, numberOfOutputs: 0 })
    }
    expect(mic.connect).toHaveBeenCalledExactlyOnceWith(nodeAt(0))
    expect(system.connect).toHaveBeenCalledExactlyOnceWith(nodeAt(1))
  })

  it('reports each meter under the key of its source', async () => {
    const { context } = fakeContext()
    const onLevels = vi.fn<(levels: Readonly<Record<'mic' | 'system', LevelReading>>) => void>()
    await attachMeters(
      context,
      { mic: asNode(fakeSource()), system: asNode(fakeSource()) },
      onLevels,
    )

    nodeAt(1).receive(reading(-30, -22))
    expect(onLevels).toHaveBeenLastCalledWith({ mic: reading(MIN_DBFS), system: reading(-30, -22) })
    vi.advanceTimersByTime(50)
    nodeAt(0).receive(reading(-18, -9))
    expect(onLevels).toHaveBeenLastCalledWith({ mic: reading(-18, -9), system: reading(-30, -22) })
  })

  it('ignores a message that is not a reading', async () => {
    const { context } = fakeContext()
    const onLevels = vi.fn()
    await attachMeters(context, { mic: asNode(fakeSource()) }, onLevels)

    for (const junk of [null, undefined, 42, 'hello', {}, { rms: 'loud', peak: 1 }]) {
      nodeAt(0).receive(junk)
    }
    expect(onLevels).not.toHaveBeenCalled()
  })

  it('keeps all meters together within 20 emissions a second', async () => {
    const { context } = fakeContext()
    const emissions: number[] = []
    const start = Date.now()
    await attachMeters(context, { mic: asNode(fakeSource()), system: asNode(fakeSource()) }, () => {
      emissions.push(Date.now() - start)
    })

    // Both processors post every 20 ms for 2 seconds.
    for (let ms = 0; ms < 2000; ms += 20) {
      nodeAt(0).receive(reading(-20))
      nodeAt(1).receive(reading(-30))
      vi.advanceTimersByTime(20)
    }

    for (const gap of gapsBetween(emissions))
      expect(gap).toBeGreaterThanOrEqual(1000 / METER_MAX_RATE_HZ)
    expect(emissions.filter((time) => time < 2000).length).toBeLessThanOrEqual(
      2 * METER_MAX_RATE_HZ,
    )
  })

  it('disposes: stops the processors, lets go of the sources, and goes silent', async () => {
    const { context } = fakeContext()
    const onLevels = vi.fn()
    const mic = fakeSource()
    const system = fakeSource()
    const meters = await attachMeters(
      context,
      { mic: asNode(mic), system: asNode(system) },
      onLevels,
    )
    nodeAt(0).receive(reading(-20))
    nodeAt(1).receive(reading(-20)) // waiting for the cooldown to end
    onLevels.mockClear()

    meters.dispose()

    for (const [index, source] of [mic, system].entries()) {
      expect(nodeAt(index).port.postMessage).toHaveBeenCalledExactlyOnceWith(METER_STOP_MESSAGE)
      expect(nodeAt(index).port.onmessage).toBeNull()
      expect(nodeAt(index).onprocessorerror).toBeNull()
      expect(source.disconnect).toHaveBeenCalledExactlyOnceWith(nodeAt(index))
    }
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(1000)
    expect(onLevels).not.toHaveBeenCalled()
  })

  it('may be disposed twice, and the second time does nothing', async () => {
    const { context } = fakeContext()
    const mic = fakeSource()
    const meters = await attachMeters(context, { mic: asNode(mic) }, vi.fn())
    meters.dispose()
    meters.dispose()
    expect(mic.disconnect).toHaveBeenCalledTimes(1)
    expect(nodeAt(0).port.postMessage).toHaveBeenCalledTimes(1)
  })

  it('disposes quietly when the caller already disconnected the source', async () => {
    const { context } = fakeContext()
    const mic = fakeSource()
    mic.disconnect.mockImplementation(() => {
      throw new DOMException('the nodes are not connected', 'InvalidAccessError')
    })
    const meters = await attachMeters(context, { mic: asNode(mic) }, vi.fn())
    expect(() => {
      meters.dispose()
    }).not.toThrow()
  })

  it('does not hide any other failure while disposing', async () => {
    const { context } = fakeContext()
    const mic = fakeSource()
    mic.disconnect.mockImplementation(() => {
      throw new Error('something else broke')
    })
    const meters = await attachMeters(context, { mic: asNode(mic) }, vi.fn())
    expect(() => {
      meters.dispose()
    }).toThrow('something else broke')
  })

  it('tells onError when a processor fails, naming the meter and keeping the cause', async () => {
    const { context } = fakeContext()
    const onError = vi.fn<(error: Error) => void>()
    await attachMeters(
      context,
      { mic: asNode(fakeSource()), system: asNode(fakeSource()) },
      vi.fn(),
      {
        onError,
      },
    )

    const cause = new Error('process() threw')
    nodeAt(1).onprocessorerror?.({ message: 'boom', error: cause })

    expect(onError).toHaveBeenCalledTimes(1)
    const [error] = onError.mock.calls[0] ?? []
    expect(error?.message).toBe('meter "system" failed: boom')
    expect(error?.cause).toBe(cause)
  })

  it('copes with a processor failing when nobody asked to hear about it', async () => {
    const { context } = fakeContext()
    await attachMeters(context, { mic: asNode(fakeSource()) }, vi.fn())
    expect(() => nodeAt(0).onprocessorerror?.({ message: 'boom', error: undefined })).not.toThrow()
  })

  it('rejects when the processor module cannot be loaded, and attaches nothing', async () => {
    const { context, addModule } = fakeContext()
    addModule.mockRejectedValue(new Error('blocked by the Content-Security-Policy'))
    const mic = fakeSource()

    await expect(attachMeters(context, { mic: asNode(mic) }, vi.fn())).rejects.toThrow(
      'blocked by the Content-Security-Policy',
    )
    expect(FakeNode.created).toHaveLength(0)
    expect(mic.connect).not.toHaveBeenCalled()
  })

  it('releases the meters it made when a later one cannot be created', async () => {
    const { context } = fakeContext()
    const mic = fakeSource()
    const system = fakeSource()
    FakeNode.failAt = 2

    await expect(
      attachMeters(context, { mic: asNode(mic), system: asNode(system) }, vi.fn()),
    ).rejects.toThrow('node creation failed')

    expect(FakeNode.created).toHaveLength(1)
    expect(nodeAt(0).port.postMessage).toHaveBeenCalledExactlyOnceWith(METER_STOP_MESSAGE)
    expect(mic.disconnect).toHaveBeenCalledExactlyOnceWith(nodeAt(0))
    expect(system.connect).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('releases a meter whose source refuses to connect', async () => {
    const { context } = fakeContext()
    const mic = fakeSource()
    mic.connect.mockImplementation(() => {
      throw new DOMException('different context', 'InvalidAccessError')
    })

    await expect(attachMeters(context, { mic: asNode(mic) }, vi.fn())).rejects.toThrow(
      'different context',
    )
    expect(nodeAt(0).port.postMessage).toHaveBeenCalledExactlyOnceWith(METER_STOP_MESSAGE)
  })

  it('has nothing to do for no sources', async () => {
    const { context } = fakeContext()
    const meters = await attachMeters(context, {}, vi.fn())
    expect(FakeNode.created).toHaveLength(0)
    expect(() => {
      meters.dispose()
    }).not.toThrow()
  })
})
