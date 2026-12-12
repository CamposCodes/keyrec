import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pinnedFiles, problemsOf, verifyModels, type PinnedFile } from './verify-models.ts'

const manifest: unknown = JSON.parse(
  readFileSync(join(__dirname, '..', 'resources', 'models', 'models.json'), 'utf8'),
)

const FILE: PinnedFile = {
  name: 'tiny',
  url: 'https://huggingface.co/x/resolve/c/ggml-tiny.bin',
  bytes: 77691713,
  sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
}

const linked = (size: string, etag: string): Headers =>
  new Headers({ 'x-linked-size': size, 'x-linked-etag': `"${etag}"` })

describe('verify-models', () => {
  it('lists every model of the manifest and the VAD model', () => {
    const files = pinnedFiles(manifest)
    expect(files.map((file) => file.name)).toContain('base')
    expect(files.at(-1)?.name).toBe('silero-v6.2.0')
    for (const file of files) expect(file.url).toMatch(/^https:\/\/huggingface\.co\/.+\/resolve\//)
  })

  it('passes a file whose linked size and ETag match the pin', () => {
    expect(problemsOf(FILE, 302, linked('77691713', FILE.sha256))).toEqual([])
  })

  it('names what changed', () => {
    expect(problemsOf(FILE, 302, linked('1', 'ab'))).toEqual([
      'tiny: 1 bytes, the manifest says 77691713',
      `tiny: SHA-256 ab, the manifest says ${FILE.sha256}`,
    ])
    expect(problemsOf(FILE, 404, new Headers())).toEqual([`tiny: HTTP 404 for ${FILE.url}`])
    expect(problemsOf(FILE, 302, new Headers())).toEqual([
      'tiny: no X-Linked-Size',
      'tiny: no X-Linked-ETag',
    ])
  })

  it('checks every file and reports a request that fails', async () => {
    const result = await verifyModels(manifest, (url) =>
      url.endsWith('ggml-base.bin')
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({ status: 302, headers: new Headers() }),
    )
    expect(result.checked).toBe(pinnedFiles(manifest).length)
    expect(result.problems).toContain('base: offline')
  })
})
