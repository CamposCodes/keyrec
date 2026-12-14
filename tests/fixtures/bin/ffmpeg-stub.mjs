// A stand-in for the pinned ffmpeg (resources/ffmpeg/VERSION.json), TEST-04, docs/plan/05-test-strategy.md
// section 5.3. It takes the command lines of the four jobs of FfmpegService (CAP-07), works out which
// job it was given, and answers as ffmpeg does: the banner and the failure messages on stderr, the
// `-progress` key=value blocks on stdout (or wherever `-progress` points), the exit code, and the output
// file, which is a canned one. Where the format is known from a real run of the pinned build, it is that
// run's: tests/unit/stubs/ffmpeg-stub.test.ts holds it to the captures in tests/fixtures/ffmpeg.
//
// Run it with `process.execPath`, which works in Node and, with ELECTRON_RUN_AS_NODE=1, in Electron:
//   { command: process.execPath, args: [<this file>], env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE } }
// then the arguments of ffmpeg. The environment variables STUB_MODE, STUB_CALLS_FILE, STUB_SLOW_MS and
// STUB_MAX_LIFETIME_MS are in stub-common.mjs.
//
// The job is read off the command line, the way FfmpegService writes them (docs/plan/02, sections 1 and 5):
//   remux      an output that is WebM (by its extension or `-f webm`), without the options of recover
//   recover    the same, with `-fflags` naming genpts or discardcorrupt
//   wav16k     an output that is WAV (`.wav` or `-f wav`)
//   exportMp4  an output that is MP4 (`.mp4` or `-f mp4`)
//   compressVp9 a video encoder that is libvpx-vp9 (checked before remux and recover): it writes the
//              first bytes of its input, STUB_COMPRESS_RATIO of them (default 0.25; above 1 the rest is
//              zeros), and its `-progress` blocks count those bytes. Its media time is the 11 s of the
//              import fixtures.
//   probe      an output that is `-f null` (to `-`): it prints the `Input #0` listing of a real run of
//              the pinned build (tests/fixtures/ffmpeg/input-listing), chosen by STUB_PROBE_LISTING (the
//              name of a file there, `video-only`) or by the extension of the input (.mp4 and .m4v mp4,
//              .mov mov-rotated, .mkv mkv-vp9-10bit, .webm webm-no-duration), and exits with 0.
//              STUB_PROBE_DURATION_US rewrites its `Duration:` and STUB_PROBE_BITRATE_KBPS its `bitrate:`.
// A temporary suffix (.tmp, .part, .partial) after the extension is ignored. Anything else is an error
// that says so, with exit code 1: add the job here when FfmpegService gets one.
//
// Like ffmpeg, it needs its input files to exist (it never reads them), refuses to overwrite an output
// unless it is given -y, and fails when the folder of the output is missing.
//
// Modes (STUB_MODE):
//   ok         one `progress=end` block, the output file, exit code 0.
//   progress   five blocks (four `continue` and an `end`) a few milliseconds apart: for the parser of
//              the blocks.
//   slow       twenty blocks spread over STUB_SLOW_MS (default 5000): for a test that cancels. The output
//              file exists from the start with its first 4 KiB, as ffmpeg's does, and is complete at the
//              end. A `q` on stdin (unless -nostdin) ends the run as ffmpeg's does, with exit code 0 and
//              the part that was done; a kill leaves the part that was there.
//   fail       every job fails. `fail:<job>` fails only that job. `fail:exportMp4:hw` fails an exportMp4
//              only when its video encoder is a hardware one (h264_mf, h264_vaapi, h264_videotoolbox...),
//              so that the fallback to libopenh264 can be tested. remux, recover and wav16k fail on their
//              input ("Invalid data found when processing input", exit code 183), exportMp4 on its
//              encoder ("Encoder not found", exit code 8). No output file is written.
//
// Besides the jobs: `-version` and `-encoders` answer from tests/fixtures/ffmpeg (set STUB_ENCODERS to a
// comma separated list of encoder names to keep only those, for a machine without a hardware encoder).
// What an `ok` job hands back: remux and recover media/sample.webm, wav16k media/speech-16k-mono.wav,
// exportMp4 media/sample.mp4.
//
// Where it differs from the real ffmpeg, on purpose: the input and the output of a job get one line each
// on stderr, the stats line (`frame= fps= ...`) is never printed, and a command line it cannot place is
// an error where ffmpeg would try to run it. The exit codes are those that the pinned Windows build gave
// in its real runs (127 for a file that is not there, 183 for invalid data, 8 for a missing encoder);
// ffmpeg derives them from its error codes, so a test should rely on "not 0" and on the stderr text.

import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import {
  FFMPEG_DIR,
  MEDIA_DIR,
  exitWith,
  guardLifetime,
  ignoreBrokenPipes,
  numberFromEnv,
  parseMode,
  recordCall,
  sleep,
  stderr,
  stdout,
  versionBanner,
  versionText,
} from './stub-common.mjs'

const TOOL = 'ffmpeg'
const MODES = new Set(['ok', 'progress', 'slow', 'fail'])

// prettier-ignore
/** Options that stand alone. Every other `-option` takes the next argument as its value. */
const NO_VALUE = new Set([
  '-y', '-n', '-nostdin', '-stdin', '-hide_banner', '-nostats', '-stats', '-vn', '-an', '-sn',
  '-dn', '-re', '-shortest', '-copyts', '-start_at_zero', '-accurate_seek', '-noaccurate_seek',
  '-autorotate', '-noautorotate', '-ignore_unknown', '-benchmark', '-xerror', '-version',
  '-encoders',
])

/** The video encoders that need a GPU or an operating system service. */
const HARDWARE_ENCODER = /^h264_(mf|videotoolbox|vaapi|nvenc|amf|qsv|d3d12va|vulkan)$/

/** What each job hands back, and the shape of the `-progress` blocks of a real run of it. */
const JOBS = {
  probe: { source: null, durationUs: 0, video: false, quality: '' },
  remux: { source: 'sample.webm', durationUs: 3_000_000, video: true, quality: '-1.0' },
  recover: { source: 'sample.webm', durationUs: 3_000_000, video: true, quality: '-1.0' },
  wav16k: { source: 'speech-16k-mono.wav', durationUs: 11_000_000, video: false, quality: '' },
  exportMp4: { source: 'sample.mp4', durationUs: 3_000_000, video: true, quality: '-0.0' },
  compressVp9: { source: null, durationUs: 11_000_000, video: true, quality: '0.0' },
}

/** What ffmpeg prints for the address of a context in a log line. */
const ADDRESS = '0000020000000000'
const PARTIAL_BYTES = 4096

// ---------------------------------------------------------------------------------------------
// The command line
// ---------------------------------------------------------------------------------------------

function parseArguments(argv) {
  const inputs = []
  const options = new Map()
  const flags = new Set()
  const positional = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '-i') {
      index += 1
      inputs.push(argv[index])
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (NO_VALUE.has(arg)) {
        flags.add(arg)
      } else {
        index += 1
        options.set(arg, argv[index])
      }
    } else {
      positional.push(arg)
    }
  }
  return { inputs, options, flags, output: positional.at(-1) }
}

/** The container an output asks for, by `-f` or by its extension (without a temporary suffix). */
function containerOf({ options, output }) {
  const forced = options.get('-f')
  if (forced !== undefined) return forced === 'matroska' ? 'webm' : forced
  if (output === '-') return undefined
  const name = basename(output ?? '')
    .toLowerCase()
    .replace(/\.(tmp|part|partial|temp)$/, '')
  if (/\.(webm|mkv)$/.test(name)) return 'webm'
  if (/\.wav$/.test(name)) return 'wav'
  if (/\.(mp4|m4v|mov)$/.test(name)) return 'mp4'
  return undefined
}

/** `remux`, `recover`, `wav16k`, `exportMp4`, or undefined for a command line that is none of them. */
function inferJob(parsed) {
  const container = containerOf(parsed)
  if (container === 'null') return 'probe'
  if (container === 'wav') return 'wav16k'
  if (container === 'mp4') return 'exportMp4'
  if (container === 'webm') {
    if (videoEncoderOf(parsed) === 'libvpx-vp9') return 'compressVp9'
    return /discardcorrupt|genpts/.test(parsed.options.get('-fflags') ?? '') ? 'recover' : 'remux'
  }
  return undefined
}

/** Whether the log level lets `info` lines through, as the default does. */
function printsInfo(options) {
  const level = options.get('-loglevel') ?? options.get('-v')
  return (
    level === undefined ||
    ['info', 'verbose', 'debug', 'trace', '32', '40', '48', '56'].includes(level)
  )
}

/** The demuxer ffmpeg names for an input, by its extension. */
function demuxerOf(input) {
  switch (extname(input).toLowerCase()) {
    case '.wav':
      return 'wav'
    case '.mp4':
    case '.m4a':
    case '.mov':
      return 'mov,mp4,m4a,3gp,3g2,mj2'
    default:
      return 'matroska,webm'
  }
}

/** What compressVp9 writes: the first STUB_COMPRESS_RATIO of the bytes of its input. */
function compactOf(input) {
  const original = readFileSync(input)
  const ratio = Number(process.env.STUB_COMPRESS_RATIO ?? '0.25')
  const size = Math.max(1, Math.round(original.length * (Number.isFinite(ratio) ? ratio : 0.25)))
  if (size <= original.length) return original.subarray(0, size)
  return Buffer.concat([original, Buffer.alloc(size - original.length)])
}

/** The capture of tests/fixtures/ffmpeg/input-listing that the probe of `input` prints. */
function listingOf(input) {
  const chosen = process.env.STUB_PROBE_LISTING
  const byExtension = {
    '.mp4': 'mp4',
    '.m4v': 'mp4',
    '.mov': 'mov-rotated',
    '.mkv': 'mkv-vp9-10bit',
    '.webm': 'webm-no-duration',
  }
  const name =
    chosen !== undefined && chosen !== ''
      ? chosen
      : (byExtension[extname(input).toLowerCase()] ?? 'mp4')
  let text = readFileSync(join(FFMPEG_DIR, 'input-listing', `${basename(name)}.txt`), 'utf8')
  text = text.replace(/from '[^']*':/, `from '${input}':`)
  const durationUs = Number(process.env.STUB_PROBE_DURATION_US)
  if (Number.isFinite(durationUs) && durationUs > 0) {
    text = text.replace(/Duration: (?:[\d:.]+|N\/A)/, `Duration: ${clock(durationUs).slice(0, -4)}`)
  }
  const kbps = Number(process.env.STUB_PROBE_BITRATE_KBPS)
  if (Number.isFinite(kbps) && kbps > 0) {
    text = text.replace(/bitrate: (?:\d+ kb\/s|N\/A)/, `bitrate: ${Math.round(kbps)} kb/s`)
  }
  return text
}

/** A URL that is not a file: ffmpeg does not look for it on disk, and neither does the stub. */
const isPseudoInput = (input) => /^[a-z][a-z0-9+.-]*:/i.test(input) && !/^[a-z]:[\\/]/i.test(input)

// ---------------------------------------------------------------------------------------------
// What it prints
// ---------------------------------------------------------------------------------------------

function encodersText() {
  const text = readFileSync(join(FFMPEG_DIR, 'encoders.txt'), 'utf8')
  const only = process.env.STUB_ENCODERS
  if (only === undefined || only === '') return text
  const wanted = new Set(only.split(',').map((name) => name.trim()))
  const keep = (line, index) =>
    index < 10 || line === '' || wanted.has(line.slice(8).split(' ')[0] ?? '')
  return text.split('\n').filter(keep).join('\n')
}

/** `%4.3g` followed by `x`: ` 379x`, `2.03x`, ` 1.2x`. */
function formatSpeed(speed) {
  return `${String(Number(speed.toPrecision(3))).padStart(4)}x`
}

/** `00:00:03.000000` */
function clock(us) {
  const pad = (value, width = 2) => String(value).padStart(width, '0')
  const seconds = Math.floor(us / 1_000_000)
  const hours = pad(Math.floor(seconds / 3600))
  const minutes = pad(Math.floor((seconds % 3600) / 60))
  return `${hours}:${minutes}:${pad(seconds % 60)}.${pad(us % 1_000_000, 6)}`
}

/**
 * One `-progress` block with the keys of a real run: no `frame`, `fps` or `stream_0_0_q` for audio.
 * `done` is the part of the job that is done, 0 to 1.
 */
function progressBlock({ spec, done, bytes, elapsedMs, end }) {
  const outUs = Math.round((spec.durationUs * done) / 1000) * 1000
  const seconds = outUs / 1_000_000
  const size = Math.round(bytes * done)
  const frames = Math.floor(seconds * 30)
  const kbits = seconds > 0 ? ((size * 8) / seconds / 1000).toFixed(1).padStart(6) : ''
  const elapsed = Math.max(elapsedMs, 1) / 1000
  const fps = elapsed >= 0.5 ? (frames / elapsed).toFixed(2) : '0.00'
  const keys = [
    ...(spec.video ? [`frame=${frames}`, `fps=${fps}`, `stream_0_0_q=${spec.quality}`] : []),
    `bitrate=${kbits === '' ? 'N/A' : `${kbits}kbits/s`}`,
    `total_size=${size}`,
    `out_time_us=${outUs}`,
    `out_time_ms=${outUs}`,
    `out_time=${clock(outUs)}`,
    'dup_frames=0',
    'drop_frames=0',
    `speed=${formatSpeed(seconds / elapsed)}`,
    `progress=${end ? 'end' : 'continue'}`,
  ]
  return `${keys.join('\n')}\n`
}

/** Where `-progress` goes: `pipe:1` (stdout), `pipe:2` (stderr) or a file. Nowhere without the option. */
async function sendProgress(target, text) {
  if (target === undefined) return
  if (target === 'pipe:1' || target === 'pipe:') await stdout(text, { raw: true })
  else if (target === 'pipe:2') await stderr(text, { raw: true })
  else appendFileSync(target.replace(/^file:/, ''), text)
}

// ---------------------------------------------------------------------------------------------
// Failures: the messages of real runs of the pinned build
// ---------------------------------------------------------------------------------------------

const videoEncoderOf = ({ options }) =>
  options.get('-c:v') ?? options.get('-vcodec') ?? options.get('-codec:v')

function missingInput(input) {
  return {
    code: 127,
    text:
      `[in#0 @ ${ADDRESS}] Error opening input: No such file or directory\n` +
      `Error opening input file ${input}.\n` +
      'Error opening input files: No such file or directory\n',
  }
}

function failure(job, parsed) {
  if (job === 'exportMp4') {
    const { output } = parsed
    return {
      code: 8,
      text:
        `[vost#0:0 @ ${ADDRESS}] Unknown encoder '${videoEncoderOf(parsed) ?? 'libx264'}'\n` +
        `[vost#0:0 @ ${ADDRESS}] Error selecting an encoder\n` +
        `Error opening output file ${output}.\n` +
        'Error opening output files: Encoder not found\n',
    }
  }
  return {
    code: 183,
    text:
      `[in#0 @ ${ADDRESS}] Format matroska,webm detected only with low score of 1, misdetection possible!\n` +
      `[in#0 @ ${ADDRESS}] EBML header parsing failed\n` +
      `[in#0 @ ${ADDRESS}] Error opening input: Invalid data found when processing input\n` +
      `Error opening input file ${parsed.inputs[0] ?? ''}.\n` +
      'Error opening input files: Invalid data found when processing input\n',
  }
}

/** Whether `fail`, `fail:<job>` or `fail:<job>:hw` says that this run fails. */
function shouldFail(mode, job, parsed) {
  if (mode.name !== 'fail') return false
  const [wanted, only] = mode.args
  if (wanted !== undefined && wanted !== '' && wanted !== job) return false
  if (only === 'hw') return HARDWARE_ENCODER.test(videoEncoderOf(parsed) ?? '')
  return true
}

// ---------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------

/** Says why the run cannot start, and ends it. Returns only when nothing is wrong. */
async function checkCommandLine(mode, job, parsed) {
  const { inputs, output, flags } = parsed
  if (output === undefined) {
    await stderr('At least one output file must be specified\n')
    exitWith(1)
  }
  if (job === undefined) {
    await stderr(
      `stub: cannot tell which job of FfmpegService this is from the output "${output}"\n`,
    )
    exitWith(1)
  }
  if (shouldFail(mode, job, parsed)) {
    const { code, text } = failure(job, parsed)
    await stderr(text)
    exitWith(code)
  }
  for (const input of inputs) {
    if (input !== undefined && !isPseudoInput(input) && !existsSync(input)) {
      const { code, text } = missingInput(input)
      await stderr(text)
      exitWith(code)
    }
  }
  if (output !== '-' && !existsSync(dirname(output))) {
    await stderr(
      `[out#0/${containerOf(parsed)} @ ${ADDRESS}] Error opening output ${output}: No such file or directory\n` +
        `Error opening output file ${output}.\nError opening output files: No such file or directory\n`,
    )
    exitWith(127)
  }
  if (output !== '-' && existsSync(output) && !flags.has('-y')) {
    const refusal =
      flags.has('-n') || flags.has('-nostdin')
        ? `File '${output}' already exists. Exiting.\n`
        : `File '${output}' already exists. Overwrite? [y/N] Not overwriting - exiting\n`
    await stderr(refusal)
    exitWith(1)
  }
}

async function main() {
  const started = Date.now()
  ignoreBrokenPipes()
  const mode = parseMode()
  const parsed = parseArguments(process.argv.slice(2))
  const job = inferJob(parsed)
  recordCall(TOOL, mode, { job: job ?? null })

  if (!MODES.has(mode.name)) {
    await stderr(`stub: STUB_MODE "${mode.raw}" is not one of ${[...MODES].join(', ')}\n`)
    exitWith(64)
  }
  guardLifetime()
  const { inputs, options, flags, output } = parsed
  const info = printsInfo(options)

  if (flags.has('-version')) {
    await stdout(versionText(TOOL))
    exitWith(0)
  }
  if (info && !flags.has('-hide_banner')) await stderr(versionBanner(TOOL))
  if (flags.has('-encoders')) {
    await stdout(encodersText())
    exitWith(0)
  }

  await checkCommandLine(mode, job, parsed)
  if (job === 'probe') {
    // What ffmpeg prints whatever the log level asks for: the listing is at `info`.
    if (info) await stderr(listingOf(inputs[0] ?? ''))
    exitWith(0)
  }
  if (info) {
    await stderr(`Input #0, ${demuxerOf(inputs[0] ?? '')}, from '${inputs[0] ?? ''}':\n`)
    await stderr(`Output #0, ${containerOf(parsed)}, to '${output}':\n`)
  }

  const spec = JOBS[job]
  const content =
    job === 'compressVp9'
      ? compactOf(inputs[0] ?? '')
      : readFileSync(join(MEDIA_DIR, spec.source))
  const bytes = content.length
  const target = options.get('-progress')
  const block = (done, end) =>
    progressBlock({ spec, done, bytes, elapsedMs: Date.now() - started, end })

  if (mode.name === 'ok') {
    writeFileSync(output, content)
    await sendProgress(target, block(1, true))
    exitWith(0)
  }

  // progress and slow: blocks over time, and an output file that grows.
  const steps = mode.name === 'slow' ? 20 : 5
  const pause = mode.name === 'slow' ? numberFromEnv('STUB_SLOW_MS', 5000) / steps : 40
  const partOf = (done) => content.subarray(0, Math.floor(bytes * done))
  writeFileSync(output, partOf(Math.min(1, PARTIAL_BYTES / bytes)))

  let quit = false
  if (mode.name === 'slow') {
    if (!flags.has('-nostdin')) {
      process.stdin.setEncoding('utf8')
      process.stdin.on('error', () => undefined)
      process.stdin.on('data', (chunk) => {
        if (chunk.includes('q')) quit = true
      })
    }
    // What ffmpeg does with a signal: it says so and stops with 255. Windows has no such signals.
    for (const [signal, number] of [
      ['SIGINT', 2],
      ['SIGTERM', 15],
    ]) {
      process.on(signal, () => {
        void stderr(`Exiting normally, received signal ${number}.\n`).then(() => {
          exitWith(255)
        })
      })
    }
  }
  for (let step = 1; step <= steps; step += 1) {
    await sleep(pause)
    if (quit) {
      writeFileSync(output, partOf((step - 1) / steps))
      await stderr('[q] command received. Exiting.\n')
      await sendProgress(target, block((step - 1) / steps, true))
      exitWith(0)
    }
    if (step === steps) writeFileSync(output, content)
    await sendProgress(target, block(step / steps, step === steps))
  }
  exitWith(0)
}

await main()
