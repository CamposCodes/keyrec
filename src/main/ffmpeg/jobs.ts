import { posix, win32 } from 'node:path'
import { KeyrecError } from '../../shared/errors'

// What FfmpegService (service.ts, CAP-07) asks ffmpeg to do, as data and as functions of data: the four
// jobs, the argument list of each, and the readers for what ffmpeg prints. Nothing here starts a
// process, touches a file or imports Electron, so every line is unit-tested without a binary
// (jobs.test.ts) and the same functions serve the real programs and the stub of tests/fixtures/bin.
//
// The four jobs (docs/plan/02-capture.md sections 1 and 5, docs/plan/03-transcription.md section 3):
//
//   remux      a finished recording (`video.part.webm`, which MediaRecorder wrote with no duration and no
//              index) into a WebM that has both: `-c copy`, so nothing is re-encoded and it takes seconds.
//   recover    the same, for a file that a crash cut short: `-fflags +genpts+discardcorrupt` makes
//              ffmpeg keep what it can read. A cut file is not an error; the job says `truncated`. A file
//              with nothing readable in it is: ffmpeg would write an empty file and exit with 0.
//   wav16k     the audio track as 16 kHz mono signed 16-bit PCM in a WAV file: what whisper.cpp reads
//              (TRX-06, absorbed here). `track` picks one of the audio streams of the input.
//   exportMp4  an H.264 + AAC MP4 for sharing, by the best encoder the machine has (see below).
//   compressVp9 the compact copy of a long imported video: WebM with VP9 (constant quality, one pass)
//              and Opus, at most 1920 on the long side and 30 fps (see `planCompression`).
//   probe      what an input holds (container, length, streams, codecs), read from the `Input #0` listing
//              that ffmpeg prints on stderr: `-c copy -t 0 -f null -` reads the headers and stops. It is
//              how the video import (src/main/import) sees a file it did not write; there is no ffprobe.
//
// Rules that every command line follows (docs/plan/CHANGE-REQUESTS.md, "From CAP-02" and "From TEST-04"):
//
//   - Absolute paths only. The program runs in its own folder (locate.ts explains why), so a relative
//     path would mean a file there, and a path that does not start with `/` or a drive could be taken
//     for an option. `planJobPaths` refuses everything else.
//   - The input format is forced (`-f matroska,webm`), `-format_whitelist` allows that demuxer and no
//     other (so no nested one either: hls, concat, image2...), and the only protocol allowed is `file`
//     (`-protocol_whitelist file`): ffmpeg opens the files that KEYREC wrote and nothing else, whatever
//     those files say they are. The whitelists are input options, so they stand before `-i`.
//   - A file that KEYREC did not write (an imported video, `decoders: 'import'`) also gets
//     `-codec_whitelist IMPORT_DECODER_WHITELIST`. The CLI applies it where libavformat opens decoders
//     (the stream probing); the decoders that the CLI itself opens are bounded by the import service,
//     which refuses a file whose probed codecs are not in IMPORT_VIDEO_CODECS and IMPORT_AUDIO_CODECS
//     (docs/plan/deps-audit.md, section 8.3.1).
//   - `-y` always. The output is a temporary name that a failed earlier run may have left behind.
//   - The output is `<output>.tmp` with an explicit `-f`, and the service renames it when ffmpeg is done:
//     the final name never holds half a file. Its extension picks the muxer (`.webm`, `.mkv`, `.wav`, `.mp4`).
//   - `-nostdin -nostats -hide_banner` and `-progress pipe:1`: no console, no stats line, the
//     key=value blocks of `-progress` on stdout for `ProgressParser`, the log on stderr for `StderrDigest`.
//   - Only options that tests/fixtures/bin/ffmpeg-stub.mjs knows how to read: the stub tells the job
//     from the output (`-f`) and from `-fflags` (`recover` has genpts or discardcorrupt, `remux` has
//     no `-fflags` at all), and tells a hardware encoder from `-c:v`.
//
// H.264. The LGPL build has libopenh264 linked in, but Cisco's patent licence covers only the binary
// that Cisco ships, so the encoders of the operating system come first (the finding is in
// docs/plan/deps-audit.md section 8.3, point 2): `h264_mf` on Windows, `h264_videotoolbox` on macOS,
// `h264_vaapi` on Linux, and `libopenh264` last, and only when `softwareFallback` allows it. Which of
// them the binary has comes from `ffmpeg -encoders` (`parseEncoderList`); whether one works on this
// machine only a run can say, so the service tries them in order (`planMp4Encoders`).
//
// `h264_mf` is two attempts. Without `-hw_encoding true` Media Foundation uses Microsoft's own software
// encoder, never the GPU's, so the first attempt asks for the hardware one and the second takes the
// software one. Both are given NV12: a hardware MFT refuses yuv420p ("format negotiation failed", seen
// with the Intel Quick Sync MFT of a laptop of this project), and the software one takes either.
//
// This file stays free of Electron imports and of syntax that Node's type stripping rejects (no enums,
// no parameter properties), so scripts and tests can load it as plain Node.

export const FFMPEG_JOBS = [
  'remux',
  'recover',
  'wav16k',
  'exportMp4',
  'probe',
  'compressVp9',
] as const

export type FfmpegJobKind = (typeof FFMPEG_JOBS)[number]

/** The demuxer names that `-f` takes for an input, by the short name that callers use. */
export const INPUT_FORMATS = {
  webm: 'matroska,webm',
  wav: 'wav',
  mp4: 'mov,mp4,m4a,3gp,3g2,mj2',
} as const

export type InputFormat = keyof typeof INPUT_FORMATS

export const DEFAULT_INPUT_FORMAT: InputFormat = 'webm'

export function isInputFormat(value: unknown): value is InputFormat {
  return typeof value === 'string' && Object.hasOwn(INPUT_FORMATS, value)
}

/**
 * The input format of a file by its container (the `container` of a recording of the library, an
 * extension without the dot): the ISO BMFF and QuickTime family is `mp4`, Matroska and WebM are
 * `webm`, WAV is `wav`. Anything else, or none, is `webm`, which every recording of the capture is.
 */
export function inputFormatOfContainer(container: string | null | undefined): InputFormat {
  switch ((container ?? '').toLowerCase().replace(/^\./, '')) {
    case 'mp4':
    case 'mov':
    case 'm4v':
    case 'm4a':
      return 'mp4'
    case 'wav':
      return 'wav'
    default:
      return DEFAULT_INPUT_FORMAT
  }
}

/** The demuxers an imported video may be opened with: ISO BMFF/QuickTime and Matroska/WebM. */
export const IMPORT_FORMAT_WHITELIST = `${INPUT_FORMATS.mp4},${INPUT_FORMATS.webm}`

/**
 * The decoders that may read an imported video, by their decoder names (`ffmpeg -decoders`):
 * H.264, HEVC, VP8, VP9 and AV1 (dav1d) for the picture; AAC, MP3, Opus, Vorbis, FLAC, ALAC, AC-3,
 * E-AC-3 and PCM for the sound. tests/fixtures/ffmpeg/decoders.txt holds the list of the pinned build.
 */
export const IMPORT_DECODER_WHITELIST = [
  'h264',
  'hevc',
  'vp8',
  'vp9',
  'libdav1d',
  'aac',
  'aac_fixed',
  'mp3float',
  'mp3',
  'opus',
  'vorbis',
  'flac',
  'alac',
  'ac3',
  'ac3_fixed',
  'eac3',
  'pcm_s16le',
  'pcm_s16be',
  'pcm_s24le',
  'pcm_s24be',
  'pcm_f32le',
  'pcm_f32be',
] as const

/** Which decoders a job may use: those of ffmpeg's own choice (a file KEYREC wrote) or the import list. */
export type DecoderPolicy = 'own' | 'import'

/** The only protocol that ffmpeg may open. A comma separated list in ffmpeg's own syntax. */
export const PROTOCOL_WHITELIST = 'file'

/** What whisper.cpp reads. */
export const WAV_SAMPLE_RATE = 16_000

/** Written in front of the `-i` of a recovery: keep what is readable, make up the missing timestamps. */
export const RECOVER_INPUT_FLAGS = '+genpts+discardcorrupt'

/** Where the audio streams are numbered from: `0:a:<track>` is the track-th audio stream of the input. */
export const MAX_AUDIO_TRACK = 31

// ---------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------

/**
 * Whether `path` names one file for certain, wherever the process runs: `/...` on POSIX, `C:\...` or
 * `\\server\share` on Windows. Not `\dir` (the current drive of a folder we do not control), not `C:dir`,
 * not the `\\.\` device namespace (pipes and devices), and not a name with a NUL.
 */
export function isFullyQualified(path: string, platform: string): boolean {
  if (path === '' || path.includes('\0')) return false
  if (platform === 'win32') {
    if (/^[\\/]{2}\.[\\/]/.test(path)) return false
    return /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(path)
  }
  return path.startsWith('/')
}

/** The muxer for each extension an output may have, by job. */
const OUTPUT_CONTAINERS: Readonly<Record<FfmpegJobKind, Readonly<Record<string, string>>>> = {
  remux: { '.webm': 'webm', '.mkv': 'matroska' },
  recover: { '.webm': 'webm', '.mkv': 'matroska' },
  wav16k: { '.wav': 'wav' },
  exportMp4: { '.mp4': 'mp4' },
  // The probe writes no file (`-f null -`), so it has no path to plan.
  probe: {},
  compressVp9: { '.webm': 'webm' },
}

export interface JobPaths {
  readonly input: string
  /** Where the job is asked to put the result. */
  readonly output: string
  /** What ffmpeg writes to; renamed to `output` when it succeeds. */
  readonly tmp: string
  /** The `-f` of the output. */
  readonly container: string
}

function samePath(a: string, b: string, platform: string): boolean {
  if (platform === 'win32') return win32.resolve(a).toLowerCase() === win32.resolve(b).toLowerCase()
  return posix.resolve(a) === posix.resolve(b)
}

function extensionOf(path: string, platform: string): string {
  const name = (platform === 'win32' ? win32 : posix).basename(path)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot).toLowerCase()
}

/**
 * Checks the two paths of a job and works out its temporary name and muxer. Throws a
 * `STO_E_PATH_INVALID` KeyrecError for a path that is not absolute, for an output with an extension
 * the job does not write, and for an input and an output that are the same file.
 */
export function planJobPaths(
  job: FfmpegJobKind,
  input: string,
  output: string,
  platform: string,
): JobPaths {
  if (!isFullyQualified(input, platform)) {
    throw new KeyrecError(
      'STO_E_PATH_INVALID',
      `The input of the ${job} job is not an absolute path`,
    )
  }
  if (!isFullyQualified(output, platform)) {
    throw new KeyrecError(
      'STO_E_PATH_INVALID',
      `The output of the ${job} job is not an absolute path`,
    )
  }
  const allowed = OUTPUT_CONTAINERS[job]
  const extension = extensionOf(output, platform)
  const container = Object.hasOwn(allowed, extension) ? allowed[extension] : undefined
  if (container === undefined) {
    throw new KeyrecError(
      'STO_E_PATH_INVALID',
      `The ${job} job writes ${Object.keys(allowed).join(' or ')} files, not "${extension}"`,
    )
  }
  const tmp = `${output}.tmp`
  if (samePath(input, output, platform) || samePath(input, tmp, platform)) {
    throw new KeyrecError('STO_E_PATH_INVALID', `The ${job} job cannot write over its own input`)
  }
  return { input, output, tmp, container }
}

// ---------------------------------------------------------------------------------------------
// Command lines
// ---------------------------------------------------------------------------------------------

/** In front of every job: no console, no banner, no stats line, overwrite, `file` is the only protocol. */
const COMMON_FLAGS: readonly string[] = [
  '-hide_banner',
  '-nostdin',
  '-nostats',
  '-y',
  '-protocol_whitelist',
  PROTOCOL_WHITELIST,
]

export interface CommandPlan {
  readonly input: string
  /** What ffmpeg writes to (`JobPaths.tmp`). */
  readonly tmp: string
  /** The `-f` of the output (`JobPaths.container`). */
  readonly container: string
  readonly inputFormat: InputFormat
  /** `import` for a file KEYREC did not write: only the decoders of IMPORT_DECODER_WHITELIST. */
  readonly decoders?: DecoderPolicy
}

/** The input options: the whitelists, then the forced format and the file. */
function readInput(
  plan: Pick<CommandPlan, 'input' | 'inputFormat' | 'decoders'>,
  before: readonly string[] = [],
): string[] {
  const demuxer = INPUT_FORMATS[plan.inputFormat]
  return [
    ...before,
    '-format_whitelist',
    demuxer,
    ...(plan.decoders === 'import' ? ['-codec_whitelist', IMPORT_DECODER_WHITELIST.join(',')] : []),
    '-f',
    demuxer,
    '-i',
    plan.input,
  ]
}

function writeOutput(plan: CommandPlan): string[] {
  return ['-progress', 'pipe:1', '-f', plan.container, plan.tmp]
}

/** Every video and audio stream, nothing else: a recording has no subtitles or data, and a file that has is not ours. */
const COPY_AV: readonly string[] = ['-map', '0:v?', '-map', '0:a?', '-c', 'copy']

export function remuxArgs(plan: CommandPlan): string[] {
  return [...COMMON_FLAGS, ...readInput(plan), ...COPY_AV, ...writeOutput(plan)]
}

export function recoverArgs(plan: CommandPlan): string[] {
  return [
    ...COMMON_FLAGS,
    ...readInput(plan, ['-fflags', RECOVER_INPUT_FLAGS]),
    ...COPY_AV,
    ...writeOutput(plan),
  ]
}

export interface Wav16kPlan extends CommandPlan {
  /** The audio stream to read, counted among the audio streams of the input from 0. */
  readonly track: number
}

/**
 * `-map_metadata -1` and `+bitexact` leave out the LIST chunk that ffmpeg would write: the header is the
 * 44 bytes of the canonical format, which every reader takes.
 */
export function wav16kArgs(plan: Wav16kPlan): string[] {
  return [
    ...COMMON_FLAGS,
    ...readInput(plan),
    '-map',
    `0:a:${plan.track}`,
    '-ac',
    '1',
    '-ar',
    String(WAV_SAMPLE_RATE),
    '-c:a',
    'pcm_s16le',
    '-map_metadata',
    '-1',
    '-fflags',
    '+bitexact',
    ...writeOutput(plan),
  ]
}

// --- H.264 -----------------------------------------------------------------------------------

/** The H.264 encoders that exportMp4 knows how to drive. */
export const MP4_ENCODERS = ['h264_mf', 'h264_videotoolbox', 'h264_vaapi', 'libopenh264'] as const

export type Mp4Encoder = (typeof MP4_ENCODERS)[number]

export function isMp4Encoder(value: unknown): value is Mp4Encoder {
  return typeof value === 'string' && (MP4_ENCODERS as readonly string[]).includes(value)
}

/** The encoder that the operating system provides, by `process.platform`. */
const OS_ENCODERS: Readonly<Record<string, Mp4Encoder>> = {
  win32: 'h264_mf',
  darwin: 'h264_videotoolbox',
  linux: 'h264_vaapi',
}

/** One thing to try. `h264_mf` has two: Media Foundation's hardware encoder, then its software one. */
export interface EncoderAttempt {
  readonly encoder: Mp4Encoder
  /** Whether this attempt asks for the machine's hardware encoder. `libopenh264` never does. */
  readonly hardware: boolean
}

export interface EncoderPlanInput {
  /** The names `ffmpeg -encoders` lists (`parseEncoderList`). */
  readonly available: ReadonlySet<string>
  /** `process.platform`. */
  readonly platform: string
  /** `auto`: the encoder of the OS, then libopenh264. Otherwise only this one. */
  readonly requested: Mp4Encoder | 'auto'
  /** May `auto` end with libopenh264? An explicit `requested` is always honoured. */
  readonly softwareFallback: boolean
  /** A VA-API render node (`/dev/dri/renderD128`). Without one `h264_vaapi` is not tried. */
  readonly vaapiDevice: string | undefined
}

/** What to try, in order. Empty when this ffmpeg has none of the encoders that fit. */
export function planMp4Encoders(input: EncoderPlanInput): EncoderAttempt[] {
  const { available, platform, requested, softwareFallback, vaapiDevice } = input
  const candidates: Mp4Encoder[] = []
  if (requested === 'auto') {
    const own = OS_ENCODERS[platform]
    if (own !== undefined) candidates.push(own)
    if (softwareFallback) candidates.push('libopenh264')
  } else {
    candidates.push(requested)
  }

  const attempts: EncoderAttempt[] = []
  for (const encoder of candidates) {
    if (!available.has(encoder)) continue
    if (encoder === 'h264_vaapi' && vaapiDevice === undefined) continue
    if (encoder === 'h264_mf') {
      attempts.push({ encoder, hardware: true }, { encoder, hardware: false })
    } else {
      attempts.push({ encoder, hardware: encoder !== 'libopenh264' })
    }
  }
  return attempts
}

/**
 * The VA-API render nodes among the names in a `/dev/dri` folder, as paths and in order: the first one
 * is the GPU that `h264_vaapi` opens (`renderD128` is the first GPU, `renderD129` the second).
 */
export function renderNodesIn(folder: string, names: readonly string[]): string[] {
  return names
    .filter((name) => /^renderD\d+$/.test(name))
    .sort((a, b) => Number(a.slice('renderD'.length)) - Number(b.slice('renderD'.length)))
    .map((name) => `${folder}/${name}`)
}

/**
 * The encoder names in the output of `ffmpeg -hide_banner -encoders`: the lines after the `------`
 * rule, whose first column is six flag characters (`V....D libopenh264  OpenH264 ...`).
 */
export function parseEncoderList(text: string): Set<string> {
  const names = new Set<string>()
  let listing = false
  for (const line of text.split(/\r?\n/)) {
    if (!listing) {
      if (/^\s*-{3,}\s*$/.test(line)) listing = true
      continue
    }
    const match = /^\s*[VAS][.FSXBD]{5}\s+(\S+)/.exec(line)
    if (match?.[1] !== undefined && match[1] !== '=') names.add(match[1])
  }
  return names
}

export const MP4_QUALITIES = ['high', 'medium', 'low'] as const

export type Mp4Quality = (typeof MP4_QUALITIES)[number]

/** Targets in kbit/s. Screen content is mostly still, so these are generous for it and modest for video. */
export const MP4_QUALITY_SETTINGS: Readonly<
  Record<Mp4Quality, { readonly videoKbps: number; readonly audioKbps: number }>
> = {
  high: { videoKbps: 8_000, audioKbps: 128 },
  medium: { videoKbps: 4_000, audioKbps: 96 },
  low: { videoKbps: 2_000, audioKbps: 64 },
}

export const DEFAULT_MP4_FPS = 30

export interface Mp4Plan extends CommandPlan {
  readonly attempt: EncoderAttempt
  readonly videoKbps: number
  readonly audioKbps: number
  readonly fps: number
  /** Needed by `h264_vaapi`. */
  readonly vaapiDevice?: string | undefined
}

/** H.264 in 4:2:0 needs even sides, and a window of an odd size is a real input. */
const EVEN_SIDES = 'scale=trunc(iw/2)*2:trunc(ih/2)*2'

/** The options of one encoder. Where they differ: the pixel format that the encoder can take. */
function encoderArgs(plan: Mp4Plan): string[] {
  const { encoder, hardware } = plan.attempt
  const rate = ['-b:v', `${plan.videoKbps}k`]
  switch (encoder) {
    case 'h264_mf':
      // Hardware MFTs take NV12 and refuse yuv420p ("format negotiation failed"); the software one takes both.
      return [
        '-c:v',
        encoder,
        ...rate,
        '-pix_fmt',
        'nv12',
        ...(hardware ? ['-hw_encoding', 'true'] : []),
      ]
    case 'h264_videotoolbox':
      // `allow_sw`: a Mac without the media engine (a virtual machine) still gets an encoder.
      return ['-c:v', encoder, ...rate, '-allow_sw', '1', '-pix_fmt', 'yuv420p']
    case 'h264_vaapi':
      // The frames go to the GPU in the filter graph, so no `-pix_fmt` here.
      return ['-c:v', encoder, ...rate]
    case 'libopenh264':
      return ['-c:v', encoder, ...rate, '-pix_fmt', 'yuv420p']
  }
}

export function exportMp4Args(plan: Mp4Plan): string[] {
  const vaapi = plan.attempt.encoder === 'h264_vaapi'
  if (vaapi && plan.vaapiDevice === undefined) {
    throw new KeyrecError('CAP_E_FFMPEG_FAILED', 'h264_vaapi needs a VA-API render node')
  }
  const filters = vaapi ? `${EVEN_SIDES},format=nv12,hwupload` : EVEN_SIDES
  return [
    ...COMMON_FLAGS,
    ...(vaapi && plan.vaapiDevice !== undefined ? ['-vaapi_device', plan.vaapiDevice] : []),
    ...readInput(plan),
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-vf',
    filters,
    // A constant frame rate: MediaRecorder's timestamps are in milliseconds and a variable rate
    // reaches the encoder as "1000 fps".
    '-r',
    String(plan.fps),
    '-g',
    String(plan.fps * 2),
    ...encoderArgs(plan),
    '-c:a',
    'aac',
    '-b:a',
    `${plan.audioKbps}k`,
    '-movflags',
    '+faststart',
    ...writeOutput(plan),
  ]
}

// --- compressVp9 ----------------------------------------------------------------------------

/** The long side of the compact copy is at most this; a smaller picture is never made larger. */
export const COMPACT_MAX_LONG_SIDE = 1920
/** Above this many frames per second the compact copy is made at COMPACT_FPS. */
export const COMPACT_FPS_LIMIT = 31
export const COMPACT_FPS = 30
/** Seconds between key frames, so that a player can seek. */
export const COMPACT_KEYFRAME_SECONDS = 8

/**
 * The constant quality of VP9 by the short side of the picture it makes (Google's table for VP9 video
 * on demand): a smaller picture needs a lower number less.
 */
export const COMPACT_CRF_BY_SHORT_SIDE: readonly (readonly [maxShortSide: number, crf: number])[] =
  [
    [480, 33],
    [720, 32],
    [1080, 31],
    [Number.POSITIVE_INFINITY, 24],
  ]

/** One audio track of the compact copy: Opus at this rate, made stereo when it has more than two channels. */
export interface CompactAudioTrack {
  readonly bitrateKbps: 96 | 128
  /** `2` to mix it down to stereo, `null` to keep its channels (mono or stereo). */
  readonly channels: 2 | null
}

/** How the compact copy of an input is made: `planCompression` from the probe of the input. */
export interface CompressionPlan {
  /** The sides of the picture as it is shown (after the rotation of the display matrix), even. */
  readonly width: number
  readonly height: number
  /** Is the picture scaled (or cropped by a pixel to make its sides even)? */
  readonly scale: boolean
  /** The frame rate it is made at, or `null` to keep the one of the input (and its timestamps). */
  readonly fps: number | null
  readonly crf: number
  readonly pixelFormat: 'yuv420p' | 'yuv420p10le'
  /** VP9 profile 2 for 10 bits, 0 otherwise. */
  readonly profile: 0 | 2
  /** The colour of an HDR or wide-gamut input, copied so that a player shows it as it was. */
  readonly color: ProbedVideoStream['color']
  /** Frames between key frames. */
  readonly keyframeInterval: number
  readonly threads: number
  /** One per audio stream of the input, in order. */
  readonly audio: readonly CompactAudioTrack[]
}

const even = (value: number): number => Math.max(2, 2 * Math.floor(value / 2))

/**
 * The compact copy of a probed input, for a machine with `cores` logical processors. Throws a RangeError
 * for an input with no video stream or no picture size (the import refuses those before).
 */
export function planCompression(probe: MediaProbe, cores: number): CompressionPlan {
  const video = probe.video[0]
  if (video?.width == null || video.height == null || video.width <= 0 || video.height <= 0) {
    throw new RangeError('The compact copy needs a video stream with a picture size')
  }
  const turned = Math.abs(video.rotation) % 180 === 90
  const shownWidth = turned ? video.height : video.width
  const shownHeight = turned ? video.width : video.height
  const factor = Math.min(1, COMPACT_MAX_LONG_SIDE / Math.max(shownWidth, shownHeight))
  const width = even(Math.round(shownWidth * factor))
  const height = even(Math.round(shownHeight * factor))
  const fps = video.fps !== null && video.fps > COMPACT_FPS_LIMIT ? COMPACT_FPS : null
  const shortSide = Math.min(width, height)
  const crf =
    COMPACT_CRF_BY_SHORT_SIDE.find(([maxShortSide]) => shortSide <= maxShortSide)?.[1] ?? 24
  const tenBits = /(?:10|12)(?:le|be)?$|^p01[02]/.test(video.pixelFormat ?? '')
  return {
    width,
    height,
    scale: width !== shownWidth || height !== shownHeight,
    fps,
    crf,
    pixelFormat: tenBits ? 'yuv420p10le' : 'yuv420p',
    profile: tenBits ? 2 : 0,
    color: video.color,
    keyframeInterval: Math.round((fps ?? video.fps ?? COMPACT_FPS) * COMPACT_KEYFRAME_SECONDS),
    threads: Math.min(8, Math.max(2, Math.floor(cores) - 1)),
    audio: probe.audio.map((track) =>
      track.channels === 1
        ? { bitrateKbps: 96, channels: null }
        : { bitrateKbps: 128, channels: track.channels === 2 ? null : 2 },
    ),
  }
}

export interface CompressPlan extends CommandPlan {
  readonly compression: CompressionPlan
}

/**
 * The first video stream and every audio stream, re-encoded: VP9 at constant quality in one pass
 * (`-crf` with `-b:v 0`), `-deadline good -cpu-used 4` with row multithreading, and Opus. Subtitles,
 * data, chapters and the metadata of the input are left out.
 */
export function compressVp9Args(plan: CompressPlan): string[] {
  const { compression } = plan
  const filters = [
    ...(compression.fps === null ? [] : [`fps=${compression.fps}`]),
    ...(compression.scale
      ? [`scale=${compression.width}:${compression.height}:flags=lanczos`]
      : []),
  ]
  const color =
    compression.color === null
      ? []
      : [
          '-color_primaries',
          compression.color.primaries,
          '-color_trc',
          compression.color.transfer,
          '-colorspace',
          compression.color.space,
        ]
  const audio = compression.audio.flatMap((track, index) => [
    `-b:a:${index}`,
    `${track.bitrateKbps}k`,
    ...(track.channels === null ? [] : [`-ac:a:${index}`, String(track.channels)]),
  ])
  return [
    ...COMMON_FLAGS,
    ...readInput(plan),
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
    ...(filters.length === 0 ? [] : ['-vf', filters.join(',')]),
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
    String(compression.threads),
    '-crf',
    String(compression.crf),
    '-b:v',
    '0',
    '-g',
    String(compression.keyframeInterval),
    '-pix_fmt',
    compression.pixelFormat,
    ...(compression.profile === 2 ? ['-profile:v', '2'] : []),
    ...color,
    ...(compression.audio.length === 0
      ? []
      : ['-c:a', 'libopus', '-vbr', 'on', '-application', 'audio', ...audio]),
    ...writeOutput(plan),
  ]
}

// --- probe -----------------------------------------------------------------------------------

export interface ProbePlan {
  readonly input: string
  readonly inputFormat: InputFormat
  readonly decoders?: DecoderPolicy
}

/**
 * Reads the headers of the input and stops: every stream is copied (`-c copy`), for no time (`-t 0`),
 * to nowhere (`-f null -`). ffmpeg prints the `Input #0` listing on stderr on the way, which is what
 * `parseInputListing` reads. A file with streams but not one packet in the first instant still exits
 * with 0 ("Output file is empty"); one that cannot be opened prints no listing.
 */
export function probeArgs(plan: ProbePlan): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-nostats',
    '-protocol_whitelist',
    PROTOCOL_WHITELIST,
    ...readInput(plan),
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
  ]
}

/** A video stream of the `Input #0` listing. */
export interface ProbedVideoStream {
  /** The `N` of `Stream #0:N`. */
  readonly index: number
  /** ffmpeg's codec name: `h264`, `hevc`, `vp8`, `vp9`, `av1`... */
  readonly codec: string
  readonly width: number | null
  readonly height: number | null
  readonly fps: number | null
  readonly pixelFormat: string | null
  /** The rotation of the display matrix, in degrees (90, -90, 180), 0 when there is none. */
  readonly rotation: number
  /** The colour of an HDR or wide-gamut picture, when the listing names it. */
  readonly color: {
    readonly space: string
    readonly primaries: string
    readonly transfer: string
  } | null
  readonly isDefault: boolean
}

/** An audio stream of the `Input #0` listing. */
export interface ProbedAudioStream {
  readonly index: number
  readonly codec: string
  readonly sampleRate: number | null
  readonly channels: number | null
  readonly isDefault: boolean
}

/** What `parseInputListing` reads from the listing of the input. */
export interface MediaProbe {
  /** The demuxer of `Input #0, <demuxer>, from`. */
  readonly demuxer: string
  /** `Duration:`, or `null` when ffmpeg says `N/A` (a WebM that MediaRecorder wrote). */
  readonly durationMs: number | null
  /** The average bit rate of `Duration: ..., bitrate:`, or `null` for `N/A`. */
  readonly bitRateKbps: number | null
  readonly video: readonly ProbedVideoStream[]
  readonly audio: readonly ProbedAudioStream[]
  /** Subtitle, data and attachment streams: they are never read. */
  readonly otherStreams: number
}

const STREAM_LINE =
  /^Stream #0:(\d+)(?:\[[^\]]*\])?(?:\([^)]*\))?: (Video|Audio|Subtitle|Data|Attachment): ([A-Za-z0-9_-]+)(.*)$/

const CHANNEL_LAYOUTS: Readonly<Record<string, number>> = {
  mono: 1,
  stereo: 2,
  '2.1': 3,
  '3.0': 3,
  quad: 4,
  '4.0': 4,
  '4.1': 5,
  '5.0': 5,
  '5.1': 6,
  '6.0': 6,
  '6.1': 7,
  '7.0': 7,
  '7.1': 8,
}

function channelsOf(layout: string): number | null {
  const name = layout.trim().replace(/\(.*\)$/, '')
  const counted = /^(\d+) channels?$/.exec(name)
  if (counted !== null) return Number(counted[1])
  return CHANNEL_LAYOUTS[name] ?? null
}

/** `yuv420p10le(tv, bt2020nc/bt2020/smpte2084, progressive)` or `(tv, bt709, progressive)`. */
function colorOf(details: string | undefined): ProbedVideoStream['color'] {
  for (const part of (details ?? '').split(',').map((item) => item.trim())) {
    const three = /^([a-z0-9-]+)\/([a-z0-9-]+)\/([a-z0-9-]+)$/.exec(part)
    if (three !== null) {
      return { space: three[1] ?? '', primaries: three[2] ?? '', transfer: three[3] ?? '' }
    }
    if (/^(?:bt709|bt2020nc|bt2020c|bt470bg|smpte170m)$/.test(part)) {
      return { space: part, primaries: part, transfer: part }
    }
  }
  return null
}

function videoOf(index: number, codec: string, rest: string): ProbedVideoStream {
  const picture = /,\s([a-z0-9_]+)(?:\(([^)]*)\))?,\s(\d+)x(\d+)(?=[\s,]|$)/.exec(rest)
  const fps = /,\s(\d+(?:\.\d+)?)(k?) fps/.exec(rest)
  return {
    index,
    codec,
    width: picture === null ? null : Number(picture[3]),
    height: picture === null ? null : Number(picture[4]),
    fps: fps === null ? null : Number(fps[1]) * (fps[2] === 'k' ? 1000 : 1),
    pixelFormat: picture?.[1] ?? null,
    rotation: 0,
    color: colorOf(picture?.[2]),
    isDefault: /\(default\)/.test(rest),
  }
}

function audioOf(index: number, codec: string, rest: string): ProbedAudioStream {
  const sound = /,\s(\d+) Hz,\s([^,]+)/.exec(rest)
  return {
    index,
    codec,
    sampleRate: sound === null ? null : Number(sound[1]),
    channels: sound === null ? null : channelsOf(sound[2] ?? ''),
    isDefault: /\(default\)/.test(rest),
  }
}

/**
 * The input as the listing of ffmpeg describes it, or `undefined` when there is no `Input #0` in the
 * lines (ffmpeg could not open the file). The lines are those of `StderrDigest.inputListing`; they may
 * be trimmed.
 */
export function parseInputListing(lines: readonly string[]): MediaProbe | undefined {
  let demuxer: string | undefined
  let durationMs: number | null = null
  let bitRateKbps: number | null = null
  const video: ProbedVideoStream[] = []
  const audio: ProbedAudioStream[] = []
  let otherStreams = 0
  let last: 'video' | 'audio' | 'other' | undefined
  for (const raw of lines) {
    const line = raw.trim()
    const input = /^Input #0, (.+), from '/.exec(line)
    if (input !== null) {
      demuxer = input[1] ?? ''
      continue
    }
    if (demuxer === undefined) continue
    const duration = /^Duration:\s*(?:(\d+):(\d{2}):(\d{2}(?:\.\d+)?)|N\/A)/.exec(line)
    if (duration !== null) {
      if (duration[1] !== undefined) {
        const [, hours = '0', minutes = '0', seconds = '0'] = duration
        durationMs = Math.round(
          ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000,
        )
      }
      const rate = /bitrate:\s*(\d+) kb\/s/.exec(line)
      bitRateKbps = rate === null ? null : Number(rate[1])
      continue
    }
    const stream = STREAM_LINE.exec(line)
    if (stream !== null) {
      const index = Number(stream[1])
      const codec = (stream[3] ?? '').toLowerCase()
      const rest = stream[4] ?? ''
      if (stream[2] === 'Video') {
        video.push(videoOf(index, codec, rest))
        last = 'video'
      } else if (stream[2] === 'Audio') {
        audio.push(audioOf(index, codec, rest))
        last = 'audio'
      } else {
        otherStreams += 1
        last = 'other'
      }
      continue
    }
    const rotation = /rotation of (-?\d+(?:\.\d+)?) degrees/i.exec(line)
    const previous = video.at(-1)
    if (rotation !== null && last === 'video' && previous !== undefined) {
      video[video.length - 1] = { ...previous, rotation: Math.round(Number(rotation[1])) }
    }
  }
  if (demuxer === undefined) return undefined
  return { demuxer, durationMs, bitRateKbps, video, audio, otherStreams }
}

/** `-hide_banner -encoders`: the list that `parseEncoderList` reads. */
export const ENCODERS_ARGS: readonly string[] = ['-hide_banner', '-nostdin', '-encoders']

// ---------------------------------------------------------------------------------------------
// What ffmpeg says: progress
// ---------------------------------------------------------------------------------------------

export interface FfmpegProgress {
  /** Media time written so far, in ms. */
  readonly outTimeMs: number
  /**
   * How much is done, 0 to 1: the media time against the length of the input where that is known (the
   * banner of ffmpeg or `durationHintMs`), the bytes written against the bytes read for a job that copies,
   * otherwise `null`. It stays under 1 until ffmpeg says `progress=end`.
   */
  readonly fraction: number | null
  /** Bytes written so far. */
  readonly bytes: number | null
  /** Speed against real time: 2 is twice as fast as playing it. */
  readonly speed: number | null
  readonly frame: number | null
  /** `progress=end`: the last block. */
  readonly done: boolean
}

export interface ProgressContext {
  /** The length of the input in ms, read at every block because the banner can come after the first. */
  readonly durationMs: () => number | null
  /** The size of the input, for a job that copies: its output grows to about the same size. */
  readonly inputBytes: number | null
}

function numberOf(text: string | undefined): number | undefined {
  if (text === undefined) return undefined
  const trimmed = text.trim()
  if (trimmed === '' || trimmed === 'N/A') return undefined
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : undefined
}

/** `00:00:03.000000` as microseconds. */
function clockMicroseconds(text: string | undefined): number | undefined {
  const match = /^(\d+):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec((text ?? '').trim())
  if (match === null) return undefined
  const [, hours = '0', minutes = '0', seconds = '0', fraction = ''] = match
  const micro = Number(fraction.padEnd(6, '0').slice(0, 6))
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1_000_000 + micro
}

/**
 * Reads the `-progress` stream: blocks of `key=value` lines, each ended by `progress=continue` or
 * `progress=end`. Feed it text as it arrives, in any pieces (a line may be split between two calls and
 * the line ends may be `\n` or `\r\n`); it returns the blocks that the text completed.
 */
/** A line of `-progress` is a key and a number. Text that never ends a line is not kept whole. */
const PROGRESS_PENDING_LIMIT = 64 * 1024

export class ProgressParser {
  private readonly context: ProgressContext
  private pending = ''
  private fields = new Map<string, string>()
  private lastOutTimeMs = 0

  constructor(context: ProgressContext) {
    this.context = context
  }

  push(text: string): FfmpegProgress[] {
    const blocks: FfmpegProgress[] = []
    this.pending += text
    const lines = this.pending.split(/\r\n|\n|\r/)
    this.pending = (lines.pop() ?? '').slice(-PROGRESS_PENDING_LIMIT)
    for (const line of lines) {
      const equals = line.indexOf('=')
      if (equals <= 0) continue
      const key = line.slice(0, equals).trim()
      this.fields.set(key, line.slice(equals + 1).trim())
      if (key === 'progress') {
        blocks.push(this.block())
        this.fields = new Map()
      }
    }
    return blocks
  }

  private block(): FfmpegProgress {
    const fields = this.fields
    const microseconds =
      numberOf(fields.get('out_time_us')) ??
      // Before ffmpeg 7 `out_time_ms` held microseconds too, and it still does.
      numberOf(fields.get('out_time_ms')) ??
      clockMicroseconds(fields.get('out_time'))
    if (microseconds !== undefined)
      this.lastOutTimeMs = Math.max(0, Math.round(microseconds / 1000))
    const outTimeMs = this.lastOutTimeMs
    const bytes = numberOf(fields.get('total_size')) ?? null
    const done = fields.get('progress') === 'end'
    const speedText = fields.get('speed')?.replace(/x$/, '')

    const length = this.context.durationMs()
    let fraction: number | null = null
    if (done) {
      fraction = 1
    } else if (length !== null && length > 0) {
      fraction = Math.min(0.99, outTimeMs / length)
    } else if (bytes !== null && this.context.inputBytes !== null && this.context.inputBytes > 0) {
      fraction = Math.min(0.99, bytes / this.context.inputBytes)
    }
    return {
      outTimeMs,
      fraction,
      bytes,
      speed: numberOf(speedText) ?? null,
      frame: numberOf(fields.get('frame')) ?? null,
      done,
    }
  }
}

// ---------------------------------------------------------------------------------------------
// What ffmpeg says: the log on stderr
// ---------------------------------------------------------------------------------------------

/** How many lines of stderr are kept for an error message, and how long each may be. */
export const STDERR_TAIL_LINES = 40
const STDERR_LINE_LIMIT = 400

/**
 * Reads stderr as it arrives. It keeps the last lines for an error message, and takes three facts from
 * the rest: the length of the input (`Duration: 00:00:03.01` of the first input block, absent for a file
 * that MediaRecorder wrote), whether the input was cut short (`File ended prematurely`), and whether
 * ffmpeg wrote a file that holds nothing (`Output file is empty, nothing was encoded`). That last one is
 * what it says when the input has its header and tracks but not one frame, and it exits with 0 all the same.
 */
/** The most lines of the `Input #0` listing that are kept: a file with many streams is not ours to list. */
export const INPUT_LISTING_LINES = 200

export class StderrDigest {
  readonly tail: string[] = []
  /** The lines from `Input #0` to `Stream mapping:` or `Output #0`, for `parseInputListing`. */
  readonly inputListing: string[] = []
  private listing: 'before' | 'in' | 'after' = 'before'
  inputDurationMs: number | null = null
  inputEndedPrematurely = false
  outputEmpty = false
  private pending = ''

  push(text: string): void {
    this.pending += text
    const lines = this.pending.split(/\r\n|\n|\r/)
    // A line that never ends is not worth keeping whole.
    this.pending = (lines.pop() ?? '').slice(-STDERR_LINE_LIMIT)
    for (const line of lines) this.read(line)
  }

  /** Call when the process has ended: the last line may have had no line end. */
  end(): void {
    if (this.pending !== '') this.read(this.pending)
    this.pending = ''
  }

  private read(raw: string): void {
    const line = raw.trim()
    if (line === '') return
    this.list(line)
    if (this.inputDurationMs === null) {
      const duration = /^Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(line)
      if (duration !== null) {
        const [, hours = '0', minutes = '0', seconds = '0'] = duration
        this.inputDurationMs = Math.round(
          ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000,
        )
      }
    }
    if (/File ended prematurely/i.test(line)) this.inputEndedPrematurely = true
    if (/Output file is empty, nothing was encoded/i.test(line)) this.outputEmpty = true
    this.tail.push(line.length > STDERR_LINE_LIMIT ? `${line.slice(0, STDERR_LINE_LIMIT)}…` : line)
    if (this.tail.length > STDERR_TAIL_LINES) this.tail.shift()
  }

  private list(line: string): void {
    if (this.listing === 'before' && line.startsWith('Input #0')) this.listing = 'in'
    if (this.listing !== 'in') return
    if (line.startsWith('Stream mapping:') || line.startsWith('Output #0')) {
      this.listing = 'after'
      return
    }
    if (this.inputListing.length < INPUT_LISTING_LINES) {
      this.inputListing.push(
        line.length > STDERR_LINE_LIMIT ? line.slice(0, STDERR_LINE_LIMIT) : line,
      )
    }
  }
}

const ERROR_LINE =
  /error|fail|invalid|unknown|cannot|can't|could not|unable|not found|no such|matches no streams|denied|no space|not enough|does not contain|not supported|unsupported|only vp8/i

/** `[in#0 @ 0000020000000000] Error opening input: ...`: the part in brackets says nothing to a person. */
const LOG_PREFIX = /^(?:\[[^\]]*@\s*[0-9a-fA-F]+\]\s*)+/

/**
 * The lines that only say that something above them went wrong: ffmpeg ends a failure with a few of
 * these, and the reason is in the lines before them.
 */
const WRAPPER_LINE =
  /^(?:Error opening (?:input|output) files?\b|Error parsing options for\b|Conversion failed|Task finished with error|Terminating thread with error|Nothing was written into output file)/i

/** How far back from the end of the log the cause of a failure is looked for, and how many lines are quoted. */
const SUMMARY_WINDOW = 15
const SUMMARY_LINES = 3

/**
 * The lines of the log that say what went wrong, for the message of an error. A failure in ffmpeg is a
 * cascade: the first line is the cause and the last one the place where it stopped (`Error opening input:
 * End of file`). So of the lines at the end of the log that look like errors, less the ones that only wrap
 * the others (`Conversion failed!`), the first ones are quoted and the last one; three at most. Without
 * such a line the last two lines are quoted.
 */
export function summarizeFailure(tail: readonly string[]): string {
  const window = tail.slice(-SUMMARY_WINDOW).map((line) => line.replace(LOG_PREFIX, ''))
  const errors = window.filter((line) => ERROR_LINE.test(line))
  const causes = errors.filter((line) => !WRAPPER_LINE.test(line))
  let chosen: string[]
  if (causes.length > SUMMARY_LINES) {
    chosen = [...causes.slice(0, SUMMARY_LINES - 1), causes[causes.length - 1] ?? '']
  } else if (causes.length > 0) {
    chosen = causes
  } else {
    chosen = (errors.length > 0 ? errors : window).slice(-2)
  }
  return chosen.join(' | ')
}

/**
 * An exit code as a person reads it. ffmpeg exits with a negative error number, which Windows reports as
 * an unsigned 32-bit number (`4294967274` for `-22`).
 */
export function exitCodeText(code: number | null): string {
  if (code === null) return 'no exit code'
  return String(code > 0x7fffffff ? code - 0x1_0000_0000 : code)
}

const INPUT_PROBLEM =
  /error opening input|invalid data found when processing input|matches no streams|does not contain any stream|no such file or directory/i

/**
 * Whether the log blames the input. Another encoder cannot fix that, so exportMp4 does not try one
 * after it.
 */
export function blamesInput(tail: readonly string[]): boolean {
  return tail.some((line) => INPUT_PROBLEM.test(line))
}

/** Whether the log says that the disk is full. */
export function reportsFullDisk(tail: readonly string[]): boolean {
  return tail.some((line) =>
    /no space left on device|not enough space on the disk|disk full/i.test(line),
  )
}

// ---------------------------------------------------------------------------------------------
// WAV
// ---------------------------------------------------------------------------------------------

export interface WavHeader {
  /** 1 is PCM. */
  readonly format: number
  readonly channels: number
  readonly sampleRate: number
  readonly bitsPerSample: number
  /** Bytes of audio, as far as the file goes: a size that promises more than the file has is cut to it. */
  readonly dataBytes: number
}

/**
 * Reads the format and the length of a RIFF/WAVE file from its first bytes (4 KiB are plenty), walking
 * the chunks, so a header with a LIST chunk in front of the data reads as well as the canonical 44
 * bytes. `fileBytes` is the size of the whole file. Undefined when it is not a WAV file.
 */
export function readWavHeader(head: Uint8Array, fileBytes: number): WavHeader | undefined {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const tag = (at: number): string =>
    String.fromCharCode(
      view.getUint8(at),
      view.getUint8(at + 1),
      view.getUint8(at + 2),
      view.getUint8(at + 3),
    )
  if (head.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return undefined

  let format: Omit<WavHeader, 'dataBytes'> | undefined
  for (let at = 12; at + 8 <= head.byteLength;) {
    const id = tag(at)
    const size = view.getUint32(at + 4, true)
    if (id === 'fmt ' && at + 24 <= head.byteLength) {
      format = {
        format: view.getUint16(at + 8, true),
        channels: view.getUint16(at + 10, true),
        sampleRate: view.getUint32(at + 12, true),
        bitsPerSample: view.getUint16(at + 22, true),
      }
    } else if (id === 'data') {
      if (format === undefined) return undefined
      return { ...format, dataBytes: Math.min(size, Math.max(0, fileBytes - (at + 8))) }
    }
    at += 8 + size + (size % 2)
  }
  return undefined
}

/** 16 kHz, one channel, signed 16-bit PCM: the one input whisper.cpp is given. */
export function isWav16kMono(header: WavHeader | undefined): boolean {
  return (
    header !== undefined &&
    header.format === 1 &&
    header.channels === 1 &&
    header.sampleRate === WAV_SAMPLE_RATE &&
    header.bitsPerSample === 16
  )
}

/** The length of a 16 kHz mono 16-bit WAV in ms, from the bytes of its audio. */
export function wav16kDurationMs(dataBytes: number): number {
  return Math.round((dataBytes / (WAV_SAMPLE_RATE * 2)) * 1000)
}
