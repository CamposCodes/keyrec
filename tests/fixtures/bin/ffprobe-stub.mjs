// A stand-in for the pinned ffprobe (resources/ffmpeg/VERSION.json), TEST-04, docs/plan/05-test-strategy.md
// section 5.3. It answers from the output of real runs of the pinned build on the media fixtures
// (tests/fixtures/ffmpeg/probe), so that code that reads `-of json` gets what ffprobe says about a WebM, an
// MP4 and a 16 kHz WAV file. A file is told apart by its extension and never read, except for a WAV file,
// whose header gives the rate, the channels and the length.
//
// Run it with `process.execPath`, which works in Node and, with ELECTRON_RUN_AS_NODE=1, in Electron:
//   { command: process.execPath, args: [<this file>], env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE } }
// then the arguments of ffprobe. The environment variables STUB_MODE, STUB_CALLS_FILE and
// STUB_MAX_LIFETIME_MS are in stub-common.mjs.
//
// Modes (STUB_MODE): `ok`, and `fail` or `fail:probe`, which end every run as ffprobe ends a file it cannot
// read ("Invalid data found when processing input", exit code 1, and the empty document that `-of json`
// prints anyway). Every other mode, `fail:<job of ffmpeg>` included, is `ok`: the jobs are ffmpeg's, so the
// same STUB_MODE can be given to both.
//
// STUB_PROBE_DURATION, in seconds, replaces the duration of a WebM or MP4 file in the answer. That is how a
// test says how long a recording is when it asks for the duration of a file that its fake ffmpeg wrote (the
// recovered duration of docs/plan/05, scenario FR-05).
//
// What it understands of the command line: `-of json`, `-of default` (with noprint_wrappers and nokey) and
// `-of csv` (with print_section and item_sep), `-show_format`, `-show_streams`, `-show_entries` with the
// sections format, stream, format_tags and stream_tags and the keys of each (`format=duration,size:stream_tags=DURATION`),
// `-select_streams` (a, v, a:0, v:0 or an index), the log options, and the file as the last argument or after
// `-i`. Any other option that takes a value is skipped; the other writers and `-show_packets` and its kind are
// not there. The answers were compared with the real ffprobe on the four media fixtures: the JSON ones are the
// same document, and so are the default and csv ones for the keys that the JSON answer has.
//
// Where it differs from the real ffprobe, on purpose: with `-show_entries` the empty "programs" and
// "stream_groups" lists that ffprobe adds to its JSON are left out; the default and csv writers print only the
// keys that the JSON answer has (ffprobe adds the ones that are "N/A", such as `profile=unknown`); and the answer
// for a file is the one of the fixture of its kind, whatever its content, with its name, its size and the bit
// rate that goes with them filled in.

import { readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import {
  FFMPEG_DIR,
  exitWith,
  guardLifetime,
  ignoreBrokenPipes,
  parseMode,
  readWavInfo,
  recordCall,
  stderr,
  stdout,
  versionBanner,
  versionText,
} from './stub-common.mjs'

const TOOL = 'ffprobe'
const MODES = new Set(['ok', 'progress', 'slow', 'fail'])

/** Options that stand alone. Every other `-option` takes the next argument as its value. */
const NO_VALUE = new Set([
  '-show_format',
  '-show_streams',
  '-show_programs',
  '-show_chapters',
  '-show_packets',
  '-show_frames',
  '-hide_banner',
  '-pretty',
  '-bitexact',
  '-version',
  '-count_frames',
  '-count_packets',
  '-sexagesimal',
])

const KIND_OF_EXTENSION = {
  '.webm': 'webm',
  '.mkv': 'webm',
  '.mp4': 'mp4',
  '.m4v': 'mp4',
  '.mov': 'mp4',
  '.wav': 'wav',
}

const QUIET_LEVELS = ['quiet', 'panic', 'fatal', 'error', 'warning']

function parseArguments(argv) {
  const options = new Map()
  const flags = new Set()
  const positional = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '-i') {
      index += 1
      positional.push(argv[index])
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
  return { options, flags, input: positional.at(-1) }
}

// ---------------------------------------------------------------------------------------------
// The answer for a file
// ---------------------------------------------------------------------------------------------

/** The captured answer for the kind of file, with what is known about this one filled in. */
function describeFile(input, kind) {
  const answer = JSON.parse(readFileSync(join(FFMPEG_DIR, 'probe', `${kind}.json`), 'utf8'))
  const size = statSync(input).size
  answer.format.filename = input
  answer.format.size = String(size)

  let seconds
  if (kind === 'wav') {
    const wav = readWavInfo(input)
    if (wav === undefined) return undefined
    seconds = wav.seconds
    const [stream] = answer.streams
    stream.sample_rate = String(wav.sampleRate)
    stream.channels = wav.channels
    stream.time_base = `1/${wav.sampleRate}`
    stream.duration_ts = wav.frames
    stream.bit_rate = String(wav.sampleRate * wav.channels * wav.bitsPerSample)
    stream.duration = seconds.toFixed(6)
  } else {
    const wanted = Number(process.env.STUB_PROBE_DURATION)
    if (Number.isFinite(wanted) && wanted > 0) seconds = wanted
  }
  if (seconds !== undefined) answer.format.duration = seconds.toFixed(6)
  // size * 8 / duration, cut to a whole number: what ffprobe says for a file that is smaller (a cut one).
  answer.format.bit_rate = String(Math.floor((size * 8) / Number(answer.format.duration)))
  return answer
}

/** `format=duration,size:stream=codec_name` as a map from the section to its keys (undefined: all). */
function parseEntries(spec) {
  const entries = new Map()
  for (const part of spec.split(':')) {
    const [section = '', keys = ''] = part.split('=')
    entries.set(
      section === 'streams' ? 'stream' : section,
      keys === '' ? undefined : new Set(keys.split(',')),
    )
  }
  return entries
}

/** Whether a stream matches `-select_streams`: `a`, `v:0`, `1`... */
function selected(stream, spec, streams) {
  if (spec === undefined) return true
  const [type = '', position] = spec.split(':')
  if (/^\d+$/.test(type)) return stream.index === Number(type)
  const kind = { a: 'audio', v: 'video', s: 'subtitle', d: 'data', t: 'attachment' }[type]
  if (stream.codec_type !== kind) return false
  if (position === undefined) return true
  return streams.filter((other) => other.codec_type === kind).indexOf(stream) === Number(position)
}

/**
 * The sections of the answer that the options ask for, with only the keys that they name. The tags
 * have sections of their own: `format_tags=encoder`, `stream_tags=DURATION`.
 */
function chooseSections(answer, { options, flags }) {
  const entries = options.has('-show_entries')
    ? parseEntries(options.get('-show_entries') ?? '')
    : new Map()
  if (flags.has('-show_format') && !entries.has('format')) entries.set('format', undefined)
  if (flags.has('-show_streams') && !entries.has('stream')) entries.set('stream', undefined)
  const pick = (object, keys) =>
    keys === undefined
      ? object
      : Object.fromEntries(Object.entries(object).filter(([key]) => keys.has(key)))
  /** One object of the answer: its own keys, then its tags, as the entries ask. */
  const choose = (object, own, tags) => ({
    ...(entries.has(own) ? pick(object, entries.get(own)) : {}),
    ...(entries.has(tags) && object.tags !== undefined
      ? { tags: pick(object.tags, entries.get(tags)) }
      : {}),
  })

  const sections = {}
  if (entries.has('stream') || entries.has('stream_tags')) {
    sections.stream = answer.streams
      .filter((stream) => selected(stream, options.get('-select_streams'), answer.streams))
      .map((stream) => choose(stream, 'stream', 'stream_tags'))
  }
  if (entries.has('format') || entries.has('format_tags')) {
    sections.format = choose(answer.format, 'format', 'format_tags')
  }
  return sections
}

// ---------------------------------------------------------------------------------------------
// Writers
// ---------------------------------------------------------------------------------------------

function writeJson(sections) {
  const document = {}
  if (sections.stream !== undefined) document.streams = sections.stream
  if (sections.format !== undefined) document.format = sections.format
  return `${JSON.stringify(document, null, 4)}\n`
}

/** `-of default[=noprint_wrappers=1:nokey=1]`: `[FORMAT]` and `key=value` lines. */
function writeDefault(sections, writerOptions) {
  const on = (long, short) => [long, short].some((name) => (writerOptions.get(name) ?? '0') !== '0')
  const wrappers = !on('noprint_wrappers', 'nw')
  const keys = !on('nokey', 'nk')
  const lines = []
  const section = (name, values) => {
    if (wrappers) lines.push(`[${name}]`)
    for (const [key, value] of Object.entries(values)) {
      if (value !== null && typeof value === 'object') {
        // tags and dispositions are one line each: TAG:encoder=Lavf, DISPOSITION:default=0
        const prefix = key === 'tags' ? 'TAG' : key.toUpperCase()
        for (const [inner, text] of Object.entries(value)) {
          lines.push(keys ? `${prefix}:${inner}=${text}` : String(text))
        }
      } else {
        lines.push(keys ? `${key}=${value}` : String(value))
      }
    }
    if (wrappers) lines.push(`[/${name}]`)
  }
  for (const stream of sections.stream ?? []) section('STREAM', stream)
  if (sections.format !== undefined) section('FORMAT', sections.format)
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

/** `-of csv=p=0`: one line of values per section, with the name of the section first unless p=0. */
function writeCsv(sections, writerOptions) {
  const named = (writerOptions.get('print_section') ?? writerOptions.get('p') ?? '1') !== '0'
  const separator = writerOptions.get('item_sep') ?? writerOptions.get('s') ?? ','
  const lines = []
  const section = (name, values) => {
    // The tags and the dispositions are written as values in their turn, and a value that holds the
    // separator, a quote or a line break is quoted.
    const quoted = (text) =>
      /["\r\n]/.test(text) || text.includes(separator) ? `"${text.replaceAll('"', '""')}"` : text
    const items = Object.values(values)
      .flatMap((value) =>
        value !== null && typeof value === 'object' ? Object.values(value) : [value],
      )
      .map((value) => quoted(String(value)))
    lines.push((named ? [name, ...items] : items).join(separator))
  }
  for (const stream of sections.stream ?? []) section('stream', stream)
  if (sections.format !== undefined) section('format', sections.format)
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

/** `json=c=1` or `default=nw=1:nk=1`: the name of the writer and its options. */
function parseWriter(spec = 'default') {
  const at = spec.indexOf('=')
  const name = at === -1 ? spec : spec.slice(0, at)
  const pairs = at === -1 ? [] : spec.slice(at + 1).split(':')
  const writerOptions = new Map(
    pairs
      .filter((pair) => pair !== '')
      .map((pair) => {
        const equals = pair.indexOf('=')
        return equals === -1 ? [pair, '1'] : [pair.slice(0, equals), pair.slice(equals + 1)]
      }),
  )
  return { name, writerOptions }
}

// ---------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------

async function main() {
  ignoreBrokenPipes()
  const mode = parseMode()
  recordCall(TOOL, mode)
  if (!MODES.has(mode.name)) {
    await stderr(`stub: STUB_MODE "${mode.raw}" is not one of ${[...MODES].join(', ')}\n`)
    exitWith(64)
  }
  guardLifetime()

  const parsed = parseArguments(process.argv.slice(2))
  const { options, flags, input } = parsed
  if (flags.has('-version')) {
    await stdout(versionText(TOOL))
    exitWith(0)
  }
  const level = options.get('-v') ?? options.get('-loglevel') ?? 'info'
  if (!flags.has('-hide_banner') && !QUIET_LEVELS.includes(level)) await stderr(versionBanner(TOOL))

  if (input === undefined) {
    await stderr(
      "You have to specify one input file.\nUse -h to get full help or, even better, run 'man ffprobe'.\n",
    )
    exitWith(1)
  }

  // What ffprobe prints on stdout when it cannot open the file: the JSON writer's empty document.
  const writer = parseWriter(options.get('-of') ?? options.get('-print_format'))
  const json = writer.name === 'json'
  const nothing = json ? '{\n\n}\n' : ''
  try {
    statSync(input)
  } catch {
    await stdout(nothing)
    await stderr(`${input}: No such file or directory\n`)
    exitWith(1)
  }
  const failing =
    mode.name === 'fail' && (mode.args[0] === undefined || ['', 'probe'].includes(mode.args[0]))
  const kind = KIND_OF_EXTENSION[extname(input).toLowerCase()]
  const answer = failing || kind === undefined ? undefined : describeFile(input, kind)
  if (answer === undefined) {
    await stdout(nothing)
    await stderr(`${input}: Invalid data found when processing input\n`)
    exitWith(1)
  }

  const sections = chooseSections(answer, parsed)
  const write = json ? writeJson : writer.name === 'csv' ? writeCsv : writeDefault
  await stdout(write(sections, writer.writerOptions))
  exitWith(0)
}

await main()
