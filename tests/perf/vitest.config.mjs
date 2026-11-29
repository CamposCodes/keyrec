import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

// The perf suite of tests/perf (docs/plan/05-test-strategy.md section 11). It is not part of
// `npm test`: a timing assertion on a busy machine is a flaky gate, and perf results are
// trend-tracked, not a required check. Run it on its own, from the repository root:
//
//   npx vitest run --config tests/perf/vitest.config.mjs
//
// A perf test is named `<thing>.perf.test.ts`. The main config (vitest.config.mts, TEST-01) has no
// project for this folder on purpose (tests/unit/vitest-config.test.ts pins its include globs), so
// this file is the whole setup: the Vue plugin, jsdom, and a long timeout. TEST-06 and TEST-09 are
// the owners to wire it into the nightly workflow and to add the Playwright half (real frames in the
// Electron window).
export default defineConfig({
  plugins: [vue()],
  test: {
    name: 'perf',
    globals: true,
    environment: 'jsdom',
    include: ['tests/perf/**/*.perf.test.ts'],
    testTimeout: 60_000,
  },
})
