import { readFile } from 'node:fs/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { adviseModel, realTimeFactor, recommendModel, type HardwareProfile } from './benchmark'

// TRX-12: the recommendation table with fixed RTF inputs (docs/plan/03 section 6), and the cache.

const gpu: HardwareProfile = { backend: 'gpu', cores: 8, ramGB: 16 }
const fastCpu: HardwareProfile = { backend: 'cpu', cores: 8, ramGB: 16 }
const lowEnd: HardwareProfile = { backend: 'cpu', cores: 4, ramGB: 4 }

describe('recommendModel', () => {
  it.each([
    [gpu, 0.01, 'large-v3-turbo'],
    [gpu, 0.05, 'large-v3-turbo-q5_0'],
    [fastCpu, 0.01, 'large-v3-turbo-q5_0'],
    [fastCpu, 0.08, 'large-v3-turbo-q5_0'],
    [fastCpu, 0.1, 'small'],
    [fastCpu, 0.2, 'base-q5_1'],
    [lowEnd, 0.01, 'small'],
    [lowEnd, 0.3, 'base-q5_1'],
    [{ backend: 'cpu', cores: 2, ramGB: 1 }, 2, 'base-q5_1'],
  ] as const)('%o at base RTF %d recommends %s', (hardware, rtf, model) => {
    expect(recommendModel(rtf, hardware).model).toBe(model)
  })

  it('does not recommend a model the RAM cannot hold', () => {
    expect(recommendModel(0.001, { backend: 'gpu', cores: 8, ramGB: 4 }).model).not.toBe(
      'large-v3-turbo',
    )
  })

  it('meets the target of the row it picks', () => {
    const pick = recommendModel(0.01, gpu)
    expect(pick.predictedRtf).toBeLessThanOrEqual(0.1)
  })
})

describe('realTimeFactor', () => {
  it('is elapsed over audio length', () => {
    expect(realTimeFactor(3_000, 30_000)).toBe(0.1)
    expect(realTimeFactor(1, 0)).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('adviseModel', () => {
  const dirs: string[] = []
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
  })

  it('measures once and caches the answer per machine', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'keyrec-advisor-'))
    dirs.push(dir)
    const cacheFile = join(dir, 'sub', 'advisor.json')
    const runBenchmark = vi.fn(() => Promise.resolve({ elapsedMs: 300, audioMs: 30_000 }))
    const first = await adviseModel({
      cacheFile,
      hardware: gpu,
      whisperVersion: '1.9.6',
      runBenchmark,
    })
    expect(first.recommendation.model).toBe('large-v3-turbo')
    const again = await adviseModel({
      cacheFile,
      hardware: gpu,
      whisperVersion: '1.9.6',
      runBenchmark,
    })
    expect(again).toEqual(first)
    expect(runBenchmark).toHaveBeenCalledTimes(1)
    expect(JSON.parse(await readFile(cacheFile, 'utf8'))).toMatchObject({ baseRtf: 0.01 })
    await adviseModel({ cacheFile, hardware: lowEnd, whisperVersion: '1.9.6', runBenchmark })
    expect(runBenchmark).toHaveBeenCalledTimes(2)
  })
})
