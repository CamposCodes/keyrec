import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { KeyrecError } from '../../shared/errors'
import type { FfmpegService } from '../ffmpeg/service'
import { createLogger, type Logger } from '../log'
import type { LibraryService } from '../services/library'
import {
  MANIFEST_FILE,
  MANIFEST_TMP_FILE,
  isUnfinishedState,
  patchManifest,
  readManifest,
  writeManifest,
  type Manifest,
} from './manifest'
import { registerRecording } from './service'

// Crash recovery (CAP-12, docs/plan/02-capture.md section 5). At startup, before anything records,
// the session folders of the library folders are scanned for a manifest in an unfinished state
// (recording, paused, stopping, finalizing, error_disk, error): the `.part` files of such a
// session are the only copy of the recording. Recovering one runs the ffmpeg `recover` job over
// each `.part` file (it tolerates the torn tail a kill leaves), makes the 16 kHz WAV from the audio
// sidecar, marks the manifest `recovered` and adds the recording to the library.
//
// The manifest is a lower bound and the `.part` file is authoritative: recover reads whatever the
// file holds. A session where nothing is readable is NOT marked recovered (it keeps its state and
// its files, so that a later build can try again). A stray `manifest.json.tmp` is ignored by
// `readManifest` and removed here.

export interface RecoverableSession {
  readonly dir: string
  readonly manifest: Manifest
  /** Bytes of the `.part` files on disk. */
  readonly bytes: number
}

export interface RecoveryResult {
  readonly dir: string
  readonly recovered: boolean
  readonly videoPath: string | null
  readonly wavPath: string | null
  readonly durationMs: number
  readonly truncated: boolean
  readonly recordingId: string | null
}

export interface RecoveryDeps {
  readonly ffmpeg: Pick<FfmpegService, 'recover' | 'wav16k'>
  readonly library?: () => LibraryService | undefined
  readonly log?: Logger
}

/** How deep a session folder can be under a library folder: `<root>/<month>/<session>`. */
const MAX_DEPTH = 2

async function listDirs(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory()).map((entry) => join(dir, entry.name))
  } catch {
    return []
  }
}

async function hasFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

async function sizeOf(path: string): Promise<number> {
  try {
    return (await stat(path)).size
  } catch {
    return 0
  }
}

/** The unfinished sessions under the library folders, newest first. Never throws. */
export async function scanForRecoverable(roots: readonly string[]): Promise<RecoverableSession[]> {
  const found: RecoverableSession[] = []
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (await hasFile(join(dir, MANIFEST_FILE))) {
      const read = await readManifest(dir)
      if (read.ok && isUnfinishedState(read.manifest.state)) {
        const { video, audio } = read.manifest.tracks
        const bytes =
          (video ? await sizeOf(join(dir, video.file)) : 0) +
          (audio ? await sizeOf(join(dir, audio.file)) : 0)
        if (bytes > 0) found.push({ dir, manifest: read.manifest, bytes })
      }
      return
    }
    if (depth >= MAX_DEPTH) return
    for (const child of await listDirs(dir)) await visit(child, depth + 1)
  }
  for (const root of roots) await visit(root, 0)
  return found.sort((a, b) => b.manifest.startedAt - a.manifest.startedAt)
}

/** What the manifest says was recorded: last durable chunk minus the pauses. */
export function manifestDurationMs(manifest: Manifest): number {
  const end = manifest.lastChunkAt ?? manifest.updatedAt
  const paused = manifest.pauses.reduce(
    (total, pause) => total + Math.max(0, (pause.wallEnd ?? end) - pause.wallStart),
    0,
  )
  return Math.max(0, end - manifest.startedAt - paused)
}

/** Recovers one session. Throws only when nothing at all could be read (`CAP_E_FFMPEG_FAILED`). */
export async function recoverSession(
  session: RecoverableSession,
  deps: RecoveryDeps,
): Promise<RecoveryResult> {
  const log = deps.log ?? createLogger('capture.recovery')
  const { dir, manifest } = session
  const { video, audio } = manifest.tracks
  let videoPath: string | null = null
  let wavPath: string | null = null
  let durationMs = 0
  let truncated = false

  if (video && (await sizeOf(join(dir, video.file))) > 0) {
    const name = /h264|avc1/i.test(video.mimeType) ? 'video.mkv' : 'video.webm'
    try {
      const result = await deps.ffmpeg.recover({
        input: join(dir, video.file),
        output: join(dir, name),
      })
      videoPath = result.output
      durationMs = Math.max(durationMs, result.durationMs ?? 0)
      truncated ||= result.truncated === true
    } catch (error) {
      log.warn('The video of an interrupted recording could not be recovered', { err: error })
    }
  }
  if (audio && (await sizeOf(join(dir, audio.file))) > 0) {
    try {
      const result = await deps.ffmpeg.wav16k({
        input: join(dir, audio.file),
        output: join(dir, 'audio-16k.wav'),
      })
      if (result.durationMs !== 0) {
        wavPath = result.output
        durationMs = Math.max(durationMs, result.durationMs ?? 0)
      }
    } catch (error) {
      log.warn('The audio of an interrupted recording could not be recovered', { err: error })
    }
  }
  await rm(join(dir, MANIFEST_TMP_FILE), { force: true }).catch(() => undefined)

  if (videoPath === null && wavPath === null) {
    throw new KeyrecError('CAP_E_FFMPEG_FAILED', 'Nothing of the interrupted recording is readable')
  }
  if (durationMs === 0) durationMs = manifestDurationMs(manifest)
  const recoveredManifest = patchManifest(manifest, { state: 'recovered' })
  await writeManifest(dir, recoveredManifest)
  const recordingId = await registerRecording(deps.library?.(), {
    dir,
    manifest: recoveredManifest,
    filePath: videoPath ?? (wavPath as string),
    durationMs,
  })
  log.info('An interrupted recording was recovered', { durationMs, truncated })
  return { dir, recovered: true, videoPath, wavPath, durationMs, truncated, recordingId }
}

/** Scans and recovers every unfinished session. A session that fails is logged and left as is. */
export async function recoverAll(
  roots: readonly string[],
  deps: RecoveryDeps,
): Promise<RecoveryResult[]> {
  const log = deps.log ?? createLogger('capture.recovery')
  const results: RecoveryResult[] = []
  for (const session of await scanForRecoverable(roots)) {
    try {
      results.push(await recoverSession(session, deps))
    } catch (error) {
      log.error('An interrupted recording could not be recovered', { err: error })
      results.push({
        dir: session.dir,
        recovered: false,
        videoPath: null,
        wavPath: null,
        durationMs: 0,
        truncated: false,
        recordingId: null,
      })
    }
  }
  return results
}
