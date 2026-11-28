import { app } from 'electron'
import { runLifecycle } from './lifecycle'

// Entry point of the main process. It stays this small on purpose: nothing but ARCH-02 edits it,
// so every feature plugs in through a file in ./modules (contract and phases: ./lifecycle.ts).

// Sandbox every renderer whatever a window's own `sandbox` flag says. Electron only accepts this
// before `ready`.
app.enableSandbox()

// Vite resolves the glob at build time and bundles each match. A new file in ./modules needs no
// edit here. Test files and declaration files are not modules.
void runLifecycle(
  import.meta.glob<{ default?: unknown }>(
    ['./modules/*.ts', '!./modules/*.{test,spec}.ts', '!./modules/*.d.ts'],
    { eager: true },
  ),
)
