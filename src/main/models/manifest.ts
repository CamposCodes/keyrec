import { z } from 'zod'
import bundledManifest from '../../../resources/models/models.json'

// The model manifest: the one list of files the app is willing to download and load as a model
// (docs/plan/03 section 4). A model file is parsed by whisper.cpp's C++ loader, which has known
// memory-safety bugs on malformed input, so nothing may be loaded unless its SHA-256 is pinned here.
//
// - The data is resources/models/models.json. It is imported, not read from disk, so Vite bundles
//   it into out/main (inside app.asar, covered by ASAR integrity). Never read a copy of it that
//   sits next to the app (extraResources) to decide what to trust.
// - Both Hugging Face repositories are pinned to a commit in `sources`, never to `main`, and every
//   `url` must be exactly https://huggingface.co/<repository>/resolve/<commit>/<file>. One edited
//   URL can therefore not point at another host, branch or file.
// - `sha256` is the Git LFS object id Hugging Face reports for the file (`lfs.oid`), which is the
//   SHA-256 of its bytes. The SHA-1 values in upstream's download-ggml-model.sh are not used.
// - `multilingual` and `quant` are facts about the file (ggml header: n_vocab >= 51865, ftype), and
//   the schema checks them against the model name.
//
// To bump a pin: change the commit in `sources` and in resources/whisper/VERSION.json, then rewrite
// `bytes` and `sha256` from `GET https://huggingface.co/api/models/<repository>/tree/<commit>`
// (`lfs.size`, `lfs.oid`) and `multilingual` and `quant` from each file's first 48 bytes.

/** The only host models are downloaded from. */
const HUB_ORIGIN = 'https://huggingface.co'

/** Precisions the pinned models come in. `f16` is the unquantized ggml model. */
export const QUANTIZATIONS = ['f16', 'q5_0', 'q5_1', 'q8_0'] as const
export type Quantization = (typeof QUANTIZATIONS)[number]

const sha256Schema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'must be 64 lowercase hexadecimal characters (a SHA-256 digest)')

const commitSchema = z
  .string()
  .regex(
    /^[0-9a-f]{40}$/,
    'must be a full 40-character lowercase commit SHA, not a branch or tag name',
  )

const repositorySchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/, 'must look like "owner/name"')

const sourceSchema = z
  .strictObject({ repository: repositorySchema, commit: commitSchema })
  .readonly()

// What the downloader needs to fetch and verify one file. `file` is a plain file name: no path
// separator can get through the pattern, so it cannot leave the models folder.
const downloadableShape = {
  name: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9._-]*$/,
      'must be lowercase letters, digits, ".", "_" or "-", starting with a letter or digit',
    ),
  file: z
    .string()
    .regex(/^ggml-[a-z0-9][a-z0-9._-]*\.bin$/, 'must be a plain file name like ggml-<name>.bin'),
  // Checked against `sources` in the manifest schema, which has both pieces.
  url: z.string(),
  bytes: z.int().positive(),
  sha256: sha256Schema,
}

const downloadableSchema = z.strictObject(downloadableShape)

type IssuePath = (string | number)[]

interface IssueSink {
  addIssue: (issue: { code: 'custom'; message: string; path: IssuePath }) => void
}

function checkFileName(entry: { name: string; file: string }, ctx: IssueSink): void {
  const expected = `ggml-${entry.name}.bin`
  if (entry.file !== expected) {
    ctx.addIssue({
      code: 'custom',
      path: ['file'],
      message: `must be "${expected}" for a model called "${entry.name}"`,
    })
  }
}

/** `tiny.en`, `base.en-q5_1`: the English-only models. */
function isEnglishOnly(name: string): boolean {
  return /\.en(?:-|$)/.test(name)
}

/** `tiny-q5_1` is q5_1, a name without a quantization suffix is the f16 model. */
function quantizationOf(name: string): Quantization {
  return QUANTIZATIONS.find((quant) => name.endsWith(`-${quant}`)) ?? 'f16'
}

const modelEntrySchema = z
  .strictObject({
    ...downloadableShape,
    multilingual: z.boolean(),
    quant: z.enum(QUANTIZATIONS),
  })
  .superRefine((entry, ctx) => {
    checkFileName(entry, ctx)
    if (entry.multilingual === isEnglishOnly(entry.name)) {
      ctx.addIssue({
        code: 'custom',
        path: ['multilingual'],
        message: entry.multilingual
          ? `"${entry.name}" is an English-only (.en) model`
          : `"${entry.name}" has no .en suffix, so it is multilingual`,
      })
    }
    const quant = quantizationOf(entry.name)
    if (entry.quant !== quant) {
      ctx.addIssue({
        code: 'custom',
        path: ['quant'],
        message: `must be "${quant}" for a model called "${entry.name}"`,
      })
    }
  })
  .readonly()

const vadEntrySchema = downloadableSchema
  .superRefine((entry, ctx) => {
    checkFileName(entry, ctx)
  })
  .readonly()

type Source = z.infer<typeof sourceSchema>

function canonicalUrl(source: Source, file: string): string {
  return `${HUB_ORIGIN}/${source.repository}/resolve/${source.commit}/${file}`
}

export const modelManifestSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    /** When the hashes were read from Hugging Face. */
    verifiedAt: z.iso.datetime(),
    /** Where `bytes`, `sha256`, `multilingual` and `quant` came from, for whoever refreshes them. */
    hashSource: z.string().min(1),
    sources: z.strictObject({ whisper: sourceSchema, vad: sourceSchema }).readonly(),
    /** Every model of docs/plan/03 section 4, in display order. */
    models: z.array(modelEntrySchema).min(1).readonly(),
    /** The Silero voice-activity model whisper-cli loads for `--vad`. */
    vad: vadEntrySchema,
  })
  .superRefine((manifest, ctx) => {
    const reject = (path: IssuePath, message: string): void => {
      ctx.addIssue({ code: 'custom', path, message })
    }
    const names = new Set<string>()
    // Models and the VAD file share one folder on disk, and one file has one digest.
    const files = new Set<string>()
    const digests = new Set<string>()

    const check = (prefix: IssuePath, entry: DownloadableFile, source: Source): void => {
      if (files.has(entry.file)) reject([...prefix, 'file'], `duplicate file "${entry.file}"`)
      files.add(entry.file)
      if (digests.has(entry.sha256)) {
        reject([...prefix, 'sha256'], 'the same sha256 as another entry (one digest, one file)')
      }
      digests.add(entry.sha256)
      // An invalid source is already reported at `sources`. A URL derived from it would only
      // mislead, for example by asking for .../resolve/main/....
      if (!sourceSchema.safeParse(source).success) return
      const expected = canonicalUrl(source, entry.file)
      if (entry.url !== expected) {
        reject(
          [...prefix, 'url'],
          `must be exactly ${expected} (models are pinned to one Hugging Face commit)`,
        )
      }
    }

    for (const [index, model] of manifest.models.entries()) {
      if (names.has(model.name)) {
        reject(['models', index, 'name'], `duplicate model name "${model.name}"`)
      }
      names.add(model.name)
      check(['models', index], model, manifest.sources.whisper)
    }
    check(['vad'], manifest.vad, manifest.sources.vad)
  })
  .readonly()

export type ModelManifest = z.infer<typeof modelManifestSchema>
/** A whisper model: what `models:list` shows and `trx:start` can ask for. */
export type ModelEntry = ModelManifest['models'][number]
export type VadEntry = ModelManifest['vad']
/** The part of an entry the downloader needs. Both `ModelEntry` and `VadEntry` fit. */
export type DownloadableFile = Readonly<z.infer<typeof downloadableSchema>>

/** A manifest that failed validation. `issues` has one `path: problem` line per problem. */
export class ManifestError extends Error {
  readonly issues: readonly string[]

  constructor(issues: readonly string[]) {
    super(`invalid model manifest:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`)
    this.name = 'ManifestError'
    this.issues = issues
  }
}

/** `models[3].sha256`, or `(root)` for a problem with the manifest itself. */
function formatPath(path: readonly PropertyKey[]): string {
  let text = ''
  for (const part of path) {
    text +=
      typeof part === 'number' ? `[${String(part)}]` : `${text === '' ? '' : '.'}${String(part)}`
  }
  return text === '' ? '(root)' : text
}

/** Validates data read from JSON. Throws a `ManifestError` naming every problem found. */
export function parseManifest(data: unknown): ModelManifest {
  const result = modelManifestSchema.safeParse(data)
  if (!result.success) {
    throw new ManifestError(
      result.error.issues.map((issue) => `${formatPath(issue.path)}: ${issue.message}`),
    )
  }
  return result.data
}

let bundled: ModelManifest | undefined

/**
 * The manifest shipped with the app, validated on first use and then kept. It throws a
 * `ManifestError` if the bundled file is invalid, so call it during startup (a module's `ready`
 * hook) to fail early instead of at the first download.
 */
export function getManifest(): ModelManifest {
  bundled ??= parseManifest(bundledManifest)
  return bundled
}

/** The whisper model called `name` (`base`, `large-v3-turbo-q5_0`), if the manifest lists it. */
export function findModel(
  name: string,
  manifest: ModelManifest = getManifest(),
): ModelEntry | undefined {
  return manifest.models.find((model) => model.name === name)
}
