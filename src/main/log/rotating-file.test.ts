import * as nodeFs from 'node:fs'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RotatingFile, type RotatingFileSystem } from './rotating-file'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'keyrec-rotating-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const read = (name: string): string => readFileSync(join(dir, name), 'utf8')
const files = (): string[] => readdirSync(dir).sort()

/** A line of exactly `size` bytes, newline included. */
const line = (label: string, size: number): string => `${label.padEnd(size - 1, '.')}\n`

function systemError(code: string): Error {
  return Object.assign(new Error(`${code}: injected`), { code })
}

/** The real `node:fs`, with some functions replaced. */
function withFaults(
  overrides: Partial<Record<keyof RotatingFileSystem, unknown>>,
): RotatingFileSystem {
  return {
    mkdirSync: nodeFs.mkdirSync,
    openSync: nodeFs.openSync,
    closeSync: nodeFs.closeSync,
    writeSync: nodeFs.writeSync,
    renameSync: nodeFs.renameSync,
    rmSync: nodeFs.rmSync,
    fstatSync: nodeFs.fstatSync,
    ...overrides,
  } as RotatingFileSystem
}

describe('RotatingFile: writing', () => {
  it('creates the folder and appends lines in order', () => {
    const file = new RotatingFile({ dir: join(dir, 'a', 'b') })
    expect(file.write('one\n')).toBe(true)
    expect(file.write('two\n')).toBe(true)
    file.close()
    expect(readFileSync(join(dir, 'a', 'b', 'keyrec.log'), 'utf8')).toBe('one\ntwo\n')
    expect(file.path).toBe(join(dir, 'a', 'b', 'keyrec.log'))
  })

  it('appends to what an earlier run left', () => {
    writeFileSync(join(dir, 'keyrec.log'), 'old\n')
    const file = new RotatingFile({ dir })
    file.write('new\n')
    file.close()
    expect(read('keyrec.log')).toBe('old\nnew\n')
  })

  it('opens on first use and again after close', () => {
    const file = new RotatingFile({ dir })
    file.write('a\n')
    file.close()
    file.close() // closing twice is fine
    file.write('b\n')
    file.close()
    expect(read('keyrec.log')).toBe('a\nb\n')
  })

  it('uses the base name for every file', () => {
    const file = new RotatingFile({ dir, baseName: 'other', maxBytes: 10, keep: 1 })
    file.write(line('a', 8))
    file.write(line('b', 8))
    file.close()
    expect(files()).toEqual(['other.1.log', 'other.log'])
    expect(file.archivePath(1)).toBe(join(dir, 'other.1.log'))
  })

  it.skipIf(process.platform === 'win32')('keeps the folder and the file to the owner', () => {
    const file = new RotatingFile({ dir: join(dir, 'private') })
    file.write('x\n')
    file.close()
    expect(statSync(join(dir, 'private')).mode & 0o777).toBe(0o700)
    expect(statSync(join(dir, 'private', 'keyrec.log')).mode & 0o777).toBe(0o600)
  })
})

describe('RotatingFile: rotation at the size limit', () => {
  it('rotates before a line would take the file past the limit, and never splits a line', () => {
    const file = new RotatingFile({ dir, maxBytes: 100 })
    for (const label of ['one', 'two', 'three']) file.write(line(label, 30)) // 90 bytes
    expect(files()).toEqual(['keyrec.log'])
    file.write(line('four', 30)) // 120 would pass the limit
    file.close()

    expect(files()).toEqual(['keyrec.1.log', 'keyrec.log'])
    expect(read('keyrec.1.log')).toBe(line('one', 30) + line('two', 30) + line('three', 30))
    expect(read('keyrec.log')).toBe(line('four', 30))
    for (const name of files()) expect(statSync(join(dir, name)).size).toBeLessThanOrEqual(100)
  })

  it('shifts the archives and drops the oldest beyond `keep`', () => {
    const file = new RotatingFile({ dir, maxBytes: 10, keep: 3 })
    for (let index = 1; index <= 7; index += 1) file.write(line(`l${String(index)}`, 8))
    file.close()

    expect(files()).toEqual(['keyrec.1.log', 'keyrec.2.log', 'keyrec.3.log', 'keyrec.log'])
    expect(read('keyrec.log')).toBe(line('l7', 8))
    expect(read('keyrec.1.log')).toBe(line('l6', 8))
    expect(read('keyrec.2.log')).toBe(line('l5', 8))
    expect(read('keyrec.3.log')).toBe(line('l4', 8))
  })

  it('rotates by bytes, not by characters', () => {
    const file = new RotatingFile({ dir, maxBytes: 20 })
    const wide = '日本語日本\n' // 5 x 3 bytes + newline = 16 bytes, 6 characters
    expect(Buffer.byteLength(wide)).toBe(16)
    file.write(wide)
    file.write(wide)
    file.close()
    expect(files()).toEqual(['keyrec.1.log', 'keyrec.log'])
    expect(read('keyrec.1.log')).toBe(wide)
  })

  it('counts a file left by an earlier run, so a restart does not overshoot', () => {
    writeFileSync(join(dir, 'keyrec.log'), line('previous run', 90))
    const file = new RotatingFile({ dir, maxBytes: 100 })
    file.write(line('first', 30))
    file.close()
    expect(read('keyrec.1.log')).toBe(line('previous run', 90))
    expect(read('keyrec.log')).toBe(line('first', 30))
  })

  it('writes a line that is bigger than the limit whole, to an empty file', () => {
    const file = new RotatingFile({ dir, maxBytes: 10 })
    file.write(line('huge', 50))
    expect(files()).toEqual(['keyrec.log'])
    file.write(line('next', 5))
    file.close()
    expect(read('keyrec.1.log')).toBe(line('huge', 50))
    expect(read('keyrec.log')).toBe(line('next', 5))
  })

  it('with keep 0 starts the file again instead of archiving', () => {
    const file = new RotatingFile({ dir, maxBytes: 10, keep: 0 })
    file.write(line('a', 8))
    file.write(line('b', 8))
    file.close()
    expect(files()).toEqual(['keyrec.log'])
    expect(read('keyrec.log')).toBe(line('b', 8))
  })

  it('bounds the total size: many writes never leave more than keep + 1 files of the limit', () => {
    const file = new RotatingFile({ dir, maxBytes: 1_000, keep: 2 })
    for (let index = 0; index < 500; index += 1) file.write(line(String(index), 40))
    file.close()
    expect(files()).toHaveLength(3)
    let total = 0
    for (const name of files()) total += statSync(join(dir, name)).size
    expect(total).toBeLessThanOrEqual(3 * 1_000)
    // Newest data is in the current file, in order.
    const lines = read('keyrec.log').split('\n').filter(Boolean)
    expect(lines.at(-1)).toMatch(/^499\./)
  })
})

describe('RotatingFile: failures never reach the caller', () => {
  it('keeps appending when a rotation is blocked, and rotates later', () => {
    let blocked = true
    const rename = vi.fn((from: nodeFs.PathLike, to: nodeFs.PathLike) => {
      if (blocked) throw systemError('EBUSY')
      nodeFs.renameSync(from, to)
    })
    let clock = 0
    const onError = vi.fn()
    const file = new RotatingFile({
      dir,
      maxBytes: 20,
      now: () => clock,
      onError,
      fs: withFaults({ renameSync: rename }),
    })

    file.write(line('a', 15))
    expect(file.write(line('b', 15))).toBe(true) // rotation blocked: written to the same file
    expect(read('keyrec.log')).toBe(line('a', 15) + line('b', 15))
    expect(onError).toHaveBeenCalledTimes(1)
    expect(rename).toHaveBeenCalledTimes(1)

    // Within a second it does not try again for every line.
    clock = 500
    file.write(line('c', 15))
    expect(rename).toHaveBeenCalledTimes(1)

    // Unblocked and a second later, the rotation happens.
    blocked = false
    clock = 1_500
    file.write(line('d', 15))
    file.close()
    expect(read('keyrec.1.log')).toBe(line('a', 15) + line('b', 15) + line('c', 15))
    expect(read('keyrec.log')).toBe(line('d', 15))
  })

  it('writes the line again on a fresh handle after one failed write', () => {
    let failures = 1
    const onError = vi.fn()
    const write = vi.fn((fd: number, data: string) => {
      if (failures > 0) {
        failures -= 1
        throw systemError('EIO')
      }
      return nodeFs.writeSync(fd, data)
    })
    const file = new RotatingFile({ dir, onError, fs: withFaults({ writeSync: write }) })
    expect(file.write('survives\n')).toBe(true)
    file.close()
    expect(read('keyrec.log')).toBe('survives\n')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(file.droppedCount).toBe(0)
  })

  it('drops and counts a line the disk will not take, and recovers when it will', () => {
    let full = true
    const write = (fd: number, data: string): number => {
      if (full) throw systemError('ENOSPC')
      return nodeFs.writeSync(fd, data)
    }
    const file = new RotatingFile({ dir, fs: withFaults({ writeSync: write }) })
    expect(file.write('lost 1\n')).toBe(false)
    expect(file.write('lost 2\n')).toBe(false)
    expect(file.droppedCount).toBe(2)
    expect(file.write('not counted\n', false)).toBe(false)
    expect(file.droppedCount).toBe(2)

    full = false
    expect(file.write('back\n')).toBe(true)
    file.close()
    expect(read('keyrec.log')).toBe('back\n')
  })

  it('does not throw when the folder cannot be created, and reports it', () => {
    const onError = vi.fn()
    const mkdir = (): never => {
      throw systemError('EACCES')
    }
    const file = new RotatingFile({ dir, onError, fs: withFaults({ mkdirSync: mkdir }) })
    expect(() => {
      file.open()
    }).toThrow(/EACCES/)
    expect(file.write('x\n')).toBe(false)
    expect(file.droppedCount).toBe(1)
    expect(onError).toHaveBeenCalled()
  })

  it('does not leak the handle when it cannot read the size', () => {
    const closed: number[] = []
    const file = new RotatingFile({
      dir,
      fs: withFaults({
        fstatSync: () => {
          throw systemError('EIO')
        },
        closeSync: (fd: number) => {
          closed.push(fd)
          nodeFs.closeSync(fd)
        },
      }),
    })
    expect(() => {
      file.open()
    }).toThrow(/EIO/)
    expect(closed).toHaveLength(1)
  })

  it('ends a half-written line so that the next one starts clean', () => {
    let short = true
    const write = (fd: number, data: string): number => {
      if (short && data !== '\n') {
        short = false
        return nodeFs.writeSync(fd, data.slice(0, 3)) // only three bytes get through
      }
      return nodeFs.writeSync(fd, data)
    }
    const onError = vi.fn()
    const file = new RotatingFile({ dir, onError, fs: withFaults({ writeSync: write }) })
    // The retry on a fresh handle writes the whole line.
    expect(file.write('abcdef\n')).toBe(true)
    file.close()
    expect(read('keyrec.log')).toBe('abc\nabcdef\n')
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('reports a failing close without throwing', () => {
    const onError = vi.fn()
    const file = new RotatingFile({
      dir,
      onError,
      fs: withFaults({
        closeSync: (fd: number) => {
          nodeFs.closeSync(fd) // really close it, or Windows cannot delete the folder afterwards
          throw systemError('EIO')
        },
      }),
    })
    file.write('a\n')
    expect(() => {
      file.close()
    }).not.toThrow()
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('treats a missing archive as nothing to shift', () => {
    // keep 3 with only the current file present: the shifts find nothing and must not fail.
    const file = new RotatingFile({ dir, maxBytes: 10, keep: 3 })
    file.write(line('a', 8))
    file.write(line('b', 8))
    file.close()
    expect(files()).toEqual(['keyrec.1.log', 'keyrec.log'])
  })
})
