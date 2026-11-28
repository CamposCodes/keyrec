// A stand-in for whisper-cli v1.9.6 (TEST-04, docs/plan/05-test-strategy.md section 5.3). It behaves
// like the real binary of resources/whisper/VERSION.json where the app can tell: the same options
// (an unknown one is an error that exits 0, as in the real parser), the same checks in the same
// order with the same messages and exit codes, the same stderr lines, the same progress format, and
// a `-oj`/`-ojf` file with the layout of examples/cli/cli.cpp `output_json` (tab indented, in the line
// endings of the platform). What it does not do is transcribe: the text comes from a canned file.
//
// Run it with `process.execPath`, which works in Node and, with ELECTRON_RUN_AS_NODE=1, in Electron:
//   { command: process.execPath, args: [<this file>], env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE } }
// then the arguments of whisper-cli, which is the shape that `setWhisperBinaryOverride`
// (src/main/transcription/binary.ts) takes. The environment variables STUB_MODE, STUB_CALLS_FILE,
// STUB_SLOW_MS and STUB_MAX_LIFETIME_MS are in stub-common.mjs; the others are below.
//
// Modes (STUB_MODE):
//   ok        the whole run at once. Exit code 0 and the file of `-oj`/`-ojf`.
//   slow      like ok, but it takes STUB_SLOW_MS (default 5000) and prints a progress line every 5 %,
//             as the real binary does on a recording of 10 minutes. For a test that cancels. A kill
//             before the end leaves no output file.
//   crash     a crash in the middle of the run: it gets to 40 %, then exits with code 139 (what a
//             shell reports for SIGSEGV) and writes no file.
//   badjson   like ok, but the `-oj` file is cut in the middle of the text (exit code 0).
//   hang      prints 5 % and then does nothing for ever, and ignores SIGTERM. On Windows there is no
//             SIGTERM: Node's kill() ends a process at once, whatever it installed. It is the mode for
//             a kill that must reach the process (SIGKILL, taskkill /T /F) and it ends itself after
//             STUB_MAX_LIFETIME_MS or when its parent is gone.
//   noModel   "model file not found" (exit code 3) whether the model exists or not.
//
// Other environment variables:
//   STUB_FIXTURE   which canned transcript to write: en, pt-BR, empty (a recording of 50 ms, which
//                  whisper-cli answers with no segments) or long (300 segments). Without it, `-l pt`
//                  and `-l portuguese` give pt-BR and every other language gives en.
//
// Where it differs from the real binary, on purpose:
//   - Only the JSON output exists. -otxt, -ovtt, -osrt, -ocsv, -olrc, -owts and -ls stop with exit code
//     64: the app writes its exports itself (docs/plan/03, section 3) and must not start to rely on
//     whisper-cli's.
//   - The model is a file that must exist, not one that is parsed: any file will do.
//   - Tokens are in the output of `-ojf` only for the canned files that carry them (en and pt-BR).
//   - The progress of `ok` follows a rule (windows of 30 s), not the audio.
//
// tests/unit/stubs/whisper-stub.test.ts holds this file to the captures of the real binary in
// tests/fixtures/whisper (help, progress, the JSON files).

import { existsSync, openSync, readFileSync, readSync, closeSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import {
  EOL,
  WHISPER_DIR,
  exitWith,
  guardLifetime,
  ignoreBrokenPipes,
  numberFromEnv,
  parseMode,
  pickEnv,
  readWavInfo,
  recordCall,
  sleep,
  stderr,
  stdout,
} from './stub-common.mjs'

const TOOL = 'whisper-cli'
/** `whisper.cpp version: 1.9.6`. A test holds it to the tag in resources/whisper/VERSION.json. */
const VERSION = '1.9.6'
const MODES = new Set(['ok', 'slow', 'crash', 'badjson', 'hang', 'noModel'])

/** What the call record keeps of the environment: what TRX-07 scrubs, so that a test can see it did. */
const WATCHED_ENV = [
  'GGML_BACKEND_PATH',
  'LD_LIBRARY_PATH',
  'LD_PRELOAD',
  'LD_AUDIT',
  'DYLD_LIBRARY_PATH',
  'DYLD_INSERT_LIBRARIES',
]

// ---------------------------------------------------------------------------------------------
// Options: examples/cli/cli.cpp `whisper_params_parse`, v1.9.6
// ---------------------------------------------------------------------------------------------

// prettier-ignore
const VALUE_OPTIONS = new Set([
  '-t', '--threads', '-p', '--processors', '-ot', '--offset-t', '-on', '--offset-n',
  '-d', '--duration', '-mc', '--max-context', '-ml', '--max-len', '-bo', '--best-of',
  '-bs', '--beam-size', '-ac', '--audio-ctx', '-wt', '--word-thold', '-et', '--entropy-thold',
  '-lpt', '--logprob-thold', '-nth', '--no-speech-thold', '-tp', '--temperature',
  '-tpi', '--temperature-inc', '-fp', '--font-path', '-of', '--output-file', '-l', '--language',
  '--prompt', '-m', '--model', '-f', '--file', '-oved', '--ov-e-device', '-dtw', '--dtw',
  '-dev', '--device', '--suppress-regex', '--grammar', '--grammar-rule', '--grammar-penalty',
  '-vm', '--vad-model', '-vt', '--vad-threshold', '-vspd', '--vad-min-speech-duration-ms',
  '-vsd', '--vad-min-silence-duration-ms', '-vmsd', '--vad-max-speech-duration-s',
  '-vp', '--vad-speech-pad-ms', '-vo', '--vad-samples-overlap',
])

// prettier-ignore
const FLAG_OPTIONS = new Set([
  '-debug', '--debug-mode', '-tr', '--translate', '-di', '--diarize', '-tdrz', '--tinydiarize',
  '-sow', '--split-on-word', '-nf', '--no-fallback', '-otxt', '--output-txt', '-ovtt',
  '--output-vtt', '-osrt', '--output-srt', '-owts', '--output-words', '-olrc', '--output-lrc',
  '-ocsv', '--output-csv', '-oj', '--output-json', '-ojf', '--output-json-full', '-np',
  '--no-prints', '-ps', '--print-special', '-pc', '--print-colors', '--print-confidence', '-pp',
  '--print-progress', '-nt', '--no-timestamps', '-dl', '--detect-language',
  '--carry-initial-prompt', '-ls', '--log-score', '-ng', '--no-gpu', '-fa', '--flash-attn',
  '-nfa', '--no-flash-attn', '-sns', '--suppress-nst', '--vad',
])

/** The options of whisper-cli that make a file other than the JSON one, which the stub has not got. */
// prettier-ignore
const UNSUPPORTED_OUTPUTS = new Set([
  '-otxt', '--output-txt', '-ovtt', '--output-vtt', '-osrt', '--output-srt', '-owts',
  '--output-words', '-olrc', '--output-lrc', '-ocsv', '--output-csv', '-ls', '--log-score',
])

/** The 100 languages of whisper.cpp (`g_lang`): code:name. */
const LANGUAGES = new Map(
  [
    'en:english,zh:chinese,de:german,es:spanish,ru:russian,ko:korean',
    'fr:french,ja:japanese,pt:portuguese,tr:turkish,pl:polish,ca:catalan',
    'nl:dutch,ar:arabic,sv:swedish,it:italian,id:indonesian,hi:hindi',
    'fi:finnish,vi:vietnamese,he:hebrew,uk:ukrainian,el:greek,ms:malay',
    'cs:czech,ro:romanian,da:danish,hu:hungarian,ta:tamil,no:norwegian',
    'th:thai,ur:urdu,hr:croatian,bg:bulgarian,lt:lithuanian,la:latin',
    'mi:maori,ml:malayalam,cy:welsh,sk:slovak,te:telugu,fa:persian',
    'lv:latvian,bn:bengali,sr:serbian,az:azerbaijani,sl:slovenian,kn:kannada',
    'et:estonian,mk:macedonian,br:breton,eu:basque,is:icelandic,hy:armenian',
    'ne:nepali,mn:mongolian,bs:bosnian,kk:kazakh,sq:albanian,sw:swahili',
    'gl:galician,mr:marathi,pa:punjabi,si:sinhala,km:khmer,sn:shona',
    'yo:yoruba,so:somali,af:afrikaans,oc:occitan,ka:georgian,be:belarusian',
    'tg:tajik,sd:sindhi,gu:gujarati,am:amharic,yi:yiddish,lo:lao',
    'uz:uzbek,fo:faroese,ht:haitian creole,ps:pashto,tk:turkmen,nn:nynorsk',
    'mt:maltese,sa:sanskrit,lb:luxembourgish,my:myanmar,bo:tibetan,tl:tagalog',
    'mg:malagasy,as:assamese,tt:tatar,haw:hawaiian,ln:lingala,ha:hausa',
    'ba:bashkir,jw:javanese,su:sundanese,yue:cantonese',
  ]
    .flatMap((row) => row.split(','))
    .map((pair) => pair.split(':')),
)

/** `whisper_lang_id`: a code or a name gives the code, anything else undefined. */
function languageCode(language) {
  if (LANGUAGES.has(language)) return language
  for (const [code, name] of LANGUAGES) if (name === language) return code
  return undefined
}

/**
 * The result of the parser: `{ params }`, or the one thing that ends the run at once, in the order
 * the real parser meets it (`-h`, `--version`, an unknown option and a missing value all stop it
 * where they stand).
 */
function parseArguments(argv) {
  const params = {
    threads: Math.min(4, availableParallelism()),
    processors: 1,
    beamSize: 5,
    bestOf: 5,
    language: 'en',
    model: 'models/ggml-base.en.bin',
    inputs: [],
    outputs: [],
    flags: new Set(),
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '-' || !arg.startsWith('-')) {
      params.inputs.push(arg)
    } else if (arg === '-h' || arg === '--help') {
      return { stop: 'help' }
    } else if (arg === '--version') {
      return { stop: 'version' }
    } else if (FLAG_OPTIONS.has(arg)) {
      params.flags.add(arg)
    } else if (VALUE_OPTIONS.has(arg)) {
      index += 1
      const value = argv[index]
      if (value === undefined) return { stop: 'missing-value', arg }
      if (arg === '-t' || arg === '--threads') params.threads = Number.parseInt(value, 10)
      else if (arg === '-p' || arg === '--processors')
        params.processors = Number.parseInt(value, 10)
      else if (arg === '-bs' || arg === '--beam-size') params.beamSize = Number.parseInt(value, 10)
      else if (arg === '-bo' || arg === '--best-of') params.bestOf = Number.parseInt(value, 10)
      else if (arg === '-l' || arg === '--language') params.language = value.toLowerCase()
      else if (arg === '-m' || arg === '--model') params.model = value
      else if (arg === '-f' || arg === '--file') params.inputs.push(value)
      else if (arg === '-of' || arg === '--output-file') params.outputs.push(value)
    } else {
      return { stop: 'unknown', arg }
    }
  }
  const has = (...names) => names.some((name) => params.flags.has(name))
  params.translate = has('-tr', '--translate')
  params.noTimestamps = has('-nt', '--no-timestamps')
  params.noPrints = has('-np', '--no-prints')
  params.printProgress = has('-pp', '--print-progress')
  params.noGpu = has('-ng', '--no-gpu')
  params.full = has('-ojf', '--output-json-full')
  params.json = params.full || has('-oj', '--output-json')
  params.unsupported = [...params.flags].filter((flag) => UNSUPPORTED_OUTPUTS.has(flag))
  if (has('-dl', '--detect-language')) params.language = 'auto'
  return { params }
}

// ---------------------------------------------------------------------------------------------
// What it prints
// ---------------------------------------------------------------------------------------------

/** The usage text of the real binary (`--help`, also printed after an error). */
function usage() {
  return readFileSync(join(WHISPER_DIR, 'help-v1.9.6.txt'), 'utf8')
}

/** `whisper_print_progress_callback` prints when the progress has grown by 5 since the last line. */
const PROGRESS_STEP = 5

function printedProgress(callbacks) {
  const printed = []
  let previous = 0
  for (const progress of callbacks) {
    if (progress >= previous + PROGRESS_STEP) {
      previous += PROGRESS_STEP
      printed.push(progress)
    }
  }
  return printed
}

/** The progress of one callback per window of 30 s: what a run over `seconds` of audio reports. */
function windowCallbacks(seconds) {
  const windows = Math.max(1, Math.ceil(seconds / 30))
  return Array.from({ length: windows }, (_, window) =>
    seconds > 0
      ? Math.min(100, Math.floor((100 * Math.min(30 * (window + 1), seconds)) / seconds))
      : 100,
  )
}

const everyFivePercent = (last) =>
  Array.from({ length: last / PROGRESS_STEP }, (_, step) => (step + 1) * PROGRESS_STEP)

function progressLine(percent) {
  return `whisper_print_progress_callback: progress = ${String(percent).padStart(3)}%\n`
}

/** The lines whisper-cli prints while it loads a model (v1.9.6, tiny, CPU), from a real run. */
function preludeLines({ model, noGpu }) {
  const loadedBackend =
    process.platform === 'darwin'
      ? []
      : [
          `load_backend: loaded CPU backend from ${join(import.meta.dirname, process.platform === 'win32' ? 'ggml-cpu-haswell.dll' : 'libggml-cpu-haswell.so')}`,
        ]
  return [
    ...loadedBackend,
    `whisper_init_from_file_with_params_no_state: loading model from '${model}'`,
    `whisper_init_with_params_no_state: use gpu    = ${noGpu ? 0 : 1}`,
    'whisper_init_with_params_no_state: flash attn = 1',
    'whisper_init_with_params_no_state: gpu_device = 0',
    'whisper_init_with_params_no_state: dtw        = 0',
    'whisper_init_with_params_no_state: devices    = 1',
    'whisper_init_with_params_no_state: backends   = 1',
    'whisper_model_load: loading model',
    'whisper_model_load: n_vocab       = 51865',
    'whisper_model_load: n_audio_ctx   = 1500',
    'whisper_model_load: n_audio_state = 384',
    'whisper_model_load: n_audio_head  = 6',
    'whisper_model_load: n_audio_layer = 4',
    'whisper_model_load: n_text_ctx    = 448',
    'whisper_model_load: n_text_state  = 384',
    'whisper_model_load: n_text_head   = 6',
    'whisper_model_load: n_text_layer  = 4',
    'whisper_model_load: n_mels        = 80',
    'whisper_model_load: ftype         = 1',
    'whisper_model_load: qntvr         = 0',
    'whisper_model_load: type          = 1 (tiny)',
    'whisper_model_load: adding 1608 extra tokens',
    'whisper_model_load: n_langs       = 99',
    'whisper_model_load:          CPU total size =    77.11 MB',
    'whisper_model_load: model size    =   77.11 MB',
    'whisper_backend_init_gpu: device 0: CPU (type: 0)',
    'whisper_backend_init_gpu: no GPU found',
    'whisper_init_state: kv self size  =    3.15 MB',
    'whisper_init_state: kv cross size =    9.44 MB',
    'whisper_init_state: kv pad  size  =    2.36 MB',
    'whisper_init_state: compute buffer (conv)   =   13.21 MB',
    'whisper_init_state: compute buffer (encode) =   17.72 MB',
    'whisper_init_state: compute buffer (cross)  =    3.89 MB',
    'whisper_init_state: compute buffer (decode) =   95.91 MB',
  ]
}

/** `whisper_print_timings`, with the numbers of a real run of the tiny model and the real total. */
function timingsLines(elapsedMs) {
  return [
    '',
    'whisper_print_timings:     load time =   223.09 ms',
    'whisper_print_timings:     fallbacks =   0 p /   0 h',
    'whisper_print_timings:      mel time =    27.72 ms',
    'whisper_print_timings:   sample time =   160.41 ms /   137 runs (     1.17 ms per run)',
    'whisper_print_timings:   encode time =  1612.72 ms /     2 runs (   806.36 ms per run)',
    'whisper_print_timings:   decode time =    19.42 ms /     2 runs (     9.71 ms per run)',
    'whisper_print_timings:   batchd time =   413.17 ms /   134 runs (     3.08 ms per run)',
    'whisper_print_timings:   prompt time =     0.00 ms /     1 runs (     0.00 ms per run)',
    `whisper_print_timings:    total time = ${elapsedMs.toFixed(2).padStart(8)} ms`,
  ]
}

const lines = (list) => list.map((line) => `${line}\n`).join('')

/** `to_timestamp`: 12345 ms is 00:00:12.345, with a comma in the JSON and the subtitle files. */
function timestamp(ms, comma) {
  const pad = (value, width = 2) => String(value).padStart(width, '0')
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  const seconds = Math.floor((ms % 60_000) / 1000)
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${comma ? ',' : '.'}${pad(ms % 1000, 3)}`
}

// ---------------------------------------------------------------------------------------------
// The canned transcripts and the file of `-oj`
// ---------------------------------------------------------------------------------------------

/** Which canned file, by STUB_FIXTURE or by the language that was asked for. */
function fixtureName(language) {
  const forced = process.env.STUB_FIXTURE
  if (forced !== undefined && forced !== '') return forced
  return languageCode(language) === 'pt' ? 'pt-BR' : 'en'
}

function loadTranscript(name) {
  if (!/^[\w-]+$/.test(name)) throw new Error(`"${name}" is not a name of a canned transcript`)
  return JSON.parse(readFileSync(join(WHISPER_DIR, `${name}.json`), 'utf8'))
}

/** The probability whisper-cli printed when it detected the language of each canned recording. */
const DETECTION_PROBABILITY = { en: 0.977931, 'pt-BR': 0.99405, empty: 0.382304, long: 0.99405 }

/** Writes a value the way `output_json` does: tabs, `"key": value`, one entry per line. */
function layout(value, depth = 0) {
  const inner = '\t'.repeat(depth + 1)
  const outer = '\t'.repeat(depth)
  if (Array.isArray(value)) {
    if (value.length === 0) return `[\n${outer}]`
    const items = value.map((item) => `${inner}${layout(item, depth + 1)}`)
    return `[\n${items.join(',\n')}\n${outer}]`
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).map(
      ([key, item]) => `${inner}${JSON.stringify(key)}: ${layout(item, depth + 1)}`,
    )
    return `{\n${entries.join(',\n')}\n${outer}}`
  }
  return JSON.stringify(value)
}

/** The document of one run: the canned one, with what the run itself decides filled in. */
function documentOf(transcript, params, languageOfResult) {
  const document = structuredClone(transcript)
  document.params = { model: params.model, language: params.language, translate: params.translate }
  document.result = { language: languageOfResult }
  if (!params.full) {
    for (const segment of document.transcription) delete segment.tokens
  }
  return document
}

// ---------------------------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------------------------

/** Whether the first bytes of `file` are those of a WAV, FLAC, Ogg or MP3 file (what whisper-cli reads). */
function looksLikeAudio(file) {
  let descriptor
  try {
    descriptor = openSync(file, 'r')
    const head = Buffer.alloc(12)
    const count = readSync(descriptor, head, 0, 12, 0)
    if (count < 4) return false
    const text = head.toString('latin1', 0, 4)
    if (text === 'RIFF') return count >= 12 && head.toString('latin1', 8, 12) === 'WAVE'
    if (text === 'fLaC' || text === 'OggS' || head.toString('latin1', 0, 3) === 'ID3') return true
    return head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0
  } catch {
    return false
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
}

// ---------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------

async function main() {
  const started = Date.now()
  ignoreBrokenPipes()
  const mode = parseMode()
  recordCall(TOOL, mode, { env: pickEnv(WATCHED_ENV) })

  if (!MODES.has(mode.name)) {
    await stderr(`stub: STUB_MODE "${mode.raw}" is not one of ${[...MODES].join(', ')}\n`)
    exitWith(64)
  }
  guardLifetime({ watchParent: mode.name === 'hang' })
  // Installed before anything else, so that no SIGTERM can slip in while it starts.
  if (mode.name === 'hang') process.on('SIGTERM', () => undefined)

  const parsed = parseArguments(process.argv.slice(2))
  if (parsed.stop === 'help') {
    await stderr(usage())
    exitWith(0)
  } else if (parsed.stop === 'version') {
    await stdout(`whisper.cpp version: ${VERSION}\n`)
    exitWith(0)
  } else if (parsed.stop === 'unknown') {
    await stderr(`error: unknown argument: ${parsed.arg}\n${usage()}`)
    exitWith(0) // sic: whisper-cli ends an unknown argument with exit(0)
  } else if (parsed.stop === 'missing-value') {
    await stderr(`error: argument ${parsed.arg} requires value\n`)
    exitWith(1)
  }
  const { params } = parsed

  // The checks of main() in cli.cpp, in its order.
  let failed = 0
  const inputs = []
  for (const input of params.inputs) {
    if (input !== '-' && !existsSync(input)) {
      await stderr(`error: input file not found '${input}'\n`)
      failed += 1
    } else {
      inputs.push(input)
    }
  }
  if (inputs.length === 0) {
    await stderr(`error: no input files specified\n${usage()}`)
    exitWith(2)
  }
  if (mode.name === 'noModel' || !existsSync(params.model)) {
    await stderr(`error: model file not found '${params.model}'\n${usage()}`)
    exitWith(3)
  }
  if (params.language !== 'auto' && languageCode(params.language) === undefined) {
    await stderr(`whisper_lang_id: unknown language '${params.language}'\n`)
    await stderr(`error: unknown language '${params.language}'\n${usage()}`)
    exitWith(0) // sic
  }
  if (params.unsupported.length > 0) {
    await stderr(
      `stub: ${params.unsupported.join(', ')} not implemented by the whisper-cli stub (only -oj and -ojf write a file)\n`,
    )
    exitWith(64)
  }

  let fixture
  try {
    const name = fixtureName(params.language)
    fixture = { name, transcript: loadTranscript(name) }
  } catch (error) {
    await stderr(`stub: cannot read the canned transcript: ${String(error)}\n`)
    exitWith(64)
  }

  // Loading the model.
  if (!params.noPrints) await stderr(lines(preludeLines(params)))

  for (const [index, input] of inputs.entries()) {
    failed += await transcribe({ input, index, params, mode, fixture })
  }

  if (!params.noPrints) await stderr(lines(timingsLines(Date.now() - started)))
  if (failed > 0) {
    await stderr(`error: ${failed} input file(s) failed\n`)
    exitWith(11)
  }
  exitWith(0)
}

/** One input file. Returns 1 when it could not be processed or its output could not be written. */
async function transcribe({ input, index, params, mode, fixture }) {
  await stderr(`read_audio_data: reading audio data from '${input}' ...\n`)
  await stderr('read_audio_data: trying to decode with miniaudio\n')
  const wav = input === '-' ? undefined : readWavInfo(input)
  if (input !== '-' && wav === undefined && !looksLikeAudio(input)) {
    await stderr('read_audio_data: failed to read audio data\n')
    await stderr(`error: failed to read audio file '${input}'\n`)
    return 1
  }

  // whisper.cpp refuses less than 100 ms of mel frames (10 ms each, one is lost) and says so; the
  // answer is a transcript with no segments, which is what the canned `empty` one is.
  const lastSegment = fixture.transcript.transcription.at(-1)
  const seconds = wav?.seconds ?? (lastSegment ? lastSegment.offsets.to / 1000 : 11)
  const samples = wav?.frames ?? Math.round(seconds * 16_000)
  const melFrames = Math.floor(samples / 160) - 1
  const tooShort =
    wav !== undefined && melFrames < 10 && (mode.name === 'ok' || mode.name === 'badjson')
  const { name, transcript } = tooShort
    ? { name: 'empty', transcript: loadTranscript('empty') }
    : fixture

  const auto = params.language === 'auto'
  const detected = transcript.result.language
  const language = auto ? detected : (languageCode(params.language) ?? params.language)

  if (!params.noPrints) {
    const hardware = availableParallelism()
    await stderr(
      `\nsystem_info: n_threads = ${params.threads * params.processors} / ${hardware} | ${transcript.systeminfo}\n\n` +
        `main: processing '${input}' (${samples} samples, ${seconds.toFixed(1)} sec), ${params.threads} threads, ${params.processors} processors, ${params.beamSize} beams + best of ${params.bestOf}, lang = ${params.language}, task = ${params.translate ? 'translate' : 'transcribe'}, timestamps = ${params.noTimestamps ? 0 : 1} ...\n\n`,
    )
    if (auto) {
      const probability = DETECTION_PROBABILITY[name] ?? 0.9
      await stderr(
        `whisper_full_with_state: auto-detected language: ${detected} (p = ${probability.toFixed(6)})\n`,
      )
    }
    if (tooShort) {
      await stderr(
        `whisper_full_with_state: input is too short - ${Math.max(0, melFrames) * 10} ms < 100 ms. consider padding the input audio with silence\n`,
      )
    }
  }

  // The transcription itself: only a progress line every so often, and the time it takes.
  const slowMs = numberFromEnv('STUB_SLOW_MS', 5000)
  const progress = {
    ok: () => ({ callbacks: tooShort ? [] : windowCallbacks(seconds), pause: 0 }),
    badjson: () => ({ callbacks: tooShort ? [] : windowCallbacks(seconds), pause: 0 }),
    slow: () => ({ callbacks: everyFivePercent(100), pause: slowMs / 20 }),
    crash: () => ({ callbacks: everyFivePercent(40), pause: 0 }),
    hang: () => ({ callbacks: [PROGRESS_STEP], pause: 0 }),
  }[mode.name]()
  for (const percent of printedProgress(progress.callbacks)) {
    if (progress.pause > 0) await sleep(progress.pause)
    if (params.printProgress) await stderr(progressLine(percent))
  }
  if (mode.name === 'crash') exitWith(139)
  if (mode.name === 'hang') {
    await stderr(`stub: hang mode, SIGTERM is ignored (pid ${process.pid})\n`)
    setInterval(() => undefined, 1 << 30) // keeps the process alive
    await new Promise(() => undefined)
  }

  // The segments on stdout, as whisper-cli prints them while it decodes.
  const toStdout = (params.outputs[index] ?? input) === '-'
  if (!toStdout && transcript.transcription.length > 0) {
    await stdout('\n')
    for (const segment of transcript.transcription) {
      const { from, to } = segment.offsets
      const prefix = params.noTimestamps
        ? ''
        : `[${timestamp(from, false)} --> ${timestamp(to, false)}]  `
      await stdout(`${prefix}${segment.text}${params.noTimestamps ? '' : '\n'}`)
    }
  }

  if (!params.json) return 0
  const text = `${layout(documentOf(transcript, params, language))}\n`
  const written = mode.name === 'badjson' ? text.slice(0, Math.floor(text.length * 0.6)) : text
  const base = params.outputs[index] ?? input
  if (base === '-') {
    await stdout(written)
    return 0
  }
  const file = `${base}.json`
  try {
    writeFileSync(file, written.replaceAll('\n', EOL))
  } catch {
    await stderr(`open: failed to open '${file}' for writing\n`)
    return 1
  }
  await stderr(`output_json: saving output to '${file}'\n`)
  return 0
}

await main()
