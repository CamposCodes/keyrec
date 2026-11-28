import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import bundledJson from '../../../resources/models/models.json'
import whisperPin from '../../../resources/whisper/VERSION.json'
import {
  findModel,
  getManifest,
  ManifestError,
  modelManifestSchema,
  parseManifest,
  QUANTIZATIONS,
  type DownloadableFile,
  type ModelManifest,
} from './manifest'

const MODELS_JSON = '../../../resources/models/models.json'
const HUB = 'https://huggingface.co'

// ---------------------------------------------------------------------------------------------
// A small valid manifest, used as the base of every malformed fixture below. It is not the real
// data: the expected issue paths stay stable when the real model list changes.

const WHISPER_REPO = 'example/whisper-models'
const WHISPER_COMMIT = '0123456789abcdef0123456789abcdef01234567'
const VAD_REPO = 'example/vad-models'
const VAD_COMMIT = 'fedcba9876543210fedcba9876543210fedcba98'

interface FixtureFile {
  name: string
  file: string
  url: string
  bytes: number
  sha256: string
}
interface FixtureModel extends FixtureFile {
  multilingual: boolean
  quant: string
}
interface Fixture {
  schemaVersion: number
  verifiedAt: string
  hashSource: string
  sources: {
    whisper: { repository: string; commit: string }
    vad: { repository: string; commit: string }
  }
  models: FixtureModel[]
  vad: FixtureFile
}

function urlOf(repository: string, commit: string, file: string): string {
  return `${HUB}/${repository}/resolve/${commit}/${file}`
}

function fixtureModel(
  name: string,
  quant: string,
  multilingual: boolean,
  digit: string,
  bytes: number,
): FixtureModel {
  const file = `ggml-${name}.bin`
  return {
    name,
    file,
    url: urlOf(WHISPER_REPO, WHISPER_COMMIT, file),
    bytes,
    sha256: digit.repeat(64),
    multilingual,
    quant,
  }
}

/** Index 0 is `tiny`, 1 is `tiny.en`, 2 is `tiny-q5_1`, 3 is `medium.en-q8_0`. */
function fixture(): Fixture {
  return {
    schemaVersion: 1,
    verifiedAt: '2026-11-27T12:00:00Z',
    hashSource: 'test fixture',
    sources: {
      whisper: { repository: WHISPER_REPO, commit: WHISPER_COMMIT },
      vad: { repository: VAD_REPO, commit: VAD_COMMIT },
    },
    models: [
      fixtureModel('tiny', 'f16', true, '1', 77_691_713),
      fixtureModel('tiny.en', 'f16', false, '2', 77_704_715),
      fixtureModel('tiny-q5_1', 'q5_1', true, '3', 32_152_673),
      fixtureModel('medium.en-q8_0', 'q8_0', false, '4', 823_382_461),
    ],
    vad: {
      name: 'silero-v1',
      file: 'ggml-silero-v1.bin',
      url: urlOf(VAD_REPO, VAD_COMMIT, 'ggml-silero-v1.bin'),
      bytes: 885_098,
      sha256: '5'.repeat(64),
    },
  }
}

function modelAt(manifest: Fixture, index: number): FixtureModel {
  const model = manifest.models[index]
  if (model === undefined) throw new Error(`the fixture has no model at index ${String(index)}`)
  return model
}

function errorFor(data: unknown): ManifestError {
  try {
    parseManifest(data)
  } catch (error) {
    if (error instanceof ManifestError) return error
    throw error
  }
  throw new Error('parseManifest accepted a manifest that should be invalid')
}

// A place in the fixture that a test changes, and the issue path that belongs to it. Values of the
// wrong type go in through Reflect, which TypeScript does not check, the way a hand-edited JSON
// file bypasses the types.

interface Part {
  readonly path: string
  readonly get: (manifest: Fixture) => object
}

const TOP: Part = { path: '', get: (manifest) => manifest }
const WHISPER_SOURCE: Part = { path: 'sources.whisper', get: (m) => m.sources.whisper }
const VAD_SOURCE: Part = { path: 'sources.vad', get: (m) => m.sources.vad }
const VAD: Part = { path: 'vad', get: (m) => m.vad }
const model = (index: number): Part => ({
  path: `models[${String(index)}]`,
  get: (manifest) => modelAt(manifest, index),
})

const pathOf = (part: Part, key: string): string => (part.path === '' ? key : `${part.path}.${key}`)

type Mutation = (manifest: Fixture) => void

const set =
  (part: Part, key: string, value: unknown): Mutation =>
  (manifest) => {
    Reflect.set(part.get(manifest), key, value)
  }
const unset =
  (part: Part, key: string): Mutation =>
  (manifest) => {
    Reflect.deleteProperty(part.get(manifest), key)
  }

/** The mutated fixture must be rejected with an issue at `path` whose message matches `reason`. */
function expectIssue(mutate: Mutation, path: string, reason: RegExp): void {
  const manifest = fixture()
  mutate(manifest)
  const { issues } = errorFor(manifest)
  expect(
    issues.some((issue) => issue.startsWith(`${path}: `) && reason.test(issue)),
    `expected an issue at ${path} matching ${String(reason)}, got:\n${issues.join('\n')}`,
  ).toBe(true)
}

/** One test per bad value of one field. */
function rejectsEach(
  part: Part,
  key: string,
  reason: RegExp,
  values: readonly (readonly [label: string, value: unknown])[],
): void {
  const path = pathOf(part, key)
  describe(path, () => {
    it.each(values)('rejects %s', (_label, value) => {
      expectIssue(set(part, key, value), path, reason)
    })
  })
}

describe('parseManifest', () => {
  describe('accepts', () => {
    it('a valid manifest, and returns its data', () => {
      expect(parseManifest(fixture())).toEqual(fixture())
    })

    it('every quantization the schema lists', () => {
      expect(QUANTIZATIONS).toEqual(['f16', 'q5_0', 'q5_1', 'q8_0'])
      const manifest = fixture()
      manifest.models = [
        fixtureModel('base', 'f16', true, '1', 10),
        fixtureModel('base-q5_0', 'q5_0', true, '2', 9),
        fixtureModel('base-q5_1', 'q5_1', true, '3', 8),
        fixtureModel('base-q8_0', 'q8_0', true, '4', 7),
      ]
      expect(parseManifest(manifest).models.map((entry) => entry.quant)).toEqual([
        'f16',
        'q5_0',
        'q5_1',
        'q8_0',
      ])
    })

    it('and hands it back frozen, at every level', () => {
      const manifest = parseManifest(fixture())
      const first = manifest.models[0]
      expect(first).toBeDefined()
      expect(Object.isFrozen(manifest)).toBe(true)
      expect(Object.isFrozen(manifest.models)).toBe(true)
      expect(Object.isFrozen(first)).toBe(true)
      expect(Object.isFrozen(manifest.sources.whisper)).toBe(true)
      expect(Object.isFrozen(manifest.vad)).toBe(true)
      expect(Reflect.set(manifest.vad, 'sha256', '0'.repeat(64))).toBe(false)
      expect(Reflect.set(manifest.models, 0, first)).toBe(false)
    })
  })

  describe('rejects', () => {
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['a string', 'models.json'],
      ['a number', 42],
      ['an array', []],
      ['a boolean', true],
    ])('%s in place of the manifest', (_label, value) => {
      expect(errorFor(value).issues.some((issue) => issue.startsWith('(root): '))).toBe(true)
    })

    describe('a missing field', () => {
      const required: readonly (readonly [Part, string])[] = [
        [TOP, 'schemaVersion'],
        [TOP, 'verifiedAt'],
        [TOP, 'hashSource'],
        [TOP, 'sources'],
        [TOP, 'models'],
        [TOP, 'vad'],
        [WHISPER_SOURCE, 'repository'],
        [WHISPER_SOURCE, 'commit'],
        [VAD_SOURCE, 'repository'],
        [VAD_SOURCE, 'commit'],
        ...['name', 'file', 'url', 'bytes', 'sha256', 'multilingual', 'quant'].map(
          (key): readonly [Part, string] => [model(0), key],
        ),
        ...['name', 'file', 'url', 'bytes', 'sha256'].map((key): readonly [Part, string] => [
          VAD,
          key,
        ]),
      ]
      it.each(required.map(([part, key]) => ({ path: pathOf(part, key), part, key })))(
        '$path',
        ({ path, part, key }) => {
          expectIssue(unset(part, key), path, /Invalid (input|option)/)
        },
      )
    })

    describe('an unknown key', () => {
      it.each([
        { where: '(root)', part: TOP },
        { where: 'sources.whisper', part: WHISPER_SOURCE },
        { where: 'models[0]', part: model(0) },
        { where: 'vad', part: VAD },
      ])('in $where', ({ where, part }) => {
        expectIssue(set(part, 'mirror', 'x'), where, /Unrecognized key: "mirror"/)
      })
    })

    describe('a bad value in', () => {
      rejectsEach(TOP, 'schemaVersion', /expected 1/, [
        ['another version', 2],
        ['a string', '1'],
      ])
      rejectsEach(TOP, 'verifiedAt', /ISO datetime/, [
        ['a word', 'yesterday'],
        ['a date without a time', '2026-11-27'],
        ['a time without a zone', '2026-11-27T12:00:00'],
      ])
      rejectsEach(TOP, 'hashSource', /Too small/, [['an empty string', '']])
      rejectsEach(TOP, 'models', /Too small|expected array/, [
        ['an empty list', []],
        ['an object', { tiny: {} }],
      ])

      // sources: the pinned commits.
      rejectsEach(WHISPER_SOURCE, 'commit', /40-character/, [
        ['a branch name', 'main'],
        ['a tag', 'v1.9.6'],
        ['an abbreviated commit', WHISPER_COMMIT.slice(0, 7)],
        ['an uppercase commit', WHISPER_COMMIT.toUpperCase()],
        ['a commit with a suffix', `${WHISPER_COMMIT}0`],
      ])
      rejectsEach(VAD_SOURCE, 'commit', /40-character/, [['a tag', 'v1.0.0']])
      rejectsEach(WHISPER_SOURCE, 'repository', /owner\/name/, [
        ['no owner', 'whisper.cpp'],
        ['a sub-path', 'a/b/c'],
        ['a URL', `${HUB}/a/b`],
        ['an empty string', ''],
      ])

      // A model's digest and size.
      rejectsEach(model(0), 'sha256', /lowercase hexadecimal/, [
        ['an uppercase digest', 'A'.repeat(64)],
        ['63 characters', '1'.repeat(63)],
        ['65 characters', '1'.repeat(65)],
        ['a non-hex character', `${'1'.repeat(63)}g`],
        ['an algorithm prefix', `sha256:${'1'.repeat(64)}`],
        ['an empty string', ''],
      ])
      rejectsEach(model(0), 'sha256', /expected string/, [['a number', 1234]])
      rejectsEach(model(0), 'bytes', /Too small/, [
        ['zero', 0],
        ['a negative number', -1],
      ])
      rejectsEach(model(0), 'bytes', /expected int/, [['a fraction', 1.5]])
      rejectsEach(model(0), 'bytes', /expected number/, [['a string', '77691713']])
      rejectsEach(model(0), 'bytes', /Too big/, [
        ['a number beyond the safe integer range', Number.MAX_SAFE_INTEGER + 1],
      ])

      // A model's URL: it must be exactly the pinned one.
      rejectsEach(model(0), 'url', /must be exactly/, [
        [
          'an http URL',
          urlOf(WHISPER_REPO, WHISPER_COMMIT, 'ggml-tiny.bin').replace('https', 'http'),
        ],
        [
          'another host',
          `https://hf-mirror.example/${WHISPER_REPO}/resolve/${WHISPER_COMMIT}/ggml-tiny.bin`,
        ],
        ['a branch in place of the commit', `${HUB}/${WHISPER_REPO}/resolve/main/ggml-tiny.bin`],
        ['another commit', urlOf(WHISPER_REPO, VAD_COMMIT, 'ggml-tiny.bin')],
        ['another repository', urlOf(VAD_REPO, WHISPER_COMMIT, 'ggml-tiny.bin')],
        ['another file', urlOf(WHISPER_REPO, WHISPER_COMMIT, 'ggml-tiny.en.bin')],
        ['a query string', `${urlOf(WHISPER_REPO, WHISPER_COMMIT, 'ggml-tiny.bin')}?download=true`],
        [
          'credentials that move the host',
          `https://huggingface.co@evil.example/${WHISPER_REPO}/resolve/${WHISPER_COMMIT}/ggml-tiny.bin`,
        ],
        ['trailing whitespace', `${urlOf(WHISPER_REPO, WHISPER_COMMIT, 'ggml-tiny.bin')} `],
        ['a relative URL', 'ggml-tiny.bin'],
        ['an empty string', ''],
      ])

      // A model's file name: no way out of the models folder.
      rejectsEach(model(0), 'file', /plain file name/, [
        ['a parent folder', '../ggml-tiny.bin'],
        ['a sub-folder', 'sub/ggml-tiny.bin'],
        ['a backslash', 'sub\\ggml-tiny.bin'],
        ['a drive letter', 'C:ggml-tiny.bin'],
        ['an absolute path', '/etc/ggml-tiny.bin'],
        ['a file that is not .bin', 'ggml-tiny.gguf'],
        ['uppercase letters', 'GGML-TINY.BIN'],
        ['no ggml- prefix', 'tiny.bin'],
        ['an empty string', ''],
      ])
      rejectsEach(model(0), 'file', /for a model called "tiny"/, [
        ['the file of another model', 'ggml-tiny.en.bin'],
      ])
      rejectsEach(model(0), 'name', /lowercase letters/, [
        ['uppercase letters', 'Tiny'],
        ['an empty string', ''],
        ['a space', 'tiny model'],
        ['a slash', 'tiny/../x'],
      ])

      // quant and multilingual are facts about the file, so they are typed...
      rejectsEach(model(0), 'quant', /Invalid option/, [
        ['an unknown quantization', 'q4_0'],
        ['uppercase letters', 'F16'],
      ])
      rejectsEach(model(0), 'multilingual', /expected boolean/, [
        ['a string', 'yes'],
        ['a number', 1],
      ])

      // ... and the VAD entry.
      rejectsEach(VAD, 'sha256', /lowercase hexadecimal/, [['an uppercase digest', 'A'.repeat(64)]])
      rejectsEach(VAD, 'bytes', /Too small/, [['zero', 0]])
      rejectsEach(VAD, 'url', /must be exactly/, [
        [
          'a URL in the whisper repository',
          urlOf(WHISPER_REPO, WHISPER_COMMIT, 'ggml-silero-v1.bin'),
        ],
        ['an http URL', urlOf(VAD_REPO, VAD_COMMIT, 'ggml-silero-v1.bin').replace('https', 'http')],
      ])
      rejectsEach(VAD, 'file', /for a model called "silero-v1"/, [
        ['the file of another model', 'ggml-silero-v2.bin'],
      ])
    })

    describe('a name that disagrees with', () => {
      it.each([
        {
          label: 'an unquantized model marked q8_0',
          index: 0,
          key: 'quant',
          value: 'q8_0',
          reason: /must be "f16"/,
        },
        {
          label: 'a q5_1 model marked f16',
          index: 2,
          key: 'quant',
          value: 'f16',
          reason: /must be "q5_1"/,
        },
        {
          label: 'a q8_0 model marked q5_1',
          index: 3,
          key: 'quant',
          value: 'q5_1',
          reason: /must be "q8_0"/,
        },
        {
          label: 'an English-only model marked multilingual',
          index: 1,
          key: 'multilingual',
          value: true,
          reason: /English-only/,
        },
        {
          label: 'an English-only q8_0 model marked multilingual',
          index: 3,
          key: 'multilingual',
          value: true,
          reason: /English-only/,
        },
        {
          label: 'a multilingual model marked English-only',
          index: 0,
          key: 'multilingual',
          value: false,
          reason: /is multilingual/,
        },
      ])('its $key: $label', ({ index, key, value, reason }) => {
        expectIssue(set(model(index), key, value), pathOf(model(index), key), reason)
      })
    })

    describe('an entry that repeats another', () => {
      it('a model listed twice: name, file and digest are all reported', () => {
        const manifest = fixture()
        manifest.models.push(structuredClone(modelAt(manifest, 0)))

        const { issues } = errorFor(manifest)

        expect(issues).toEqual(
          expect.arrayContaining([
            expect.stringMatching(/^models\[4\]\.name: duplicate model name "tiny"/),
            expect.stringMatching(/^models\[4\]\.file: duplicate file "ggml-tiny\.bin"/),
            expect.stringMatching(/^models\[4\]\.sha256: /),
          ]),
        )
      })

      it('a model that reuses the digest of another', () => {
        expectIssue(set(model(1), 'sha256', '1'.repeat(64)), 'models[1].sha256', /one digest/)
      })

      it('a VAD entry that reuses the digest of a model', () => {
        expectIssue(set(VAD, 'sha256', '1'.repeat(64)), 'vad.sha256', /one digest/)
      })

      it('a VAD file that is also a model file', () => {
        expectIssue(
          (manifest) => {
            manifest.vad.name = 'tiny'
            manifest.vad.file = 'ggml-tiny.bin'
            manifest.vad.url = urlOf(VAD_REPO, VAD_COMMIT, 'ggml-tiny.bin')
          },
          'vad.file',
          /duplicate file "ggml-tiny\.bin"/,
        )
      })
    })

    it('an unpinned commit once, without suggesting an unpinned URL', () => {
      const manifest = fixture()
      Reflect.set(manifest.sources.whisper, 'commit', 'main')

      const { issues } = errorFor(manifest)

      expect(issues).toHaveLength(1)
      expect(issues[0]).toMatch(/^sources\.whisper\.commit: /)
      expect(issues.join('\n')).not.toContain('/resolve/main/')
    })

    it('a commit in sources that the URLs do not use', () => {
      expectIssue(
        set(WHISPER_SOURCE, 'commit', 'abcdefabcdefabcdefabcdefabcdefabcdefabcd'),
        'models[0].url',
        /must be exactly .*\/resolve\/abcdefabcdefabcdefabcdefabcdefabcdefabcd\/ggml-tiny\.bin/,
      )
    })
  })

  it('reports every problem, not only the first', () => {
    const manifest = fixture()
    Reflect.set(modelAt(manifest, 0), 'sha256', 'nope')
    Reflect.set(modelAt(manifest, 1), 'bytes', 0)

    const error = errorFor(manifest)

    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('ManifestError')
    expect(error.issues).toHaveLength(2)
    expect(error.message).toContain('models[0].sha256: ')
    expect(error.message).toContain('models[1].bytes: ')
  })

  it('names the expected URL, so a bad edit can be fixed without reading the code', () => {
    const manifest = fixture()
    Reflect.set(modelAt(manifest, 0), 'url', `${HUB}/${WHISPER_REPO}/resolve/main/ggml-tiny.bin`)

    expect(errorFor(manifest).message).toContain(
      `must be exactly ${urlOf(WHISPER_REPO, WHISPER_COMMIT, 'ggml-tiny.bin')}`,
    )
  })

  it('is the same check the exported schema makes', () => {
    expect(modelManifestSchema.safeParse(fixture()).success).toBe(true)
    expect(modelManifestSchema.safeParse({}).success).toBe(false)
  })
})

describe('findModel', () => {
  it('finds a model by its exact name', () => {
    const manifest = parseManifest(fixture())
    expect(findModel('tiny.en', manifest)?.file).toBe('ggml-tiny.en.bin')
    expect(findModel('medium.en-q8_0', manifest)?.quant).toBe('q8_0')
  })

  it('returns undefined for a name the manifest does not list', () => {
    const manifest = parseManifest(fixture())
    expect(findModel('large-v1', manifest)).toBeUndefined()
    expect(findModel('Tiny', manifest)).toBeUndefined()
    expect(findModel('ggml-tiny.bin', manifest)).toBeUndefined()
    expect(findModel('', manifest)).toBeUndefined()
    expect(findModel('__proto__', manifest)).toBeUndefined()
  })

  it('searches the bundled manifest when none is given', () => {
    expect(findModel('base')?.file).toBe('ggml-base.bin')
    expect(findModel('base')).toBe(getManifest().models.find((entry) => entry.name === 'base'))
  })
})

// ---------------------------------------------------------------------------------------------
// The data that ships with the app.

// docs/plan/03 section 4: tiny, base, small and medium with their English-only (.en) versions and
// their q5_1 (q5_0 for medium) and q8_0 variants, plus large-v3, large-v3-turbo and
// large-v3-turbo-q5_0.
const SECTION_4_MODELS = [
  ...['tiny', 'base', 'small'].flatMap((family) => [
    family,
    `${family}.en`,
    `${family}-q5_1`,
    `${family}.en-q5_1`,
    `${family}-q8_0`,
    `${family}.en-q8_0`,
  ]),
  'medium',
  'medium.en',
  'medium-q5_0',
  'medium.en-q5_0',
  'medium-q8_0',
  'medium.en-q8_0',
  'large-v3',
  'large-v3-turbo',
  'large-v3-turbo-q5_0',
]

describe('bundled manifest (resources/models/models.json)', () => {
  let manifest: ModelManifest
  // A hook, not the describe body: a bundled file that fails validation then fails these tests
  // with the reason, instead of stopping the collection of every test in this file.
  beforeAll(() => {
    manifest = getManifest()
  })

  it('passes the schema', () => {
    const result = modelManifestSchema.safeParse(bundledJson)
    expect(result.success, result.success ? '' : JSON.stringify(result.error.issues, null, 2)).toBe(
      true,
    )
  })

  it('is validated once and then shared', () => {
    expect(getManifest()).toBe(manifest)
    expect(manifest).toEqual(parseManifest(bundledJson))
    expect(Object.isFrozen(manifest)).toBe(true)
  })

  it('lists every model of docs/plan/03 section 4', () => {
    const names = manifest.models.map((entry) => entry.name)
    expect(names).toEqual(expect.arrayContaining(SECTION_4_MODELS))
  })

  it('is pinned to the Hugging Face commits recorded in resources/whisper/VERSION.json', () => {
    const { models: pin } = whisperPin
    expect(manifest.sources.whisper).toEqual({
      repository: pin.huggingFaceRepository,
      commit: pin.commit,
    })
    expect(manifest.sources.vad).toEqual({
      repository: pin.vad.huggingFaceRepository,
      commit: pin.vad.commit,
    })
  })

  it('downloads every file from its pinned commit, never from a branch', () => {
    const { whisper, vad } = manifest.sources
    for (const entry of manifest.models) {
      expect(entry.url).toBe(
        `${HUB}/${whisper.repository}/resolve/${whisper.commit}/ggml-${entry.name}.bin`,
      )
    }
    expect(manifest.vad.url).toBe(
      `${HUB}/${vad.repository}/resolve/${vad.commit}/ggml-${manifest.vad.name}.bin`,
    )
    for (const file of [...manifest.models, manifest.vad]) {
      expect(file.url).not.toMatch(/\/resolve\/(?:main|master)\//)
    }
  })

  it('matches the tiny and base hashes ARCH-01 recorded independently in VERSION.json', () => {
    const { spotCheck } = whisperPin.models
    expect(spotCheck.map((entry) => entry.file)).toEqual(['ggml-tiny.bin', 'ggml-base.bin'])
    for (const expected of spotCheck) {
      const entry = manifest.models.find((candidate) => candidate.file === expected.file)
      expect(entry, `${expected.file} is missing from the manifest`).toBeDefined()
      expect({ bytes: entry?.bytes, sha256: entry?.sha256 }).toEqual({
        bytes: expected.bytes,
        sha256: expected.sha256,
      })
    }
  })

  it('matches the VAD model hash recorded in VERSION.json', () => {
    const expected = whisperPin.models.vad.files.find((entry) => entry.file === manifest.vad.file)
    expect(expected, `${manifest.vad.file} is not listed in VERSION.json`).toBeDefined()
    expect({ bytes: manifest.vad.bytes, sha256: manifest.vad.sha256 }).toEqual({
      bytes: expected?.bytes,
      sha256: expected?.sha256,
    })
  })

  it('has quantized models smaller than the f16 model they come from', () => {
    const quantized = manifest.models.filter((entry) => entry.quant !== 'f16')
    expect(quantized.length).toBeGreaterThan(0)
    for (const entry of quantized) {
      const original = findModel(entry.name.replace(/-q\d_\d$/, ''), manifest)
      expect(original, `${entry.name} has no f16 original`).toBeDefined()
      expect(entry.bytes, entry.name).toBeLessThan(original?.bytes ?? 0)
    }
  })

  it('has bigger models in bigger files', () => {
    const bytes = (name: string): number => findModel(name, manifest)?.bytes ?? Number.NaN
    expect(bytes('tiny')).toBeLessThan(bytes('base'))
    expect(bytes('base')).toBeLessThan(bytes('small'))
    expect(bytes('small')).toBeLessThan(bytes('medium'))
    expect(bytes('medium')).toBeLessThan(bytes('large-v3'))
    expect(bytes('large-v3-turbo-q5_0')).toBeLessThan(bytes('large-v3-turbo'))
    expect(bytes('large-v3-turbo')).toBeLessThan(bytes('large-v3'))
  })

  it('lets the downloader treat models and the VAD file alike', () => {
    const files: readonly DownloadableFile[] = [...manifest.models, manifest.vad]
    expect(files).toHaveLength(manifest.models.length + 1)
    for (const file of files) {
      expect(Object.keys(file)).toEqual(
        expect.arrayContaining(['name', 'file', 'url', 'bytes', 'sha256']),
      )
    }
  })
})

describe('getManifest with a corrupted bundled file', () => {
  afterEach(() => {
    vi.doUnmock(MODELS_JSON)
    vi.resetModules()
  })

  it('throws a ManifestError instead of handing out unchecked data', async () => {
    const corrupt = structuredClone(bundledJson)
    const [first] = corrupt.models
    if (first === undefined) throw new Error('the bundled manifest has no models')
    first.sha256 = 'not-a-digest'
    vi.resetModules()
    vi.doMock(MODELS_JSON, () => ({ default: corrupt }))

    const fresh = await import('./manifest')

    expect(() => fresh.getManifest()).toThrow(fresh.ManifestError)
    expect(() => fresh.getManifest()).toThrow(/models\[0\]\.sha256/)
  })
})
