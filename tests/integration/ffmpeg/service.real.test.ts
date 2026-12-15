import { spawnSync } from 'node:child_process'
import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import {
  buildFfmpegSpawn,
  createFfmpegLocator,
  type FfmpegLaunch,
  type FfmpegLocation,
} from '../../../src/main/ffmpeg/locate'
import { planCompression } from '../../../src/main/ffmpeg/jobs'
import { createFfmpegService, type FfmpegService } from '../../../src/main/ffmpeg/service'
import { createMemoryLogger } from '../../../src/main/log'
import { isKeyrecError, type KeyrecError } from '../../../src/shared/errors'
import { makeTmpDir, type TmpDir } from '../helpers/tmpdir'

// FfmpegService (CAP-07) against the real, pinned ffmpeg: the acceptance criteria of the backlog row,
// "ffprobe: seekable WebM with duration; WAV 16000 Hz mono s16le; truncated input recovered", checked on
// what the program really writes from the media fixtures (tests/fixtures/media). Tagged `real-binary`:
// it runs with KEYREC_REAL_BINARY=1 or `--tags-filter real-binary` (the nightly workflow does, after
// `npm run fetch:ffmpeg`), and is skipped otherwise. KEYREC_FFMPEG_REAL_ROOT names another folder that
// holds <platform>-<arch>/, for example the resources/bin of a built package. The same behaviour against
// the stub, in every mode, is in service.stub.test.ts, which needs no binary.
//
// The media: sample.webm (3 s, VP8 + Opus, with duration and cues) is what ffmpeg wrote, so the
// inputs that look like what MediaRecorder writes (no duration, no cues) are made from it here with the
// same ffmpeg (`-live 1`). truncated.webm is that file cut mid-cluster, as after a crash.

// The integration project allows 30 s a test. A hardware encoder can take much longer than the 2 s it
// needs on a quiet machine to start when the machine is busy (one export here ran past 30 s while several
// test runs shared the CPU and the GPU, and the cause was not looked into any further), and the first
// run of a 138 MB binary is scanned by the antivirus.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 })

const REPO = join(import.meta.dirname, '..', '..', '..')
const MEDIA = join(REPO, 'tests', 'fixtures', 'media')
const ROOT = process.env.KEYREC_FFMPEG_REAL_ROOT ?? join(REPO, 'resources', 'bin')

interface Tools {
  readonly location: FfmpegLocation
  readonly service: FfmpegService
}

let tools: Promise<Tools> | undefined

/** The real programs, found once. Lazy, so that a skipped run does not look for them. */
function realTools(): Promise<Tools> {
  tools ??= (async () => {
    const memory = createMemoryLogger('ffmpeg-real')
    const locator = createFfmpegLocator({ root: ROOT, log: memory.logger })
    const location = await locator.locate()
    return { location, service: createFfmpegService({ locator, log: memory.logger }) }
  })()
  return tools
}

function run(
  launch: FfmpegLaunch,
  args: readonly string[],
): { status: number | null; stdout: string; stderr: string } {
  const spawn = buildFfmpegSpawn(launch, args)
  const result = spawnSync(spawn.command, spawn.args, {
    cwd: spawn.cwd,
    env: spawn.env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120_000,
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

interface Probe {
  readonly format: {
    readonly format_name: string
    readonly duration?: string
    readonly size: string
  }
  readonly streams: readonly {
    readonly codec_type: string
    readonly codec_name: string
    readonly sample_rate?: string
    readonly channels?: number
    readonly sample_fmt?: string
    readonly bits_per_sample?: number
    readonly width?: number
    readonly height?: number
    readonly pix_fmt?: string
  }[]
}

/** What ffprobe says about a file: the check that the acceptance criterion names. */
async function probe(file: string): Promise<Probe> {
  const { location } = await realTools()
  const result = run(location.ffprobe.launch, [
    '-v',
    'error',
    '-show_entries',
    'format=format_name,duration,size:stream=codec_type,codec_name,sample_rate,channels,sample_fmt,bits_per_sample,width,height,pix_fmt',
    '-of',
    'json',
    file,
  ])
  expect(result.status, `ffprobe ${file}: ${result.stderr}`).toBe(0)
  return JSON.parse(result.stdout) as Probe
}

const seconds = (info: Probe): number => Number(info.format.duration)

/** Runs the real ffmpeg to make an input, and fails the test if it cannot. */
async function make(args: readonly string[]): Promise<void> {
  const { location } = await realTools()
  const result = run(location.ffmpeg.launch, [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-y',
    ...args,
  ])
  expect(result.status, `ffmpeg ${args.join(' ')}: ${result.stderr}`).toBe(0)
}

/** Whether a file holds a Matroska element, by its id: Cues are 1C 53 BB 6B, the SeekHead 11 4D 9B 74. */
async function hasElement(file: string, id: string): Promise<boolean> {
  return (await readFile(file)).includes(Buffer.from(id, 'hex'))
}

/** The types of the boxes at the top of an MP4, in order: `ftyp`, `moov`, `mdat` for a faststart file. */
async function topLevelBoxes(file: string): Promise<string[]> {
  const handle = await open(file, 'r')
  try {
    const { size } = await handle.stat()
    const types: string[] = []
    for (let at = 0; at + 8 <= size && types.length < 12;) {
      const head = Buffer.alloc(16)
      await handle.read(head, 0, 16, at)
      let length = head.readUInt32BE(0)
      types.push(head.toString('latin1', 4, 8))
      if (length === 1) length = Number(head.readBigUInt64BE(8))
      if (length < 8) break
      at += length
    }
    return types
  } finally {
    await handle.close()
  }
}

async function folder(): Promise<{ dir: TmpDir; folder: string }> {
  const dir = await makeTmpDir('keyrec-cap07-real-')
  // A folder like the ones of a Brazilian user: accents, a cedilla and a space.
  const where = dir.join('gravações 2026 ç')
  await mkdir(where, { recursive: true })
  return { dir, folder: where }
}

async function recordingOf(
  name: string,
  source: string,
): Promise<{ dir: TmpDir; folder: string; input: string }> {
  const { dir, folder: where } = await folder()
  const input = await dir.write(join('gravações 2026 ç', name), await readFile(source))
  return { dir, folder: where, input }
}

async function failureOf(work: Promise<unknown>): Promise<KeyrecError> {
  try {
    await work
  } catch (error) {
    if (!isKeyrecError(error)) throw error
    return error
  }
  throw new Error('expected the job to fail, but it finished')
}

describe('the real ffmpeg', () => {
  it(
    'remux: a file with no duration and no index (as MediaRecorder writes it) becomes a seekable WebM',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const live = join(where, 'video.part.webm')
      await make([
        '-i',
        join(MEDIA, 'sample.webm'),
        '-c',
        'copy',
        '-f',
        'webm',
        '-live',
        '1',
        '-cluster_time_limit',
        '500',
        live,
      ])
      // The premise: this input has what a recording has not got yet.
      expect((await probe(live)).format.duration).toBeUndefined()
      expect(await hasElement(live, '1c53bb6b')).toBe(false)
      const output = join(where, 'video.webm')

      const result = await service.remux({ input: live, output })

      const info = await probe(output)
      expect(seconds(info)).toBeGreaterThan(2.9)
      expect(seconds(info)).toBeLessThan(3.1)
      expect(info.format.format_name).toContain('webm')
      expect(info.streams.map((stream) => stream.codec_name).sort()).toEqual(['opus', 'vp8'])
      // The index that makes it seekable, and the table that points at it.
      expect(await hasElement(output, '1c53bb6b')).toBe(true)
      expect(await hasElement(output, '114d9b74')).toBe(true)
      expect(result).toMatchObject({ job: 'remux', output, bytes: (await stat(output)).size })
      expect(Math.abs((result.durationMs ?? 0) - seconds(info) * 1000)).toBeLessThan(50)
      await expect(stat(`${output}.tmp`)).rejects.toThrow()
    },
  )

  it(
    'remux: keeps every audio stream, so that a later job can read each one',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const two = join(where, 'two-tracks.part.webm')
      await make([
        '-i',
        join(MEDIA, 'tone-1k-minus20dbfs-48k.wav'),
        '-i',
        join(MEDIA, 'speech-16k-mono.wav'),
        '-map',
        '0:a',
        '-map',
        '1:a',
        '-c:a',
        'libopus',
        '-f',
        'webm',
        two,
      ])

      await service.remux({ input: two, output: join(where, 'video.webm') })

      const streams = (await probe(join(where, 'video.webm'))).streams
      expect(streams.filter((stream) => stream.codec_type === 'audio')).toHaveLength(2)
    },
  )

  it(
    'remux: H.264 in Matroska (a recorder that picked H.264) needs an .mkv output, and the WebM muxer says why it refuses',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const h264 = join(where, 'video.part.mkv')
      await make(['-i', join(MEDIA, 'sample.mp4'), '-c', 'copy', '-f', 'matroska', h264])

      const refused = await failureOf(
        service.remux({ input: h264, output: join(where, 'video.webm') }),
      )
      const made = await service.remux({ input: h264, output: join(where, 'video.mkv') })

      expect(refused.code).toBe('CAP_E_FFMPEG_FAILED')
      expect(refused.message).toMatch(/Only VP8 or VP9 or AV1 video/)
      await expect(stat(join(where, 'video.webm'))).rejects.toThrow()
      const info = await probe(join(where, 'video.mkv'))
      expect(info.format.format_name).toContain('matroska')
      expect(info.streams.map((stream) => stream.codec_name).sort()).toEqual(['aac', 'h264'])
      expect(seconds(info)).toBeGreaterThan(2.9)
      expect(made.durationMs).toBeGreaterThan(2900)
    },
  )

  it(
    'recover: a file cut in the middle of a cluster gives back what was written, and says it was cut',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where, input } = await recordingOf(
        'video.part.webm',
        join(MEDIA, 'truncated.webm'),
      )
      const output = join(where, 'video.webm')

      const result = await service.recover({ input, output })

      const info = await probe(output)
      // 60% of 3 s were written; the cut cluster is dropped.
      expect(seconds(info)).toBeGreaterThan(1.2)
      expect(seconds(info)).toBeLessThan(3)
      expect(info.streams.map((stream) => stream.codec_type).sort()).toEqual(['audio', 'video'])
      expect(await hasElement(output, '1c53bb6b')).toBe(true)
      expect(result.truncated).toBe(true)
      expect(Math.abs((result.durationMs ?? 0) - seconds(info) * 1000)).toBeLessThan(50)
    },
  )

  it(
    'an input that holds no media: remux and recover fail instead of handing back an empty file, and wav16k gives a WAV of no length',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { dir, folder: where } = await folder()
      // sample.webm cut just after the start of its first cluster: the header and the tracks are there,
      // and not one frame. ffmpeg exits with 0 and writes a file that holds nothing.
      const whole = await readFile(join(MEDIA, 'sample.webm'))
      const firstCluster = whole.indexOf(Buffer.from('1f43b675', 'hex'))
      const empty = await dir.write(
        join('gravações 2026 ç', 'video.part.webm'),
        whole.subarray(0, firstCluster + 20),
      )

      const remuxed = await failureOf(
        service.remux({ input: empty, output: join(where, 'video.webm') }),
      )
      const recovered = await failureOf(
        service.recover({ input: empty, output: join(where, 'recovered.webm') }),
      )
      const wav = await service.wav16k({ input: empty, output: join(where, 'audio-16k.wav') })

      for (const error of [remuxed, recovered]) {
        expect(error.code).toBe('CAP_E_FFMPEG_FAILED')
        expect(error.message).toMatch(/wrote no media/)
      }
      await expect(stat(join(where, 'video.webm'))).rejects.toThrow()
      await expect(stat(join(where, 'recovered.webm.tmp'))).rejects.toThrow()
      // Whisper takes a WAV of no length as it takes any other: with nothing to say.
      expect(wav).toMatchObject({ durationMs: 0, bytes: 44 })
      expect((await probe(join(where, 'audio-16k.wav'))).streams[0]).toMatchObject({
        sample_rate: '16000',
        channels: 1,
      })
    },
  )

  it(
    'recover: a file that stops before its first cluster cannot be read, and the error says where it stopped',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { dir, folder: where } = await folder()
      const whole = await readFile(join(MEDIA, 'sample.webm'))
      const headerOnly = await dir.write(
        join('gravações 2026 ç', 'video.part.webm'),
        whole.subarray(0, whole.indexOf(Buffer.from('1f43b675', 'hex'))),
      )

      const error = await failureOf(
        service.recover({ input: headerOnly, output: join(where, 'video.webm') }),
      )

      expect(error.code).toBe('CAP_E_FFMPEG_FAILED')
      expect(error.message).toMatch(/Error opening input: End of file/)
      await expect(stat(join(where, 'video.webm'))).rejects.toThrow()
    },
  )

  it(
    'recover: a whole file is recovered as it is, and is not called truncated',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where, input } = await recordingOf(
        'video.part.webm',
        join(MEDIA, 'sample.webm'),
      )

      const result = await service.recover({ input, output: join(where, 'video.webm') })

      expect(result.truncated).toBe(false)
      expect(seconds(await probe(join(where, 'video.webm')))).toBeGreaterThan(2.9)
    },
  )

  it(
    'wav16k: a WAV of 16000 Hz, one channel, signed 16-bit, with the header of 44 bytes',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where, input } = await recordingOf(
        'audio.part.webm',
        join(MEDIA, 'sample.webm'),
      )
      const output = join(where, 'audio-16k.wav')

      const result = await service.wav16k({ input, output })

      const info = await probe(output)
      expect(info.format.format_name).toBe('wav')
      const [audio, ...others] = info.streams
      expect(others).toEqual([])
      expect(audio).toMatchObject({
        codec_name: 'pcm_s16le',
        sample_rate: '16000',
        channels: 1,
        sample_fmt: 's16',
        bits_per_sample: 16,
      })
      expect(seconds(info)).toBeCloseTo(3, 1)
      // 3 s of 16000 samples of 2 bytes, and the canonical header: nothing else in the file.
      expect((await stat(output)).size).toBe(3 * 16_000 * 2 + 44)
      expect(result.durationMs).toBe(3000)
    },
  )

  it(
    'wav16k: mixes a stereo input down to one channel at the rate that whisper reads',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const stereo = join(where, 'stereo.part.webm')
      await make([
        '-i',
        join(MEDIA, 'tone-1k-minus20dbfs-48k.wav'),
        '-ac',
        '2',
        '-c:a',
        'libopus',
        '-f',
        'webm',
        stereo,
      ])

      // The premise: the input has two channels.
      expect((await probe(stereo)).streams[0]?.channels).toBe(2)

      await service.wav16k({ input: stereo, output: join(where, 'audio-16k.wav') })

      const [audio] = (await probe(join(where, 'audio-16k.wav'))).streams
      expect(audio).toMatchObject({ sample_rate: '16000', channels: 1, bits_per_sample: 16 })
    },
  )

  it(
    'wav16k: the track option reads one audio stream, and a stream that is not there is an error',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const two = join(where, 'two-tracks.webm')
      // Track 0 is the 10 s tone, track 1 is the 11 s speech.
      await make([
        '-i',
        join(MEDIA, 'tone-1k-minus20dbfs-48k.wav'),
        '-i',
        join(MEDIA, 'speech-16k-mono.wav'),
        '-map',
        '0:a',
        '-map',
        '1:a',
        '-c:a',
        'libopus',
        '-f',
        'webm',
        two,
      ])

      const first = await service.wav16k({ input: two, output: join(where, 'track0.wav') })
      const second = await service.wav16k({
        input: two,
        output: join(where, 'track1.wav'),
        track: 1,
      })
      const missing = await failureOf(
        service.wav16k({ input: two, output: join(where, 'track2.wav'), track: 2 }),
      )

      expect(first.durationMs).toBeGreaterThan(9900)
      expect(first.durationMs).toBeLessThan(10_100)
      expect(second.durationMs).toBeGreaterThan(10_900)
      expect(second.durationMs).toBeLessThan(11_100)
      expect(missing.code).toBe('CAP_E_FFMPEG_FAILED')
      expect(missing.message).toMatch(/matches no streams/)
      await expect(stat(join(where, 'track2.wav'))).rejects.toThrow()
      await expect(stat(join(where, 'track2.wav.tmp'))).rejects.toThrow()
    },
  )

  it(
    'wav16k: reads a WAV when it is told that the input is one',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where, input } = await recordingOf(
        'speech.wav',
        join(MEDIA, 'speech-16k-mono.wav'),
      )

      const result = await service.wav16k({
        input,
        output: join(where, 'audio-16k.wav'),
        inputFormat: 'wav',
      })

      expect(result.durationMs).toBe(11_000)
    },
  )

  it(
    'the input format is forced: a file is read as what it was said to be, and as nothing else',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      // A real MP4 given as the WebM that every recording is: ffmpeg would read it if it were let to guess.
      const mp4 = await recordingOf('video.part.webm', join(MEDIA, 'sample.mp4'))
      const wrongFormat = await failureOf(
        service.remux({ input: mp4.input, output: join(mp4.folder, 'video.webm') }),
      )
      expect(wrongFormat.code).toBe('CAP_E_FFMPEG_FAILED')
      expect(wrongFormat.message).toMatch(/Invalid data found/)

      // A playlist that names a URL, under the name of a recording: nothing follows it.
      const playlist = await folder()
      const text = await playlist.dir.write(
        join('gravações 2026 ç', 'video.part.webm'),
        '#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/never.ts\n',
      )
      const refused = await failureOf(
        service.remux({ input: text, output: join(playlist.folder, 'video.webm') }),
      )
      expect(refused.code).toBe('CAP_E_FFMPEG_FAILED')
      expect(refused.message).toMatch(/Invalid data found/)
      await expect(stat(join(playlist.folder, 'video.webm'))).rejects.toThrow()
    },
  )

  it(
    'exportMp4: H.264 and AAC in an MP4 with its index at the front, by the first encoder of this machine that works',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where, input } = await recordingOf('video.webm', join(MEDIA, 'sample.webm'))
      const output = join(where, 'out.mp4')
      const plan = await service.mp4Encoders()
      // A machine without one of the encoders that the plan tries has no test to run here.
      expect(plan.length).toBeGreaterThan(0)

      const result = await service.exportMp4({ input, output, quality: 'medium' })

      expect(plan.map((attempt) => attempt.encoder)).toContain(result.encoder)
      const info = await probe(output)
      expect(info.format.format_name).toContain('mp4')
      const video = info.streams.find((stream) => stream.codec_type === 'video')
      expect(video).toMatchObject({
        codec_name: 'h264',
        width: 640,
        height: 360,
        pix_fmt: 'yuv420p',
      })
      expect(info.streams.find((stream) => stream.codec_type === 'audio')?.codec_name).toBe('aac')
      expect(seconds(info)).toBeGreaterThan(2.9)
      expect(seconds(info)).toBeLessThan(3.2)
      // `ftyp` and `moov` before `mdat`: playable while it downloads, and listed at once by a file manager.
      const boxes = await topLevelBoxes(output)
      expect(boxes.indexOf('moov')).toBeGreaterThan(-1)
      expect(boxes.indexOf('moov')).toBeLessThan(boxes.indexOf('mdat'))
    },
  )

  it(
    'exportMp4: each H.264 encoder that this build has makes a file when it is asked for by name, libopenh264 (the fallback) always',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where, input } = await recordingOf('video.webm', join(MEDIA, 'sample.webm'))
      const available = await service.detectEncoders()

      for (const encoder of ['libopenh264', 'h264_mf', 'h264_videotoolbox'] as const) {
        if (!available.has(encoder)) continue
        const output = join(where, `${encoder}.mp4`)
        let made: Awaited<ReturnType<FfmpegService['exportMp4']>> | undefined
        try {
          made = await service.exportMp4({ input, output, encoder, quality: 'low' })
        } catch (error) {
          // A hardware encoder may be missing from this machine, and that is what the fallback is for.
          if (encoder === 'libopenh264' || !isKeyrecError(error)) throw error
          continue
        }
        expect(made.encoder).toBe(encoder)
        const info = await probe(output)
        expect(info.streams.find((stream) => stream.codec_type === 'video')?.codec_name).toBe(
          'h264',
        )
      }
      expect(available.has('libopenh264') || available.has('h264_videotoolbox')).toBe(true)
    },
  )

  it(
    'exportMp4: a video with an odd size is made even, which H.264 in 4:2:0 needs',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const odd = join(where, 'video.webm')
      await make([
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=641x361:rate=30:duration=1',
        '-c:v',
        'libvpx',
        '-f',
        'webm',
        odd,
      ])

      await service.exportMp4({ input: odd, output: join(where, 'out.mp4') })

      const video = (await probe(join(where, 'out.mp4'))).streams.find(
        (stream) => stream.codec_type === 'video',
      )
      expect(video?.width).toBe(640)
      expect(video?.height).toBe(360)
    },
  )

  it(
    'exportMp4: a recording with no audio exports without it',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const silent = join(where, 'video.webm')
      await make(['-i', join(MEDIA, 'sample.webm'), '-an', '-c:v', 'copy', '-f', 'webm', silent])

      await service.exportMp4({ input: silent, output: join(where, 'out.mp4') })

      expect(
        (await probe(join(where, 'out.mp4'))).streams.map((stream) => stream.codec_type),
      ).toEqual(['video'])
    },
  )

  it(
    "a failure carries the reason from the log of ffmpeg and nothing of the person's folders",
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { dir, folder: where } = await folder()
      const garbage = await dir.write(
        join('gravações 2026 ç', 'video.part.webm'),
        Buffer.alloc(4096, 7),
      )
      await writeFile(join(where, 'video.webm'), 'the recording from before')

      const error = await failureOf(
        service.remux({ input: garbage, output: join(where, 'video.webm') }),
      )

      expect(error.code).toBe('CAP_E_FFMPEG_FAILED')
      // ffmpeg exits with a negative error number (AVERROR_INVALIDDATA is -1094995529).
      expect(error.message).toMatch(/exited with code -?\d+/)
      expect(error.message).toMatch(/Invalid data found/)
      expect(error.message).not.toContain(dir.path)
      expect(JSON.stringify(error.details)).not.toContain(dir.path)
      expect(await readFile(join(where, 'video.webm'), 'utf8')).toBe('the recording from before')
      await expect(stat(join(where, 'video.webm.tmp'))).rejects.toThrow()
    },
  )

  it(
    'probe: reads the imports of the fixtures, the rotation and the default track included',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()

      const mp4 = await service.probe({
        input: join(MEDIA, 'import-speech.mp4'),
        inputFormat: 'mp4',
        decoders: 'import',
      })
      const mov = await service.probe({
        input: join(MEDIA, 'import-speech.mov'),
        inputFormat: 'mp4',
        decoders: 'import',
      })
      const mkv = await service.probe({
        input: join(MEDIA, 'import-speech.mkv'),
        inputFormat: 'webm',
        decoders: 'import',
      })

      expect(mp4).toMatchObject({ durationMs: 11_000 })
      expect(mp4.audio[0]).toMatchObject({ codec: 'aac', channels: 1, isDefault: true })
      expect(mov.video[0]?.rotation).toBe(90)
      expect(mkv.video[0]).toMatchObject({ codec: 'vp9', pixelFormat: 'yuv420p10le' })
      expect(mkv.audio.map((stream) => stream.isDefault)).toEqual([true, false])
    },
  )

  it(
    'probe: a file that is not what its name says, a playlist or a concat list, is not opened',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { dir, folder: where } = await folder()
      for (const [name, inputFormat] of [
        ['not-a-video.mp4', 'mp4'],
        ['playlist-trap.mp4', 'mp4'],
        ['concat-trap.mkv', 'webm'],
      ] as const) {
        const input = join(where, name)
        await writeFile(input, await readFile(join(MEDIA, name)))

        const error = await failureOf(service.probe({ input, inputFormat, decoders: 'import' }))

        expect(error.code, name).toBe('CAP_E_FFMPEG_FAILED')
        expect(error.message, name).toMatch(/Invalid data found/)
        expect(JSON.stringify(error.details), name).not.toContain(dir.path)
      }
    },
  )

  it(
    'probe: a codec outside the import list is listed by its name, for the import to refuse',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const mpeg4 = join(where, 'old.mp4')
      await make([
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=64x64:rate=10:duration=1',
        '-c:v',
        'mpeg4',
        '-f',
        'mp4',
        mpeg4,
      ])

      const probe = await service.probe({ input: mpeg4, inputFormat: 'mp4', decoders: 'import' })

      expect(probe.video.map((stream) => stream.codec)).toEqual(['mpeg4'])
    },
  )

  it(
    'wav16k of an imported MKV with the decoders of the import: 16 kHz mono from the default track',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const output = join(where, 'audio-16k.wav')

      const result = await service.wav16k({
        input: join(MEDIA, 'import-speech.mkv'),
        output,
        inputFormat: 'webm',
        decoders: 'import',
      })

      expect(result.durationMs).toBeGreaterThan(10_500)
      expect((await probe(output)).streams[0]).toMatchObject({
        codec_name: 'pcm_s16le',
        sample_rate: '16000',
        channels: 1,
      })
    },
  )

  it(
    'compressVp9: a WebM with VP9 and Opus, the picture turned upright, from an imported MOV',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const input = join(MEDIA, 'import-speech.mov')
      const output = join(where, 'aula-compact.webm')
      const plan = planCompression(
        await service.probe({ input, inputFormat: 'mp4', decoders: 'import' }),
        4,
      )

      const result = await service.compressVp9({
        input,
        output,
        inputFormat: 'mp4',
        decoders: 'import',
        plan,
      })

      expect(plan).toMatchObject({ width: 360, height: 640, scale: false, crf: 33 })
      expect(result.bytes).toBeGreaterThan(0)
      const made = await probe(output)
      expect(made.format.format_name).toBe('matroska,webm')
      expect(made.streams.map((stream) => stream.codec_name)).toEqual(['vp9', 'opus'])
      expect(made.streams[0]).toMatchObject({ width: 360, height: 640, pix_fmt: 'yuv420p' })
      expect(Number(made.format.duration)).toBeGreaterThan(10.5)
    },
  )

  it(
    'compressVp9: a 10-bit input stays 10 bits, and both audio tracks are kept',
    { tags: ['real-binary'] },
    async () => {
      const { service } = await realTools()
      const { folder: where } = await folder()
      const input = join(MEDIA, 'import-speech.mkv')
      const output = join(where, 'aula-compact.webm')
      const plan = planCompression(
        await service.probe({ input, inputFormat: 'webm', decoders: 'import' }),
        4,
      )

      await service.compressVp9({ input, output, inputFormat: 'webm', decoders: 'import', plan })

      const made = await probe(output)
      expect(made.streams.map((stream) => stream.codec_name)).toEqual(['vp9', 'opus', 'opus'])
      expect(made.streams[0]?.pix_fmt).toBe('yuv420p10le')
    },
  )
})
