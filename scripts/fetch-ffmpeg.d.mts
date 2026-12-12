// Types for fetch-ffmpeg.mjs, which is plain JavaScript so that `node scripts/fetch-ffmpeg.mjs` runs
// without a build step. TypeScript tests import it through these declarations.

import type { FileHandle } from 'node:fs/promises'

export declare const DEFAULT_PIN_FILE: string
export declare const DEFAULT_OUT_DIR: string
export declare const DEFAULT_LICENSES_DIR: string
export declare const TARGET_KEYS: readonly string[]

export declare class FetchError extends Error {
  /** 1 for a failed download or check, 2 for bad usage or a bad pin. */
  readonly exitCode: number
  /** True for a network failure that may be tried again. */
  readonly retryable: boolean
  constructor(message: string, exitCode?: number, options?: { retryable?: boolean })
}

export declare function sha256File(file: string): Promise<string>
export declare function sha256Buffer(buffer: Uint8Array): string
export declare function assertSafeRelativePath(name: unknown, what?: string): string

export type ArchiveFormat = 'zip' | 'tar.xz' | 'tar.gz'

export declare function archiveFormat(asset: string): ArchiveFormat

export interface PinBinary {
  name: string
  bytes: number
  sha256: string
}

export interface PinLicenseFile {
  path: string
  bytes: number
  sha256: string
}

export interface PinPlatformAvailable {
  key: string
  available: true
  strategy: 'prebuilt' | 'ci-built'
  asset: string
  url: string
  bytes: number
  sha256: string
  format: ArchiveFormat
  topDirectory: string
  license: { path: string; sha256: string | undefined }
  binaries: PinBinary[]
  configureLine: string
  enableVersion3: boolean
  embeddedVersion: string
}

export interface PinPlatformMissing {
  key: string
  available: false
  strategy: 'build-from-source'
  note: string
}

export type PinPlatform = PinPlatformAvailable | PinPlatformMissing

export interface Pin {
  schemaVersion: 1
  provider: string
  release: string
  ffmpegVersion: string
  describe: string
  buildExtraVersion: string
  sourceCommit: string
  mirrors: string[]
  licenseFiles: PinLicenseFile[]
  platforms: Record<string, PinPlatform>
}

/** Validates the pin file (resources/ffmpeg/VERSION.json). Throws FetchError (exit 2) on any deviation. */
export declare function parsePin(json: unknown): Pin

export declare function missingBuildMessage(key: string, platform?: PinPlatform): string

export interface ZipEntry {
  name: string
  nameBytes: Buffer
  kind: 'file' | 'directory' | 'other'
  method: number
  crc: number
  compressedSize: number
  size: number
  localOffset: number
  encrypted: boolean
}

export declare function readZipEntries(handle: FileHandle, fileSize: number): Promise<ZipEntry[]>

export interface ExtractRequest {
  /** Relative to the top folder of the archive. */
  path: string
  /** A new file to write. Without it the bytes come back in `data`. */
  dest?: string
  /** The exact size that the pin says. */
  size?: number
  /** The most the file may have when `size` is not given. */
  maxBytes?: number
}

export interface ExtractResult {
  path: string
  bytes: number
  sha256: string
  data: Buffer | undefined
}

export declare function extractZip(
  archivePath: string,
  options: { top: string; requests: readonly ExtractRequest[]; maxEntries?: number },
): Promise<Map<string, ExtractResult>>

export declare function extractTar(
  source: AsyncIterable<Uint8Array>,
  options: {
    root: string
    requests: readonly ExtractRequest[]
    maxDecompressedBytes?: number
    maxEntries?: number
  },
): Promise<Map<string, ExtractResult>>

export declare function extractArchive(
  archivePath: string,
  format: ArchiveFormat,
  options: { top: string; requests: readonly ExtractRequest[] },
): Promise<Map<string, ExtractResult>>

export interface BinaryReport {
  hasGplFlag: boolean
  hasNonfreeFlag: boolean
  hasConfigureLine: boolean
  hasVersion: boolean
}

export declare function inspectBinary(
  file: string,
  expected: { configureLine: string; embeddedVersion: string },
): Promise<BinaryReport>

export declare function assertLgplBinary(name: string, report: BinaryReport): void

export declare function verifyDigest(
  label: string,
  actual: { bytes: number; sha256: string },
  expected: { bytes: number; sha256: string },
): void

export type FetchImpl = (url: string, init?: Record<string, unknown>) => Promise<Response>

export interface DownloadOptions {
  fetchImpl?: FetchImpl
  log?: (line: string) => void
  retries?: number
  retryDelayMs?: number
}

export declare function downloadVerified(
  url: string,
  dest: string,
  expected: { bytes: number; sha256: string },
  options?: DownloadOptions,
): Promise<void>

export declare function loadArchive(options: {
  pin: Pin
  platform: PinPlatformAvailable
  source?: string
  workDir: string
  fetchImpl?: FetchImpl
  log?: (line: string) => void
}): Promise<{ path: string; temporary: boolean }>

export declare function checkInstalled(
  platform: PinPlatformAvailable,
  outDir: string,
): Promise<{ ok: boolean; problems: string[] }>

export declare function checkLicenseFiles(pin: Pin, licensesDir: string): Promise<string[]>

export declare function installTarget(options: {
  pin: Pin
  key: string
  outDir: string
  source?: string
  force?: boolean
  fetchImpl?: FetchImpl
  log?: (line: string) => void
}): Promise<'installed' | 'up-to-date'>

export declare function downloadArchive(options: {
  pin: Pin
  key: string
  destDir: string
  source?: string
  fetchImpl?: FetchImpl
  log?: (line: string) => void
}): Promise<string>

export declare function parseVersionOutput(text: string): {
  tool: string | undefined
  version: string | undefined
  configuration: string | undefined
}

export interface VersionRun {
  stdout: string
  stderr: string
  code: number | null
  error?: string
}

export declare function smokeTest(
  platform: PinPlatformAvailable,
  dir: string,
  options?: {
    run?: (command: string, cwd: string) => Promise<VersionRun>
    /** `dir` is a packaged app's bin/<key>: ffmpeg only, and ffprobe must be absent. */
    packaged?: boolean
  },
): Promise<{ ok: boolean; problems: string[]; reports: string[] }>

export declare function main(
  argv: readonly string[],
  io?: { log?: (line: string) => void; warn?: (line: string) => void },
): Promise<number>
