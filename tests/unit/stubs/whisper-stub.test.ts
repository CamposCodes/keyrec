import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import whisperPin from '../../../resources/whisper/VERSION.json'
import { createMemoryLogger } from '../../../src/main/log'
import {
  buildWhisperSpawn,
  createWhisperBinaryResolver,
} from '../../../src/main/transcription/binary'
import { makeTmpDir } from '../../integration/helpers/tmpdir'
import {
  FIXTURES,
  MEDIA,
  isAlive,
  lf,
  readCalls,
  runStub,
  silentWav,
  startStub,
  stubLaunch,
  waitUntil,
} from './helpers'

// The whisper-cli stub (TEST-04), one mode at a time, on every OS the CI runs. What it has to be is
// what the real binary of resources/whisper/VERSION.json is where the app can tell: the exit codes, the
// messages, the progress format, the file of `-oj`. Those were taken from runs of the real binary built
// from the pinned commit (see the header of tests/fixtures/bin/whisper-cli-stub.mjs).

// Starting a Node process takes a while on a Windows machine that is busy with something else.
vi.setConfig({ testTimeout: 30_000 })

const SPEECH = join(MEDIA, 'speech-16k-mono.wav')
const MODEL = join(FIXTURES, 'models', 'fake-tiny.bin')
const EOL = process.platform === 'win32' ? '\r\n' : '\n'
const POSIX = process.platform !== 'win32'

/** The Electron binary of node_modules, when it has been downloaded (never import 'electron': it does that). */
function electronBinary(): string | undefined {
  const folder = join(import.meta.dirname, '..', '..', '..', 'node_modules', 'electron')
  try {
    const binary = join(folder, 'dist', readFileSync(join(folder, 'path.txt'), 'utf8').trim())
    return existsSync(binary) ? binary : undefined
  } catch {
    return undefined
  }
}
const ELECTRON = electronBinary()

/** The arguments TRX-09 will pass (docs/plan/03, section 3) and `-l auto`, as the CR from TRX-04 asks. */
function appArguments(out: string, extra: readonly string[] = []): string[] {
  return ['-m', MODEL, '-f', SPEECH, '-l', 'auto', '-t', '2', '-oj', '-ojf', '-of', out, ...extra]
}

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))
const canned = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(FIXTURES, 'whisper', `${name}.json`), 'utf8')) as Record<
    string,
    unknown
  >

/** The percentages of the progress lines on stderr, in order. */
function progressOf(stderr: string): number[] {
  return [
    ...lf(stderr).matchAll(/^whisper_print_progress_callback: progress = ([ \d]{2}\d)%$/gm),
  ].map((match) => Number(match[1]))
}

describe('the arguments and the checks of the real binary', () => {
  it('prints the version of the pin on stdout and exits 0 for --version', async () => {
    const run = await runStub('whisper-cli', ['--version'])

    expect(run.stdout).toBe(`whisper.cpp version: ${whisperPin.whisperCpp.tag.slice(1)}${EOL}`)
    expect(run.stderr).toBe('')
    expect(run.code).toBe(0)
  })

  it.each(['--help', '-h'])(
    'prints the usage of the real binary on stderr and exits 0 for %s',
    async (flag) => {
      const run = await runStub('whisper-cli', [flag])

      expect(lf(run.stderr)).toBe(
        readFileSync(join(FIXTURES, 'whisper', 'help-v1.9.6.txt'), 'utf8'),
      )
      expect(run.stdout).toBe('')
      expect(run.code).toBe(0)
    },
  )

  it('understands every option of the real usage text', async () => {
    const help = readFileSync(join(FIXTURES, 'whisper', 'help-v1.9.6.txt'), 'utf8')
    const names = help
      .split('\n')
      .filter((line) => /^ +-/.test(line) && line.includes('['))
      .flatMap((line) => line.slice(0, line.indexOf('[')).split(/[\s,]+/))
      .filter((word) => word.startsWith('-'))
      .filter((name) => !['-h', '--help'].includes(name))
    // 67 options that take a value and 53 that do not, with their short and their long names.
    expect(names).toHaveLength(120)

    // Each one followed by a number: a value for an option that takes one, an input file that does not
    // exist for one that does not. No input is left, so the run ends at "no input files specified".
    const run = await runStub(
      'whisper-cli',
      names.flatMap((name) => [name, '1']),
    )

    expect(run.stderr).not.toContain('unknown argument')
    expect(lf(run.stderr)).toContain('error: no input files specified\n')
    expect(run.code).toBe(2)
  })

  it('answers an unknown argument with the usage and exit code 0, as the real parser does', async () => {
    // `-vad` is what docs/plan/03 writes; the real option is `--vad`.
    const run = await runStub('whisper-cli', ['-m', MODEL, '-f', SPEECH, '-vad'])

    expect(lf(run.stderr)).toBe(
      `error: unknown argument: -vad\n${readFileSync(join(FIXTURES, 'whisper', 'help-v1.9.6.txt'), 'utf8')}`,
    )
    expect(run.stdout).toBe('')
    expect(run.code).toBe(0)
  })

  it('exits 1 when an option that takes a value is the last argument', async () => {
    const run = await runStub('whisper-cli', ['-f', SPEECH, '-m'])

    expect(lf(run.stderr)).toBe('error: argument -m requires value\n')
    expect(run.code).toBe(1)
  })

  it('exits 2 without input files, and says which input file it could not find', async () => {
    const none = await runStub('whisper-cli', ['-m', MODEL])
    const missing = await runStub('whisper-cli', ['-m', MODEL, '-f', join(MEDIA, 'nowhere.wav')])

    expect(lf(none.stderr).startsWith('error: no input files specified\n\nusage: ')).toBe(true)
    expect(none.code).toBe(2)
    expect(
      lf(missing.stderr).startsWith(
        `error: input file not found '${join(MEDIA, 'nowhere.wav')}'\nerror: no input files specified\n`,
      ),
    ).toBe(true)
    expect(missing.code).toBe(2)
  })

  it('exits 3 when the model file is not there', async () => {
    const run = await runStub('whisper-cli', [
      '-m',
      join(FIXTURES, 'models', 'nowhere.bin'),
      '-f',
      SPEECH,
    ])

    expect(
      lf(run.stderr).startsWith(
        `error: model file not found '${join(FIXTURES, 'models', 'nowhere.bin')}'\n\nusage: `,
      ),
    ).toBe(true)
    expect(run.stdout).toBe('')
    expect(run.code).toBe(3)
  })

  it('refuses a language that whisper.cpp does not know, pt-BR among them, with exit code 0 and no output', async () => {
    const dir = await makeTmpDir()
    const out = dir.join('out')
    const run = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      SPEECH,
      '-l',
      'pt-BR',
      '-oj',
      '-of',
      out,
    ])

    expect(
      lf(run.stderr).startsWith(
        "whisper_lang_id: unknown language 'pt-br'\nerror: unknown language 'pt-br'\n\nusage: ",
      ),
    ).toBe(true)
    expect(run.code).toBe(0)
    expect(existsSync(`${out}.json`)).toBe(false)
  })

  it.each([
    ['pt', 'pt'],
    ['PT', 'pt'],
    ['portuguese', 'pt'],
    ['auto', 'en'],
    ['haitian creole', 'ht'],
  ])('accepts -l %s', async (language, detected) => {
    const dir = await makeTmpDir()
    const out = dir.join('out')
    const run = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      SPEECH,
      '-l',
      language,
      '-oj',
      '-of',
      out,
    ])

    expect(run.code).toBe(0)
    const written = readJson(`${out}.json`) as {
      params: { language: string }
      result: { language: string }
    }
    expect(written.params.language).toBe(language.toLowerCase())
    expect(written.result.language).toBe(detected)
  })

  it('exits 64 for an output format that the stub does not write', async () => {
    const dir = await makeTmpDir()
    const run = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      SPEECH,
      '-otxt',
      '-osrt',
      '-of',
      dir.join('out'),
    ])

    expect(run.stderr).toContain('-otxt, -osrt not implemented by the whisper-cli stub')
    expect(run.code).toBe(64)
  })

  it('exits 64 for a STUB_MODE it does not have', async () => {
    const run = await runStub('whisper-cli', ['--version'], { mode: 'sleepy' })

    expect(run.stderr).toContain(
      'STUB_MODE "sleepy" is not one of ok, slow, crash, badjson, hang, noModel',
    )
    expect(run.code).toBe(64)
  })
})

describe('mode ok', () => {
  it('writes the file of -oj -ojf in the layout and with the content of the real binary', async () => {
    const dir = await makeTmpDir()
    const out = dir.join('out')

    const run = await runStub('whisper-cli', appArguments(out, ['--print-progress']))

    expect(run.code).toBe(0)
    const text = readFileSync(`${out}.json`, 'utf8')
    // Tabs, `"key": value`, the line endings of the platform, a newline at the end: output_json.
    expect(text.startsWith(`{${EOL}\t"systeminfo": "WHISPER : `)).toBe(true)
    expect(text.endsWith(`${EOL}}${EOL}`)).toBe(true)
    expect(text).toContain(
      `${EOL}\t"transcription": [${EOL}\t\t{${EOL}\t\t\t"timestamps": {${EOL}\t\t\t\t"from": "00:00:00,000",`,
    )
    expect(
      lf(text)
        .split('\n')
        .every((line) => /^\t*[^\s]/.test(line) || line === ''),
    ).toBe(true)
    // The canned transcript of the file, with what the run decides: the model and the language it was given.
    expect(JSON.parse(text)).toEqual({
      ...canned('en'),
      params: { model: MODEL, language: 'auto', translate: false },
    })
  })

  it('prints the segments on stdout as whisper-cli does, and says where it saved the file', async () => {
    const dir = await makeTmpDir()
    const out = dir.join('out')

    const run = await runStub('whisper-cli', appArguments(out, ['--print-progress']))

    expect(run.stdout).toBe(
      `${EOL}[00:00:00.000 --> 00:00:10.560]   And so, my fellow Americans, ask not what your country can do for you, ask what you can do for your country.${EOL}`,
    )
    expect(lf(run.stderr)).toContain(`\noutput_json: saving output to '${out}.json'\n`)
  })

  it('prints the stderr of a real run, line for line, in the order of the real run', async () => {
    const dir = await makeTmpDir()
    const run = await runStub('whisper-cli', appArguments(dir.join('out'), ['--print-progress']))

    const lines = lf(run.stderr).split('\n')
    const index = (prefix: string): number => lines.findIndex((line) => line.startsWith(prefix))
    const order = [
      'whisper_init_from_file_with_params_no_state: loading model from',
      'whisper_model_load: loading model',
      'whisper_model_load: type          = 1 (tiny)',
      'whisper_init_state: kv self size',
      'read_audio_data: reading audio data from',
      'system_info: n_threads = 2 / ',
      "main: processing '",
      'whisper_full_with_state: auto-detected language: en (p = 0.977931)',
      'whisper_print_progress_callback: progress = 100%',
      'output_json: saving output to',
      'whisper_print_timings:     load time',
      'whisper_print_timings:    total time',
    ].map(index)

    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(lines).toContain(
      `main: processing '${SPEECH}' (176000 samples, 11.0 sec), 2 threads, 1 processors, 5 beams + best of 5, lang = auto, task = transcribe, timestamps = 1 ...`,
    )
  })

  it('uses only the kinds of line that the capture of the real binary has', async () => {
    // The shape of a line: what is left when paths, quoted names and numbers are taken out.
    const shape = (line: string): string =>
      line
        .replace(/^load_backend: .*$/, 'load_backend: #')
        .replace(/'[^']*'/g, "'#'")
        .replace(/\d+(\.\d+)?/g, '#')
        .replace(/ +/g, ' ')
    const captured = new Set(
      lf(readFileSync(join(FIXTURES, 'whisper', 'progress-v1.9.6.txt'), 'utf8'))
        .split('\n')
        .map(shape),
    )
    const dir = await makeTmpDir()

    const run = await runStub('whisper-cli', appArguments(dir.join('out'), ['--print-progress']))

    const unknown = lf(run.stderr)
      .split('\n')
      .map(shape)
      .filter((line) => !captured.has(line))
    expect(unknown).toEqual([])
  })

  it('prints progress lines only with --print-progress', async () => {
    const dir = await makeTmpDir()

    const without = await runStub('whisper-cli', appArguments(dir.join('a')))
    const withProgress = await runStub(
      'whisper-cli',
      appArguments(dir.join('b'), ['--print-progress']),
    )

    expect(without.stderr).not.toContain('progress =')
    expect(progressOf(withProgress.stderr)).toEqual([100])
  })

  it('reports progress per window of 30 s: three lines for 75 s of audio, a single 100% for 11 s', async () => {
    const dir = await makeTmpDir()
    const long = await dir.write('long.wav', silentWav(75))

    const run = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      long,
      '-l',
      'en',
      '-oj',
      '-of',
      dir.join('out'),
      '-pp',
    ])

    expect(run.code).toBe(0)
    expect(progressOf(run.stderr)).toEqual([40, 80, 100])
  })

  it('writes -oj without the tokens that -ojf adds', async () => {
    const dir = await makeTmpDir()
    await runStub('whisper-cli', ['-m', MODEL, '-f', SPEECH, '-oj', '-of', dir.join('plain')])
    await runStub('whisper-cli', ['-m', MODEL, '-f', SPEECH, '-ojf', '-of', dir.join('full')])

    const plain = readJson(dir.join('plain.json')) as { transcription: Record<string, unknown>[] }
    const full = readJson(dir.join('full.json')) as { transcription: Record<string, unknown>[] }

    expect(Object.keys(plain.transcription[0] ?? {})).toEqual(['timestamps', 'offsets', 'text'])
    expect(Object.keys(full.transcription[0] ?? {})).toEqual([
      'timestamps',
      'offsets',
      'text',
      'tokens',
    ])
  })

  it('names the file after the input when there is no -of, and writes to stdout for -of -', async () => {
    const dir = await makeTmpDir()
    const wav = join(dir.path, 'audio-16k.wav')
    copyFileSync(SPEECH, wav)

    const beside = await runStub('whisper-cli', ['-m', MODEL, '-f', wav, '-oj'])
    const piped = await runStub('whisper-cli', ['-m', MODEL, '-f', wav, '-oj', '-of', '-'])

    expect(beside.code).toBe(0)
    expect(existsSync(`${wav}.json`)).toBe(true)
    expect(piped.code).toBe(0)
    expect(JSON.parse(piped.stdout)).toMatchObject({ result: { language: 'en' } })
    // With `-of -` whisper-cli prints no segments and no file is saved.
    expect(piped.stderr).not.toContain('saving output')
  })

  it('prints the text alone for -nt, and drops the log lines but keeps the output line for -np', async () => {
    const dir = await makeTmpDir()

    const plain = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      SPEECH,
      '-nt',
      '-np',
      '-oj',
      '-of',
      dir.join('out'),
      '-pp',
    ])

    expect(plain.stdout).toBe(
      `${EOL} And so, my fellow Americans, ask not what your country can do for you, ask what you can do for your country.`,
    )
    expect(lf(plain.stderr)).toBe(
      `read_audio_data: reading audio data from '${SPEECH}' ...\nread_audio_data: trying to decode with miniaudio\nwhisper_print_progress_callback: progress = 100%\noutput_json: saving output to '${dir.join('out')}.json'\n`,
    )
  })

  it('shows -tr, -t, -p, -bs and -bo in the processing line, as whisper-cli does', async () => {
    const dir = await makeTmpDir()

    const run = await runStub(
      'whisper-cli',
      appArguments(dir.join('out'), ['-tr', '-t', '3', '-p', '2', '-bs', '1', '-bo', '4']),
    )

    expect(lf(run.stderr)).toContain(
      '3 threads, 2 processors, 1 beams + best of 4, lang = auto, task = translate, timestamps = 1 ...',
    )
    expect(
      (readJson(dir.join('out.json')) as { params: { translate: boolean } }).params.translate,
    ).toBe(true)
  })

  it('says --no-gpu in the line that reports it', async () => {
    const dir = await makeTmpDir()

    const gpu = await runStub('whisper-cli', appArguments(dir.join('a')))
    const cpu = await runStub('whisper-cli', appArguments(dir.join('b'), ['-ng']))

    expect(lf(gpu.stderr)).toContain('whisper_init_with_params_no_state: use gpu    = 1\n')
    expect(lf(cpu.stderr)).toContain('whisper_init_with_params_no_state: use gpu    = 0\n')
  })
})

describe('the canned transcripts', () => {
  it('chooses the transcript by the language: pt gives the Portuguese one, the rest the English one', async () => {
    const dir = await makeTmpDir()

    await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      SPEECH,
      '-l',
      'pt',
      '-oj',
      '-ojf',
      '-of',
      dir.join('pt'),
    ])
    await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      SPEECH,
      '-l',
      'fr',
      '-oj',
      '-ojf',
      '-of',
      dir.join('fr'),
    ])

    expect(readJson(dir.join('pt.json'))).toEqual({
      ...canned('pt-BR'),
      params: { model: MODEL, language: 'pt', translate: false },
    })
    // The text is English whatever the language that was asked for, the result names that language.
    expect(readJson(dir.join('fr.json'))).toEqual({
      ...canned('en'),
      params: { model: MODEL, language: 'fr', translate: false },
      result: { language: 'fr' },
    })
  })

  it('detects the language of the transcript with -l auto, and says how sure it is', async () => {
    const dir = await makeTmpDir()

    const run = await runStub('whisper-cli', appArguments(dir.join('out')), {
      env: { STUB_FIXTURE: 'pt-BR' },
    })

    expect(lf(run.stderr)).toContain(
      'whisper_full_with_state: auto-detected language: pt (p = 0.994050)\n',
    )
    expect(lf(run.stdout)).toContain('[00:00:04.620 --> 00:00:13.640]   A transcrição automática')
  })

  it.each([
    ['empty', 0, 0],
    ['long', 300, 300],
  ])('STUB_FIXTURE=%s gives %i segments', async (name, count, lines) => {
    const dir = await makeTmpDir()

    const run = await runStub(
      'whisper-cli',
      ['-m', MODEL, '-f', SPEECH, '-oj', '-of', dir.join('out')],
      { env: { STUB_FIXTURE: name } },
    )

    expect(run.code).toBe(0)
    expect(
      (readJson(dir.join('out.json')) as { transcription: unknown[] }).transcription,
    ).toHaveLength(count)
    expect(
      lf(run.stdout)
        .split('\n')
        .filter((line) => line.startsWith('[')),
    ).toHaveLength(lines)
  })

  it('exits 64 when STUB_FIXTURE names a transcript that is not there', async () => {
    const run = await runStub('whisper-cli', ['-m', MODEL, '-f', SPEECH], {
      env: { STUB_FIXTURE: 'klingon' },
    })

    expect(run.stderr).toContain('stub: cannot read the canned transcript')
    expect(run.code).toBe(64)
  })

  it('answers audio shorter than 100 ms with no segments, as whisper-cli does, whatever the language', async () => {
    const dir = await makeTmpDir()
    const short = await dir.write('short.wav', silentWav(0.05))

    const run = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      short,
      '-l',
      'auto',
      '-oj',
      '-ojf',
      '-of',
      dir.join('out'),
      '-pp',
    ])

    expect(run.code).toBe(0)
    expect(lf(run.stderr)).toContain(
      'whisper_full_with_state: auto-detected language: en (p = 0.382304)\nwhisper_full_with_state: input is too short - 40 ms < 100 ms. consider padding the input audio with silence\n',
    )
    expect(run.stderr).not.toContain('progress =')
    expect(run.stdout).toBe('')
    expect(readJson(dir.join('out.json'))).toEqual({
      ...canned('empty'),
      params: { model: MODEL, language: 'auto', translate: false },
    })
  })
})

describe('inputs that go wrong, after the model has loaded', () => {
  it('exits 11 for a file that is not audio, and writes nothing', async () => {
    const dir = await makeTmpDir()
    const notAudio = await dir.write('noise.wav', Buffer.alloc(3000, 7))

    const run = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      notAudio,
      '-oj',
      '-of',
      dir.join('out'),
    ])

    expect(lf(run.stderr)).toContain(
      `read_audio_data: failed to read audio data\nerror: failed to read audio file '${notAudio}'\n`,
    )
    expect(lf(run.stderr).endsWith('error: 1 input file(s) failed\n')).toBe(true)
    expect(run.code).toBe(11)
    expect(existsSync(dir.join('out.json'))).toBe(false)
  })

  it.each([
    ['flac', Buffer.from('fLaC   "')],
    ['ogg', Buffer.from('OggS   ')],
    ['mp3 with an ID3 tag', Buffer.from('ID3     !')],
    ['mp3 without one', Buffer.from([0xff, 0xfb, 0x90, 0x00, 0, 0, 0, 0])],
  ])('takes a %s file for audio: it only has to look like one', async (_kind, head) => {
    const dir = await makeTmpDir()
    const audio = await dir.write('audio.bin', head)

    const run = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      audio,
      '-oj',
      '-of',
      dir.join('out'),
    ])

    expect(run.code).toBe(0)
    expect(existsSync(dir.join('out.json'))).toBe(true)
  })

  it('goes on with the other files and exits 11 when one input is missing', async () => {
    const dir = await makeTmpDir()
    const nowhere = dir.join('nowhere.wav')

    const run = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      nowhere,
      '-f',
      SPEECH,
      '-oj',
      '-of',
      dir.join('out'),
    ])

    expect(lf(run.stderr)).toContain(`error: input file not found '${nowhere}'\n`)
    expect(run.code).toBe(11)
    expect(existsSync(dir.join('out.json'))).toBe(true)
  })

  it('transcribes several files in turn, one output each', async () => {
    const dir = await makeTmpDir()
    const second = join(dir.path, 'second.wav')
    copyFileSync(SPEECH, second)

    const run = await runStub('whisper-cli', [
      '-m',
      MODEL,
      '-f',
      SPEECH,
      '-f',
      second,
      '-oj',
      '-of',
      dir.join('one'),
      '-of',
      dir.join('two'),
    ])

    expect(run.code).toBe(0)
    expect(existsSync(dir.join('one.json'))).toBe(true)
    expect(existsSync(dir.join('two.json'))).toBe(true)
  })

  it('exits 11 and says so when the output file cannot be written', async () => {
    const dir = await makeTmpDir()
    const file = dir.join('no-such-folder', 'out')

    const run = await runStub('whisper-cli', ['-m', MODEL, '-f', SPEECH, '-oj', '-of', file])

    expect(lf(run.stderr)).toContain(`open: failed to open '${file}.json' for writing\n`)
    expect(run.code).toBe(11)
  })
})

describe('mode slow', () => {
  it('prints a progress line every 5 % over STUB_SLOW_MS, then writes the file and exits 0', async () => {
    const dir = await makeTmpDir()
    const started = Date.now()

    const run = await runStub('whisper-cli', appArguments(dir.join('out'), ['--print-progress']), {
      mode: 'slow',
      env: { STUB_SLOW_MS: '600' },
    })

    expect(run.code).toBe(0)
    expect(progressOf(run.stderr)).toEqual(Array.from({ length: 20 }, (_, step) => (step + 1) * 5))
    expect(Date.now() - started).toBeGreaterThanOrEqual(500)
    expect(existsSync(dir.join('out.json'))).toBe(true)
  })

  it('leaves no output file when it is killed on the way, and the process is gone', async () => {
    const dir = await makeTmpDir()
    const stub = startStub('whisper-cli', appArguments(dir.join('out'), ['--print-progress']), {
      mode: 'slow',
      env: { STUB_SLOW_MS: '4000' },
    })

    await stub.waitForStderr(/progress = {2}15%/)
    const killedAt = Date.now()
    stub.child.kill()
    const status = await stub.exit()

    expect(Date.now() - killedAt).toBeLessThan(3000)
    expect(status.code === 0).toBe(false)
    expect(existsSync(dir.join('out.json'))).toBe(false)
    expect(isAlive(stub.pid)).toBe(false)
    expect(progressOf(stub.stderr()).at(-1)).toBeLessThan(100)
  })
})

describe('mode crash', () => {
  it('stops at 40 % with exit code 139, with no output file', async () => {
    const dir = await makeTmpDir()

    const run = await runStub('whisper-cli', appArguments(dir.join('out'), ['--print-progress']), {
      mode: 'crash',
    })

    expect(run.code).toBe(139)
    expect(progressOf(run.stderr)).toEqual([5, 10, 15, 20, 25, 30, 35, 40])
    expect(run.stderr).not.toContain('saving output')
    expect(run.stdout).toBe('')
    expect(existsSync(dir.join('out.json'))).toBe(false)
  })
})

describe('mode badjson', () => {
  it('exits 0 and leaves a file that is the first part of the real one and does not parse', async () => {
    const dir = await makeTmpDir()
    await runStub('whisper-cli', appArguments(dir.join('good')))

    const run = await runStub('whisper-cli', appArguments(dir.join('bad')), { mode: 'badjson' })

    expect(run.code).toBe(0)
    const good = readFileSync(dir.join('good.json'), 'utf8')
    const bad = readFileSync(dir.join('bad.json'), 'utf8')
    expect(good.startsWith(bad)).toBe(true)
    // Cut at 60 % of the text, before the line endings of the platform are put in.
    expect(lf(bad)).toHaveLength(Math.floor(lf(good).length * 0.6))
    expect(() => {
      JSON.parse(bad)
    }).toThrow(SyntaxError)
    expect(lf(run.stderr)).toContain(`output_json: saving output to '${dir.join('bad')}.json'\n`)
  })
})

describe('mode noModel', () => {
  it('exits 3 with "model file not found" although the model is there', async () => {
    const dir = await makeTmpDir()

    const run = await runStub('whisper-cli', appArguments(dir.join('out')), { mode: 'noModel' })

    expect(existsSync(MODEL)).toBe(true)
    expect(lf(run.stderr).startsWith(`error: model file not found '${MODEL}'\n\nusage: `)).toBe(
      true,
    )
    expect(run.code).toBe(3)
    expect(existsSync(dir.join('out.json'))).toBe(false)
  })
})

describe('mode hang', () => {
  it('prints 5 % and then does nothing, ignores SIGTERM where there is one, and dies to SIGKILL', async () => {
    const dir = await makeTmpDir()
    const stub = startStub('whisper-cli', appArguments(dir.join('out'), ['--print-progress']), {
      mode: 'hang',
    })

    await stub.waitForStderr(/stub: hang mode, SIGTERM is ignored/)
    expect(progressOf(stub.stderr())).toEqual([5])
    if (POSIX) {
      stub.child.kill('SIGTERM')
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(isAlive(stub.pid)).toBe(true)
    }
    const killedAt = Date.now()
    stub.child.kill('SIGKILL')
    const status = await stub.exit()

    expect(Date.now() - killedAt).toBeLessThan(3000)
    expect(status.code === 0).toBe(false)
    expect(isAlive(stub.pid)).toBe(false)
    expect(existsSync(dir.join('out.json'))).toBe(false)
  })

  it('ends itself after STUB_MAX_LIFETIME_MS, so that a test that forgets to kill it leaks nothing', async () => {
    const dir = await makeTmpDir()
    const stub = startStub('whisper-cli', appArguments(dir.join('out')), {
      mode: 'hang',
      env: { STUB_MAX_LIFETIME_MS: '700' },
    })

    const status = await stub.exit()

    expect(status.code).toBe(124)
    expect(stub.stderr()).toContain('still running after 700 ms, ending itself')
    expect(isAlive(stub.pid)).toBe(false)
  })

  it('ends itself when the process that started it is gone, as when a test run is killed', async () => {
    const dir = await makeTmpDir()
    const launch = stubLaunch('whisper-cli', { mode: 'hang' })
    // A parent that starts the stub, waits until it is running, prints its process id and ends. (The
    // stub learns who its parent is when it starts, so a parent that ends before that proves nothing.)
    // On Windows libuv ends a child with its parent anyway; on Linux and macOS it is the stub's own check.
    const parentScript = `
      const { spawn } = require('node:child_process')
      const stub = spawn(process.execPath, process.argv.slice(1), {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: JSON.parse(process.env.STUB_LAUNCH_ENV),
      })
      stub.stderr.on('data', (chunk) => {
        if (String(chunk).includes('hang mode')) {
          console.log(stub.pid)
          process.exit(0)
        }
      })
    `
    const parent = spawn(
      process.execPath,
      ['-e', parentScript, ...launch.args, ...appArguments(dir.join('out'))],
      {
        env: { ...process.env, STUB_LAUNCH_ENV: JSON.stringify(launch.env) },
        stdio: ['ignore', 'pipe', 'inherit'],
        windowsHide: true,
      },
    )
    let printed = ''
    parent.stdout.setEncoding('utf8')
    parent.stdout.on('data', (chunk: string) => {
      printed += chunk
    })
    await new Promise((resolve) => parent.once('close', resolve))
    const pid = Number(printed.trim())

    try {
      expect(pid).toBeGreaterThan(0)
      // Within a few seconds, not after the 60 s that the stub lives at most.
      expect(await waitUntil(() => !isAlive(pid), 8000)).toBe(true)
    } finally {
      if (isAlive(pid)) process.kill(pid, 'SIGKILL')
    }
  })
})

describe('the record of the calls', () => {
  it('appends one line per run: the tool, the mode, the process, the arguments and the folder', async () => {
    const dir = await makeTmpDir()
    const callsFile = dir.join('calls', 'calls.jsonl')
    const first = appArguments(dir.join('one'))

    await runStub('whisper-cli', first, { callsFile, cwd: dir.path })
    await runStub('whisper-cli', ['--version'], { callsFile, mode: 'slow' })

    const calls = await readCalls(callsFile)
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({ tool: 'whisper-cli', mode: 'ok', argv: first, cwd: dir.path })
    expect(calls[0]?.pid).toBeGreaterThan(0)
    expect(calls[1]).toMatchObject({ tool: 'whisper-cli', mode: 'slow', argv: ['--version'] })
  })

  it('records the variables that make whisper-cli load code, so that a test can see they were removed', async () => {
    const dir = await makeTmpDir()
    const callsFile = dir.join('calls.jsonl')

    await runStub('whisper-cli', ['--version'], {
      callsFile,
      env: { GGML_BACKEND_PATH: '/elsewhere', LD_LIBRARY_PATH: '/lib' },
    })
    await runStub('whisper-cli', ['--version'], { callsFile })

    const [polluted, clean] = await readCalls(callsFile)
    expect(polluted?.env).toMatchObject({
      GGML_BACKEND_PATH: '/elsewhere',
      LD_LIBRARY_PATH: '/lib',
    })
    expect(clean?.env).not.toHaveProperty('GGML_BACKEND_PATH')
  })

  it('records the process id, which is how a test checks that a cancel killed it', async () => {
    const dir = await makeTmpDir()
    const callsFile = dir.join('calls.jsonl')
    const stub = startStub('whisper-cli', appArguments(dir.join('out')), {
      mode: 'hang',
      callsFile,
    })

    await stub.waitForStderr(/hang mode/)
    const [call] = await readCalls(callsFile)
    stub.child.kill('SIGKILL')
    await stub.exit()

    expect(call?.pid).toBe(stub.pid)
    expect(await waitUntil(() => !isAlive(call?.pid ?? -1))).toBe(true)
  })
})

describe('under Electron, as the E2E runs start it', () => {
  // Needs the Electron binary of node_modules, which `npm ci` leaves to the first use. A machine that
  // has run the app or the E2E has it; elsewhere this is skipped.
  it.skipIf(ELECTRON === undefined)(
    'runs with ELECTRON_RUN_AS_NODE=1 and writes what it writes under Node',
    async () => {
      const dir = await makeTmpDir()
      const launch = stubLaunch('whisper-cli')
      const underElectron = (args: readonly string[]): Promise<number | null> =>
        new Promise((resolve, reject) => {
          const child = spawn(ELECTRON ?? '', [...launch.args, ...args], {
            env: launch.env,
            windowsHide: true,
            stdio: 'ignore',
          })
          child.once('error', reject)
          child.once('close', resolve)
        })

      const code = await underElectron(appArguments(dir.join('electron')))
      await runStub('whisper-cli', appArguments(dir.join('node')))

      expect(code).toBe(0)
      expect(readFileSync(dir.join('electron.json'), 'utf8')).toBe(
        readFileSync(dir.join('node.json'), 'utf8'),
      )
    },
  )
})

describe('as the resolver of TRX-07 hands it over', () => {
  it('runs from the launch that the override of the binaries seam gives, with the arguments of buildWhisperSpawn', async () => {
    const dir = await makeTmpDir()
    const launch = stubLaunch('whisper-cli', { callsFile: dir.join('calls.jsonl') })
    const resolver = createWhisperBinaryResolver({
      override: { command: launch.command, args: launch.args, env: launch.env, cwd: dir.path },
      log: createMemoryLogger().logger,
    })

    const resolved = await resolver.resolve()
    const run = buildWhisperSpawn(resolved, appArguments(dir.join('out'), ['--print-progress']))
    const child = spawn(run.command, run.args, {
      cwd: run.cwd,
      env: run.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const exit = await new Promise<number | null>((resolve) => {
      child.on('close', resolve)
    })

    expect(resolved.source).toBe('override')
    expect(exit).toBe(0)
    expect(existsSync(dir.join('out.json'))).toBe(true)
    const [call] = await readCalls(dir.join('calls.jsonl'))
    expect(call?.cwd).toBe(dir.path)
  })
})
