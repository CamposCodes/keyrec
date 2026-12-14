import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NAME_BYTES,
  MAX_PATH_LENGTH,
  PARTIAL_SUFFIX,
  comparablePath,
  finalPathOf,
  isCaseInsensitive,
  isInside,
  isOpenableFile,
  isPartialPath,
  isReservedDeviceName,
  isSafeFileName,
  isSamePath,
  monthFolderName,
  partialPathFor,
  pathApi,
  pathProblem,
  recordingFolderName,
  sanitizeFileName,
} from './paths-names'

// The pure rules of PathsService (STO-03): names, paths and where one folder sits in another. The rules
// of Windows are tested here with the platform as an argument, so they run on all three CI machines.

describe('sanitizeFileName', () => {
  it('leaves a name that is already fine as it is, in any script', () => {
    for (const name of [
      'video.webm',
      'KEYREC_2026-11-28_14-03-22',
      'Reunião de planejamento – São Paulo',
      '会議の録画 2026',
      'Q4 review (final) v2',
      "it's a name",
    ]) {
      expect(sanitizeFileName(name), name).toBe(name)
    }
  })

  it('composes accents, so that the same name is one name on every system', () => {
    const decomposed = 'Reunia\u{303}o'
    expect(decomposed).not.toBe('Reunião')
    expect(sanitizeFileName(decomposed)).toBe('Reunião')
    // ... also when an invisible character stood between the letter and its accent.
    expect(sanitizeFileName('Reunia\u{200b}\u{303}o')).toBe('Reunião')
  })

  describe('traversal', () => {
    it.each([
      ['../../etc/passwd', '_.._etc_passwd'],
      ['..\\..\\Windows\\System32', '_.._Windows_System32'],
      ['a/../b', 'a_.._b'],
      ['C:\\Windows\\System32', 'C__Windows_System32'],
      ['/etc/passwd', '_etc_passwd'],
      ['\\\\server\\share', '__server_share'],
      ['....//....//x', '__....__x'],
    ])('turns %j into one harmless name, %j', (input, expected) => {
      expect(sanitizeFileName(input)).toBe(expected)
    })

    it.each(['.', '..', '...', ' . ', '. . .', '', '   ', '\t\n'])(
      'is never %j, the names of a folder: it falls back',
      (input) => {
        expect(sanitizeFileName(input)).toBe('recording')
      },
    )

    it('uses the fallback it is given', () => {
      expect(sanitizeFileName('..', { fallback: 'untitled' })).toBe('untitled')
      expect(sanitizeFileName('', { fallback: 'KEYREC' })).toBe('KEYREC')
    })
  })

  describe('characters', () => {
    it('replaces what Windows refuses in a name, and keeps the rest of the text', () => {
      expect(sanitizeFileName('Q&A: "roadmap" <draft> | v2? *final*')).toBe(
        'Q&A_ _roadmap_ _draft_ _ v2_ _final_',
      )
    })

    it('turns every run of white space into one space', () => {
      expect(sanitizeFileName('a\tb\nc   d\u{a0}\u{a0}e')).toBe('a b c d e')
    })

    it('removes control, invisible and direction-changing characters', () => {
      expect(sanitizeFileName('a\u{7}b')).toBe('ab')
      expect(sanitizeFileName('zero\u{200b}width')).toBe('zerowidth')
      // The right-to-left override that makes `exe.gpj` read as `jpg.exe`.
      expect(sanitizeFileName('photo\u{202e}exe.gpj')).toBe('photoexe.gpj')
      expect(sanitizeFileName('\u{feff}bom')).toBe('bom')
      expect(sanitizeFileName('lone\u{d800}surrogate')).toBe('lonesurrogate')
    })

    it('trims dots and spaces at both ends, where a system would drop or hide them', () => {
      expect(sanitizeFileName('  name. . ')).toBe('name')
      expect(sanitizeFileName('.hidden')).toBe('hidden')
      expect(sanitizeFileName('video.')).toBe('video')
      expect(sanitizeFileName('a. b')).toBe('a. b')
      expect(sanitizeFileName('archive.tar.gz')).toBe('archive.tar.gz')
    })
  })

  describe('Windows device names', () => {
    const devices = [
      'CON',
      'con',
      'Prn',
      'AUX',
      'nul',
      'CONIN$',
      'conout$',
      ...Array.from({ length: 10 }, (_, digit) => [
        `COM${String(digit)}`,
        `lpt${String(digit)}`,
      ]).flat(),
      'COM\u{b9}',
      'COM\u{b2}',
      'COM\u{b3}',
      'LPT\u{b9}',
      'LPT\u{b2}',
      'LPT\u{b3}',
    ]

    it.each(devices)('puts "_" in front of %s, with or without an extension', (device) => {
      expect(sanitizeFileName(device)).toBe(`_${device}`)
      expect(sanitizeFileName(`${device}.txt`)).toBe(`_${device}.txt`)
      expect(sanitizeFileName(`${device}.tar.gz`)).toBe(`_${device}.tar.gz`)
    })

    it('sees the device behind a trailing dot or space', () => {
      expect(sanitizeFileName('CON.')).toBe('_CON')
      expect(sanitizeFileName('AUX ')).toBe('_AUX')
      expect(sanitizeFileName('nul. ')).toBe('_nul')
    })

    it.each([
      'CONSOLE',
      'COM10',
      'COM',
      'COMX',
      'NULL',
      'AUXILIARY',
      'LPT10',
      'CON-1',
      'console.log',
      'my CON',
      'x.CON',
    ])('leaves %s, which only looks like one', (name) => {
      expect(sanitizeFileName(name)).toBe(name)
    })

    it('says which segments are devices', () => {
      expect(isReservedDeviceName('NUL')).toBe(true)
      expect(isReservedDeviceName('com1.txt')).toBe(true)
      expect(isReservedDeviceName('Aux. ')).toBe(true)
      expect(isReservedDeviceName('LPT\u{b2}')).toBe(true)
      expect(isReservedDeviceName('')).toBe(false)
      expect(isReservedDeviceName('.hidden')).toBe(false)
      expect(isReservedDeviceName('COM10')).toBe(false)
    })
  })

  describe('length', () => {
    it('cuts a long name to 200 bytes by default', () => {
      expect(DEFAULT_NAME_BYTES).toBe(200)
      expect(sanitizeFileName('a'.repeat(300))).toBe('a'.repeat(200))
    })

    it('counts bytes, and cuts between characters', () => {
      expect(sanitizeFileName('ç'.repeat(150))).toBe('ç'.repeat(100))
      const emoji = sanitizeFileName('😀'.repeat(60))
      expect(emoji).toBe('😀'.repeat(50))
      expect(Buffer.byteLength(emoji)).toBe(200)
      // Three bytes a character: 66 fit, and a 67th would be cut in half.
      expect(sanitizeFileName('語'.repeat(80))).toBe('語'.repeat(66))
    })

    it('keeps a short extension when it cuts, so that the file still opens in the right program', () => {
      const cut = sanitizeFileName(`${'x'.repeat(300)}.webm`)
      expect(cut).toBe(`${'x'.repeat(195)}.webm`)
      expect(Buffer.byteLength(cut)).toBe(200)
    })

    it('does not take a long tail for an extension', () => {
      const name = `${'x'.repeat(250)}.${'y'.repeat(30)}`
      expect(sanitizeFileName(name)).toBe(name.slice(0, 200))
    })

    it('does not leave a dot or a space where it cut', () => {
      expect(sanitizeFileName(`${'a'.repeat(199)}. b`)).toBe('a'.repeat(199))
    })

    it('takes another limit', () => {
      expect(sanitizeFileName('abcdef', { maxBytes: 3 })).toBe('abc')
      expect(sanitizeFileName('abc.webm', { maxBytes: 7 })).toBe('ab.webm')
    })

    it('keeps the "_" of a device name inside the limit', () => {
      expect(Buffer.byteLength(sanitizeFileName('NUL', { maxBytes: 3 }))).toBeLessThanOrEqual(3)
      expect(sanitizeFileName('NUL', { maxBytes: 3 })).toBe('_NU')
    })
  })

  describe('whatever it is given', () => {
    // A small generator with a fixed seed, so that a failure is the same on every run and every machine.
    function lcg(seed: number): () => number {
      let state = seed
      return () => {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
        return state / 0x1_0000_0000
      }
    }
    const pieces = [
      'a',
      'Z',
      '0',
      ' ',
      '.',
      '..',
      '/',
      '\\',
      ':',
      '*',
      '?',
      '"',
      '<',
      '>',
      '|',
      '\t',
      '\n',
      'ç',
      'e\u{301}',
      'é',
      '😀',
      '語',
      '\u{202e}',
      '\u{200b}',
      '\u{feff}',
      '\u{d800}',
      '\u{0}',
      'CON',
      'nul',
      'com1',
      'LPT\u{b9}',
      'AUX.',
      '_',
      '-',
      '~',
      '.webm',
      '.tar.gz',
    ]

    it('always gives a safe, short, stable name', () => {
      const next = lcg(20_261_128)
      for (let round = 0; round < 3_000; round += 1) {
        const length = Math.floor(next() * 40)
        let input = ''
        for (let index = 0; index < length; index += 1) {
          input += pieces[Math.floor(next() * pieces.length)] ?? ''
        }

        const name = sanitizeFileName(input)

        const shown = JSON.stringify(input)
        expect(name, shown).not.toBe('')
        expect(name, shown).not.toMatch(/[<>:"/\\|?*]/)
        expect(name, shown).not.toMatch(/[\p{Cc}\p{Cf}\p{Cs}]/u)
        expect(name, shown).not.toMatch(/^[. ]|[. ]$/)
        expect(name, shown).not.toMatch(/\s{2}|[^\S ]/u)
        expect(isReservedDeviceName(name), shown).toBe(false)
        expect(Buffer.byteLength(name), shown).toBeLessThanOrEqual(DEFAULT_NAME_BYTES)
        expect(name, shown).toBe(name.normalize('NFC'))
        expect(sanitizeFileName(name), shown).toBe(name)
      }
    })
  })

  it('tells a name that needs no change', () => {
    for (const name of [
      'video.webm',
      'KEYREC_2026-11-28_14-03-22',
      'Reunião – SP',
      'a'.repeat(255),
    ]) {
      expect(isSafeFileName(name), name).toBe(true)
    }
    for (const name of ['', 'a/b', 'a\\b', 'CON', 'x.', ' x', 'a:b', '..', '.', 'a'.repeat(256)]) {
      expect(isSafeFileName(name), name).toBe(false)
    }
  })
})

describe('pathProblem', () => {
  describe('on Windows', () => {
    it.each([
      'C:\\Users\\Ann\\Videos\\KEYREC',
      'c:/users/ann/videos',
      'D:\\',
      '\\\\server\\share\\recordings',
      'C:\\Users\\Ann\\Reunião – São Paulo\\video.webm',
    ])('accepts %j', (path) => {
      expect(pathProblem(path, 'win32')).toBeUndefined()
    })

    it.each([
      ['', 'empty'],
      [undefined, 'empty'],
      [42, 'empty'],
      [`C:\\${'a'.repeat(MAX_PATH_LENGTH)}`, 'too-long'],
      ['C:\\rec\\b\0c', 'nul'],
      ['rec\\x.webm', 'not-absolute'],
      ['C:rec\\x.webm', 'not-absolute'],
      ['\\rec\\x.webm', 'not-absolute'],
      ['/rec/x.webm', 'not-absolute'],
      ['C:\\rec\\..\\Windows', 'dot-segment'],
      ['C:/rec/../x', 'dot-segment'],
      ['\\\\server\\share\\..\\other', 'dot-segment'],
      ['\\\\?\\C:\\rec', 'device-namespace'],
      ['//?/C:/rec', 'device-namespace'],
      ['\\\\.\\COM1', 'device-namespace'],
      ['C:\\rec\\NUL', 'reserved-name'],
      ['C:\\rec\\com1.txt', 'reserved-name'],
      ['C:\\rec\\aux.\\x.webm', 'reserved-name'],
      ['C:\\rec\\file.txt:stream', 'stream'],
      ['C:\\rec\\what?.webm', 'invalid-character'],
      ['C:\\rec\\a<b', 'invalid-character'],
      ['C:\\rec\\a|b', 'invalid-character'],
    ] as const)('refuses %j: %s', (path, problem) => {
      expect(pathProblem(path, 'win32')).toBe(problem)
    })
  })

  describe('on macOS and Linux', () => {
    it.each([
      '/home/ann/Videos/KEYREC',
      '/Users/ann/Movies',
      '/',
      '/rec/NUL',
      '/rec/a:b',
      '/rec/a b/c',
    ])('accepts %j', (path) => {
      expect(pathProblem(path, 'linux')).toBeUndefined()
      expect(pathProblem(path, 'darwin')).toBeUndefined()
    })

    it.each([
      ['', 'empty'],
      [null, 'empty'],
      [`/${'a'.repeat(MAX_PATH_LENGTH)}`, 'too-long'],
      ['/rec/b\0c', 'nul'],
      ['rec/x', 'not-absolute'],
      ['~/rec', 'not-absolute'],
      ['./rec', 'not-absolute'],
      ['C:\\rec', 'not-absolute'],
      ['/rec/../etc', 'dot-segment'],
      ['/..', 'dot-segment'],
    ] as const)('refuses %j: %s', (path, problem) => {
      expect(pathProblem(path, 'linux')).toBe(problem)
      expect(pathProblem(path, 'darwin')).toBe(problem)
    })

    it('does not take a name that starts with two dots for a ".." segment', () => {
      expect(pathProblem('/rec/..hidden/x', 'linux')).toBeUndefined()
      expect(pathProblem('/rec/a..b', 'linux')).toBeUndefined()
    })
  })

  it('looks at the platform it runs on by default', () => {
    expect(pathProblem(process.platform === 'win32' ? 'C:\\rec' : '/rec')).toBeUndefined()
    expect(pathProblem('')).toBe('empty')
  })
})

describe('where a path is', () => {
  it('knows which systems ignore case', () => {
    expect(isCaseInsensitive('win32')).toBe(true)
    expect(isCaseInsensitive('darwin')).toBe(true)
    expect(isCaseInsensitive('linux')).toBe(false)
    expect(pathApi('win32').sep).toBe('\\')
    expect(pathApi('darwin').sep).toBe('/')
  })

  describe('isInside', () => {
    it('is true at any depth, and false for the folder itself', () => {
      expect(isInside('/a/b', '/a/b/c', 'linux')).toBe(true)
      expect(isInside('/a/b', '/a/b/c/d/e.webm', 'linux')).toBe(true)
      expect(isInside('/a/b', '/a/b', 'linux')).toBe(false)
      expect(isInside('/a/b/', '/a/b/c', 'linux')).toBe(true)
      expect(isInside('/a/b', '/a/b/', 'linux')).toBe(false)
      expect(isInside('/', '/x', 'linux')).toBe(true)
    })

    it('is false for a sibling that starts like the folder, and for what is above it', () => {
      expect(isInside('/a/b', '/a/bc', 'linux')).toBe(false)
      expect(isInside('/a/b', '/a/b-old/c', 'linux')).toBe(false)
      expect(isInside('/a/b', '/a', 'linux')).toBe(false)
      expect(isInside('/a/b', '/x/y', 'linux')).toBe(false)
    })

    it('applies ".." before it decides', () => {
      expect(isInside('/a/b', '/a/b/../c', 'linux')).toBe(false)
      expect(isInside('/a/b', '/a/b/c/../d', 'linux')).toBe(true)
      expect(isInside('/a/b', '/a/b/../../etc/passwd', 'linux')).toBe(false)
    })

    it('takes a name that starts with two dots for a name', () => {
      expect(isInside('/a/b', '/a/b/..hidden', 'linux')).toBe(true)
    })

    it('ignores case on Windows and macOS, and only there', () => {
      expect(isInside('C:\\Users\\Ann\\Videos', 'c:\\users\\ann\\videos\\a\\b.webm', 'win32')).toBe(
        true,
      )
      expect(isInside('/Users/Ann/Movies', '/users/ann/movies/x/y.mp4', 'darwin')).toBe(true)
      expect(isInside('/Users/Ann/Movies', '/users/ann/movies/x/y.mp4', 'linux')).toBe(false)
    })

    it('handles drives and shares on Windows', () => {
      expect(isInside('C:\\a', 'D:\\a\\b', 'win32')).toBe(false)
      expect(isInside('C:\\a', 'C:\\ab', 'win32')).toBe(false)
      expect(isInside('C:\\a\\', 'C:/a/b/c', 'win32')).toBe(true)
      expect(isInside('\\\\server\\share\\rec', '\\\\server\\share\\rec\\x.webm', 'win32')).toBe(
        true,
      )
      expect(isInside('\\\\server\\share\\rec', '\\\\other\\share\\rec\\x.webm', 'win32')).toBe(
        false,
      )
    })
  })

  it('compares paths as places', () => {
    expect(isSamePath('/a/b', '/a/b/', 'linux')).toBe(true)
    expect(isSamePath('/a/b', '/a/./b', 'linux')).toBe(true)
    expect(isSamePath('/a/b', '/a/B', 'linux')).toBe(false)
    expect(isSamePath('/a/b', '/a/B', 'darwin')).toBe(true)
    expect(isSamePath('C:\\Rec', 'c:/rec/', 'win32')).toBe(true)
    expect(comparablePath('C:\\Rec\\..\\Rec\\', 'win32')).toBe('c:\\rec')
  })
})

describe('the names KEYREC writes', () => {
  // Local time: the date is built from local parts, so that the test is the same in every time zone.
  const at = new Date(2026, 10, 28, 14, 3, 22)

  it('names the folder of a recording after when it started', () => {
    expect(recordingFolderName(at)).toBe('KEYREC_2026-11-28_14-03-22')
    expect(monthFolderName(at)).toBe('2026-11')
    expect(recordingFolderName(new Date(2026, 0, 5, 7, 8, 9))).toBe('KEYREC_2026-01-05_07-08-09')
    expect(monthFolderName(new Date(2026, 0, 5))).toBe('2026-01')
  })

  it('makes names that need no change', () => {
    expect(isSafeFileName(recordingFolderName(at))).toBe(true)
    expect(isSafeFileName(monthFolderName(at))).toBe(true)
  })

  it('refuses a date that is not one', () => {
    expect(() => recordingFolderName(new Date(Number.NaN))).toThrow(RangeError)
    expect(() => monthFolderName(new Date(Number.NaN))).toThrow(RangeError)
  })

  describe('a file in progress', () => {
    it('is the final name and ".partial"', () => {
      expect(PARTIAL_SUFFIX).toBe('.partial')
      expect(partialPathFor('/a/video.webm')).toBe('/a/video.webm.partial')
      expect(partialPathFor('C:\\a\\transcript.json')).toBe('C:\\a\\transcript.json.partial')
    })

    it('is told by the last part of the path', () => {
      expect(isPartialPath('/a/video.webm.partial', 'linux')).toBe(true)
      expect(isPartialPath('C:\\a\\x.srt.partial', 'win32')).toBe(true)
      expect(isPartialPath('/a/.partial', 'linux')).toBe(false)
      expect(isPartialPath('/a/video.webm', 'linux')).toBe(false)
      expect(isPartialPath('/a/video.partial.webm', 'linux')).toBe(false)
      expect(isPartialPath('/a.partial/video.webm', 'linux')).toBe(false)
      expect(isPartialPath('/a/video.webm.PARTIAL', 'linux')).toBe(false)
    })

    it('gives back the final path', () => {
      expect(finalPathOf('/a/video.webm.partial', 'linux')).toBe('/a/video.webm')
      expect(finalPathOf('C:\\a\\x.srt.partial', 'win32')).toBe('C:\\a\\x.srt')
      expect(finalPathOf('/a/video.webm', 'linux')).toBeUndefined()
      expect(finalPathOf('/a/.partial', 'linux')).toBeUndefined()
    })
  })

  describe('what may be opened', () => {
    it.each([
      '.webm',
      '.mp4',
      '.mkv',
      '.mov',
      '.m4v',
      '.wav',
      '.m4a',
      '.srt',
      '.vtt',
      '.txt',
      '.md',
      '.json',
      '.jpg',
      '.png',
    ])('opens %s, whatever its case', (extension) => {
      expect(isOpenableFile(`/rec/x${extension}`, 'linux')).toBe(true)
      expect(isOpenableFile(`/rec/x${extension.toUpperCase()}`, 'linux')).toBe(true)
      expect(isOpenableFile(`C:\\rec\\x${extension}`, 'win32')).toBe(true)
    })

    it.each([
      '.exe',
      '.bat',
      '.cmd',
      '.lnk',
      '.ps1',
      '.js',
      '.vbs',
      '.scr',
      '.sh',
      '.command',
      '.app',
      '.desktop',
      '.AppImage',
      '.webm.exe',
      '',
    ])('does not open "%s", which the system would run or does not know', (extension) => {
      expect(isOpenableFile(`/rec/x${extension}`, 'linux')).toBe(false)
      expect(isOpenableFile(`C:\\rec\\x${extension}`, 'win32')).toBe(false)
    })

    it('does not take the name of a folder for an extension', () => {
      expect(isOpenableFile('/rec.webm/video', 'linux')).toBe(false)
      expect(isOpenableFile('/rec/.webm', 'linux')).toBe(false)
    })
  })
})
