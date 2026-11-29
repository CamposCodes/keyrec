import { app } from 'electron'
import { defineModule } from '../lifecycle'
import { prepareTestRun, type TestRun } from '../testing/early'
import type { TestSession } from '../testing/install'

// Test seams (TEST-02, docs/plan/05-test-strategy.md, sections 5.1 and 5.2). The code is in
// src/main/testing, and it exists only in a build made with `electron-vite build --mode test`
// (`npm run build:test`, which `npm run e2e` runs first). Even there nothing happens unless the app
// is started with `KEYREC_TEST_CONFIG=<a JSON file>`: the file is how an E2E test says what to fake.
//
// How it stays out of a production build. `import.meta.env.MODE` is replaced by the mode of the
// build, so in `npm run build` each condition below reads `"production" === "test"`, the bundler
// drops what it guards, and with it the only references to src/main/testing. The later phase is
// loaded with `import()` inside the condition, so that it is not bundled either; the early phase
// (./testing/early.ts) is imported at the top, and holds no top-level code, so it falls away when
// unused. tests/unit/testing/build.test.ts builds both ways and fails if any of it is left in the
// production bundle. Keep every use of src/main/testing inside such a condition.
//
// The lowest `order` of all modules, so that the profile, the log folder and the fake devices are set
// in `init`, and the seams are in place in `ready`, before any other module's hook runs.
let run: TestRun | undefined
let session: TestSession | undefined

export default defineModule({
  name: 'testing',
  order: -2000,

  init() {
    if (import.meta.env.MODE === 'test') {
      run = prepareTestRun({ app, env: process.env })
    }
  },

  async ready() {
    if (import.meta.env.MODE === 'test') {
      if (run !== undefined) {
        const { installOnElectron } = await import('../testing/install')
        session = await installOnElectron(run)
      }
    }
  },

  dispose() {
    if (import.meta.env.MODE === 'test') {
      session?.dispose()
      session = undefined
    }
  },
})
