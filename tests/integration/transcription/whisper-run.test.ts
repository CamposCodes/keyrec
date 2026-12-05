import { spawn, type ChildProcess } from 'node:child_process'
import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runWhisper, isCancelled } from '../../../src/main/transcription/whisper-run'
import { transcribeOnce } from '../../../src/main/transcription/transcribe-once'
import { MEDIA, stubLaunch } from '../../unit/stubs/helpers'
import { makeTmpDir } from '../helpers/tmpdir'

// TRX-09: one whisper-cli run against the stub of TEST-04 in each of its modes, with real processes.
// Cancelling must take the whole tree down in under 3 s, which is checked on the process id.

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function setup(mode: string, env: Record<string, string> = {}) {
  const dir = await makeTmpDir('keyrec-whisper-')
  const model = await dir.write('ggml-tiny.bin', 'not a real model')
  const wav = dir.join('audio-16k.wav')
  await copyFile(join(MEDIA, 'speech-16k-mono.wav'), wav)
  const launch = stubLaunch('whisper-cli', { mode, env: { STUB_SLOW_MS: '20000', ...env } })
  const args = ['-m', model, '-f', wav, '-l', 'auto', '-ojf', '-of', dir.join('out'), '-pp']
  const children: ChildProcess[] = []
  const spawnSpy = ((command: string, argv: string[], options: object) => {
    const child = spawn(command, argv, options)
    children.push(child)
    return child
  }) as unknown as typeof spawn
  return {
    dir,
    children,
    spawnSpy,
    whisper: {
      command: launch.command,
      args: [...launch.args, ...args],
      cwd: dir.path,
      env: launch.env,
    },
  }
}

describe('runWhisper with the whisper-cli stub', () => {
  it('ok: reads the progress, the language and the JSON', async () => {
    const { whisper, dir } = await setup('ok')
    const progress: number[] = []
    const segments: string[] = []
    const result = await runWhisper({
      whisper,
      outputBase: dir.join('out'),
      onProgress: (pct) => progress.push(pct),
      onSegment: (text) => segments.push(text),
    })
    expect(result.json.transcription.length).toBeGreaterThan(0)
    expect(result.detectedLanguage).toBe('en')
    expect(result.detectedLanguageProb).toBeCloseTo(0.977931)
    expect(progress.at(-1)).toBe(100)
    expect(segments.length).toBeGreaterThan(0)
  })

  it('maps the run into numbered segments (transcribeOnce)', async () => {
    const { whisper, dir } = await setup('ok')
    const stages: string[] = []
    const result = await transcribeOnce(
      { jobId: 'job-1', whisper, outputBase: dir.join('out') },
      (p) => stages.push(p.stage),
    )
    expect(stages[0]).toBe('loading-model')
    expect(stages).toContain('transcribing')
    expect(result.segments.map((segment) => segment.id)).toEqual(
      result.segments.map((_, index) => index),
    )
  })

  it('crash: fails with TRX_E_WHISPER_FAILED and says it crashed', async () => {
    const { whisper, dir } = await setup('crash')
    await expect(runWhisper({ whisper, outputBase: dir.join('out') })).rejects.toMatchObject({
      code: 'TRX_E_WHISPER_FAILED',
      details: expect.objectContaining({ exitCode: 139, crashed: true }) as unknown,
    })
  })

  it('badjson: fails with TRX_E_BAD_OUTPUT', async () => {
    const { whisper, dir } = await setup('badjson')
    await expect(runWhisper({ whisper, outputBase: dir.join('out') })).rejects.toMatchObject({
      code: 'TRX_E_BAD_OUTPUT',
    })
  })

  it('exit 0 without a file (unknown argument) is a failure', async () => {
    const { whisper, dir } = await setup('ok')
    await expect(
      runWhisper({
        whisper: { ...whisper, args: [...whisper.args, '--nope'] },
        outputBase: dir.join('out'),
      }),
    ).rejects.toMatchObject({ code: 'TRX_E_WHISPER_FAILED' })
  })

  it('a missing binary fails with TRX_E_BINARY_MISSING', async () => {
    const { whisper, dir } = await setup('ok')
    await expect(
      runWhisper({
        whisper: { ...whisper, command: dir.join('no-such-whisper-cli'), args: [] },
        outputBase: dir.join('out'),
      }),
    ).rejects.toMatchObject({ code: 'TRX_E_BINARY_MISSING' })
  })

  it.each(['slow', 'hang'])('%s: cancel kills the tree within 3 s', async (mode) => {
    const { whisper, dir, children, spawnSpy } = await setup(mode)
    const controller = new AbortController()
    let firstProgress!: () => void
    const progressed = new Promise<void>((resolve) => {
      firstProgress = resolve
    })
    const run = runWhisper({
      whisper,
      outputBase: dir.join('out'),
      signal: controller.signal,
      spawn: spawnSpy,
      onProgress: () => {
        firstProgress()
      },
    })
    await progressed
    const pid = children[0]?.pid
    expect(pid).toBeTypeOf('number')
    const started = Date.now()
    controller.abort()
    const error = await run.catch((e: unknown) => e)
    const elapsed = Date.now() - started
    expect(isCancelled(error)).toBe(true)
    expect(elapsed).toBeLessThan(3_000)
    expect(alive(pid as number)).toBe(false)
  })

  it('an already aborted signal starts nothing', async () => {
    const { whisper, dir, children, spawnSpy } = await setup('ok')
    const controller = new AbortController()
    controller.abort()
    await expect(
      runWhisper({
        whisper,
        outputBase: dir.join('out'),
        signal: controller.signal,
        spawn: spawnSpy,
      }),
    ).rejects.toSatisfy(isCancelled)
    expect(children).toHaveLength(0)
  })
})
