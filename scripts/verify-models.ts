// Checks resources/models/models.json against Hugging Face (TEST-06, CHANGE-REQUESTS "From TEST-06").
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/verify-models.ts [--manifest <file>]
//
// For every model and for the VAD model it asks the pinned `resolve/<commit>/<file>` URL for its
// headers, without following the redirect to the CDN and without downloading anything, and compares
// X-Linked-Size and X-Linked-ETag (the SHA-256 of the LFS object) with `bytes` and `sha256` of the
// manifest. A pin that no longer matches, or a file that is gone, exits 1. The nightly runs it, so a
// change on the Hugging Face side shows up before a user's download fails its hash check.
//
// Plain Node, erasable TypeScript only (Node runs it by stripping the types, no build step).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv, exit } from 'node:process'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export interface PinnedFile {
  readonly name: string
  readonly url: string
  readonly bytes: number
  readonly sha256: string
}

/** Every file of the manifest that the app downloads: the models and the VAD model. */
export function pinnedFiles(manifest: unknown): PinnedFile[] {
  const root = manifest as { models?: unknown; vad?: unknown }
  const models: unknown[] = Array.isArray(root.models) ? (root.models as unknown[]) : []
  const entries = [...models, root.vad]
  return entries.map((entry, index) => {
    const value = entry as Partial<PinnedFile> | undefined
    if (
      value === undefined ||
      typeof value.name !== 'string' ||
      typeof value.url !== 'string' ||
      typeof value.bytes !== 'number' ||
      typeof value.sha256 !== 'string'
    ) {
      throw new Error(`manifest entry ${String(index)} lacks name, url, bytes or sha256`)
    }
    return { name: value.name, url: value.url, bytes: value.bytes, sha256: value.sha256 }
  })
}

/** What is wrong with one file, from the status and headers of its resolve URL; empty when it matches. */
export function problemsOf(file: PinnedFile, status: number, headers: Headers): string[] {
  if (status !== 302 && status !== 307 && status !== 200) {
    return [`${file.name}: HTTP ${String(status)} for ${file.url}`]
  }
  const problems: string[] = []
  const size = headers.get('x-linked-size')
  const etag = headers.get('x-linked-etag')?.replace(/^W\//, '').replaceAll('"', '')
  if (size === null) problems.push(`${file.name}: no X-Linked-Size`)
  else if (Number(size) !== file.bytes) {
    problems.push(`${file.name}: ${size} bytes, the manifest says ${String(file.bytes)}`)
  }
  if (etag === undefined) problems.push(`${file.name}: no X-Linked-ETag`)
  else if (etag.toLowerCase() !== file.sha256.toLowerCase()) {
    problems.push(`${file.name}: SHA-256 ${etag}, the manifest says ${file.sha256}`)
  }
  return problems
}

export async function verifyModels(
  manifest: unknown,
  request: (url: string) => Promise<{ status: number; headers: Headers }> = (url) =>
    fetch(url, { method: 'HEAD', redirect: 'manual' }),
): Promise<{ checked: number; problems: string[] }> {
  const files = pinnedFiles(manifest)
  const problems: string[] = []
  for (const file of files) {
    let answer: { status: number; headers: Headers }
    try {
      answer = await request(file.url)
    } catch (error) {
      problems.push(`${file.name}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    problems.push(...problemsOf(file, answer.status, answer.headers))
  }
  return { checked: files.length, problems }
}

if (argv[1] !== undefined && import.meta.url === pathToFileURL(argv[1]).href) {
  const { values } = parseArgs({
    options: {
      manifest: {
        type: 'string',
        default: join(import.meta.dirname, '..', 'resources', 'models', 'models.json'),
      },
    },
  })
  const manifest: unknown = JSON.parse(readFileSync(values.manifest, 'utf8'))
  const { checked, problems } = await verifyModels(manifest)
  for (const problem of problems) console.error(`FAIL ${problem}`)
  console.log(`${String(checked)} pinned files checked, ${String(problems.length)} problem(s)`)
  exit(problems.length === 0 ? 0 : 1)
}
