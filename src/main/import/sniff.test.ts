import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  containerOf,
  inputFormatOfSniffed,
  isImportExtension,
  readHead,
  SNIFF_BYTES,
  sniffContainer,
} from './sniff'

const MEDIA = join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures', 'media')
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const box = (type: string): Uint8Array => new Uint8Array([0, 0, 0, 24, ...bytes(type), 0, 0])

describe('sniffContainer', () => {
  it.each([
    ['ftyp', 'isobmff'],
    ['moov', 'isobmff'],
    ['mdat', 'isobmff'],
    ['wide', 'isobmff'],
    ['free', 'isobmff'],
    ['skip', 'isobmff'],
  ] as const)('reads a first box %s as ISO BMFF', (type, family) => {
    expect(sniffContainer(box(type))).toBe(family)
  })

  it('reads the EBML magic as Matroska', () => {
    expect(sniffContainer(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86]))).toBe(
      'matroska',
    )
  })

  it.each([
    ['text', bytes('This is a text file with an .mp4 name.')],
    ['an HLS playlist', bytes('#EXTM3U\n#EXT-X-VERSION:3\n')],
    ['an ffconcat list', bytes("ffconcat version 1.0\nfile 'a.mp4'\n")],
    ['a ZIP', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0, 8, 0])],
    ['a RIFF WAV', bytes('RIFF\u0024\u0000\u0000\u0000WAVEfmt ')],
    ['nothing', new Uint8Array()],
    ['three bytes of EBML', new Uint8Array([0x1a, 0x45, 0xdf])],
    ['a box with another type', box('uuid')],
  ])('refuses %s', (_name, head) => {
    expect(sniffContainer(head)).toBeUndefined()
  })

  it('reads the fixtures by their first bytes, whatever their names say', async () => {
    expect(sniffContainer(await readHead(join(MEDIA, 'import-speech.mp4')))).toBe('isobmff')
    expect(sniffContainer(await readHead(join(MEDIA, 'import-speech.mov')))).toBe('isobmff')
    expect(sniffContainer(await readHead(join(MEDIA, 'import-speech.mkv')))).toBe('matroska')
    expect(sniffContainer(await readHead(join(MEDIA, 'sample.webm')))).toBe('matroska')
    expect(sniffContainer(await readHead(join(MEDIA, 'not-a-video.mp4')))).toBeUndefined()
    expect(sniffContainer(await readHead(join(MEDIA, 'playlist-trap.mp4')))).toBeUndefined()
    expect(sniffContainer(await readHead(join(MEDIA, 'concat-trap.mkv')))).toBeUndefined()
    expect((await readHead(join(MEDIA, 'import-speech.mp4'))).length).toBe(SNIFF_BYTES)
    expect(readFileSync(join(MEDIA, 'concat-trap.mkv')).length).toBeLessThan(SNIFF_BYTES)
  })
})

describe('the names and the containers', () => {
  it.each(['.mp4', '.MP4', '.m4v', '.mov', '.mkv', '.webm'])('imports %s', (extension) => {
    expect(isImportExtension(extension)).toBe(true)
  })

  it.each(['.avi', '.wmv', '.ts', '.flv', '.m4a', '.mp3', '.m3u8', '', '.txt'])(
    'does not import %s',
    (extension) => {
      expect(isImportExtension(extension)).toBe(false)
    },
  )

  it('records the extension of a file of the family its bytes say, the usual one otherwise', () => {
    expect(containerOf('.MOV', 'isobmff')).toBe('mov')
    expect(containerOf('.m4v', 'isobmff')).toBe('m4v')
    expect(containerOf('.mkv', 'isobmff')).toBe('mp4')
    expect(containerOf('.webm', 'matroska')).toBe('webm')
    expect(containerOf('.mp4', 'matroska')).toBe('mkv')
    expect(inputFormatOfSniffed('isobmff')).toBe('mp4')
    expect(inputFormatOfSniffed('matroska')).toBe('webm')
  })
})
