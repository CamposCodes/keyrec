import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { repoRoot } from './build'

// Runs once, before the first test of a `playwright test` run (playwright.config.ts, `globalSetup`).
//
// The fake camera and screen of an E2E run is a 31 MB video that is too big to commit, so it is made
// on demand (tests/fixtures/README.md, scripts/test-fixtures/gen-media.mjs). The app hands it to
// Chromium when it starts, in a test run (src/main/testing/early.ts): a video that is missing then
// gives Chromium's own pattern, with no error, and a test of the picture fails for a reason that is
// hard to see. So the file is there before any app starts, and it is the one the catalog describes:
// the command writes a missing file, checks one that exists against the catalog, and never overwrites
// one that differs.
//
// It runs here and not in a worker fixture, because two workers that find the file missing would both
// write it, and one of them could start an app on the half of it that the other has written. It runs
// the command of the README as a process, not as an import: the generator is an ES module that reads
// `import.meta`, and Playwright compiles every file under the repository to CommonJS.

/** The generated files of tests/fixtures/catalog.json that the E2E runs hand to Chromium. */
const NEEDED = ['media/tone-1k-minus20dbfs-48k.wav', 'media/bars-640x360-30.y4m']

export default function globalSetup(): void {
  const script = join(repoRoot, 'scripts', 'test-fixtures', 'gen-media.mjs')
  const result = spawnSync(process.execPath, [script, ...NEEDED], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  if (result.status !== 0) {
    throw new Error(
      `The fixtures of the E2E runs are not as the catalog says:\n${result.stdout}${result.stderr}${result.error?.message ?? ''}\nDelete the file to have it generated again, or run "node scripts/test-fixtures/gen-media.mjs --update" after changing a generator.`,
    )
  }
}
