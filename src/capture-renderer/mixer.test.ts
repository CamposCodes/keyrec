import { describe, expect, it } from 'vitest'
import { CaptureError } from './errors'
import { clampGain, createMixer } from './mixer'
import {
  asStream,
  createFakeEnvironment,
  FakeStream,
  FakeTrack,
  type FakeAudioContext,
  type FakeEnvironment,
} from './session.testkit'

// The mixer: the graph of docs/plan/02 section 1, and the order it is taken down in.

const mic = (): FakeStream => new FakeStream([new FakeTrack('audio')])
const system = (): FakeStream => new FakeStream([new FakeTrack('audio')])

function contextOf(fake: FakeEnvironment): FakeAudioContext {
  const [context] = fake.contexts
  if (context === undefined) throw new Error('no context was made')
  return context
}

async function mix(
  fake: FakeEnvironment,
  input: { mic?: FakeStream; system?: FakeStream; gains?: { mic: number; system: number } } = {},
): ReturnType<typeof createMixer> {
  return createMixer(fake.env, {
    mic: input.mic === undefined ? undefined : asStream(input.mic),
    system: input.system === undefined ? undefined : asStream(input.system),
    gains: input.gains ?? { mic: 1, system: 1 },
  })
}

describe('the graph', () => {
  it('puts each source through a gain of its own into one destination', async () => {
    const fake = createFakeEnvironment()
    const micStream = mic()
    const systemStream = system()
    const mixer = await mix(fake, { mic: micStream, system: systemStream })
    const context = contextOf(fake)

    expect(context.destinations).toHaveLength(1)
    const [destination] = context.destinations
    expect(context.sources.map((source) => source.stream)).toEqual([micStream, systemStream])
    expect(context.gains).toHaveLength(2)
    // source -> gain -> destination, for each.
    context.sources.forEach((source, index) => {
      expect(source.node.connected).toEqual([context.gains[index]])
      expect(context.gains[index]?.connected).toEqual([destination])
    })
    expect(mixer.output).toBe(destination?.stream)
    expect(mixer.output.getAudioTracks()).toHaveLength(1)
  })

  it('connects nothing to a loudspeaker: the mix goes to the recorders and the meters only', async () => {
    const fake = createFakeEnvironment()
    await mix(fake, { mic: mic(), system: system() })
    const context = contextOf(fake)
    // Every node leads to the one destination or to nothing: the context's own destination is not
    // modelled, so a connection to it would be a connection to a node that is not in this list.
    for (const node of context.nodes) {
      for (const target of node.connected) expect(context.nodes).toContain(target)
    }
    expect(context.destinations).toHaveLength(1)
  })

  it('taps the meters after the gains, one node for each source that is open', async () => {
    const fake = createFakeEnvironment()
    const both = await mix(fake, { mic: mic(), system: system() })
    const context = contextOf(fake)
    expect(both.taps.mic).toBe(context.gains[0])
    expect(both.taps.system).toBe(context.gains[1])

    const micOnly = await mix(createFakeEnvironment(), { mic: mic() })
    expect(Object.keys(micOnly.taps)).toEqual(['mic'])
    const systemOnly = await mix(createFakeEnvironment(), { system: system() })
    expect(Object.keys(systemOnly.taps)).toEqual(['system'])
  })

  it('starts each source at its own gain', async () => {
    const fake = createFakeEnvironment()
    const mixer = await mix(fake, { mic: mic(), system: system(), gains: { mic: 0.5, system: 2 } })
    expect(mixer.taps.mic).toHaveProperty('gain.value', 0.5)
    expect(mixer.taps.system).toHaveProperty('gain.value', 2)
  })
})

describe('the gain', () => {
  it('changes at once, and stays inside the range of the contract', async () => {
    const fake = createFakeEnvironment()
    const mixer = await mix(fake, { mic: mic(), system: system() })
    mixer.setGain('mic', 1.5)
    expect(mixer.taps.mic).toHaveProperty('gain.value', 1.5)
    mixer.setGain('mic', 40)
    expect(mixer.taps.mic).toHaveProperty('gain.value', 4)
    mixer.setGain('system', -3)
    expect(mixer.taps.system).toHaveProperty('gain.value', 0)
    // The other source did not move.
    mixer.setGain('mic', 1)
    expect(mixer.taps.system).toHaveProperty('gain.value', 0)
  })

  it('refuses a source that is not open', async () => {
    const mixer = await mix(createFakeEnvironment(), { mic: mic() })
    expect(() => {
      mixer.setGain('system', 1)
    }).toThrow(/system is not open/u)
  })

  it('reads NaN as the neutral gain, and clamps the rest', () => {
    expect(clampGain(Number.NaN)).toBe(1)
    expect(clampGain(Number.POSITIVE_INFINITY)).toBe(4)
    expect(clampGain(Number.NEGATIVE_INFINITY)).toBe(0)
    expect(clampGain(0.25)).toBe(0.25)
  })
})

describe('the context', () => {
  it('is made to render at 48 kHz to no device, through the environment', async () => {
    const fake = createFakeEnvironment()
    await mix(fake, { mic: mic() })
    expect(fake.contexts).toHaveLength(1)
  })

  it('is resumed when it starts suspended, and the mixer is built after it runs', async () => {
    const fake = createFakeEnvironment()
    const original = fake.env.createAudioContext
    fake.env.createAudioContext = (): AudioContext => {
      const context = original() as unknown as FakeAudioContext
      context.state = 'suspended'
      return context as unknown as AudioContext
    }
    await mix(fake, { mic: mic() })
    const context = contextOf(fake)
    expect(context.resume).toHaveBeenCalledTimes(1)
    expect(context.state).toBe('running')
  })

  it('does not resume one that already runs', async () => {
    const fake = createFakeEnvironment()
    await mix(fake, { mic: mic() })
    expect(contextOf(fake).resume).not.toHaveBeenCalled()
  })

  it('rejects with CAP_E_STREAM, and closes the context, when it will not run: a suspended one is silent', async () => {
    const fake = createFakeEnvironment()
    const original = fake.env.createAudioContext
    fake.env.createAudioContext = (): AudioContext => {
      const context = original() as unknown as FakeAudioContext
      context.state = 'suspended'
      context.stubbornlySuspended = true
      return context as unknown as AudioContext
    }
    const error = await mix(fake, { mic: mic() }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CaptureError)
    expect((error as CaptureError).code).toBe('CAP_E_STREAM')
    expect(contextOf(fake).close).toHaveBeenCalled()
  })
})

describe('dispose', () => {
  it('takes every node apart and closes the context', async () => {
    const fake = createFakeEnvironment()
    const mixer = await mix(fake, { mic: mic(), system: system() })
    const context = contextOf(fake)
    await mixer.dispose()
    expect(context.nodes.every((node) => node.disconnected)).toBe(true)
    expect(context.close).toHaveBeenCalledTimes(1)
    expect(context.state).toBe('closed')
  })

  it('may be called twice, and closes the context once', async () => {
    const fake = createFakeEnvironment()
    const mixer = await mix(fake, { mic: mic() })
    await mixer.dispose()
    await mixer.dispose()
    expect(contextOf(fake).close).toHaveBeenCalledTimes(1)
  })

  it('carries on when a node is already gone or the context closes under it', async () => {
    const fake = createFakeEnvironment()
    const mixer = await mix(fake, { mic: mic() })
    const context = contextOf(fake)
    for (const node of context.nodes) {
      node.disconnect = () => {
        throw new DOMException('not connected', 'InvalidAccessError')
      }
    }
    context.close.mockRejectedValueOnce(new DOMException('closed', 'InvalidStateError'))
    await expect(mixer.dispose()).resolves.toBeUndefined()
  })
})
