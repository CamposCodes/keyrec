// Types for gen-media.mjs, which is plain JavaScript so that `node scripts/test-fixtures/gen-media.mjs`
// runs without a build step. TypeScript tests import it through these declarations.

/** The folder of the fixture corpus: tests/fixtures. */
export declare const FIXTURES_DIR: string

export declare function sha256(data: Uint8Array): string

export declare function makeToneWav(options?: {
  seconds?: number
  sampleRate?: number
  frequency?: number
  peakDbfs?: number
}): Buffer

export declare function makeBarsY4m(options?: {
  width?: number
  height?: number
  fps?: number
  seconds?: number
}): Buffer

export declare function makeFakeModel(options?: { bytes?: number; seed?: string }): Buffer

export declare function truncateWebmMidCluster(webm: Uint8Array): Buffer

/** What a generated catalog entry is made from; `read` gives the bytes of another fixture. */
export declare const GENERATORS: Readonly<
  Record<string, (read: (path: string) => Uint8Array) => Uint8Array>
>

export interface CatalogEntry {
  /** Whether the file is in the repository. A generated fixture that is too big to commit is not. */
  committed: boolean
  /** Key of GENERATORS that makes the file. Absent for a file that comes from outside. */
  generator?: string
  description: string
  bytes: number
  sha256: string
  /** Where a fixture that is not generated comes from. */
  source?: string
  /** Under what terms it may be used. */
  license?: string
  /** How it was made, when that was by a command. */
  command?: string
  /**
   * A text fixture (canned tool output, a stub script). Git normalises it to LF through
   * `* text=auto eol=lf`, so it needs no `binary` line in tests/fixtures/.gitattributes.
   */
  text?: boolean
}

export interface Catalog {
  schemaVersion: 1
  fixtures: Record<string, CatalogEntry>
}

export declare function readCatalog(dir?: string): Catalog

/** Reads a fixture, by its path in the catalog, from the fixtures folder. */
export declare function readFixture(path: string, dir?: string): Buffer

export interface EnsureResult {
  written: string[]
  ok: string[]
  failed: string[]
}

/** Makes sure the generated fixtures are on disk and match the catalog; `update` rewrites both. */
export declare function ensureFixtures(options?: {
  dir?: string
  names?: string[]
  update?: boolean
  log?: (line: string) => void
}): EnsureResult
