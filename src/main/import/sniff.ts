import { open } from 'node:fs/promises'
import type { InputFormat } from '../ffmpeg/jobs'

// What an imported file is, by its first bytes and never by its name (the "Import video" feature).
// ffmpeg is then told which demuxer to use (`-f`), so a playlist, a concat list or a text file named
// `.mp4` is refused here, before ffmpeg reads it.
//
//   Matroska and WebM  the EBML magic 1A 45 DF A3
//   ISO BMFF/QuickTime the type of the first box (bytes 4 to 8): ftyp, moov, mdat, wide, free, skip

/** The names KEYREC imports, lower case: MP4, M4V and MOV, MKV and WebM. */
export const IMPORT_EXTENSIONS = ['.mp4', '.m4v', '.mov', '.mkv', '.webm'] as const
export type ImportExtension = (typeof IMPORT_EXTENSIONS)[number]

/** The family of containers a file belongs to. */
export type SniffedContainer = 'isobmff' | 'matroska'

/** How many bytes of the start of a file `sniffContainer` looks at. */
export const SNIFF_BYTES = 64

const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3] as const
const FIRST_BOX_TYPES: ReadonlySet<string> = new Set([
  'ftyp',
  'moov',
  'mdat',
  'wide',
  'free',
  'skip',
])

export function isImportExtension(extension: string): extension is ImportExtension {
  return (IMPORT_EXTENSIONS as readonly string[]).includes(extension.toLowerCase())
}

/** The family of the container that starts with `head`, or `undefined` for anything else. */
export function sniffContainer(head: Uint8Array): SniffedContainer | undefined {
  if (head.length >= EBML_MAGIC.length && EBML_MAGIC.every((byte, index) => head[index] === byte)) {
    return 'matroska'
  }
  if (head.length >= 8) {
    const type = String.fromCharCode(...head.subarray(4, 8))
    if (FIRST_BOX_TYPES.has(type)) return 'isobmff'
  }
  return undefined
}

/** The demuxer of a family: the one `-f` forces. */
export function inputFormatOfSniffed(container: SniffedContainer): InputFormat {
  return container === 'isobmff' ? 'mp4' : 'webm'
}

/**
 * The container to record for the copy, without the dot: the extension of the file when it belongs
 * to the family its bytes say, otherwise the usual one of that family (`mp4` or `mkv`), so that the
 * transcription reads the copy with the right demuxer later.
 */
export function containerOf(extension: string, sniffed: SniffedContainer): string {
  const name = extension.toLowerCase().replace(/^\./, '')
  if (sniffed === 'isobmff') return ['mp4', 'm4v', 'mov'].includes(name) ? name : 'mp4'
  return ['mkv', 'webm'].includes(name) ? name : 'mkv'
}

/** The first SNIFF_BYTES bytes of a file (fewer for a shorter file). */
export async function readHead(path: string): Promise<Uint8Array> {
  const file = await open(path, 'r')
  try {
    const buffer = new Uint8Array(SNIFF_BYTES)
    const { bytesRead } = await file.read(buffer, 0, SNIFF_BYTES, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await file.close()
  }
}
