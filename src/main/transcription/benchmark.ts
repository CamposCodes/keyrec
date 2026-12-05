import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import { writeFileAtomic } from './service'

// Benchmark and hardware advisor (TRX-12, docs/plan/03-transcription.md sections 4 and 6). The
// benchmark transcribes a 30 s clip with the `base` model and measures the real-time factor (RTF =
// processing time / audio length). The advisor turns that RTF, the compute backend and the RAM into
// the model to recommend, aiming at the targets of section 6:
//
//   hardware                            model                 target RTF
//   Apple Silicon (Metal), NVIDIA       large-v3-turbo        <= 0.10
//   8-core x64 CPU, AVX2                large-v3-turbo-q5_0   <= 0.5
//   4-core low-end CPU                  base-q5_1             <= 0.3
//
// The `base` RTF predicts the others with the rough cost of each model against `base` (the
// MODEL_COST factors below). The recommendation is the biggest model whose predicted RTF meets the
// target of its row and whose RAM fits in half of the machine's memory. It is cached in a JSON file
// keyed by the hardware, so the benchmark runs once per machine and whisper build.

export interface HardwareProfile {
  readonly backend: 'gpu' | 'cpu'
  readonly cores: number
  readonly ramGB: number
}

export interface Recommendation {
  readonly model: string
  /** The predicted RTF of the recommended model. */
  readonly predictedRtf: number
  readonly reason: 'gpu' | 'fast-cpu' | 'mid-cpu' | 'low-end'
}

/** The rows of the advisor, best first. `cost` is the RTF of the model against `base`. */
export const ADVISOR_TABLE = [
  { model: 'large-v3-turbo', cost: 8, ramGB: 2.5, targetRtf: 0.1, gpuOnly: true, reason: 'gpu' },
  {
    model: 'large-v3-turbo-q5_0',
    cost: 6,
    ramGB: 1.2,
    targetRtf: 0.5,
    gpuOnly: false,
    reason: 'fast-cpu',
  },
  { model: 'small', cost: 3, ramGB: 1.0, targetRtf: 0.4, gpuOnly: false, reason: 'mid-cpu' },
  { model: 'base-q5_1', cost: 0.8, ramGB: 0.5, targetRtf: 0.3, gpuOnly: false, reason: 'low-end' },
] as const

/** The RTF of a run: elapsed time over audio length. */
export function realTimeFactor(elapsedMs: number, audioMs: number): number {
  if (audioMs <= 0) return Number.POSITIVE_INFINITY
  return Math.max(0, elapsedMs) / audioMs
}

/** The model to recommend for a measured `base` RTF on this hardware. */
export function recommendModel(baseRtf: number, hardware: HardwareProfile): Recommendation {
  const ramBudget = hardware.ramGB / 2
  for (const row of ADVISOR_TABLE) {
    if (row.gpuOnly && hardware.backend !== 'gpu') continue
    if (row.ramGB > ramBudget) continue
    if (row.reason === 'fast-cpu' && hardware.backend === 'cpu' && hardware.cores < 8) continue
    const predicted = baseRtf * row.cost
    if (predicted <= row.targetRtf) {
      return { model: row.model, predictedRtf: predicted, reason: row.reason }
    }
  }
  const last = ADVISOR_TABLE[3]
  return { model: last.model, predictedRtf: baseRtf * last.cost, reason: last.reason }
}

const cacheSchema = z.object({
  version: z.literal(1),
  key: z.string(),
  baseRtf: z.number().min(0),
  recommendation: z.object({
    model: z.string(),
    predictedRtf: z.number(),
    reason: z.enum(['gpu', 'fast-cpu', 'mid-cpu', 'low-end']),
  }),
  measuredAt: z.number(),
})

export type AdvisorCache = z.infer<typeof cacheSchema>

/** What identifies a machine and build for the cache. */
export function hardwareKey(hardware: HardwareProfile, whisperVersion: string): string {
  return `${whisperVersion}|${hardware.backend}|${String(hardware.cores)}|${String(Math.round(hardware.ramGB))}`
}

export interface AdvisorOptions {
  readonly cacheFile: string
  readonly hardware: HardwareProfile
  readonly whisperVersion: string
  /** Runs the 30 s clip with `base` and resolves with the elapsed ms and the audio length in ms. */
  readonly runBenchmark: () => Promise<{ elapsedMs: number; audioMs: number }>
  readonly now?: () => number
}

/** The cached recommendation for this machine, or a fresh benchmark that is then cached. */
export async function adviseModel(options: AdvisorOptions): Promise<AdvisorCache> {
  const key = hardwareKey(options.hardware, options.whisperVersion)
  try {
    const cached = cacheSchema.parse(JSON.parse(await readFile(options.cacheFile, 'utf8')))
    if (cached.key === key) return cached
  } catch {
    // No cache, or another machine's: measure.
  }
  const { elapsedMs, audioMs } = await options.runBenchmark()
  const baseRtf = realTimeFactor(elapsedMs, audioMs)
  const result: AdvisorCache = {
    version: 1,
    key,
    baseRtf,
    recommendation: recommendModel(baseRtf, options.hardware),
    measuredAt: (options.now ?? Date.now)(),
  }
  await mkdir(dirname(options.cacheFile), { recursive: true })
  await writeFileAtomic(options.cacheFile, `${JSON.stringify(result, null, 2)}\n`)
  return result
}
