import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { makeTmpDir } from '../../integration/helpers/tmpdir'
import { FIXTURES, MEDIA, lf, readCalls, runStub, silentWav, type StubOptions } from './helpers'

// The ffprobe stub (TEST-04). Its answers are those of runs of the pinned ffprobe
// (resources/ffmpeg/VERSION.json) on the media fixtures, kept in tests/fixtures/ffmpeg/probe.

// Starting a Node process takes a while on a Windows machine that is busy with something else.
vi.setConfig({ testTimeout: 30_000 })

const SAMPLE_WEBM = join(MEDIA, 'sample.webm')
const SAMPLE_MP4 = join(MEDIA, 'sample.mp4')
const SPEECH = join(MEDIA, 'speech-16k-mono.wav')
const JSON_ARGS = ['-v', 'error', '-show_format', '-show_streams', '-of', 'json']

interface Answer {
  streams: Record<string, unknown>[]
  format: Record<string, unknown>
}

const captured = (kind: string): Answer =>
  JSON.parse(readFileSync(join(FIXTURES, 'ffmpeg', 'probe', `${kind}.json`), 'utf8')) as Answer

const probe = async (args: string[], options: StubOptions = {}): Promise<Answer> => {
  const run = await runStub('ffprobe', args, options)
  expect(run.code).toBe(0)
  return JSON.parse(run.stdout) as Answer
}

describe('the JSON answer for a file', () => {
  it.each([
    ['sample.webm', SAMPLE_WEBM, 'webm'],
    ['sample.mp4', SAMPLE_MP4, 'mp4'],
    ['speech-16k-mono.wav', SPEECH, 'wav'],
  ])(
    'is what the real ffprobe said about %s, with this file’s name and size',
    async (_name, file, kind) => {
      const answer = await probe([...JSON_ARGS, file])

      expect(answer.streams).toEqual(captured(kind).streams)
      expect(answer.format).toEqual({
        ...captured(kind).format,
        filename: file,
        size: String(statSync(file).size),
      })
    },
  )

  it('recomputes the size and the bit rate for a file that is smaller, as ffprobe does for the cut one', async () => {
    const truncated = join(MEDIA, 'truncated.webm')

    const answer = await probe([...JSON_ARGS, truncated])

    // The real ffprobe on truncated.webm: the header still says 3.008 s, the file is 68212 bytes.
    expect(answer.format).toMatchObject({
      filename: truncated,
      size: '68212',
      duration: '3.008000',
      bit_rate: '181414',
    })
    expect(answer.streams).toEqual(captured('webm').streams)
  })

  it('has the 4-space indentation and the key order of ffprobe: streams, then format', async () => {
    const run = await runStub('ffprobe', [...JSON_ARGS, SAMPLE_WEBM])

    const lines = lf(run.stdout).split('\n')
    expect(lines.slice(0, 4)).toEqual([
      '{',
      '    "streams": [',
      '        {',
      '            "index": 0,',
    ])
    expect(Object.keys(JSON.parse(run.stdout) as object)).toEqual(['streams', 'format'])
    expect(run.stdout.endsWith(process.platform === 'win32' ? '}\r\n' : '}\n')).toBe(true)
  })

  it('reads the rate, the channels and the length of a WAV file from its header', async () => {
    const dir = await makeTmpDir()
    const wav = await dir.write('tone.wav', silentWav(2.5, 8000))

    const answer = await probe([...JSON_ARGS, wav])

    expect(answer.streams[0]).toMatchObject({
      codec_name: 'pcm_s16le',
      sample_rate: '8000',
      channels: 1,
      time_base: '1/8000',
      duration_ts: 20_000,
      duration: '2.500000',
      bit_rate: '128000',
    })
    expect(answer.format).toMatchObject({ duration: '2.500000', size: '40044' })
    // size * 8 / duration, cut to a whole number, as ffprobe computes the bit rate of the file.
    expect(answer.format.bit_rate).toBe(String(Math.floor((40_044 * 8) / 2.5)))
  })

  it('says 11.000000 and 256056 for the speech fixture, as the real ffprobe did', async () => {
    const answer = await probe([...JSON_ARGS, SPEECH])

    expect(answer.format).toMatchObject({ duration: '11.000000', bit_rate: '256056' })
  })

  it('says the duration that STUB_PROBE_DURATION gives for a WebM or MP4 file, with the bit rate that goes with it', async () => {
    const webm = await probe([...JSON_ARGS, SAMPLE_WEBM], { env: { STUB_PROBE_DURATION: '42.5' } })
    const mp4 = await probe([...JSON_ARGS, SAMPLE_MP4], { env: { STUB_PROBE_DURATION: '7' } })

    expect(webm.format.duration).toBe('42.500000')
    expect(webm.format.bit_rate).toBe(String(Math.floor((statSync(SAMPLE_WEBM).size * 8) / 42.5)))
    expect(mp4.format.duration).toBe('7.000000')
    expect(captured('webm').format.duration).toBe('3.008000')
  })
})

describe('the options', () => {
  it('prints only the duration for -show_entries format=duration, as the default writer does with and without its wrappers', async () => {
    const bare = await runStub('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      SAMPLE_WEBM,
    ])
    const short = await runStub('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=nw=1:nk=1',
      SAMPLE_WEBM,
    ])
    const keyed = await runStub('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1',
      SAMPLE_WEBM,
    ])
    const wrapped = await runStub('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default',
      SAMPLE_WEBM,
    ])

    // The four outputs of a real run on the same file.
    expect(lf(bare.stdout)).toBe('3.008000\n')
    expect(lf(short.stdout)).toBe('3.008000\n')
    expect(lf(keyed.stdout)).toBe('duration=3.008000\n')
    expect(lf(wrapped.stdout)).toBe('[FORMAT]\nduration=3.008000\n[/FORMAT]\n')
  })

  it('keeps the streams that -select_streams names and the keys that -show_entries names', async () => {
    const answer = await probe([
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=sample_rate,channels,codec_name',
      '-of',
      'json',
      SPEECH,
    ])

    // What the real ffprobe printed for this file (plus the empty program lists it adds).
    expect(answer.streams).toEqual([{ codec_name: 'pcm_s16le', sample_rate: '16000', channels: 1 }])
    expect(answer).not.toHaveProperty('format')
  })

  it.each([
    ['v', 1, 'vp8'],
    ['v:0', 1, 'vp8'],
    ['a', 1, 'opus'],
    ['1', 1, 'opus'],
    ['s', 0, undefined],
  ])('selects the streams %s: %i', async (selection, count, codec) => {
    const answer = await probe([
      '-v',
      'error',
      '-select_streams',
      selection,
      '-show_streams',
      '-of',
      'json',
      SAMPLE_WEBM,
    ])

    expect(answer.streams).toHaveLength(count)
    expect(answer.streams[0]?.codec_name).toBe(codec)
  })

  it('prints the tags of the format and of the streams for format_tags and stream_tags, as TAG: lines for the default writer', async () => {
    const encoder = await runStub('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format_tags=encoder',
      '-of',
      'default=nw=1',
      SAMPLE_WEBM,
    ])
    const durations = await runStub('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'stream_tags=DURATION',
      '-of',
      'default',
      SAMPLE_WEBM,
    ])
    const json = await probe([
      '-v',
      'error',
      '-show_entries',
      'stream_tags=DURATION',
      '-of',
      'json',
      SAMPLE_WEBM,
    ])

    // What the real ffprobe printed for the same commands.
    expect(lf(encoder.stdout)).toBe('TAG:encoder=Lavf\n')
    expect(lf(durations.stdout)).toBe(
      '[STREAM]\nTAG:DURATION=00:00:03.000000000\n[/STREAM]\n[STREAM]\nTAG:DURATION=00:00:03.008000000\n[/STREAM]\n',
    )
    expect(json.streams).toEqual([
      { tags: { DURATION: '00:00:03.000000000' } },
      { tags: { DURATION: '00:00:03.008000000' } },
    ])
  })

  it.each([
    [
      ['-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0'],
      '640,360\n',
    ],
    [
      ['-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv'],
      'stream,640,360\n',
    ],
    [['-show_entries', 'format=duration', '-of', 'csv=p=0'], '3.008000\n'],
    [
      ['-show_entries', 'stream=codec_name,codec_type', '-of', 'csv=s=|:p=0'],
      'vp8|video\nopus|audio\n',
    ],
    // A value that holds the separator is quoted, as the csv writer of ffprobe does.
    [['-show_entries', 'format=format_name', '-of', 'csv=p=0'], '"matroska,webm"\n'],
  ])('writes csv like ffprobe: %j', async (args, expected) => {
    const run = await runStub('ffprobe', ['-v', 'error', ...args, SAMPLE_WEBM])

    expect(lf(run.stdout)).toBe(expected)
  })

  it('takes the file after -i as well as at the end, and prints nothing for no -show option', async () => {
    const after = await probe(['-v', 'error', '-of', 'json', '-show_format', '-i', SAMPLE_WEBM])
    const nothing = await runStub('ffprobe', ['-v', 'error', '-of', 'json', SAMPLE_WEBM])

    expect(after.format.filename).toBe(SAMPLE_WEBM)
    expect(JSON.parse(nothing.stdout)).toEqual({})
  })
})

describe('what goes wrong', () => {
  it('prints the empty JSON document and "No such file or directory" for a file that is not there, as ffprobe does', async () => {
    const dir = await makeTmpDir()
    const nowhere = dir.join('nowhere.webm')

    const run = await runStub('ffprobe', [...JSON_ARGS, nowhere])

    expect(lf(run.stdout)).toBe('{\n\n}\n')
    expect(lf(run.stderr)).toBe(`${nowhere}: No such file or directory\n`)
    expect(run.code).toBe(1)
  })

  it.each(['fail', 'fail:probe'])(
    'ends every run as ffprobe ends a file it cannot read, in mode %s',
    async (mode) => {
      const run = await runStub('ffprobe', [...JSON_ARGS, SAMPLE_WEBM], { mode })

      expect(lf(run.stdout)).toBe('{\n\n}\n')
      expect(lf(run.stderr)).toBe(`${SAMPLE_WEBM}: Invalid data found when processing input\n`)
      expect(run.code).toBe(1)
    },
  )

  it('leaves the jobs of ffmpeg alone, so that one STUB_MODE can go to both binaries', async () => {
    for (const mode of ['fail:remux', 'fail:exportMp4:hw', 'slow', 'progress']) {
      const answer = await probe([...JSON_ARGS, SAMPLE_WEBM], { mode })

      expect(answer.format.nb_streams).toBe(2)
    }
  })

  it('does not know a file by anything but its extension: .txt is not media, and a .wav that is no WAV is not either', async () => {
    const dir = await makeTmpDir()
    const notes = await dir.write('notes.txt', 'hello')
    const fake = await dir.write('fake.wav', 'not a wav file')

    for (const file of [notes, fake]) {
      const run = await runStub('ffprobe', [...JSON_ARGS, file])

      expect(lf(run.stderr)).toBe(`${file}: Invalid data found when processing input\n`)
      expect(run.code).toBe(1)
    }
  })

  it('asks for a file when there is none, and exits 64 for a STUB_MODE it does not have', async () => {
    const none = await runStub('ffprobe', ['-v', 'error', '-show_format'])
    const odd = await runStub('ffprobe', [...JSON_ARGS, SAMPLE_WEBM], { mode: 'sleepy' })

    expect(none.stderr).toContain('You have to specify one input file.')
    expect(none.code).toBe(1)
    expect(odd.stderr).toContain('STUB_MODE "sleepy" is not one of ok, progress, slow, fail')
    expect(odd.code).toBe(64)
  })
})

describe('what ffprobe says about itself', () => {
  it('prints its version with the capture of the pinned build, under its own name and its own years', async () => {
    const run = await runStub('ffprobe', ['-version'])

    const [first, second] = lf(run.stdout).split('\n')
    expect(first).toBe(
      'ffprobe version n8.1.3-41-ga8029b6528-20261127 Copyright (c) 2007-2026 the FFmpeg developers',
    )
    expect(second).toBe('built with gcc 16.2.0 (crosstool-NG 1.29.0.36_fbb6372)')
    expect(run.code).toBe(0)
  })

  it('prints the banner on stderr, unless -hide_banner or a quiet log level, and is recorded in the call log', async () => {
    const dir = await makeTmpDir()
    const callsFile = dir.join('calls.jsonl')

    const loud = await runStub('ffprobe', ['-show_format', '-of', 'json', SAMPLE_WEBM], {
      callsFile,
    })
    const hidden = await runStub('ffprobe', [
      '-hide_banner',
      '-show_format',
      '-of',
      'json',
      SAMPLE_WEBM,
    ])
    const quiet = await runStub('ffprobe', [...JSON_ARGS, SAMPLE_WEBM])

    expect(lf(loud.stderr).split('\n').slice(0, 2)).toEqual([
      'ffprobe version n8.1.3-41-ga8029b6528-20261127 Copyright (c) 2007-2026 the FFmpeg developers',
      '  built with gcc 16.2.0 (crosstool-NG 1.29.0.36_fbb6372)',
    ])
    expect(hidden.stderr).toBe('')
    expect(quiet.stderr).toBe('')
    expect(await readCalls(callsFile)).toMatchObject([
      { tool: 'ffprobe', mode: 'ok', argv: ['-show_format', '-of', 'json', SAMPLE_WEBM] },
    ])
  })
})
