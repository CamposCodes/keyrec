import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { ensureFixtures, readCatalog, sha256 } from '../../scripts/test-fixtures/gen-media.mjs'
import { makeTmpDir } from './helpers/tmpdir'

const run = promisify(execFile)
const script = join(import.meta.dirname, '..', '..', 'scripts', 'test-fixtures', 'gen-media.mjs')

const MODEL = 'models/fake-tiny.bin'

/** A fixtures folder of its own that holds just the catalog entry of the fake model. */
async function miniFixtures(tamper?: (entry: { sha256: string }) => void) {
  const dir = await makeTmpDir()
  const entry = structuredClone(readCatalog().fixtures[MODEL])
  if (entry === undefined) throw new Error(`${MODEL} is not in the catalog`)
  tamper?.(entry)
  await dir.write(
    'catalog.json',
    JSON.stringify({ schemaVersion: 1, fixtures: { [MODEL]: entry } }),
  )
  return { dir, entry }
}

describe('ensureFixtures', () => {
  it('writes a generated fixture that is missing, and then finds it fine', async () => {
    const { dir, entry } = await miniFixtures()
    const log: string[] = []

    const first = ensureFixtures({ dir: dir.path, log: (line) => log.push(line) })
    const second = ensureFixtures({ dir: dir.path, log: (line) => log.push(line) })

    expect(first).toEqual({ written: [MODEL], ok: [], failed: [] })
    expect(second).toEqual({ written: [], ok: [MODEL], failed: [] })
    expect(sha256(await readFile(dir.join(MODEL)))).toBe(entry.sha256)
    expect(log).toEqual([`wrote ${MODEL}`, `ok ${MODEL}`])
  })

  it('does not overwrite a file that differs from the catalog, and says so', async () => {
    const { dir } = await miniFixtures()
    await dir.write(MODEL, 'someone edited this')
    const log: string[] = []

    const result = ensureFixtures({ dir: dir.path, log: (line) => log.push(line) })

    expect(result.failed).toEqual([MODEL])
    expect(log.join('\n')).toMatch(/FAIL models\/fake-tiny\.bin: the file on disk differs/)
    expect(await readFile(dir.join(MODEL), 'utf8')).toBe('someone edited this')
  })

  it('fails when the generator no longer gives what the catalog records, and writes nothing', async () => {
    const { dir } = await miniFixtures((entry) => {
      entry.sha256 = '0'.repeat(64)
    })
    const log: string[] = []

    const result = ensureFixtures({ dir: dir.path, log: (line) => log.push(line) })

    expect(result).toEqual({ written: [], ok: [], failed: [MODEL] })
    expect(log.join('\n')).toMatch(/the generator no longer gives the bytes of the catalog/)
  })

  it('--update writes the file again and records its size and hash in the catalog', async () => {
    const { dir } = await miniFixtures((tampered) => {
      tampered.sha256 = '0'.repeat(64)
    })
    await dir.write(MODEL, 'stale')

    const result = ensureFixtures({ dir: dir.path, update: true })

    expect(result.written).toEqual([MODEL])
    const catalog = JSON.parse(await readFile(dir.join('catalog.json'), 'utf8')) as {
      fixtures: Record<string, { bytes: number; sha256: string }>
    }
    expect(catalog.fixtures[MODEL]).toMatchObject({
      bytes: 1024 * 1024,
      sha256: readCatalog().fixtures[MODEL]?.sha256,
    })
    expect(ensureFixtures({ dir: dir.path })).toEqual({ written: [], ok: [MODEL], failed: [] })
    // The catalog is written the way Prettier writes JSON, so that `format:check` accepts it.
    expect(await readFile(dir.join('catalog.json'), 'utf8')).toMatch(/\n$/)
  })

  it('takes only the entries it is asked for, and refuses a name that is not a generated entry', async () => {
    const { dir } = await miniFixtures()
    const log: string[] = []

    const result = ensureFixtures({
      dir: dir.path,
      names: ['media/nothing.wav'],
      log: (line) => log.push(line),
    })

    expect(result).toEqual({ written: [], ok: [], failed: ['media/nothing.wav'] })
    expect(log).toEqual(['FAIL media/nothing.wav: not a generated entry of the catalog'])
    await expect(readFile(dir.join(MODEL))).rejects.toThrow(/ENOENT/)
  })

  it('names a generator that does not exist', async () => {
    const dir = await makeTmpDir()
    await writeFile(
      dir.join('catalog.json'),
      JSON.stringify({
        schemaVersion: 1,
        fixtures: { 'x.bin': { committed: true, generator: 'nope', bytes: 1, sha256: '0' } },
      }),
    )
    const log: string[] = []

    const result = ensureFixtures({ dir: dir.path, log: (line) => log.push(line) })

    expect(result.failed).toEqual(['x.bin'])
    expect(log).toEqual(['FAIL x.bin: no generator called "nope"'])
  })
})

describe('gen-media.mjs as a command', () => {
  it('checks a fixture against the catalog and exits 0', async () => {
    const { stdout } = await run(process.execPath, [script, MODEL])

    expect(stdout.trim()).toBe(`ok ${MODEL}`)
  })

  it('exits 1 for a name that is not in the catalog', async () => {
    await expect(run(process.execPath, [script, 'media/nothing.wav'])).rejects.toMatchObject({
      code: 1,
      stdout: expect.stringContaining('not a generated entry of the catalog') as unknown,
    })
  })

  it('exits 2 for an option it does not know', async () => {
    await expect(run(process.execPath, [script, '--bogus'])).rejects.toMatchObject({
      code: 2,
      stderr: expect.stringContaining('unknown option --bogus') as unknown,
    })
  })
})
