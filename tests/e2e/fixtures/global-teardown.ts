import { killLeftovers, removeRunFolders } from './processes'

// Runs once, after the last worker of a `playwright test` run has exited, also when the run failed,
// timed out or was interrupted (playwright.config.ts, `globalTeardown`). The fixtures close every app
// they start, so this is the safety net: it kills the Electron processes that the run left behind and
// removes the temp folders that no fixture got to remove (tests/e2e/fixtures/processes.ts says which).

export default async function globalTeardown(): Promise<void> {
  const killed = killLeftovers()
  if (killed > 0) {
    console.warn(`Global teardown: killed ${String(killed)} Electron process(es) left by the run.`)
  }
  await removeRunFolders()
}
