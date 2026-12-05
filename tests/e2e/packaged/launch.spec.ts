import { execFile, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ElectronApplication, Page } from '@playwright/test'
import { CONTENT_SECURITY_POLICY } from '../../../src/main/security/csp'
import { buildRegistry, expectedApiKeys } from '../../../src/shared/ipc/core'
import {
  PROTOCOL_VERSION,
  initMessageSchema,
  readyMessageSchema,
} from '../../../src/shared/utility/protocol'
import { expect, test } from '../fixtures/app'
import { TEST_SEAM_MARKER, launchEnv, localeEnv, repoRoot } from '../fixtures/build'
import { Run } from '../fixtures/launch'

// ARCH-19: the launch spec of the packaged pipeline (.github/workflows/e2e-packaged.yml). It runs the
// PACKAGED app, the one that electron-builder wrote and that a user would start, where
// tests/e2e/launch.spec.ts runs the app of this checkout through `electron out/main/index.js`. A
// package differs from that in ways that only a package can show: the code is in app.asar and the
// renderer is served from it, the native module is outside it, the fuses are flipped, and there are no
// test seams, because the production bundle has none. This is the harness. The full smoke of an
// installed build (install, record, update from N-1) is PKG-08, which adds its own specs next to this
// one.
//
// WHAT IT NEEDS. The `packaged` project of playwright.config.ts exists when KEYREC_E2E_EXECUTABLE
// names the executable of an unpacked build made with the e2e fuse profile. Playwright starts the
// app with `--inspect=0` and waits for the debugger to answer, and the release profile of
// build/afterPack-fuses.ts turns that flag off (EnableNodeCliInspectArguments), so a release build
// would time out in every test. The e2e profile keeps that one fuse on and every other fuse locked,
// the ASAR integrity pair included. The command, in bash and in PowerShell (the output folder keeps
// the build away from what a plain `npm run dist` writes to dist/):
//
//   KEYREC_FUSE_PROFILE=e2e npm run dist -- --dir -c.directories.output=dist-e2e
//   $env:KEYREC_FUSE_PROFILE = 'e2e'; npm run dist -- --dir '-c.directories.output=dist-e2e'
//
// macOS also needs `-c.mac.identity=- -c.mac.hardenedRuntime=false`: an arm64 build has to be signed
// to start at all, and the fuses were flipped after the signature of Electron's own binary. On a pull
// request electron-builder skips signing unless CSC_FOR_PULL_REQUEST=true (the workflow sets it: the
// signature is ad hoc and there is no secret to protect).
//
// The executables, relative to the checkout, are dist-e2e/win-unpacked/KEYREC.exe,
// dist-e2e/linux-unpacked/keyrec and dist-e2e/mac*/KEYREC.app/Contents/MacOS/KEYREC. The variable takes
// an ABSOLUTE path: the fixtures start the app with the working directory of the test, and a relative
// path would be looked up there. Then
//
//   KEYREC_E2E_EXECUTABLE=<absolute path> npx playwright test --project=packaged
//
// (`xvfb-run -a` in front of it on a Linux machine without a display). `npm run dist` builds out/ as
// a production bundle first, so `npm run build:test` has to run again before the next `npm run e2e`;
// someone who must not disturb another run in the checkout builds in a copy of it.
//
// HOW IT STARTS THE APP. Through the fixtures of TEST-03 (tests/e2e/fixtures/app.ts): `app`, `popup`
// and `userDataDir` work in the `packaged` project as they do in `e2e`, on a profile of the test's
// own, and the app is the production build, so there are no seams and no fake devices. What a test
// needs from the package itself (its asar, its resources folder) it reads from the files on disk.
//
// WHAT IT DOES
//   pre-flight  before any app starts: build/afterPack-fuses.ts --check <exe> --profile e2e (the nine
//               fuses and the digest of the asar), and the archive holds the app and every production
//               dependency, with the native module outside it. A build that fails this is not started:
//               a release build would hang every launch, and a missing dependency opens a modal error
//               dialog on the desktop of whoever runs the suite.
//   launch      the pop-up opens from the asar, the renderer is sandboxed and quiet, the app is the
//               packaged Electron of the pin, and it quits with exit code 0.
//   production  no test seam anywhere in the bundle, and none at run time.
//   bridge      `window.keyrec` has the key tree of the IPC contract and nothing of Node or Electron:
//               the sandboxed preload loads from the asar.
//   layout      what only a package has: the profile of the run, the unpacked native module, SQLite
//               working (the library answers over IPC), the app:// protocol answering from the archive
//               with the production CSP, and the log file.
//   utility     `utilityProcess.fork` works in the locked package, and every utility entry that the
//               bundle holds starts from INSIDE app.asar (the ARCH-13 note: "verify utility fork from
//               asar in packaged build").
//   tamper      a copy of the build with one digit of the asar header changed does not start. macOS
//               and Windows only: Electron checks the archive there and nowhere else.
//
// NOT ASSERTED, ON PURPOSE. That the pop-up is VISIBLE. It hides when it loses focus, which is right
// in the production build and makes the answer depend on what else the machine does (the test build of
// the e2e project switches that off, and this build has no switches to flip). The pop-up is there and
// it has mounted, and that is all that a window can be asked here.

// Names that a sandboxed renderer must not see on `window`: the same list as tests/e2e/launch.spec.ts.
const FORBIDDEN_GLOBALS = [
  'require',
  'module',
  'exports',
  'process',
  'Buffer',
  'global',
  'electron',
  'ipcRenderer',
]

/** How long a tampered build may take to end. It dies within about a second; a slow runner is slower. */
const TAMPERED_START_LIMIT_MS = 30_000

const real = (path: string): string => realpathSync.native(path)

// ---------------------------------------------------------------------------------------------
// The build under test
// ---------------------------------------------------------------------------------------------

/** KEYREC_E2E_EXECUTABLE: set by the pipeline, and what makes the `packaged` project exist. */
function executable(): string {
  const path = process.env.KEYREC_E2E_EXECUTABLE
  if (path === undefined || path === '') {
    throw new Error(
      'KEYREC_E2E_EXECUTABLE is not set. See the header of this file for the command.',
    )
  }
  if (!isAbsolute(path)) {
    throw new Error(
      `KEYREC_E2E_EXECUTABLE must be an absolute path, and it is "${path}". The fixtures start the app with the working directory of the test, so a relative path would be looked up there.`,
    )
  }
  return path
}

/** The `.app` folder of a macOS executable (`<x>.app/Contents/MacOS/<name>`), else `undefined`. */
function macBundleOf(path: string): string | undefined {
  return /^(.*\.app)[\\/]Contents[\\/]MacOS[\\/][^\\/]+$/u.exec(path)?.[1]
}

/** The folder of a build, which has to be copied whole to run the build from somewhere else. */
function buildRootOf(path: string): string {
  return macBundleOf(path) ?? dirname(path)
}

/** `process.resourcesPath` of that build: `<root>/resources`, or `<x>.app/Contents/Resources`. */
function resourcesOf(path: string): string {
  const bundle = macBundleOf(path)
  return bundle === undefined
    ? join(dirname(path), 'resources')
    : join(bundle, 'Contents', 'Resources')
}

// ---------------------------------------------------------------------------------------------
// app.asar, read from the outside
// ---------------------------------------------------------------------------------------------

interface AsarNode {
  readonly files?: Readonly<Record<string, AsarNode>>
  readonly size?: number
  readonly offset?: string
  readonly unpacked?: boolean
}

/**
 * The files of an `app.asar`: enough of the archive format to list them and read the packed ones.
 * Two size fields, then the header as a pickled JSON string (build/afterPack-fuses.ts reads it the
 * same way), then the files, each at an offset from the end of the header. That file cannot be
 * imported here: Playwright compiles specs to CommonJS, where the `import.meta` of a file is a syntax
 * error (tests/e2e/security/app-protocol.spec.ts says the same of src/main/security/protocol.ts).
 */
class Asar {
  private readonly bytes: Buffer
  private readonly root: AsarNode
  private readonly dataStart: number

  constructor(file: string) {
    this.bytes = readFileSync(file)
    const pickleSize = this.bytes.readUInt32LE(4)
    const length = this.bytes.readUInt32LE(8 + 4)
    this.root = JSON.parse(this.bytes.toString('utf8', 8 + 8, 8 + 8 + length)) as AsarNode
    this.dataStart = 8 + pickleSize
  }

  /** Every file of the archive, as a path with forward slashes. */
  files(): string[] {
    const found: string[] = []
    const visit = (node: AsarNode, prefix: string): void => {
      for (const [name, child] of Object.entries(node.files ?? {})) {
        const path = prefix === '' ? name : `${prefix}/${name}`
        if (child.files === undefined) found.push(path)
        else visit(child, path)
      }
    }
    visit(this.root, '')
    return found
  }

  /** The bytes of a file that is inside the archive. */
  read(path: string): Buffer {
    let node: AsarNode | undefined = this.root
    for (const part of path.split('/')) node = node?.files?.[part]
    if (node?.offset === undefined || node.size === undefined || node.unpacked === true) {
      throw new Error(`${path} is not a packed file of the archive`)
    }
    const start = this.dataStart + Number(node.offset)
    return this.bytes.subarray(start, start + node.size)
  }
}

// ---------------------------------------------------------------------------------------------
// Running Node and the build
// ---------------------------------------------------------------------------------------------

/** Runs Node on `args` and answers how it ended and what it printed. It never rejects. */
function runNode(args: readonly string[]): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      // The .ts tools of the repo have no "type" in package.json to go by, and say so on stderr.
      ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', ...args],
      // Inside the 60 s of a hook or a test, so that a hung child is reported by its own timeout.
      { cwd: repoRoot, encoding: 'utf8', timeout: 45_000 },
      (error, stdout, stderr) => {
        resolve({
          code: error === null ? 0 : typeof error.code === 'number' ? error.code : 1,
          output: `${stdout}${stderr}`,
        })
      },
    )
  })
}

interface StartOutcome {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
  readonly timedOut: boolean
  readonly output: string
  readonly ms: number
}

/**
 * Starts a program, waits for it to end and kills it, with everything it started, when it will not
 * within `limitMs`: an app that ignores the limit is a window on somebody's desktop.
 */
function startWithLimit(
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Record<string, string>; limitMs: number },
): Promise<StartOutcome> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // Its own process group on POSIX, so that one signal reaches Chromium's processes as well.
      detached: process.platform !== 'win32',
    })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => {
        output += chunk.toString()
      })
    }
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid === undefined) return
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
          stdio: 'ignore',
          windowsHide: true,
        })
      } else {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // The group has ended in the meantime.
        }
      }
    }, options.limitMs)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    // `exit`, not `close`: a child that outlives a killed parent would hold the pipes open.
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      // What the process printed last can still be on its way.
      setTimeout(() => {
        resolve({ code, signal, timedOut, output, ms: Date.now() - started })
      }, 200)
    })
  })
}

// ---------------------------------------------------------------------------------------------
// Utility processes, started from the main process of the app
// ---------------------------------------------------------------------------------------------

interface UtilityOutcome {
  /** The `ready` message, as the process sent it. */
  readonly ready: unknown
  /** What the process answered to `request`, when one was made. */
  readonly result: unknown
  /** How it ended after `shutdown`. */
  readonly exitCode: number
}

/**
 * Forks `modulePath` as a utility process of the app, sends it the `init` message of the wire
 * protocol (src/shared/utility/protocol.ts) with one end of a MessageChannelMain, and waits for
 * `ready`. With `request` it asks the process for that and returns what it answers. Then it sends
 * `shutdown` and waits for the exit. Everything happens in the main process of the app; a failure
 * comes back with what the process wrote to stderr.
 */
function startUtility(
  app: ElectronApplication,
  options: { modulePath: string; args?: readonly string[]; request?: string },
): Promise<UtilityOutcome> {
  const init = initMessageSchema.parse({
    kind: 'init',
    protocol: PROTOCOL_VERSION,
    name: 'e2e-ping',
    logLevel: 'error',
  })
  return app.evaluate(
    async ({ utilityProcess, MessageChannelMain }, { modulePath, args, request, init: first }) => {
      const { port1, port2 } = new MessageChannelMain()
      const child = utilityProcess.fork(modulePath, [...args], {
        serviceName: 'keyrec-e2e-ping',
        stdio: 'pipe',
      })
      let stderr = ''
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString()
      })
      const ended: { code: number | undefined } = { code: undefined }
      child.once('exit', (code) => {
        ended.code = code
      })
      const messages: Record<string, unknown>[] = []
      port1.on('message', (event) => {
        messages.push(event.data as Record<string, unknown>)
      })
      port1.start()

      const waitFor = async <T>(
        find: () => T | undefined,
        ms: number,
        what: string,
      ): Promise<T> => {
        const deadline = Date.now() + ms
        for (;;) {
          const found = find()
          if (found !== undefined) return found
          if (ended.code !== undefined) {
            throw new Error(
              `exited with code ${String(ended.code)} before ${what}. stderr: ${stderr}`,
            )
          }
          if (Date.now() > deadline) {
            throw new Error(`no ${what} within ${String(ms)} ms. stderr: ${stderr}`)
          }
          await new Promise((resolve) => setTimeout(resolve, 25))
        }
      }

      try {
        child.postMessage(first, [port2])
        const ready = await waitFor(
          () => messages.find((message) => message.kind === 'ready'),
          15_000,
          'the ready message',
        )
        let result: unknown
        if (request !== undefined) {
          port1.postMessage({ kind: 'request', id: 1, type: request })
          const answer = await waitFor(
            () => messages.find((m) => m.id === 1 && (m.kind === 'result' || m.kind === 'failure')),
            10_000,
            `the answer to ${request}`,
          )
          if (answer.kind === 'failure') {
            throw new Error(`${request} failed: ${JSON.stringify(answer.error)}`)
          }
          result = answer.value
        }
        port1.postMessage({ kind: 'shutdown' })
        return { ready, result, exitCode: await waitFor(() => ended.code, 5_000, 'the exit') }
      } finally {
        if (ended.code === undefined) child.kill()
      }
    },
    { modulePath: options.modulePath, args: options.args ?? [], request: options.request, init },
  )
}

/**
 * A utility process written for this test, which speaks the wire protocol like the runtime of
 * src/utility/runtime.ts does (the first message carries the channel, `ready` goes back, `shutdown`
 * ends it with exit code 0) and answers `ping` with the name that it reads from the package.json
 * INSIDE the asar, whose path is its first argument. Its own file is outside the archive.
 */
const PING_PROCESS = `'use strict'
const fs = require('node:fs')
const path = require('node:path')
const asar = process.argv[2]
process.parentPort.once('message', (event) => {
  const [port] = event.ports
  port.on('message', ({ data }) => {
    if (data.kind === 'request' && data.type === 'ping') {
      const { name, version } = JSON.parse(fs.readFileSync(path.join(asar, 'package.json'), 'utf8'))
      port.postMessage({
        kind: 'result',
        id: data.id,
        value: { pid: process.pid, name, version, runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null },
      })
    } else if (data.kind === 'shutdown') {
      process.exit(0)
    }
  })
  port.start()
  port.postMessage({ kind: 'ready', pid: process.pid, protocol: ${String(PROTOCOL_VERSION)} })
})
`

/**
 * The source files of the app that import a utility process entry (`import x from '.../index?modulePath'`).
 * electron-vite bundles each such entry into the build, and a build that lacks one is broken.
 */
function sourcesThatImportAUtilityEntry(): string[] {
  const root = join(repoRoot, 'src', 'main')
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(
      (file) =>
        file.endsWith('.ts') && !/(?:\.test|\.testkit|\.spec)\.ts$|^testing[\\/]/u.test(file),
    )
    .filter((file) =>
      /^import\s[^;]*\?modulePath['"]/mu.test(readFileSync(join(root, file), 'utf8')),
    )
}

// ---------------------------------------------------------------------------------------------
// window.keyrec
// ---------------------------------------------------------------------------------------------

// The key tree that the IPC contracts give `window.keyrec`. tests/e2e/launch.spec.ts has the same two
// helpers, written before this file existed. src/shared/ipc/index.ts collects the contracts with
// `import.meta.glob`, which only Vite has, so they are loaded by hand, with the same exclusions.
const loadFromHere = createRequire(__filename)

function contractKeyTree(): Record<string, string> {
  const dir = join(repoRoot, 'src', 'shared', 'ipc')
  const contracts: Record<string, unknown> = {}
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.ts') || /^(?:index|core)\.ts$|\.(?:test|spec|d)\.ts$/u.test(file)) continue
    contracts[`./${file}`] = (loadFromHere(join(dir, file)) as { contract?: unknown }).contract
  }
  const tree: Record<string, string> = {}
  for (const [namespace, keys] of Object.entries(expectedApiKeys(buildRegistry(contracts)))) {
    for (const key of keys) tree[`${namespace}.${key}`] = 'function'
  }
  return tree
}

/** `window.keyrec` as a key tree: every property path under it, mapped to its `typeof`. */
async function readKeyTree(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const tree: Record<string, string> = {}
    const visit = (value: unknown, path: string, depth: number): void => {
      if (typeof value !== 'object' || value === null || depth > 8) {
        tree[path] = typeof value
        return
      }
      for (const key of Object.getOwnPropertyNames(value)) {
        visit(Reflect.get(value, key), path === '' ? key : `${path}.${key}`, depth + 1)
      }
    }
    visit(Reflect.get(window, 'keyrec'), '', 0)
    return tree
  })
}

// ---------------------------------------------------------------------------------------------
// The tests
// ---------------------------------------------------------------------------------------------

// The pre-flight, before any app starts. A build that cannot start is not started: with the release
// fuse profile every launch would hang until its timeout, and with a dependency missing from the
// archive the app opens a modal error dialog ("Cannot find module ...") that stops the launch, and
// sits on the desktop of whoever runs the suite until someone closes it. A failure here fails the
// file at once and says why, with no window opened.
test.beforeAll(async () => {
  const path = executable()
  expect(existsSync(path), `${path} does not exist`).toBe(true)

  // The nine fuses and the digest of the asar, on the very build that the tests start. The pipeline
  // runs the same command in a step of its own.
  const check = await runNode([
    join(repoRoot, 'build', 'afterPack-fuses.ts'),
    '--check',
    path,
    '--profile',
    'e2e',
  ])
  expect(
    check.code,
    `${check.output}\nThe build was not made with KEYREC_FUSE_PROFILE=e2e (header of this file).`,
  ).toBe(0)

  // The archive holds the app and every production dependency, and the native module is outside it.
  const packed = new Set(new Asar(join(resourcesOf(path), 'app.asar')).files())
  const pin = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>
  }
  const missing = [
    'package.json',
    'out/main/index.js',
    'out/preload/index.js',
    'out/renderer/index.html',
    ...Object.keys(pin.dependencies).map((name) => `node_modules/${name}/package.json`),
  ].filter((file) => !packed.has(file))
  expect(
    missing,
    'files that app.asar should hold (a package made from a damaged node_modules?)',
  ).toEqual([])
  const prebuild = join(
    resourcesOf(path),
    'app.asar.unpacked',
    'node_modules',
    'better-sqlite3',
    'prebuilds',
    `${process.platform}-${process.arch}.node`,
  )
  expect(existsSync(prebuild), `${prebuild} is the native module of this machine`).toBe(true)
})

test('launches the packaged build and opens the pop-up', async ({ app, popup }) => {
  // The last step waits for the processes of the app to exit, which can take a while on a loaded
  // machine (see the app fixture).
  test.slow()
  // Taken now: Playwright's `app.process()` throws once the app has closed.
  const child = app.process()

  await test.step('the Vue app mounts from the archive', async () => {
    await expect(popup.locator('#app > *').first()).toBeAttached()
    // app:// is the protocol of ARCH-08. A page on file:// would have every IPC call rejected.
    await expect(popup).toHaveURL(/^app:\/\/keyrec\//u)
    // The theme plugin runs before the mount, so the body carries the theme that later tests read.
    await expect(popup.locator('body')).toHaveAttribute('data-theme', /^(?:light|dark)$/u)
  })

  await test.step('it is the packaged app that this run was told to start', async () => {
    const facts = await app.evaluate(({ app: electronApp }) => ({
      packaged: electronApp.isPackaged,
      executable: process.execPath,
      appPath: electronApp.getAppPath(),
      resourcesPath: process.resourcesPath,
      electron: process.versions.electron,
      version: electronApp.getVersion(),
    }))
    expect(facts.packaged).toBe(true)
    expect(real(facts.executable)).toBe(real(executable()))
    expect(real(facts.resourcesPath)).toBe(real(resourcesOf(executable())))
    // The code is in the archive, not in a folder next to it.
    expect(real(facts.appPath)).toBe(real(join(resourcesOf(executable()), 'app.asar')))

    const pin = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
      version: string
      devDependencies: Record<string, string>
    }
    expect(facts.electron).toBe(pin.devDependencies.electron)
    expect(facts.version).toBe(pin.version)
  })

  await test.step('the renderer is sandboxed', async () => {
    // Electron's own report of the OS-level sandbox. It is not reported on Linux.
    const flags = await app.evaluate(({ app: electronApp }) =>
      electronApp
        .getAppMetrics()
        .filter((metric) => metric.type === 'Tab')
        .map((metric) => metric.sandboxed),
    )
    expect(flags.length).toBeGreaterThan(0)
    if (process.platform !== 'linux') expect(flags).toEqual(flags.map(() => true))
  })

  await test.step('the renderer starts without errors', async () => {
    expect(await popup.pageErrors()).toEqual([])
    const consoleErrors = (await popup.consoleMessages())
      .filter((message) => message.type() === 'error')
      .map((message) => message.text())
    expect(consoleErrors).toEqual([])
  })

  await test.step('the app quits cleanly', async () => {
    await app.close()
    expect(child.exitCode).toBe(0)
  })
})

test('is the production build: no test seam in the bundle, none at run time', async ({ app }) => {
  // What is in the archive. A build made with `build:test` carries the marker in out/main
  // (tests/unit/testing/build.test.ts holds the production bundle to the other half of this).
  const asar = new Asar(join(resourcesOf(executable()), 'app.asar'))
  // The reader returns what is in the archive: without this, "no marker" could be an empty read.
  expect(JSON.parse(asar.read('package.json').toString('utf8'))).toMatchObject({
    name: 'keyrec',
    main: './out/main/index.js',
  })
  const bundle = asar.files().filter((file) => /^out\/main\/.+\.js$/u.test(file))
  expect(bundle, 'out/main of the archive holds the main bundle').toContain('out/main/index.js')
  const seamed = bundle.filter((file) => asar.read(file).includes(TEST_SEAM_MARKER))
  expect(seamed, `these files of the archive carry ${TEST_SEAM_MARKER}`).toEqual([])

  // What the running app does. The fake devices and the fake permission prompt are Chromium
  // switches that only a test run adds.
  const running = await app.evaluate(({ app: electronApp }) => ({
    bridge: typeof globalThis.__keyrecTest,
    fakeDevices: electronApp.commandLine.hasSwitch('use-fake-device-for-media-stream'),
    fakePrompt: electronApp.commandLine.hasSwitch('use-fake-ui-for-media-stream'),
    fakeAudio: electronApp.commandLine.hasSwitch('use-file-for-fake-audio-capture'),
    fakeVideo: electronApp.commandLine.hasSwitch('use-file-for-fake-video-capture'),
  }))
  expect(running).toEqual({
    bridge: 'undefined',
    fakeDevices: false,
    fakePrompt: false,
    fakeAudio: false,
    fakeVideo: false,
  })
})

test('exposes window.keyrec as the IPC contract defines it, and nothing from Node or Electron', async ({
  popup,
}) => {
  // The preload is a file of the archive too, and a sandboxed one: if it did not load, there would be
  // no bridge and the page would be dead, with every other check here still green.
  expect(await popup.evaluate(() => typeof Reflect.get(window, 'keyrec'))).toBe('object')
  expect(await readKeyTree(popup)).toEqual(contractKeyTree())

  const leaked = await popup.evaluate(
    (names) => names.filter((name) => name in window),
    FORBIDDEN_GLOBALS,
  )
  expect(leaked).toEqual([])
})

test('runs from its package: the profile, the native module, the library, the protocol, the log', async ({
  app,
  popup,
  userDataDir,
}) => {
  const facts = await app.evaluate(({ app: electronApp }) => ({
    userData: electronApp.getPath('userData'),
    logs: electronApp.getPath('logs'),
  }))

  await test.step('the profile is the one the test gave it', () => {
    // --user-data-dir reaches the packaged app: it must never touch the profile of whoever runs this.
    expect(real(facts.userData)).toBe(real(userDataDir))
  })

  await test.step('better-sqlite3 loads from outside the archive', async () => {
    // The pre-flight has seen the file. The library opens its database when the app is ready and
    // answers over IPC, so a native module that did not load would show up here as an error, not as an
    // empty list.
    const library = await popup.evaluate(() =>
      (
        Reflect.get(window, 'keyrec') as {
          library: { list(request: { limit: number }): Promise<unknown> }
        }
      ).library.list({ limit: 5 }),
    )
    expect(library).toEqual({ items: [], total: 0, totalCount: 0, totalBytes: 0 })
    expect(existsSync(join(facts.userData, 'library.db'))).toBe(true)
  })

  await test.step('app:// answers from the archive with the production policy', async () => {
    // From the main process, where the headers of a response can be read (a page cannot read them).
    const response = await app.evaluate(async ({ net }) => {
      const answer = await net.fetch('app://keyrec/index.html')
      return {
        status: answer.status,
        type: answer.headers.get('content-type'),
        policy: answer.headers.get('content-security-policy'),
        html: await answer.text(),
      }
    })
    expect(response.status).toBe(200)
    expect(response.type).toContain('text/html')
    expect(response.policy).toBe(CONTENT_SECURITY_POLICY)
    expect(response.html).toContain('id="app"')
  })

  await test.step('the log is written, and says that this is a package', async () => {
    // The last session record: on macOS the log folder is ~/Library/Logs, shared by every run.
    const file = join(facts.logs, 'keyrec.log')
    const sessionRecord = (): string | undefined =>
      existsSync(file)
        ? readFileSync(file, 'utf8')
            .split('\n')
            .findLast((line) => line.includes('"Logging started"'))
        : undefined
    await expect
      .poll(sessionRecord, { message: `${file} should hold the session record` })
      .toBeDefined()
    const record = JSON.parse(sessionRecord() ?? '{}') as { data?: Record<string, unknown> }
    expect(record.data).toMatchObject({ packaged: true, platform: process.platform })
  })
})

test('forks utility processes, and starts the ones of the bundle from inside the archive', async ({
  app,
  workDir,
}) => {
  const archive = join(resourcesOf(executable()), 'app.asar')

  await test.step('a utility process of the locked package answers over its channel', async () => {
    // RunAsNode is off in a package, so child_process.fork is not available and utilityProcess is the
    // way to run Node code beside the app (the ARCH-13 and ARCH-16 notes). This process lives outside
    // the archive and reads a file from inside it: a utility process has to see the archive too.
    const script = join(workDir, 'ping-process.cjs')
    await writeFile(script, PING_PROCESS)
    const outcome = await startUtility(app, {
      modulePath: script,
      args: [archive],
      request: 'ping',
    })
    expect(readyMessageSchema.parse(outcome.ready).protocol).toBe(PROTOCOL_VERSION)
    expect(outcome.result).toMatchObject({ name: 'keyrec', runAsNode: null })
    expect(outcome.exitCode).toBe(0)
  })

  await test.step('every utility entry of the bundle starts from inside app.asar', async () => {
    // electron-vite writes an entry that main imports with `?modulePath` as a file of its own in
    // out/main/chunks, and the runtime that every entry calls (src/utility/runtime.ts) is the only
    // code that names `parentPort`. A fork of that path goes through the archive.
    const asar = new Asar(archive)
    const entries = asar
      .files()
      .filter((file) => /^out\/main\/chunks\/[^/]+\.js$/u.test(file))
      .filter((file) => asar.read(file).includes('parentPort'))
    const importers = sourcesThatImportAUtilityEntry()

    if (importers.length > 0) {
      expect(
        entries,
        `src/main imports a utility entry with ?modulePath (${importers.join(', ')}), so out/main/chunks of the archive must hold it`,
      ).not.toEqual([])
    } else if (entries.length === 0) {
      // Nothing in main imports an entry yet (the transcriber of ARCH-13 is a stub that TRX-09 and
      // TRX-10 wire in), so there is nothing to start. The check wakes up with the first import.
      test.info().annotations.push({
        type: 'dormant',
        description: 'no utility process entry in this build yet; the check starts with the first',
      })
    }

    for (const entry of entries) {
      const outcome = await startUtility(app, { modulePath: join(archive, ...entry.split('/')) })
      expect(readyMessageSchema.parse(outcome.ready).protocol, entry).toBe(PROTOCOL_VERSION)
      expect(outcome.exitCode, `${entry} ends with exit code 0 when told to shut down`).toBe(0)
    }
  })
})

test('does not start when the header of its asar was changed', async ({ workDir }, testInfo) => {
  // Electron checks the archive against the digest that electron-builder embedded: in Info.plist on
  // macOS and in a resource of the .exe on Windows. There is nothing to check on Linux.
  test.skip(
    process.platform === 'linux',
    'Electron checks the integrity of the asar on macOS and Windows only',
  )
  test.slow()
  const original = executable()
  const source = buildRootOf(original)

  // On a COPY of the build: the one in KEYREC_E2E_EXECUTABLE is what the other specs of the pipeline
  // start (PKG-08 adds some), and a crash half way through a test must not leave it damaged. The copy
  // keeps the name of the folder (macOS wants the .app) and lives outside `workDir`, whose content a
  // failed test keeps as an artifact: 300 MB of Electron is not one.
  const copyRoot = await mkdtemp(join(tmpdir(), 'keyrec-e2e-tamper-'))
  const copy = join(copyRoot, basename(source))
  const copiedExecutable = join(copy, relative(source, original))
  const copiedAsar = join(resourcesOf(copiedExecutable), 'app.asar')

  try {
    await cp(source, copy, { recursive: true, verbatimSymlinks: true })

    await test.step('the copy starts, so that what follows is the change and nothing else', async () => {
      const profile = join(workDir, 'profile-of-the-copy')
      await mkdir(profile)
      const run = await Run.launch({
        index: 1,
        userDataDir: profile,
        workDir,
        testConfig: undefined,
        locale: 'en-US',
        colorScheme: 'light',
        reducedMotion: 'reduce',
        timezoneId: undefined,
        executablePath: copiedExecutable,
        tracing: false,
      })
      try {
        await run.popup()
      } finally {
        await run.close()
      }
    })

    const changed = await test.step('one digit of a file hash in the header changes', async () => {
      // build/afterPack-fuses.ts cannot be imported (see Asar above), so Node loads it: a .ts file
      // runs as it is on the Node that the repo requires.
      const script = `import(${JSON.stringify(
        pathToFileURL(join(repoRoot, 'build', 'afterPack-fuses.ts')).href,
      )}).then((tool) => { console.log(JSON.stringify(tool.tamperAsarHeader(process.argv[1]))) })`
      const tampered = await runNode(['-e', script, copiedAsar])
      expect(tampered.code, tampered.output).toBe(0)
      const change = JSON.parse(tampered.output.trim().split('\n').pop() ?? '{}') as {
        before: string
        after: string
      }
      expect(change.after).not.toBe(change.before)
      return change
    })

    await test.step('and the app is gone within seconds, without a window', async () => {
      const profile = join(workDir, 'profile-of-the-change')
      await mkdir(profile)
      const outcome = await startWithLimit(copiedExecutable, [`--user-data-dir=${profile}`], {
        cwd: workDir,
        env: launchEnv(localeEnv('en-US')),
        limitMs: TAMPERED_START_LIMIT_MS,
      })
      await testInfo.attach('tampered-start.txt', {
        body: `digit ${changed.before} -> ${changed.after}\nended after ${String(outcome.ms)} ms, code ${String(outcome.code)}, signal ${String(outcome.signal)}\n${outcome.output}`,
        contentType: 'text/plain',
      })
      expect(
        outcome.timedOut,
        `the app was still running after ${String(TAMPERED_START_LIMIT_MS)} ms: the integrity check did not stop it\n${outcome.output}`,
      ).toBe(false)
      // A crash, whichever way the OS tells it: a non-zero code (Windows: 0x80000003) or a signal.
      expect(outcome.code !== 0 || outcome.signal !== null).toBe(true)
      // The message of Electron's own check, which is one piece of code for both OSes. It was
      // measured on Windows; the macOS run has not been seen yet, so only Windows insists on it.
      if (process.platform === 'win32') {
        expect(outcome.output).toMatch(/Integrity check failed for asar archive/u)
      }
    })
  } finally {
    await rm(copyRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
      () => undefined,
    )
  }
})
