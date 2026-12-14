import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import ffmpegPin from '../../../resources/ffmpeg/VERSION.json'
import { makeTmpDir } from '../../integration/helpers/tmpdir'
import { FIXTURES, MEDIA, isAlive, lf, readCalls, runStub, startStub } from './helpers'

// The ffmpeg stub (TEST-04), one mode at a time, on every OS the CI runs. The jobs are the four of
// FfmpegService (CAP-07); the format of the `-progress` blocks, the banner and the failure messages are
// those of runs of the pinned build (resources/ffmpeg/VERSION.json) that are kept in tests/fixtures/ffmpeg
// and in the comments of tests/fixtures/bin/ffmpeg-stub.mjs.

// Starting a Node process takes a while on a Windows machine that is busy with something else.
vi.setConfig({ testTimeout: 30_000 })

const FFMPEG = join(FIXTURES, 'ffmpeg')
const SAMPLE_WEBM = join(MEDIA, 'sample.webm')
const TRUNCATED_WEBM = join(MEDIA, 'truncated.webm')
const read = (...parts: string[]): string => lf(readFileSync(join(...parts), 'utf8'))

interface Job {
  readonly job: 'remux' | 'recover' | 'wav16k' | 'exportMp4'
  readonly output: string
  /** The canned file the job hands back. */
  readonly source: string
  readonly durationUs: number
  readonly video: boolean
  /** The command line, as FfmpegService writes it, for an output path. */
  readonly args: (output: string) => string[]
}

const COMMON = ['-hide_banner', '-nostdin', '-y']
const PROGRESS = ['-progress', 'pipe:1', '-nostats']

const JOBS: readonly Job[] = [
  {
    job: 'remux',
    output: 'video.webm',
    source: join(MEDIA, 'sample.webm'),
    durationUs: 3_000_000,
    video: true,
    args: (output) => [...COMMON, '-i', SAMPLE_WEBM, '-c', 'copy', ...PROGRESS, output],
  },
  {
    job: 'recover',
    output: 'video.webm',
    source: join(MEDIA, 'sample.webm'),
    durationUs: 3_000_000,
    video: true,
    args: (output) => [
      ...COMMON,
      '-fflags',
      '+genpts+discardcorrupt',
      '-i',
      TRUNCATED_WEBM,
      '-c',
      'copy',
      ...PROGRESS,
      output,
    ],
  },
  {
    job: 'wav16k',
    output: 'audio-16k.wav',
    source: join(MEDIA, 'speech-16k-mono.wav'),
    durationUs: 11_000_000,
    video: false,
    args: (output) => [
      ...COMMON,
      '-i',
      SAMPLE_WEBM,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      ...PROGRESS,
      output,
    ],
  },
  {
    job: 'exportMp4',
    output: 'video.mp4',
    source: join(MEDIA, 'sample.mp4'),
    durationUs: 3_000_000,
    video: true,
    args: (output) => [
      ...COMMON,
      '-i',
      SAMPLE_WEBM,
      '-c:v',
      'libopenh264',
      '-c:a',
      'aac',
      '-movflags',
      '+faststart',
      ...PROGRESS,
      output,
    ],
  },
]

const VIDEO_KEYS = [
  'frame',
  'fps',
  'stream_0_0_q',
  'bitrate',
  'total_size',
  'out_time_us',
  'out_time_ms',
  'out_time',
  'dup_frames',
  'drop_frames',
  'speed',
  'progress',
]
const AUDIO_KEYS = VIDEO_KEYS.slice(3)

/** The `-progress` text as the blocks it holds, each a list of [key, value]. */
function blocksOf(text: string): [string, string][][] {
  const blocks: [string, string][][] = []
  let current: [string, string][] = []
  for (const line of text.split('\n').filter((entry) => entry !== '')) {
    const at = line.indexOf('=')
    current.push([line.slice(0, at), line.slice(at + 1)])
    if (line.startsWith('progress=')) {
      blocks.push(current)
      current = []
    }
  }
  return blocks
}

const valueOf = (block: [string, string][] | undefined, key: string): string =>
  block?.find(([name]) => name === key)?.[1] ?? ''

describe.each(JOBS)('the $job job', (spec) => {
  it('hands back its canned file and one `progress=end` block with the keys of the real ffmpeg', async () => {
    const dir = await makeTmpDir()
    const output = dir.join(spec.output)

    const run = await runStub('ffmpeg', spec.args(output))

    expect(run.code).toBe(0)
    expect(readFileSync(output).equals(readFileSync(spec.source))).toBe(true)
    // The blocks of `-progress` are written with LF on every OS, unlike the log on stderr.
    expect(run.stdout).not.toContain('\r')
    const [block, ...more] = blocksOf(run.stdout)
    expect(more).toHaveLength(0)
    expect(block?.map(([key]) => key)).toEqual(spec.video ? VIDEO_KEYS : AUDIO_KEYS)
    expect(valueOf(block, 'progress')).toBe('end')
    expect(valueOf(block, 'out_time_us')).toBe(String(spec.durationUs))
    expect(valueOf(block, 'out_time_ms')).toBe(String(spec.durationUs))
    expect(valueOf(block, 'total_size')).toBe(String(statSync(output).size))
    expect(valueOf(block, 'out_time')).toBe(
      `${spec.durationUs === 3_000_000 ? '00:00:03' : '00:00:11'}.000000`,
    )
  })

  it('is recorded with its name in the call log', async () => {
    const dir = await makeTmpDir()
    const callsFile = dir.join('calls.jsonl')

    await runStub('ffmpeg', spec.args(dir.join(spec.output)), { callsFile })

    const [call] = await readCalls(callsFile)
    expect(call).toMatchObject({ tool: 'ffmpeg', mode: 'ok', job: spec.job })
    expect(call?.argv).toEqual(spec.args(dir.join(spec.output)))
  })

  it('fails on its input, or its encoder, in mode fail and in mode fail:<its name>, and leaves no file', async () => {
    const dir = await makeTmpDir()
    const everything = await runStub('ffmpeg', spec.args(dir.join('a-'.concat(spec.output))), {
      mode: 'fail',
    })
    const named = await runStub('ffmpeg', spec.args(dir.join('b-'.concat(spec.output))), {
      mode: `fail:${spec.job}`,
    })

    for (const run of [everything, named]) {
      expect(run.code).toBe(spec.job === 'exportMp4' ? 8 : 183)
      expect(run.stdout).toBe('')
      expect(lf(run.stderr)).toContain(
        spec.job === 'exportMp4'
          ? "Unknown encoder 'libopenh264'\n"
          : 'Error opening input: Invalid data found when processing input\n',
      )
    }
    expect(existsSync(dir.join('a-'.concat(spec.output)))).toBe(false)
    expect(existsSync(dir.join('b-'.concat(spec.output)))).toBe(false)
  })

  it('is not touched by a mode that fails another job', async () => {
    const dir = await makeTmpDir()
    const other = JOBS.find((entry) => entry.job !== spec.job)

    const run = await runStub('ffmpeg', spec.args(dir.join(spec.output)), {
      mode: `fail:${other?.job ?? ''}`,
    })

    expect(run.code).toBe(0)
    expect(existsSync(dir.join(spec.output))).toBe(true)
  })
})

describe('the -progress blocks, against a real run of the pinned build', () => {
  const captured = blocksOf(read(FFMPEG, 'progress.txt'))

  /** `bitrate= 311.6kbits/s` and `speed= 1.2x` carry their own padding; the rest is a number. */
  const shape = (line: string): string => line.replace(/ +/g, ' ').replace(/\d+/g, '#')

  it('has the same keys in the same order and the same shape of value as the capture', async () => {
    const dir = await makeTmpDir()

    const run = await runStub('ffmpeg', JOBS[0]?.args(dir.join('video.webm')) ?? [])

    const [stub] = blocksOf(run.stdout)
    for (const block of captured) {
      expect(stub?.map(([key]) => key)).toEqual(block.map(([key]) => key))
      for (const [key, value] of block) {
        if (key === 'speed' || key === 'progress') continue
        expect(shape(`${key}=${valueOf(stub, key)}`), key).toBe(shape(`${key}=${value}`))
      }
    }
    expect(valueOf(stub, 'speed')).toMatch(/^ {0,3}\d+(\.\d+)?x$/)
  })

  it('has four blocks that say continue and a last one that says end, as in the capture', () => {
    expect(captured.map((block) => valueOf(block, 'progress'))).toEqual([
      'continue',
      'continue',
      'continue',
      'continue',
      'end',
    ])
  })
})

describe('mode progress', () => {
  it('sends five blocks, four continue and an end, with the time and the size growing', async () => {
    const dir = await makeTmpDir()
    const output = dir.join('video.webm')

    const run = await runStub('ffmpeg', JOBS[0]?.args(output) ?? [], { mode: 'progress' })

    expect(run.code).toBe(0)
    const blocks = blocksOf(run.stdout)
    expect(blocks.map((block) => valueOf(block, 'progress'))).toEqual([
      'continue',
      'continue',
      'continue',
      'continue',
      'end',
    ])
    const times = blocks.map((block) => Number(valueOf(block, 'out_time_us')))
    expect(times).toEqual([600_000, 1_200_000, 1_800_000, 2_400_000, 3_000_000])
    const sizes = blocks.map((block) => Number(valueOf(block, 'total_size')))
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes)
    expect(sizes.at(-1)).toBe(statSync(output).size)
    expect(readFileSync(output).equals(readFileSync(SAMPLE_WEBM))).toBe(true)
  })

  it('writes the blocks to a file when -progress names one, or to stderr for pipe:2, or nowhere', async () => {
    const dir = await makeTmpDir()
    const log = dir.join('progress.log')
    const args = (target: string[], output: string): string[] => [
      ...COMMON,
      '-i',
      SAMPLE_WEBM,
      '-c',
      'copy',
      ...target,
      output,
    ]

    const file = await runStub('ffmpeg', args(['-progress', log], dir.join('a.webm')))
    const stderr = await runStub('ffmpeg', args(['-progress', 'pipe:2'], dir.join('b.webm')))
    const none = await runStub('ffmpeg', args([], dir.join('c.webm')))

    expect(blocksOf(lf(readFileSync(log, 'utf8')))).toHaveLength(1)
    expect(file.stdout).toBe('')
    expect(blocksOf(lf(stderr.stderr))).toHaveLength(1)
    expect(stderr.stdout).toBe('')
    expect(none.stdout).toBe('')
    expect(existsSync(dir.join('c.webm'))).toBe(true)
  })
})

describe('mode slow', () => {
  it('sends twenty blocks over STUB_SLOW_MS and writes the whole file at the end', async () => {
    const dir = await makeTmpDir()
    const output = dir.join('video.webm')
    const started = Date.now()

    const run = await runStub('ffmpeg', JOBS[0]?.args(output) ?? [], {
      mode: 'slow',
      env: { STUB_SLOW_MS: '600' },
    })

    expect(run.code).toBe(0)
    expect(Date.now() - started).toBeGreaterThanOrEqual(500)
    const blocks = blocksOf(run.stdout)
    expect(blocks).toHaveLength(20)
    expect(blocks.slice(0, 19).every((block) => valueOf(block, 'progress') === 'continue')).toBe(
      true,
    )
    expect(valueOf(blocks.at(-1), 'progress')).toBe('end')
    expect(valueOf(blocks[0], 'out_time_us')).toBe('150000')
    expect(readFileSync(output).equals(readFileSync(SAMPLE_WEBM))).toBe(true)
  })

  it('leaves the start of the output file behind when it is killed, as ffmpeg does, and the process is gone', async () => {
    const dir = await makeTmpDir()
    const output = dir.join('video.webm')
    const stub = startStub('ffmpeg', JOBS[0]?.args(output) ?? [], {
      mode: 'slow',
      env: { STUB_SLOW_MS: '6000' },
    })

    // The first block is there after a step of 300 ms.
    await vi.waitFor(
      () => {
        expect(stub.stdout()).toContain('progress=continue')
      },
      { timeout: 15_000, interval: 25 },
    )
    const killedAt = Date.now()
    stub.child.kill()
    const status = await stub.exit()

    expect(Date.now() - killedAt).toBeLessThan(3000)
    expect(status.code === 0).toBe(false)
    expect(isAlive(stub.pid)).toBe(false)
    expect(statSync(output).size).toBe(4096)
  })

  it('stops on a q from stdin with exit code 0, an end block and the part that was done', async () => {
    const dir = await makeTmpDir()
    const output = dir.join('video.webm')
    const args = JOBS[0]?.args(output).filter((arg) => arg !== '-nostdin') ?? []
    const stub = startStub('ffmpeg', args, { mode: 'slow', env: { STUB_SLOW_MS: '6000' } })

    await vi.waitFor(
      () => {
        expect(stub.stdout()).toContain('progress=continue')
      },
      { timeout: 15_000, interval: 25 },
    )
    stub.write('q')
    const status = await stub.exit()

    expect(status.code).toBe(0)
    expect(lf(stub.stderr())).toContain('[q] command received. Exiting.\n')
    const blocks = blocksOf(stub.stdout())
    expect(valueOf(blocks.at(-1), 'progress')).toBe('end')
    expect(Number(valueOf(blocks.at(-1), 'out_time_us'))).toBeLessThan(3_000_000)
    const size = statSync(output).size
    expect(size).toBeGreaterThan(0)
    expect(size).toBeLessThan(statSync(SAMPLE_WEBM).size)
  })
})

describe('mode fail', () => {
  it('fails an exportMp4 with a hardware encoder only, for fail:exportMp4:hw, so that the fallback can run', async () => {
    const dir = await makeTmpDir()
    const withEncoder = (encoder: string, output: string): string[] => [
      ...COMMON,
      '-i',
      SAMPLE_WEBM,
      '-c:v',
      encoder,
      '-c:a',
      'aac',
      output,
    ]

    const hardware = await runStub('ffmpeg', withEncoder('h264_mf', dir.join('a.mp4')), {
      mode: 'fail:exportMp4:hw',
    })
    const software = await runStub('ffmpeg', withEncoder('libopenh264', dir.join('b.mp4')), {
      mode: 'fail:exportMp4:hw',
    })

    expect(hardware.code).toBe(8)
    expect(lf(hardware.stderr)).toContain("Unknown encoder 'h264_mf'\n")
    expect(lf(hardware.stderr)).toContain('Error opening output files: Encoder not found\n')
    expect(existsSync(dir.join('a.mp4'))).toBe(false)
    expect(software.code).toBe(0)
    expect(existsSync(dir.join('b.mp4'))).toBe(true)
  })

  it('says what ffmpeg says when it cannot read the input, with the name of the file', async () => {
    const dir = await makeTmpDir()

    const run = await runStub('ffmpeg', JOBS[0]?.args(dir.join('video.webm')) ?? [], {
      mode: 'fail:remux',
    })

    expect(lf(run.stderr)).toBe(
      [
        '[in#0 @ 0000020000000000] Format matroska,webm detected only with low score of 1, misdetection possible!',
        '[in#0 @ 0000020000000000] EBML header parsing failed',
        '[in#0 @ 0000020000000000] Error opening input: Invalid data found when processing input',
        `Error opening input file ${SAMPLE_WEBM}.`,
        'Error opening input files: Invalid data found when processing input',
        '',
      ].join('\n'),
    )
  })
})

describe('the command line, as ffmpeg checks it', () => {
  it('exits 127 for an input that is not there, and for an output in a folder that is not', async () => {
    const dir = await makeTmpDir()
    const nowhere = dir.join('nowhere.webm')

    const input = await runStub('ffmpeg', [
      ...COMMON,
      '-i',
      nowhere,
      '-c',
      'copy',
      dir.join('a.webm'),
    ])
    const folder = await runStub('ffmpeg', [
      ...COMMON,
      '-i',
      SAMPLE_WEBM,
      '-c',
      'copy',
      dir.join('no-such-folder', 'b.webm'),
    ])

    expect(input.code).toBe(127)
    expect(lf(input.stderr)).toContain(
      `Error opening input file ${nowhere}.\nError opening input files: No such file or directory\n`,
    )
    expect(folder.code).toBe(127)
    expect(lf(folder.stderr)).toContain('Error opening output files: No such file or directory\n')
  })

  it('does not look for pseudo inputs such as pipe:0 on disk, as ffmpeg does not', async () => {
    const dir = await makeTmpDir()

    const run = await runStub('ffmpeg', [
      ...COMMON,
      '-i',
      'pipe:0',
      '-c',
      'copy',
      dir.join('video.webm'),
    ])

    expect(run.code).toBe(0)
    expect(existsSync(dir.join('video.webm'))).toBe(true)
  })

  it('refuses to overwrite an output without -y, in the two ways ffmpeg does, and overwrites with -y', async () => {
    const dir = await makeTmpDir()
    const output = await dir.write('video.webm', 'old')
    const args = (...flags: string[]): string[] => [
      ...flags,
      '-i',
      SAMPLE_WEBM,
      '-c',
      'copy',
      output,
    ]

    const quiet = await runStub('ffmpeg', args('-hide_banner', '-nostdin'))
    const asking = await runStub('ffmpeg', args('-hide_banner'))
    expect(readFileSync(output, 'utf8')).toBe('old')
    const forced = await runStub('ffmpeg', args('-hide_banner', '-y'))

    expect(lf(quiet.stderr)).toBe(`File '${output}' already exists. Exiting.\n`)
    expect(lf(asking.stderr)).toBe(
      `File '${output}' already exists. Overwrite? [y/N] Not overwriting - exiting\n`,
    )
    expect([quiet.code, asking.code, forced.code]).toEqual([1, 1, 0])
    expect(readFileSync(output).equals(readFileSync(SAMPLE_WEBM))).toBe(true)
  })

  it('reads the job from `-f` or the extension, and ignores a .tmp or .part after it', async () => {
    const dir = await makeTmpDir()
    const callsFile = dir.join('calls.jsonl')
    const run = (output: string, ...more: string[]): ReturnType<typeof runStub> =>
      runStub('ffmpeg', [...COMMON, '-i', SAMPLE_WEBM, '-c', 'copy', ...more, output], {
        callsFile,
      })

    await run(dir.join('a.webm.part'))
    await run(dir.join('b.tmp'), '-f', 'webm')
    await run(dir.join('c.MKV'))
    await run(dir.join('d.dat'), '-f', 'wav')
    await run(dir.join('e.mp4.tmp'))

    expect((await readCalls(callsFile)).map((call) => call.job)).toEqual([
      'remux',
      'remux',
      'remux',
      'wav16k',
      'exportMp4',
    ])
  })

  it('exits 1 and says so for a command line that is none of the jobs, or has no output', async () => {
    const dir = await makeTmpDir()

    const unknown = await runStub('ffmpeg', [...COMMON, '-i', SAMPLE_WEBM, dir.join('notes.txt')])
    const noOutput = await runStub('ffmpeg', [...COMMON, '-i', SAMPLE_WEBM])

    expect(lf(unknown.stderr)).toContain(
      `stub: cannot tell which job of FfmpegService this is from the output "${dir.join('notes.txt')}"\n`,
    )
    expect(unknown.code).toBe(1)
    expect(lf(noOutput.stderr)).toContain('At least one output file must be specified\n')
    expect(noOutput.code).toBe(1)
  })

  it('exits 64 for a STUB_MODE it does not have', async () => {
    const run = await runStub('ffmpeg', ['-version'], { mode: 'fast' })

    expect(run.stderr).toContain('STUB_MODE "fast" is not one of ok, progress, slow, fail')
    expect(run.code).toBe(64)
  })
})

describe('the probe job (`-c copy -t 0 -f null -`)', () => {
  const probe = (input: string): string[] => [
    '-hide_banner',
    '-nostdin',
    '-f',
    'mov,mp4,m4a,3gp,3g2,mj2',
    '-i',
    input,
    '-c',
    'copy',
    '-t',
    '0',
    '-f',
    'null',
    '-',
  ]

  it('prints the capture of the extension of the input, under its path, and writes no file', async () => {
    const dir = await makeTmpDir()
    const callsFile = dir.join('calls.jsonl')
    const input = join(MEDIA, 'import-speech.mov')

    const run = await runStub('ffmpeg', probe(input), { callsFile })

    expect(run.code).toBe(0)
    expect(lf(run.stderr)).toContain(`Input #0, mov,mp4,m4a,3gp,3g2,mj2, from '${input}':\n`)
    expect(lf(run.stderr)).toContain('Display Matrix: rotation of 90.00 degrees')
    expect((await readCalls(callsFile)).map((call) => call.job)).toEqual(['probe'])
  })

  it('prints the capture STUB_PROBE_LISTING names, with STUB_PROBE_DURATION_US and STUB_PROBE_BITRATE_KBPS', async () => {
    const run = await runStub('ffmpeg', probe(join(MEDIA, 'import-speech.mp4')), {
      env: {
        STUB_PROBE_LISTING: 'video-only',
        STUB_PROBE_DURATION_US: String(2.5 * 3600 * 1e6),
        STUB_PROBE_BITRATE_KBPS: '640',
      },
    })

    expect(lf(run.stderr)).toContain('Duration: 02:30:00.00, start: 0.000000, bitrate: 640 kb/s')
    expect(lf(run.stderr)).not.toContain('Audio:')
  })

  it('fails as ffmpeg does on an input it cannot read, in mode fail:probe', async () => {
    const run = await runStub('ffmpeg', probe(join(MEDIA, 'import-speech.mp4')), {
      mode: 'fail:probe',
    })

    expect(run.code).toBe(183)
    expect(lf(run.stderr)).toContain('Invalid data found when processing input')
    expect(lf(run.stderr)).not.toContain('Input #0')
  })
})

describe('the compressVp9 job (`-c:v libvpx-vp9`)', () => {
  const compress = (input: string, output: string): string[] => [
    ...COMMON,
    '-f',
    'mov,mp4,m4a,3gp,3g2,mj2',
    '-i',
    input,
    '-c:v',
    'libvpx-vp9',
    '-crf',
    '31',
    '-b:v',
    '0',
    ...PROGRESS,
    '-f',
    'webm',
    output,
  ]

  it('is told from remux by its encoder, and writes a quarter of the bytes of its input', async () => {
    const dir = await makeTmpDir()
    const callsFile = dir.join('calls.jsonl')
    const input = join(MEDIA, 'import-speech.mp4')
    const output = dir.join('aula-compact.webm.tmp')

    const run = await runStub('ffmpeg', compress(input, output), { callsFile })

    expect(run.code).toBe(0)
    expect(statSync(output).size).toBe(Math.round(statSync(input).size / 4))
    expect(run.stdout).toContain(`total_size=${Math.round(statSync(input).size / 4)}`)
    expect(run.stdout).toContain('out_time_us=11000000')
    expect((await readCalls(callsFile)).map((call) => call.job)).toEqual(['compressVp9'])
  })

  it('writes STUB_COMPRESS_RATIO of its input, past the end with zeros', async () => {
    const dir = await makeTmpDir()
    const input = join(MEDIA, 'import-speech.mp4')
    const output = dir.join('aula-compact.webm')

    await runStub('ffmpeg', compress(input, output), { env: { STUB_COMPRESS_RATIO: '1.25' } })

    expect(statSync(output).size).toBe(Math.round(statSync(input).size * 1.25))
  })

  it('fails in mode fail:compressVp9, and not in fail:remux', async () => {
    const dir = await makeTmpDir()
    const input = join(MEDIA, 'import-speech.mp4')

    const failed = await runStub('ffmpeg', compress(input, dir.join('a.webm')), {
      mode: 'fail:compressVp9',
    })
    const other = await runStub('ffmpeg', compress(input, dir.join('b.webm')), {
      mode: 'fail:remux',
    })

    expect(failed.code).not.toBe(0)
    expect(existsSync(dir.join('a.webm'))).toBe(false)
    expect(other.code).toBe(0)
  })
})

describe('what ffmpeg says about itself', () => {
  const version = read(FFMPEG, 'version.txt')

  it('prints the banner of the pinned build on stderr, unless -hide_banner or a quiet log level', async () => {
    const dir = await makeTmpDir()
    const args = (...more: string[]): string[] => [
      ...more,
      '-nostdin',
      '-y',
      '-i',
      SAMPLE_WEBM,
      '-c',
      'copy',
      dir.join('video.webm'),
    ]

    const loud = await runStub('ffmpeg', args())
    const hidden = await runStub('ffmpeg', args('-hide_banner'))
    const quiet = await runStub('ffmpeg', args('-loglevel', 'error'))

    const lines = lf(loud.stderr).split('\n')
    expect(lines[0]).toBe(version.split('\n')[0])
    expect(lines[1]).toBe(`  ${version.split('\n')[1] ?? ''}`)
    expect(lines).toContain(`Input #0, matroska,webm, from '${SAMPLE_WEBM}':`)
    expect(lines).toContain(`Output #0, webm, to '${dir.join('video.webm')}':`)
    expect(hidden.stderr).toContain('Input #0')
    expect(hidden.stderr).not.toContain('ffmpeg version')
    expect(quiet.stderr).toBe('')
    expect([loud.code, hidden.code, quiet.code]).toEqual([0, 0, 0])
  })

  it('still prints what went wrong at the error log level', async () => {
    const run = await runStub('ffmpeg', ['-v', 'error', ...(JOBS[0]?.args('x.webm') ?? [])], {
      mode: 'fail',
    })

    expect(lf(run.stderr)).toContain('EBML header parsing failed\n')
  })

  it('answers -version with the capture of the pinned build, which is LGPL (no --enable-gpl)', async () => {
    const run = await runStub('ffmpeg', ['-version'])

    expect(lf(run.stdout)).toBe(version)
    expect(run.stdout).toContain('--enable-version3')
    expect(run.stdout).not.toContain('--enable-gpl')
    expect(run.code).toBe(0)
  })

  it('has a capture that is the build that resources/ffmpeg/VERSION.json pins, so that a new pin means a new capture', () => {
    const pin = ffmpegPin.pin
    const configuration = ffmpegPin.platforms['win32-x64'].configure.line

    expect(version.split('\n')[0]).toBe(
      `ffmpeg version ${pin.describe}-${pin.buildExtraVersion} Copyright (c) 2000-2026 the FFmpeg developers`,
    )
    expect(version).toContain(`configuration: ${configuration}\n`)
  })

  it('lists the encoders of the capture for -encoders, and only the ones in STUB_ENCODERS when it is set', async () => {
    const all = await runStub('ffmpeg', ['-hide_banner', '-encoders'])
    const some = await runStub('ffmpeg', ['-hide_banner', '-encoders'], {
      env: { STUB_ENCODERS: 'libopenh264, aac' },
    })

    expect(lf(all.stdout)).toBe(read(FFMPEG, 'encoders.txt'))
    for (const name of ['h264_mf', 'h264_vaapi', 'libopenh264', 'aac', 'libopus', 'pcm_s16le']) {
      expect(all.stdout).toMatch(new RegExp(`^ [VA]\\S+ ${name} `, 'm'))
    }
    const kept = lf(some.stdout)
      .split('\n')
      .slice(10)
      .filter((line) => line !== '')
      .map((line) => line.slice(8).split(' ')[0])
    expect(kept).toEqual(['libopenh264', 'aac'])
    expect([all.code, some.code]).toEqual([0, 0])
  })
})
