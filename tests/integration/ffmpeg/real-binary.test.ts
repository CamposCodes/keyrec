import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import ffmpegPin from '../../../resources/ffmpeg/VERSION.json'
import { parsePin, parseVersionOutput } from '../../../scripts/fetch-ffmpeg.mjs'
import {
  buildFfmpegSpawn,
  createFfmpegLocator,
  ffmpegTargetKey,
  type FfmpegLaunch,
} from '../../../src/main/ffmpeg/locate'
import { createMemoryLogger } from '../../../src/main/log'

// The real ffmpeg and ffprobe of this machine (CAP-02): the acceptance criteria "-version runs" and "no
// --enable-gpl", run against the files that `npm run fetch:ffmpeg` installed (or that the package of an
// app holds, see KEYREC_FFMPEG_REAL_ROOT). Tagged `real-binary`: it only runs with KEYREC_REAL_BINARY=1 or
// `--tags-filter real-binary`, which is how the nightly workflow runs it after fetching the binaries.
// The same checks without the files are in scripts/fetch-ffmpeg.test.ts and src/main/ffmpeg/locate.test.ts.

const repoRoot = join(import.meta.dirname, '..', '..', '..')

function run(
  launch: FfmpegLaunch,
  args: string[],
): { status: number | null; stdout: string; stderr: string } {
  const spawn = buildFfmpegSpawn(launch, args)
  const result = spawnSync(spawn.command, spawn.args, {
    cwd: spawn.cwd,
    env: spawn.env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe('the bundled ffmpeg and ffprobe', () => {
  // KEYREC_FFMPEG_REAL_ROOT names another folder that holds <platform>-<arch>/, for example the
  // resources/bin of a built package.
  it(
    'run from the folder of this machine, and are the pinned LGPL build',
    { tags: ['real-binary'] },
    async () => {
      const root = process.env.KEYREC_FFMPEG_REAL_ROOT ?? join(repoRoot, 'resources', 'bin')
      const memory = createMemoryLogger('test')
      const found = await createFfmpegLocator({ root, log: memory.logger }).locate()
      const target = ffmpegTargetKey(process.platform, process.arch)
      const platform = parsePin(ffmpegPin).platforms[target]
      if (platform?.available !== true) throw new Error(`the pin has no build for ${target}`)

      for (const tool of ['ffmpeg', 'ffprobe'] as const) {
        const version = run(found[tool].launch, ['-version'])

        expect(version.status, `${tool} -version`).toBe(0)
        const info = parseVersionOutput(version.stdout)
        expect(info.tool).toBe(tool)
        expect(info.version).toBe(platform.embeddedVersion)
        expect(info.configuration).toBe(platform.configureLine)
        // No GPL part and no non-redistributable part: the "no --enable-gpl" criterion of CAP-02.
        expect(info.configuration).not.toMatch(/--enable-(gpl|nonfree)/)
        expect(info.configuration).toContain('--enable-version3')
      }

      // ffmpeg itself says under which licence it runs: the Lesser GPL, version 3 or later.
      const licence = run(found.ffmpeg.launch, ['-hide_banner', '-L'])
      expect(licence.status).toBe(0)
      expect(licence.stdout).toMatch(/GNU Lesser General Public License/)
      expect(licence.stdout).toMatch(/either version 3 of the License/)
      expect(memory.records.filter((record) => record.level === 'warn')).toEqual([])
    },
  )
})
