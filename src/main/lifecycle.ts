import { app, dialog } from 'electron'
import { createLogger } from './log/logger'

/**
 * Contract for the files in `src/main/modules/`. `src/main/index.ts` loads every one of them, so a
 * feature adds its main-process wiring by adding a file there and never edits the entry point.
 *
 *   // src/main/modules/example.ts
 *   import { defineModule } from '../lifecycle'
 *   export default defineModule({
 *     name: 'example',
 *     ready() { ... },
 *   })
 *
 * Hooks run in this order, each phase finishing for every module before the next one starts:
 *
 *   init     before `app` is ready, synchronous. For what Electron only accepts before `ready`:
 *            protocol.registerSchemesAsPrivileged, app.commandLine.appendSwitch, app.setPath,
 *            app.requestSingleInstanceLock.
 *   ready    after `app` is ready and before any window exists. Sessions, protocol handlers, IPC
 *            handlers and services go here, so that a window never loads without them.
 *   start    after every module's `ready`. Windows, the tray and global shortcuts go here.
 *   dispose  on `will-quit`, in reverse order. Async work is awaited (5 s in total).
 *
 * Inside a phase, modules run by ascending `order` (default 100), then by `name`. Give a module
 * an `order` only when it has to come before or after the others of its phase.
 *
 * A hook that throws stops the app (exit code 1) rather than leaving it half set up, because a
 * security module that failed to load must not be skipped silently.
 */
export interface MainModule {
  /** Unique across modules. Used in error messages and as the tie-breaker for ordering. */
  readonly name: string
  readonly order?: number
  init?(): void
  ready?(): void | Promise<void>
  start?(): void | Promise<void>
  dispose?(): void | Promise<void>
}

/** Identity helper that type-checks a module declaration. */
export function defineModule(module: MainModule): MainModule {
  return module
}

export const DEFAULT_ORDER = 100

/** Total time the `dispose` hooks get before the app quits without waiting for them. */
export const DISPOSE_TIMEOUT_MS = 5_000

type Phase = 'init' | 'ready' | 'start'

function isMainModule(value: unknown): value is MainModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof value.name === 'string' &&
    value.name !== ''
  )
}

function compareModules(a: MainModule, b: MainModule): number {
  const byOrder = (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER)
  if (byOrder !== 0) return byOrder
  if (a.name === b.name) return 0
  return a.name < b.name ? -1 : 1
}

/**
 * Validates the result of `import.meta.glob('./modules/*.ts', { eager: true })` and returns the
 * modules in execution order. Throws on a file that does not default-export a module, and on
 * duplicate names, so that a mistake shows up at the first launch.
 */
export function collectModules(
  files: Readonly<Record<string, { default?: unknown }>>,
): MainModule[] {
  const modules: MainModule[] = []
  const names = new Set<string>()
  for (const [file, exported] of Object.entries(files)) {
    const candidate = exported.default
    if (!isMainModule(candidate)) {
      throw new Error(
        `${file}: the default export must be a main-process module: export default defineModule({ name, ... })`,
      )
    }
    if (names.has(candidate.name)) {
      throw new Error(`${file}: another module is already called "${candidate.name}"`)
    }
    names.add(candidate.name)
    modules.push(candidate)
  }
  return modules.sort(compareModules)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// Failures of the lifecycle go to the log (ARCH-20) and to stderr: the log keeps them for a report,
// and stderr still says something when the log file never opened (a failure before `startLogging`).
const log = createLogger('lifecycle')

function fail(error: unknown): void {
  log.error('Startup failed', { err: error })
  console.error('[keyrec] startup failed:', error)
  // Only end users get a dialog. A modal box would hang a headless dev or CI run.
  if (app.isPackaged) dialog.showErrorBox('KEYREC could not start', messageOf(error))
  app.exit(1)
}

async function disposeAll(modules: readonly MainModule[]): Promise<void> {
  const run = (async (): Promise<void> => {
    for (const module of modules) {
      try {
        await module.dispose?.()
      } catch (error) {
        log.error('A module failed to dispose', { module: module.name, err: error })
        console.error(`[keyrec] module "${module.name}" failed to dispose:`, error)
      }
    }
  })()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      log.error('Dispose is still running: quitting anyway', { timeoutMs: DISPOSE_TIMEOUT_MS })
      console.error(
        `[keyrec] dispose still running after ${DISPOSE_TIMEOUT_MS} ms, quitting anyway`,
      )
      resolve()
    }, DISPOSE_TIMEOUT_MS)
  })
  try {
    await Promise.race([run, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Holds the quit while the modules' `dispose` hooks run, then exits. `app.exit()` is used for the
 * final step because a second `app.quit()` would emit `before-quit` again.
 */
function registerDispose(modules: readonly MainModule[]): void {
  const disposable = modules.filter((module) => module.dispose !== undefined).reverse()
  if (disposable.length === 0) return
  let finished = false
  let running: Promise<void> | undefined
  app.on('will-quit', (event) => {
    if (finished) return
    event.preventDefault()
    running ??= disposeAll(disposable).finally(() => {
      finished = true
      app.exit(0)
    })
  })
}

function runSync(module: MainModule, phase: 'init'): void {
  try {
    module[phase]?.()
  } catch (cause) {
    throw new Error(`module "${module.name}" failed in ${phase}: ${messageOf(cause)}`, { cause })
  }
}

async function runAsync(module: MainModule, phase: Exclude<Phase, 'init'>): Promise<void> {
  try {
    await module[phase]?.()
  } catch (cause) {
    throw new Error(`module "${module.name}" failed in ${phase}: ${messageOf(cause)}`, { cause })
  }
}

/**
 * Validates the modules found by the glob in index.ts and runs them through their phases. Any
 * error, including an invalid module file, stops the app instead of throwing out of the entry
 * point, where Electron would show its own blocking error dialog.
 */
export async function runLifecycle(
  files: Readonly<Record<string, { default?: unknown }>>,
): Promise<void> {
  try {
    const modules = collectModules(files)
    registerDispose(modules)
    // `init` stays a plain synchronous loop, so it cannot fall behind the `ready` event.
    for (const module of modules) runSync(module, 'init')
    await app.whenReady()
    for (const module of modules) await runAsync(module, 'ready')
    for (const module of modules) await runAsync(module, 'start')
  } catch (error) {
    fail(error)
  }
}
