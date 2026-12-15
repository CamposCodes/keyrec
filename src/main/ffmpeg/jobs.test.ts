import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KeyrecError } from '../../shared/errors'
import {
  blamesInput,
  compressVp9Args,
  DEFAULT_MP4_FPS,
  exitCodeText,
  exportMp4Args,
  FFMPEG_JOBS,
  IMPORT_DECODER_WHITELIST,
  IMPORT_FORMAT_WHITELIST,
  INPUT_FORMATS,
  INPUT_LISTING_LINES,
  inputFormatOfContainer,
  isFullyQualified,
  isMp4Encoder,
  isWav16kMono,
  MP4_QUALITY_SETTINGS,
  parseEncoderList,
  planJobPaths,
  planCompression,
  planMp4Encoders,
  parseInputListing,
  probeArgs,
  ProgressParser,
  readWavHeader,
  recoverArgs,
  remuxArgs,
  renderNodesIn,
  reportsFullDisk,
  StderrDigest,
  STDERR_TAIL_LINES,
  summarizeFailure,
  wav16kArgs,
  wav16kDurationMs,
  type CommandPlan,
  type EncoderAttempt,
  type MediaProbe,
  type ProbedVideoStream,
  type Mp4Plan,
} from './jobs'
import { FFMPEG_JOBS as FAULT_FFMPEG_JOBS } from '../testing/seams/faults'

// Unit tests of the command lines and the readers of jobs.ts (CAP-07). The captures in
// tests/fixtures/ffmpeg are real output of the pinned build (TEST-04); where a test reads a line of real
// ffmpeg it says so.

const FIXTURES = join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures')
const fixture = (...parts: string[]): string => readFileSync(join(FIXTURES, ...parts), 'utf8')

const PLAN: CommandPlan = {
  input: '/rec/2026-11-28/video.part.webm',
  tmp: '/rec/2026-11-28/video.webm.tmp',
  container: 'webm',
  inputFormat: 'webm',
}

/** The options that come before the input of every job. */
const COMMON = ['-hide_banner', '-nostdin', '-nostats', '-y', '-protocol_whitelist', 'file']

function indexOfPair(args: readonly string[], option: string, value: string): number {
  return args.findIndex((arg, index) => arg === option && args[index + 1] === value)
}

describe('isFullyQualified', () => {
  it.each([
    ['linux', '/home/a/rec/video.webm', true],
    ['darwin', '/Users/a/Movies/KEYREC/video.webm', true],
    ['linux', 'rec/video.webm', false],
    ['linux', './video.webm', false],
    ['linux', '-i', false],
    ['linux', '', false],
    ['linux', '/a\0b', false],
    ['win32', 'C:\\Users\\a\\video.webm', true],
    ['win32', 'c:/Users/a/video.webm', true],
    ['win32', '\\\\server\\share\\video.webm', true],
    ['win32', '\\\\?\\C:\\Users\\a\\video.webm', true],
    ['win32', '\\\\.\\pipe\\anything', false],
    ['win32', '//./PhysicalDrive0', false],
    ['win32', '\\Users\\a\\video.webm', false],
    ['win32', 'C:video.webm', false],
    ['win32', 'video.webm', false],
    ['win32', '/home/a/video.webm', false],
  ] as const)('on %s, %j is %s', (platform, path, expected) => {
    expect(isFullyQualified(path, platform)).toBe(expected)
  })
})

describe('planJobPaths', () => {
  it('gives each job the muxer of its output and a temporary name next to it', () => {
    expect(planJobPaths('remux', '/r/a.part.webm', '/r/video.webm', 'linux')).toEqual({
      input: '/r/a.part.webm',
      output: '/r/video.webm',
      tmp: '/r/video.webm.tmp',
      container: 'webm',
    })
    expect(planJobPaths('recover', '/r/a.part.webm', '/r/video.MKV', 'linux').container).toBe(
      'matroska',
    )
    expect(planJobPaths('wav16k', '/r/a.webm', '/r/audio-16k.wav', 'linux').container).toBe('wav')
    expect(planJobPaths('exportMp4', '/r/a.webm', '/r/out.mp4', 'linux').container).toBe('mp4')
  })

  it('works on Windows paths, on any machine', () => {
    const paths = planJobPaths('wav16k', 'C:\\r\\a.webm', 'C:\\r\\Audio 16k.WAV', 'win32')
    expect(paths.tmp).toBe('C:\\r\\Audio 16k.WAV.tmp')
    expect(paths.container).toBe('wav')
  })

  it.each([
    ['a relative input', 'a.webm', '/r/video.webm'],
    ['a relative output', '/r/a.webm', 'video.webm'],
    ['an input that looks like an option', '-i', '/r/video.webm'],
    ['an output with the wrong extension', '/r/a.webm', '/r/video.mp4'],
    ['an output with no extension', '/r/a.webm', '/r/video'],
    ['a hidden file with no extension', '/r/a.webm', '/r/.webm'],
    ['the input as the output', '/r/a.webm', '/r/a.webm'],
    ['the temporary name as the input', '/r/video.webm.tmp', '/r/video.webm'],
  ])('refuses %s', (_name, input, output) => {
    expect(() => planJobPaths('remux', input, output, 'linux')).toThrow(KeyrecError)
    try {
      planJobPaths('remux', input, output, 'linux')
    } catch (error) {
      expect((error as KeyrecError).code).toBe('STO_E_PATH_INVALID')
    }
  })

  it('compares paths without regard to case on Windows only', () => {
    expect(() => planJobPaths('remux', 'C:\\r\\A.webm', 'c:\\R\\a.WEBM', 'win32')).toThrow(
      /over its own input/,
    )
    expect(() => planJobPaths('remux', '/r/A.webm', '/r/a.webm', 'linux')).not.toThrow()
  })

  it('does not put the paths in its messages', () => {
    expect(() =>
      planJobPaths('wav16k', '/home/secret-name/a.webm', '/home/secret-name/a.mp4', 'linux'),
    ).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('secret-name') as unknown }),
    )
  })

  it('lists the jobs the stub and the faults seam know', () => {
    expect([...FFMPEG_JOBS]).toEqual([
      'remux',
      'recover',
      'wav16k',
      'exportMp4',
      'probe',
      'compressVp9',
    ])
    expect([...FAULT_FFMPEG_JOBS]).toEqual([...FFMPEG_JOBS])
  })
})

describe('the command lines', () => {
  it('remux copies every video and audio stream into the forced container', () => {
    expect(remuxArgs(PLAN)).toEqual([
      ...COMMON,
      '-format_whitelist',
      'matroska,webm',
      '-f',
      'matroska,webm',
      '-i',
      PLAN.input,
      '-map',
      '0:v?',
      '-map',
      '0:a?',
      '-c',
      'copy',
      '-progress',
      'pipe:1',
      '-f',
      'webm',
      PLAN.tmp,
    ])
  })

  it('recover is remux with the flags that keep what is readable, and nothing else differs', () => {
    const recover = recoverArgs(PLAN)
    expect(indexOfPair(recover, '-fflags', '+genpts+discardcorrupt')).toBeGreaterThan(-1)
    expect(recover.filter((arg) => arg !== '-fflags' && arg !== '+genpts+discardcorrupt')).toEqual(
      remuxArgs(PLAN),
    )
    // An input option: it stands in front of -i.
    expect(recover.indexOf('-fflags')).toBeLessThan(recover.indexOf('-i'))
  })

  it('wav16k reads one audio stream and writes 16 kHz mono s16le with the canonical header', () => {
    const args = wav16kArgs({ ...PLAN, tmp: '/rec/audio-16k.wav.tmp', container: 'wav', track: 0 })
    expect(args).toEqual([
      ...COMMON,
      '-format_whitelist',
      'matroska,webm',
      '-f',
      'matroska,webm',
      '-i',
      PLAN.input,
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'pcm_s16le',
      '-map_metadata',
      '-1',
      '-fflags',
      '+bitexact',
      '-progress',
      'pipe:1',
      '-f',
      'wav',
      '/rec/audio-16k.wav.tmp',
    ])
  })

  it('wav16k picks the track that it is given', () => {
    const args = wav16kArgs({ ...PLAN, container: 'wav', track: 3 })
    expect(indexOfPair(args, '-map', '0:a:3')).toBeGreaterThan(-1)
  })

  it('wav16k has no -fflags that the stub could take for a recovery', () => {
    expect(wav16kArgs({ ...PLAN, container: 'wav', track: 0 })).not.toContain(
      '+genpts+discardcorrupt',
    )
  })

  it.each([
    ['remux', remuxArgs(PLAN)],
    ['recover', recoverArgs(PLAN)],
    ['wav16k', wav16kArgs({ ...PLAN, container: 'wav', track: 0 })],
  ])('%s: the common rules', (_job, args) => {
    // No shell, no console, no overwrite prompt, one protocol.
    expect(args.slice(0, COMMON.length)).toEqual(COMMON)
    // The format is forced, and the whitelist is an input option, so both stand before -i.
    const input = args.indexOf('-i')
    expect(args.indexOf('-protocol_whitelist')).toBeLessThan(input)
    expect(args[input - 2]).toBe('-f')
    expect(args[input - 1]).toBe('matroska,webm')
    // The input and the output are the absolute paths that were given, and the output is the last argument.
    expect(args[input + 1]).toBe(PLAN.input)
    expect(args.at(-1)).toMatch(/\.tmp$/)
    // The temporary output has an explicit muxer, because its extension says nothing.
    expect(args.at(-2)).toMatch(/^(webm|wav)$/)
    expect(args.at(-3)).toBe('-f')
    expect(indexOfPair(args, '-progress', 'pipe:1')).toBeGreaterThan(-1)
  })

  it('names the demuxer of each input format', () => {
    expect(remuxArgs({ ...PLAN, inputFormat: 'wav' })).toContain(INPUT_FORMATS.wav)
    expect(remuxArgs({ ...PLAN, inputFormat: 'mp4' })).toContain('mov,mp4,m4a,3gp,3g2,mj2')
  })
})

describe('exportMp4Args', () => {
  const mp4: Mp4Plan = {
    ...PLAN,
    tmp: '/rec/out.mp4.tmp',
    container: 'mp4',
    attempt: { encoder: 'libopenh264', hardware: false },
    videoKbps: 8000,
    audioKbps: 128,
    fps: 30,
  }
  const attempt = (encoder: EncoderAttempt['encoder'], hardware: boolean): Mp4Plan => ({
    ...mp4,
    attempt: { encoder, hardware },
    vaapiDevice: '/dev/dri/renderD128',
  })

  it('libopenh264: yuv420p, even sides, a constant frame rate, AAC, the index at the front', () => {
    expect(exportMp4Args(mp4)).toEqual([
      ...COMMON,
      '-format_whitelist',
      'matroska,webm',
      '-f',
      'matroska,webm',
      '-i',
      PLAN.input,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-r',
      '30',
      '-g',
      '60',
      '-c:v',
      'libopenh264',
      '-b:v',
      '8000k',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      '-progress',
      'pipe:1',
      '-f',
      'mp4',
      '/rec/out.mp4.tmp',
    ])
  })

  it('h264_mf asks the hardware encoder for NV12 first, and the software one for NV12 too', () => {
    const hardware = exportMp4Args(attempt('h264_mf', true))
    expect(indexOfPair(hardware, '-c:v', 'h264_mf')).toBeGreaterThan(-1)
    expect(indexOfPair(hardware, '-pix_fmt', 'nv12')).toBeGreaterThan(-1)
    expect(indexOfPair(hardware, '-hw_encoding', 'true')).toBeGreaterThan(-1)

    const software = exportMp4Args(attempt('h264_mf', false))
    expect(indexOfPair(software, '-c:v', 'h264_mf')).toBeGreaterThan(-1)
    expect(indexOfPair(software, '-pix_fmt', 'nv12')).toBeGreaterThan(-1)
    expect(software).not.toContain('-hw_encoding')
  })

  it('h264_videotoolbox allows its software encoder for a Mac without the media engine', () => {
    const args = exportMp4Args(attempt('h264_videotoolbox', true))
    expect(indexOfPair(args, '-c:v', 'h264_videotoolbox')).toBeGreaterThan(-1)
    expect(indexOfPair(args, '-allow_sw', '1')).toBeGreaterThan(-1)
  })

  it('h264_vaapi opens the render node and uploads the frames in the filter graph', () => {
    const args = exportMp4Args(attempt('h264_vaapi', true))
    expect(indexOfPair(args, '-vaapi_device', '/dev/dri/renderD128')).toBeGreaterThan(-1)
    expect(args.indexOf('-vaapi_device')).toBeLessThan(args.indexOf('-i'))
    expect(
      indexOfPair(args, '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=nv12,hwupload'),
    ).toBeGreaterThan(-1)
    expect(args).not.toContain('-pix_fmt')
    expect(() => exportMp4Args({ ...attempt('h264_vaapi', true), vaapiDevice: undefined })).toThrow(
      /VA-API/,
    )
  })

  it('takes the rate, the frame rate and the audio rate from the plan', () => {
    const args = exportMp4Args({ ...mp4, videoKbps: 2000, audioKbps: 64, fps: 24 })
    expect(indexOfPair(args, '-b:v', '2000k')).toBeGreaterThan(-1)
    expect(indexOfPair(args, '-b:a', '64k')).toBeGreaterThan(-1)
    expect(indexOfPair(args, '-r', '24')).toBeGreaterThan(-1)
    expect(indexOfPair(args, '-g', '48')).toBeGreaterThan(-1)
  })

  it('has three qualities, from the best down, and 30 fps as the default', () => {
    expect(MP4_QUALITY_SETTINGS.high.videoKbps).toBeGreaterThan(
      MP4_QUALITY_SETTINGS.medium.videoKbps,
    )
    expect(MP4_QUALITY_SETTINGS.medium.videoKbps).toBeGreaterThan(
      MP4_QUALITY_SETTINGS.low.videoKbps,
    )
    expect(DEFAULT_MP4_FPS).toBe(30)
  })

  it('tells the encoders it can drive', () => {
    expect(isMp4Encoder('h264_mf')).toBe(true)
    expect(isMp4Encoder('libx264')).toBe(false)
    expect(isMp4Encoder(undefined)).toBe(false)
  })
})

describe('planMp4Encoders', () => {
  const all = new Set(['h264_mf', 'h264_videotoolbox', 'h264_vaapi', 'libopenh264', 'aac'])
  const base = {
    available: all,
    requested: 'auto',
    softwareFallback: true,
    vaapiDevice: '/dev/dri/renderD128',
  } as const
  const plan = (override: Partial<Parameters<typeof planMp4Encoders>[0]>): string[] =>
    planMp4Encoders({ ...base, platform: 'win32', ...override }).map(
      ({ encoder, hardware }) => `${encoder}${hardware ? ':hw' : ''}`,
    )

  it('puts the encoder of the operating system first and libopenh264 last', () => {
    expect(plan({ platform: 'win32' })).toEqual(['h264_mf:hw', 'h264_mf', 'libopenh264'])
    expect(plan({ platform: 'darwin' })).toEqual(['h264_videotoolbox:hw', 'libopenh264'])
    expect(plan({ platform: 'linux' })).toEqual(['h264_vaapi:hw', 'libopenh264'])
  })

  it('leaves out an encoder that the binary does not have', () => {
    expect(plan({ platform: 'win32', available: new Set(['libopenh264']) })).toEqual([
      'libopenh264',
    ])
    expect(plan({ platform: 'darwin', available: new Set(['h264_videotoolbox']) })).toEqual([
      'h264_videotoolbox:hw',
    ])
    expect(plan({ platform: 'win32', available: new Set(['aac']) })).toEqual([])
  })

  it('does not try VA-API where there is no render node', () => {
    expect(plan({ platform: 'linux', vaapiDevice: undefined })).toEqual(['libopenh264'])
  })

  it('ends without libopenh264 when the fallback is off', () => {
    expect(plan({ platform: 'win32', softwareFallback: false })).toEqual(['h264_mf:hw', 'h264_mf'])
    expect(plan({ platform: 'freebsd', softwareFallback: false })).toEqual([])
    expect(plan({ platform: 'freebsd' })).toEqual(['libopenh264'])
  })

  it('honours a request for one encoder, even libopenh264 with the fallback off', () => {
    expect(plan({ requested: 'libopenh264', softwareFallback: false })).toEqual(['libopenh264'])
    expect(plan({ requested: 'h264_mf' })).toEqual(['h264_mf:hw', 'h264_mf'])
    expect(plan({ requested: 'h264_vaapi', platform: 'win32' })).toEqual(['h264_vaapi:hw'])
    expect(plan({ requested: 'h264_mf', available: new Set(['libopenh264']) })).toEqual([])
  })
})

describe('renderNodesIn', () => {
  it('keeps the render nodes of a /dev/dri listing, as paths, in the order of their numbers', () => {
    expect(
      renderNodesIn('/dev/dri', [
        'card0',
        'renderD129',
        'by-path',
        'renderD128',
        'renderD1000',
        'renderD9',
      ]),
    ).toEqual([
      '/dev/dri/renderD9',
      '/dev/dri/renderD128',
      '/dev/dri/renderD129',
      '/dev/dri/renderD1000',
    ])
  })

  it('has none for a folder without them', () => {
    expect(renderNodesIn('/dev/dri', ['card0', 'controlD64', 'renderD', 'renderDx1'])).toEqual([])
    expect(renderNodesIn('/dev/dri', [])).toEqual([])
  })
})

describe('parseEncoderList', () => {
  it('reads the encoders of a real `ffmpeg -encoders`', () => {
    const names = parseEncoderList(fixture('ffmpeg', 'encoders.txt'))
    for (const wanted of ['libopenh264', 'h264_mf', 'h264_vaapi', 'aac', 'pcm_s16le', 'libopus']) {
      expect(names).toContain(wanted)
    }
  })

  it('does not take the legend for encoders', () => {
    const names = parseEncoderList(fixture('ffmpeg', 'encoders.txt'))
    expect(names).not.toContain('=')
    expect(names).not.toContain('Encoders:')
    expect(names.size).toBe(15)
  })

  it('reads Windows line ends and ignores text before the rule', () => {
    const text = ' V..... = Video\r\n ------\r\n V....D h264_mf   H264 via MediaFoundation\r\n'
    expect([...parseEncoderList(text)]).toEqual(['h264_mf'])
    expect(parseEncoderList('nothing that looks like a list').size).toBe(0)
  })
})

describe('ProgressParser', () => {
  const block = (lines: Record<string, string>): string =>
    `${Object.entries(lines)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n')}\n`

  it('reads the five blocks of a real run (tests/fixtures/ffmpeg/progress.txt)', () => {
    const parser = new ProgressParser({ durationMs: () => 3000, inputBytes: null })
    const blocks = parser.push(fixture('ffmpeg', 'progress.txt'))
    expect(blocks.map((progress) => progress.outTimeMs)).toEqual([1033, 1533, 2033, 2533, 3000])
    expect(blocks.map((progress) => progress.done)).toEqual([false, false, false, false, true])
    expect(blocks[0]).toMatchObject({ bytes: 34219, speed: 2.03, frame: 31 })
    expect(blocks[4]).toMatchObject({ bytes: 116839, speed: 1.2, frame: 90, fraction: 1 })
    const fractions = blocks.map((progress) => progress.fraction ?? -1)
    expect(fractions[0]).toBeCloseTo(1033 / 3000)
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions)
  })

  it('gives the same blocks whatever way the text is cut, and with Windows line ends', () => {
    const text = fixture('ffmpeg', 'progress.txt')
    const whole = new ProgressParser({ durationMs: () => 3000, inputBytes: null }).push(text)
    const bytewise = new ProgressParser({ durationMs: () => 3000, inputBytes: null })
    const pieces = Array.from(text).flatMap((character) => bytewise.push(character))
    expect(pieces).toEqual(whole)

    const crlf = new ProgressParser({ durationMs: () => 3000, inputBytes: null }).push(
      text.replaceAll('\n', '\r\n'),
    )
    expect(crlf).toEqual(whole)
  })

  it('has no fraction while it does not know the length, and counts the bytes of a copy', () => {
    const text = block({ total_size: '500', out_time_us: '1000000', progress: 'continue' })
    const unknown = new ProgressParser({ durationMs: () => null, inputBytes: null }).push(text)
    expect(unknown[0]?.fraction).toBeNull()
    const copying = new ProgressParser({ durationMs: () => null, inputBytes: 1000 }).push(text)
    expect(copying[0]?.fraction).toBe(0.5)
  })

  it('reads the length again at every block, because the banner may come after the first one', () => {
    let length: number | null = null
    const parser = new ProgressParser({ durationMs: () => length, inputBytes: null })
    const first = parser.push(block({ out_time_us: '1000000', progress: 'continue' }))
    length = 4000
    const second = parser.push(block({ out_time_us: '2000000', progress: 'continue' }))
    expect(first[0]?.fraction).toBeNull()
    expect(second[0]?.fraction).toBe(0.5)
  })

  it('stays under 1 until ffmpeg says it is done, whatever it has written', () => {
    const parser = new ProgressParser({ durationMs: () => 1000, inputBytes: null })
    const [over, end] = parser.push(
      `${block({ out_time_us: '5000000', progress: 'continue' })}${block({ out_time_us: '5000000', progress: 'end' })}`,
    )
    expect(over?.fraction).toBe(0.99)
    expect(end?.fraction).toBe(1)
  })

  it('copes with N/A, a missing key, the clock only, and out_time_ms', () => {
    const parser = new ProgressParser({ durationMs: () => null, inputBytes: null })
    const [first, second, third, fourth] = parser.push(
      block({ out_time_us: 'N/A', total_size: 'N/A', speed: 'N/A', progress: 'continue' }) +
        block({ out_time: '00:01:02.500000', progress: 'continue' }) +
        block({ out_time_ms: '7000000', speed: ' 1.5x', progress: 'continue' }) +
        block({ out_time_us: '-9223372036854775807', progress: 'continue' }),
    )
    expect(first).toMatchObject({ outTimeMs: 0, bytes: null, speed: null, frame: null })
    expect(second?.outTimeMs).toBe(62_500)
    expect(third).toMatchObject({ outTimeMs: 7000, speed: 1.5 })
    expect(fourth?.outTimeMs).toBe(0)
  })

  it('does not keep a line that never ends, and reads on from the next one', () => {
    const parser = new ProgressParser({ durationMs: () => null, inputBytes: null })
    expect(parser.push('x'.repeat(500_000))).toEqual([])
    expect((parser as unknown as { pending: string }).pending.length).toBeLessThanOrEqual(65_536)

    const [first] = parser.push('\nout_time_us=2000000\nprogress=end\n')

    expect(first).toMatchObject({ outTimeMs: 2000, done: true })
  })

  it('skips lines that are not key=value, and does not report a block that never ended', () => {
    const parser = new ProgressParser({ durationMs: () => null, inputBytes: null })
    expect(parser.push('no equals sign here\n=oops\nframe=1\n')).toEqual([])
    expect(parser.push('progress=continue\n')).toHaveLength(1)
  })
})

describe('StderrDigest', () => {
  const banner = [
    "Input #0, matroska,webm, from '/rec/video.webm':",
    '  Metadata:',
    '    encoder         : Lavf',
    '  Duration: 00:01:02.50, start: 0.000000, bitrate: 181 kb/s',
    '  Stream #0:0: Video: vp8, yuv420p(tv, progressive), 640x360',
    '      DURATION        : 00:00:03.000000000',
  ].join('\n')

  it('reads the length of the input from its banner', () => {
    const digest = new StderrDigest()
    digest.push(`${banner}\n`)
    expect(digest.inputDurationMs).toBe(62_500)
  })

  it('takes the first Duration only, and says nothing for N/A', () => {
    const digest = new StderrDigest()
    digest.push('  Duration: N/A, start: 0.000000, bitrate: N/A\n')
    expect(digest.inputDurationMs).toBeNull()
    digest.push('  Duration: 00:00:10.00, start: 0\n  Duration: 00:00:20.00, start: 0\n')
    expect(digest.inputDurationMs).toBe(10_000)
  })

  it('notices a file that ended early', () => {
    const digest = new StderrDigest()
    digest.push('[in#0/matroska,webm @ 000001d23e7b3040] File ended prematurely\n')
    expect(digest.inputEndedPrematurely).toBe(true)
    expect(new StderrDigest().inputEndedPrematurely).toBe(false)
  })

  it('notices an output that holds nothing, as ffmpeg says it for a video and for a WAV', () => {
    const video = new StderrDigest()
    video.push('[out#0/webm @ 000001f15ed86580] Output file is empty, nothing was encoded\n')
    expect(video.outputEmpty).toBe(true)

    const audio = new StderrDigest()
    audio.push(
      '[out#0/wav @ 00000259f06f4bc0] Output file is empty, nothing was encoded(check -ss / -t / -frames parameters if used)\n',
    )
    expect(audio.outputEmpty).toBe(true)

    const normal = new StderrDigest()
    normal.push('[out#0/webm @ 0001] video:46KiB audio:19KiB muxing overhead: 3.487164%\n')
    expect(normal.outputEmpty).toBe(false)
  })

  it('splits lines on \\n, \\r\\n and a lone \\r, across pieces, and keeps the last line at the end', () => {
    const digest = new StderrDigest()
    digest.push('one\r\ntwo\rthr')
    digest.push('ee\nfour')
    expect(digest.tail).toEqual(['one', 'two', 'three'])
    digest.end()
    expect(digest.tail).toEqual(['one', 'two', 'three', 'four'])
    digest.end()
    expect(digest.tail).toHaveLength(4)
  })

  it('keeps the last lines, clips a long one, and drops blank ones', () => {
    const digest = new StderrDigest()
    for (let line = 1; line <= STDERR_TAIL_LINES + 10; line += 1)
      digest.push(`line ${line}\n\n  \n`)
    expect(digest.tail).toHaveLength(STDERR_TAIL_LINES)
    expect(digest.tail[0]).toBe('line 11')
    expect(digest.tail.at(-1)).toBe(`line ${STDERR_TAIL_LINES + 10}`)

    const long = new StderrDigest()
    long.push(`${'x'.repeat(1000)}\n`)
    expect(long.tail[0]?.length).toBeLessThan(500)
    expect(long.tail[0]?.endsWith('…')).toBe(true)
  })

  it('does not hold a line that never ends', () => {
    const digest = new StderrDigest()
    digest.push('y'.repeat(100_000))
    digest.end()
    expect(digest.tail[0]?.length).toBeLessThanOrEqual(500)
  })
})

describe('what a failure says', () => {
  it('names the cause of a cascade, not the lines that only wrap it (real lines of ffmpeg 9.1, an MFT)', () => {
    const tail = [
      'Stream mapping:',
      '  Stream #0:0 -> #0:0 (vp8 (native) -> h264 (h264_mf))',
      "[h264_mf @ 0000020c199cd6c0] MFT name: 'Intel Quick Sync Video H.264 Encoder MFT'",
      '[h264_mf @ 0000020c199cd6c0] format negotiation failed (1/0)',
      '[vost#0:0/h264_mf @ 0000020c199c0b40] [enc:h264_mf @ 0000020c19945cc0] Error while opening encoder - maybe incorrect parameters such as bit_rate, rate, width or height.',
      '[vf#0:0 @ 0000020c199cda80] Error sending frames to consumers: Generic error in an external library',
      '[vf#0:0 @ 0000020c199cda80] Task finished with error: Generic error in an external library',
      '[out#0/mp4 @ 0000020c19965000] Nothing was written into output file, because at least one of its streams received no packets.',
      'frame=    0 fps=0.0 q=0.0 Lsize=       0KiB time=N/A bitrate=N/A speed=N/A',
      'Conversion failed!',
    ]
    expect(summarizeFailure(tail)).toBe(
      'format negotiation failed (1/0) | Error while opening encoder - maybe incorrect parameters such as bit_rate, rate, width or height. | Error sending frames to consumers: Generic error in an external library',
    )
  })

  it('names the stream that is not there (real lines of ffmpeg 9.1)', () => {
    expect(
      summarizeFailure([
        "Stream map '' matches no streams.",
        "To ignore this, add a trailing '?' to the map.",
        "Failed to set value '0:a:2' for option 'map': Invalid argument",
        'Error parsing options for output file /rec/audio-16k.wav.tmp.',
        'Error opening output files: Invalid argument',
      ]),
    ).toBe(
      "Stream map '' matches no streams. | Failed to set value '0:a:2' for option 'map': Invalid argument",
    )
  })

  it('names where a recording that stops before its first cluster was cut (real lines of ffmpeg 9.1)', () => {
    const tail = [
      '[in#0 @ 00000230ae1f4c40] 0x00 at pos 151 (0x97) invalid as first byte of an EBML number',
      '[in#0 @ 00000230ae1f4c40] Element at 0x5d ending at 0x834dbb8d53abea exceeds containing master element ending at 0x1409',
      '[in#0 @ 00000230ae1f4c40] Element at 0x6c ending at 0xc4acec01000075 exceeds containing master element ending at 0x1418',
      '[in#0 @ 00000230ae1f45c0] Error opening input: End of file',
      'Error opening input file /rec/video.part.webm.',
      'Error opening input files: End of file',
    ]
    // The "Element at" lines do not say that anything is wrong, and the last two only wrap the cause.
    expect(summarizeFailure(tail)).toBe(
      '0x00 at pos 151 (0x97) invalid as first byte of an EBML number | Error opening input: End of file',
    )
  })

  it('quotes the first two lines of a long cascade and its last one', () => {
    const tail = ['Error: one', 'Error: two', 'Error: three', 'Error: four', 'Error: five']
    expect(summarizeFailure(tail)).toBe('Error: one | Error: two | Error: five')
  })

  it('quotes every cause when there are three or fewer', () => {
    expect(summarizeFailure(['Error: a', 'Error: b', 'Error: c'])).toBe(
      'Error: a | Error: b | Error: c',
    )
    expect(summarizeFailure(['Error: a', 'Error: b'])).toBe('Error: a | Error: b')
    expect(summarizeFailure(['Error: a'])).toBe('Error: a')
  })

  it('looks only at the end of the log, where the failure is', () => {
    const old = [
      '[vp8 @ 0000000000000000] error concealment was needed',
      ...Array.from({ length: 20 }, () => 'frame=1'),
    ]
    expect(summarizeFailure([...old, 'Something else failed'])).toBe('Something else failed')
  })

  it('falls back to the wrappers when they are all there is', () => {
    expect(summarizeFailure(['Conversion failed!'])).toBe('Conversion failed!')
  })

  it('prints an exit code as a person reads it', () => {
    expect(exitCodeText(183)).toBe('183')
    expect(exitCodeText(0)).toBe('0')
    // ffmpeg exits with -22 for EINVAL, and Windows reports it as an unsigned 32-bit number.
    expect(exitCodeText(4_294_967_274)).toBe('-22')
    expect(exitCodeText(null)).toBe('no exit code')
  })

  it('drops the bracketed prefix of a log line, however many there are', () => {
    expect(summarizeFailure(['[a#0 @ 00ff] [b#0 @ 0a00] Error opening input: Invalid data'])).toBe(
      'Error opening input: Invalid data',
    )
  })

  it('drops the bracketed prefix of a log line', () => {
    expect(
      summarizeFailure([
        '[in#0 @ 0000020000000000] Error opening input: Invalid data found when processing input',
      ]),
    ).toBe('Error opening input: Invalid data found when processing input')
  })

  it('falls back to the last lines when none of them looks like an error', () => {
    expect(summarizeFailure(['a', 'b', 'c'])).toBe('b | c')
    expect(summarizeFailure([])).toBe('')
  })

  it('knows when the input is to blame, and when the disk is full', () => {
    expect(
      blamesInput(['Error opening input files: Invalid data found when processing input']),
    ).toBe(true)
    expect(blamesInput(["Stream map '' matches no streams."])).toBe(true)
    expect(blamesInput(['Error while opening encoder'])).toBe(false)
    expect(reportsFullDisk(['av_interleaved_write_frame(): No space left on device'])).toBe(true)
    expect(reportsFullDisk(['Error writing trailer: There is not enough space on the disk.'])).toBe(
      true,
    )
    expect(reportsFullDisk(['Invalid data'])).toBe(false)
  })
})

describe('readWavHeader', () => {
  function wav(options: {
    channels?: number
    rate?: number
    bits?: number
    format?: number
    dataBytes: number
    list?: boolean
    fileBytes?: number
  }): { head: Uint8Array; size: number } {
    const { channels = 1, rate = 16_000, bits = 16, format = 1, dataBytes } = options
    const list =
      options.list === true ? Buffer.from('LIST\x04\x00\x00\x00INFO', 'latin1') : Buffer.alloc(0)
    const header = Buffer.alloc(44)
    header.write('RIFF', 0, 'latin1')
    header.writeUInt32LE(36 + list.length + dataBytes, 4)
    header.write('WAVEfmt ', 8, 'latin1')
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(format, 20)
    header.writeUInt16LE(channels, 22)
    header.writeUInt32LE(rate, 24)
    header.writeUInt32LE((rate * channels * bits) / 8, 28)
    header.writeUInt16LE((channels * bits) / 8, 32)
    header.writeUInt16LE(bits, 34)
    header.write('data', 36, 'latin1')
    header.writeUInt32LE(dataBytes, 40)
    // The LIST chunk goes between `fmt ` and `data`.
    const head = Buffer.concat([header.subarray(0, 36), list, header.subarray(36)])
    return { head, size: options.fileBytes ?? head.length + dataBytes }
  }

  it('reads the canonical 44 byte header', () => {
    const { head, size } = wav({ dataBytes: 32_000 })
    const header = readWavHeader(head, size)
    expect(header).toEqual({
      format: 1,
      channels: 1,
      sampleRate: 16_000,
      bitsPerSample: 16,
      dataBytes: 32_000,
    })
    expect(isWav16kMono(header)).toBe(true)
    expect(wav16kDurationMs(header?.dataBytes ?? 0)).toBe(1000)
  })

  it('walks past a LIST chunk in front of the data', () => {
    const { head, size } = wav({ dataBytes: 64_000, list: true })
    expect(readWavHeader(head, size)?.dataBytes).toBe(64_000)
  })

  it('cuts a promised size to what the file has, as for a file that was cut short', () => {
    const { head } = wav({ dataBytes: 1_000_000 })
    expect(readWavHeader(head, 44 + 8000)?.dataBytes).toBe(8000)
    expect(readWavHeader(head, 10)?.dataBytes).toBe(0)
  })

  it.each([
    ['44.1 kHz', { rate: 44_100 }],
    ['stereo', { channels: 2 }],
    ['8 bit', { bits: 8 }],
    ['float', { format: 3 }],
  ])('does not take %s for what whisper reads', (_name, options) => {
    const { head, size } = wav({ dataBytes: 1000, ...options })
    const header = readWavHeader(head, size)
    expect(header).toBeDefined()
    expect(isWav16kMono(header)).toBe(false)
  })

  it('says undefined for what is not a WAV file', () => {
    expect(readWavHeader(Buffer.from('not a wav file at all, but long enough'), 38)).toBeUndefined()
    expect(readWavHeader(Buffer.alloc(0), 0)).toBeUndefined()
    expect(readWavHeader(Buffer.from('RIFF....WAVE'), 12)).toBeUndefined()
    // fmt chunk missing before the data chunk.
    const noFormat = Buffer.concat([
      Buffer.from('RIFF\x10\x00\x00\x00WAVEdata\x00\x00\x00\x00', 'latin1'),
    ])
    expect(readWavHeader(noFormat, noFormat.length)).toBeUndefined()
    expect(isWav16kMono(undefined)).toBe(false)
  })

  it('reads the speech fixture of the transcription tests', () => {
    const file = join(FIXTURES, 'media', 'speech-16k-mono.wav')
    const bytes = readFileSync(file)
    const header = readWavHeader(bytes.subarray(0, 4096), bytes.length)
    expect(isWav16kMono(header)).toBe(true)
    expect(wav16kDurationMs(header?.dataBytes ?? 0)).toBe(11_000)
  })
})

// ---------------------------------------------------------------------------------------------
// The video import (src/main/import): the whitelists, the probe and the listing it reads
// ---------------------------------------------------------------------------------------------

/** The listing of a real run of the probe (tests/fixtures/ffmpeg/input-listing), as StderrDigest keeps it. */
function listing(name: string): string[] {
  const digest = new StderrDigest()
  digest.push(fixture('ffmpeg', 'input-listing', `${name}.txt`))
  digest.end()
  return digest.inputListing
}

describe('the whitelists of the input', () => {
  it('allow every job the demuxer it forces and no other, nested ones included', () => {
    for (const args of [remuxArgs(PLAN), recoverArgs(PLAN), wav16kArgs({ ...PLAN, track: 0 })]) {
      const input = args.indexOf('-i')
      expect(args[indexOfPair(args, '-format_whitelist', 'matroska,webm') + 1]).toBe(
        'matroska,webm',
      )
      expect(indexOfPair(args, '-format_whitelist', 'matroska,webm')).toBeLessThan(input)
      expect(args).not.toContain('-codec_whitelist')
    }
    const wav = wav16kArgs({ ...PLAN, inputFormat: 'wav', track: 0 })
    expect(indexOfPair(wav, '-format_whitelist', 'wav')).toBeGreaterThan(-1)
  })

  it('limit the decoders of a file KEYREC did not write, before the -i', () => {
    const args = wav16kArgs({ ...PLAN, inputFormat: 'mp4', decoders: 'import', track: 1 })
    const at = indexOfPair(args, '-codec_whitelist', IMPORT_DECODER_WHITELIST.join(','))

    expect(at).toBeGreaterThan(-1)
    expect(at).toBeLessThan(args.indexOf('-i'))
    expect(indexOfPair(args, '-f', INPUT_FORMATS.mp4)).toBeLessThan(args.indexOf('-i'))
    expect(indexOfPair(args, '-map', '0:a:1')).toBeGreaterThan(-1)
  })

  it('names decoders that the pinned build has (ffmpeg -decoders)', () => {
    const decoders = new Set(
      fixture('ffmpeg', 'decoders.txt')
        .split(/\r?\n/)
        .map((line) => /^\s*[VAS][.FSXBD]{5}\s+(\S+)/.exec(line)?.[1])
        .filter((name): name is string => name !== undefined),
    )
    for (const name of IMPORT_DECODER_WHITELIST) expect(decoders.has(name), name).toBe(true)
    expect(IMPORT_FORMAT_WHITELIST).toBe('mov,mp4,m4a,3gp,3g2,mj2,matroska,webm')
  })
})

describe('inputFormatOfContainer', () => {
  it.each([
    ['mp4', 'mp4'],
    ['MOV', 'mp4'],
    ['m4v', 'mp4'],
    ['.m4a', 'mp4'],
    ['mkv', 'webm'],
    ['webm', 'webm'],
    ['wav', 'wav'],
    ['avi', 'webm'],
    [null, 'webm'],
    [undefined, 'webm'],
  ] as const)('reads %s with the %s demuxer', (container, format) => {
    expect(inputFormatOfContainer(container)).toBe(format)
  })
})

describe('probeArgs', () => {
  it('reads the headers, copies nothing for no time, to nowhere', () => {
    expect(
      probeArgs({ input: 'C:\\Videos\\talk.mov', inputFormat: 'mp4', decoders: 'import' }),
    ).toEqual([
      '-hide_banner',
      '-nostdin',
      '-nostats',
      '-protocol_whitelist',
      'file',
      '-format_whitelist',
      'mov,mp4,m4a,3gp,3g2,mj2',
      '-codec_whitelist',
      IMPORT_DECODER_WHITELIST.join(','),
      '-f',
      'mov,mp4,m4a,3gp,3g2,mj2',
      '-i',
      'C:\\Videos\\talk.mov',
      '-map',
      '0:v?',
      '-map',
      '0:a?',
      '-c',
      'copy',
      '-t',
      '0',
      '-f',
      'null',
      '-',
    ])
  })
})

describe('StderrDigest.inputListing', () => {
  it('keeps the lines from Input #0 to Stream mapping, trimmed', () => {
    const lines = listing('mp4')

    expect(lines[0]).toMatch(/^Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'import-speech.mp4':$/)
    expect(lines.some((line) => line.startsWith('Stream mapping'))).toBe(false)
    expect(lines.some((line) => line.startsWith('Output #0'))).toBe(false)
    expect(lines.every((line) => line === line.trim())).toBe(true)
  })

  it('keeps nothing before Input #0, and at most INPUT_LISTING_LINES', () => {
    const digest = new StderrDigest()
    digest.push("[in#0 @ 0000020000000000] something\nInput #0, matroska,webm, from 'a.mkv':\n")
    digest.push(Array.from({ length: 300 }, (_, i) => `  Metadata line ${i}`).join('\n') + '\n')

    expect(digest.inputListing[0]).toMatch(/^Input #0/)
    expect(digest.inputListing).toHaveLength(INPUT_LISTING_LINES)
  })
})

describe('parseInputListing', () => {
  it('reads an H.264 + AAC MP4 of the pinned build', () => {
    expect(parseInputListing(listing('mp4'))).toEqual({
      demuxer: 'mov,mp4,m4a,3gp,3g2,mj2',
      durationMs: 11_000,
      bitRateKbps: 88,
      video: [
        {
          index: 0,
          codec: 'h264',
          width: 640,
          height: 360,
          fps: 30,
          pixelFormat: 'yuv420p',
          rotation: 0,
          color: null,
          isDefault: true,
        },
      ],
      audio: [{ index: 1, codec: 'aac', sampleRate: 16_000, channels: 1, isDefault: true }],
      otherStreams: 0,
    })
  })

  it('reads the rotation of the display matrix of a MOV', () => {
    expect(parseInputListing(listing('mov-rotated'))?.video[0]?.rotation).toBe(90)
  })

  it('reads a VP9 10-bit MKV with two Opus tracks, the first the default', () => {
    const probe = parseInputListing(listing('mkv-vp9-10bit'))

    expect(probe?.video[0]).toMatchObject({ codec: 'vp9', pixelFormat: 'yuv420p10le', fps: 30 })
    expect(probe?.audio).toEqual([
      { index: 1, codec: 'opus', sampleRate: 48_000, channels: 1, isDefault: true },
      { index: 2, codec: 'opus', sampleRate: 48_000, channels: 1, isDefault: false },
    ])
    expect(probe?.durationMs).toBe(11_010)
  })

  it('says null for the length and the rate of a WebM that MediaRecorder wrote', () => {
    const probe = parseInputListing(listing('webm-no-duration'))

    expect(probe).toMatchObject({ durationMs: null, bitRateKbps: null })
    expect(probe?.video[0]?.codec).toBe('vp8')
  })

  it('reads a video with no sound', () => {
    expect(parseInputListing(listing('video-only'))).toMatchObject({ durationMs: 2000, audio: [] })
  })

  it('reads the colour, the channels and the other streams of lines it was not given a capture of', () => {
    const probe = parseInputListing([
      "Input #0, matroska,webm, from 'hdr.mkv':",
      'Duration: 01:02:03.45, start: 0.000000, bitrate: 4823 kb/s',
      'Stream #0:0: Video: hevc (Main 10), yuv420p10le(tv, bt2020nc/bt2020/smpte2084, progressive), 3840x2160, 59.94 fps, 59.94 tbr, 1k tbn (default)',
      'Stream #0:1(eng): Audio: eac3, 48000 Hz, 5.1(side), fltp, 640 kb/s (default)',
      'Stream #0:2: Audio: flac, 44100 Hz, 3 channels, s16',
      'Stream #0:3(eng): Subtitle: subrip (default)',
    ])

    expect(probe).toMatchObject({ durationMs: 3_723_450, bitRateKbps: 4823, otherStreams: 1 })
    expect(probe?.video[0]).toMatchObject({
      codec: 'hevc',
      width: 3840,
      height: 2160,
      fps: 59.94,
      color: { space: 'bt2020nc', primaries: 'bt2020', transfer: 'smpte2084' },
    })
    expect(probe?.audio.map((stream) => stream.channels)).toEqual([6, 3])
  })

  it('reads the listing of a codec that -codec_whitelist refused, after the lines that say so', () => {
    const probe = parseInputListing(listing('mpeg4-not-allowed'))

    expect(probe?.video[0]).toMatchObject({ codec: 'mpeg4', width: null, height: null, fps: 25 })
    expect(probe?.audio[0]).toMatchObject({ codec: 'aac', channels: 1 })
    expect(fixture('ffmpeg', 'input-listing', 'mpeg4-not-allowed.txt')).toContain(
      'Codec (mpeg4) not on whitelist',
    )
  })

  it('is undefined when ffmpeg could not open the input', () => {
    expect(
      parseInputListing([
        '[in#0 @ 0000020000000000] Error opening input: Invalid data found when processing input',
      ]),
    ).toBeUndefined()
  })
})

describe('planCompression', () => {
  const picture = (video: Partial<ProbedVideoStream>, audioChannels: (number | null)[] = [2]) =>
    ({
      demuxer: 'mov,mp4,m4a,3gp,3g2,mj2',
      durationMs: 7_200_000,
      bitRateKbps: 4000,
      video: [
        {
          index: 0,
          codec: 'h264',
          width: 1920,
          height: 1080,
          fps: 30,
          pixelFormat: 'yuv420p',
          rotation: 0,
          color: null,
          isDefault: true,
          ...video,
        },
      ],
      audio: audioChannels.map((channels, index) => ({
        index: index + 1,
        codec: 'aac',
        sampleRate: 48_000,
        channels,
        isDefault: index === 0,
      })),
      otherStreams: 0,
    }) satisfies MediaProbe

  it.each([
    [640, 360, 640, 360, 33],
    [854, 480, 854, 480, 33],
    [1280, 720, 1280, 720, 32],
    [1920, 1080, 1920, 1080, 31],
    [2560, 1440, 1920, 1080, 31],
    [3840, 2160, 1920, 1080, 31],
    [2048, 1536, 1920, 1440, 24],
    [1080, 1920, 1080, 1920, 31],
  ])('%ix%i comes out %ix%i at CRF %i', (width, height, outWidth, outHeight, crf) => {
    const plan = planCompression(picture({ width, height }), 8)

    expect(plan).toMatchObject({ width: outWidth, height: outHeight, crf })
    expect(plan.scale).toBe(outWidth !== width)
  })

  it('swaps the sides of a picture that the display matrix turns, before it limits them', () => {
    expect(planCompression(picture({ width: 3840, height: 2160, rotation: -90 }), 8)).toMatchObject(
      { width: 1080, height: 1920, scale: true },
    )
    expect(planCompression(picture({ width: 1280, height: 720, rotation: 90 }), 8)).toMatchObject({
      width: 720,
      height: 1280,
      scale: false,
    })
    expect(planCompression(picture({ width: 1280, height: 720, rotation: 180 }), 8)).toMatchObject({
      width: 1280,
      height: 720,
    })
  })

  it('makes odd sides even, and never makes a picture larger', () => {
    expect(planCompression(picture({ width: 641, height: 361 }), 8)).toMatchObject({
      width: 640,
      height: 360,
      scale: true,
    })
    expect(planCompression(picture({ width: 320, height: 180 }), 8)).toMatchObject({
      width: 320,
      height: 180,
      scale: false,
    })
  })

  it.each([
    [60, 30, 240],
    [59.94, 30, 240],
    [50, 30, 240],
    [30, null, 240],
    [29.97, null, 240],
    [25, null, 200],
    [24, null, 192],
    [null, null, 240],
  ])('%s fps: made at %s, a key frame every %i frames', (fps, out, keyframes) => {
    expect(planCompression(picture({ fps }), 8)).toMatchObject({
      fps: out,
      keyframeInterval: keyframes,
    })
  })

  it('keeps 10 bits in profile 2, with the colour of the input', () => {
    const color = { space: 'bt2020nc', primaries: 'bt2020', transfer: 'smpte2084' }

    expect(
      planCompression(picture({ pixelFormat: 'yuv420p10le', codec: 'hevc', color }), 8),
    ).toMatchObject({ pixelFormat: 'yuv420p10le', profile: 2, color })
    expect(planCompression(picture({ pixelFormat: 'p010le' }), 8)).toMatchObject({ profile: 2 })
    expect(planCompression(picture({ pixelFormat: 'yuvj420p' }), 8)).toMatchObject({
      pixelFormat: 'yuv420p',
      profile: 0,
    })
  })

  it('makes every audio track Opus: 96k for mono, 128k for stereo, 5.1 mixed down to stereo', () => {
    expect(planCompression(picture({}, [1, 2, 6, null]), 8).audio).toEqual([
      { bitrateKbps: 96, channels: null },
      { bitrateKbps: 128, channels: null },
      { bitrateKbps: 128, channels: 2 },
      { bitrateKbps: 128, channels: 2 },
    ])
    expect(planCompression(picture({}, []), 8).audio).toEqual([])
  })

  it.each([
    [1, 2],
    [2, 2],
    [4, 3],
    [8, 7],
    [16, 8],
    [64, 8],
  ])('%i cores: %i threads, one left for the rest of the machine', (cores, threads) => {
    expect(planCompression(picture({}), cores).threads).toBe(threads)
  })

  it('refuses an input with no video, or no size', () => {
    expect(() => planCompression({ ...picture({}), video: [] }, 8)).toThrow(RangeError)
    expect(() => planCompression(picture({ width: null }), 8)).toThrow(RangeError)
  })
})

describe('compressVp9Args', () => {
  const plan = {
    input: 'C:\\Users\\Ana\\KEYREC\\2026-12-14\\aula.mp4',
    tmp: 'C:\\Users\\Ana\\KEYREC\\2026-12-14\\aula-compact.webm.tmp',
    container: 'webm',
    inputFormat: 'mp4',
    decoders: 'import',
  } as const

  it('re-encodes the first video and every audio track, at constant quality, in one pass', () => {
    const compression = planCompression(
      {
        demuxer: 'mov,mp4,m4a,3gp,3g2,mj2',
        durationMs: 7_200_000,
        bitRateKbps: 8000,
        video: [
          {
            index: 0,
            codec: 'h264',
            width: 3840,
            height: 2160,
            fps: 60,
            pixelFormat: 'yuv420p',
            rotation: 0,
            color: null,
            isDefault: true,
          },
        ],
        audio: [
          { index: 1, codec: 'aac', sampleRate: 48_000, channels: 6, isDefault: true },
          { index: 2, codec: 'aac', sampleRate: 48_000, channels: 1, isDefault: false },
        ],
        otherStreams: 1,
      },
      8,
    )

    expect(compressVp9Args({ ...plan, compression })).toEqual([
      ...COMMON,
      '-format_whitelist',
      'mov,mp4,m4a,3gp,3g2,mj2',
      '-codec_whitelist',
      IMPORT_DECODER_WHITELIST.join(','),
      '-f',
      'mov,mp4,m4a,3gp,3g2,mj2',
      '-i',
      plan.input,
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-sn',
      '-dn',
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
      '-vf',
      'fps=30,scale=1920:1080:flags=lanczos',
      '-c:v',
      'libvpx-vp9',
      '-deadline',
      'good',
      '-cpu-used',
      '4',
      '-row-mt',
      '1',
      '-tile-columns',
      '2',
      '-threads',
      '7',
      '-crf',
      '31',
      '-b:v',
      '0',
      '-g',
      '240',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'libopus',
      '-vbr',
      'on',
      '-application',
      'audio',
      '-b:a:0',
      '128k',
      '-ac:a:0',
      '2',
      '-b:a:1',
      '96k',
      '-progress',
      'pipe:1',
      '-f',
      'webm',
      plan.tmp,
    ])
  })

  it('has no -vf when nothing changes, and says profile 2 and the colour of a 10-bit input', () => {
    const args = compressVp9Args({
      ...plan,
      compression: {
        width: 1920,
        height: 1080,
        scale: false,
        fps: null,
        crf: 31,
        pixelFormat: 'yuv420p10le',
        profile: 2,
        color: { space: 'bt2020nc', primaries: 'bt2020', transfer: 'arib-std-b67' },
        keyframeInterval: 200,
        threads: 3,
        audio: [],
      },
    })

    expect(args).not.toContain('-vf')
    expect(args).not.toContain('-c:a')
    expect(args.slice(args.indexOf('-pix_fmt'), args.indexOf('-progress'))).toEqual([
      '-pix_fmt',
      'yuv420p10le',
      '-profile:v',
      '2',
      '-color_primaries',
      'bt2020',
      '-color_trc',
      'arib-std-b67',
      '-colorspace',
      'bt2020nc',
    ])
  })
})
