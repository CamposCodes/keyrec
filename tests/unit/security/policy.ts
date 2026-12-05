// The security policy of KEYREC as data (ARCH-18). tests/unit/security/*.test.ts check the code against
// it, and this file is the one place to read what the code may do.
//
// Every table here is an allowlist, and an allowlist is a decision: a file that is not named may not do
// the thing. When a task needs one more entry, it files a change request to ARCH-18 (docs/plan/
// CHANGE-REQUESTS.md) instead of editing this file, so that the entry is reviewed on its own, with its
// reason, and not slipped in beside the feature that needs it. A table that grows without a reason in
// the entry is a table that nobody reads.
//
// What is scanned. Only code that ships in the packaged app: src/** without tests (`*.test.ts`,
// `*.spec.ts`), their support code (`*.testkit.ts`) and without src/main/testing/**. The test seams of
// TEST-02 (src/main/testing) wrap `shell.openExternal`, `session.setDisplayMediaRequestHandler`,
// `desktopCapturer` and others on purpose, and they exist only in a build made in test mode, which
// tests/unit/testing/build.test.ts proves; they are outside every scan (CHANGE-REQUESTS "From
// TEST-02"). scripts/ and build/ run on a developer's machine or a CI runner, never in the app.

/** Folders (with a trailing slash) that no scan looks into, and why. */
export const NOT_SCANNED: readonly { readonly prefix: string; readonly why: string }[] = [
  {
    prefix: 'src/main/testing/',
    why: 'TEST-02 test seams: compiled in test mode only, and they wrap the very APIs that the scans guard. tests/unit/testing/build.test.ts keeps them out of a production build.',
  },
]

// ---------------------------------------------------------------------------------------------------
// The checklist of docs/plan/01-architecture-security.md section 4, which docs/plan/05 section 4.4 names
// SEC-01 to SEC-19 (item N is SEC-NN). checklist.test.ts fails when an item has no named test.
// ---------------------------------------------------------------------------------------------------

export interface ChecklistItem {
  readonly id: string
  readonly control: string
}

export const CHECKLIST: readonly ChecklistItem[] = [
  { id: 'SEC-01', control: 'Load only secure, local content (app://, no file://, no remote)' },
  { id: 'SEC-02', control: 'nodeIntegration off' },
  { id: 'SEC-03', control: 'contextIsolation on' },
  { id: 'SEC-04', control: 'Sandbox on every renderer, and app.enableSandbox()' },
  { id: 'SEC-05', control: 'Permission handlers: media and display-capture, app origin only' },
  { id: 'SEC-06', control: 'webSecurity never disabled' },
  { id: 'SEC-07', control: 'Content-Security-Policy header' },
  { id: 'SEC-08', control: 'No allowRunningInsecureContent' },
  { id: 'SEC-09', control: 'No experimental features' },
  { id: 'SEC-10', control: 'No enableBlinkFeatures' },
  { id: 'SEC-11', control: '<webview> never attached' },
  { id: 'SEC-12', control: 'Navigation denied unless the target is the app origin' },
  { id: 'SEC-13', control: 'New windows denied, vetted https links go to the system browser' },
  { id: 'SEC-14', control: 'shell.openExternal and openPath: vetted https, files KEYREC wrote' },
  { id: 'SEC-15', control: 'Current Electron' },
  { id: 'SEC-16', control: 'Validate IPC senders' },
  { id: 'SEC-17', control: 'Custom protocol instead of file://' },
  { id: 'SEC-18', control: 'Fuses' },
  { id: 'SEC-19', control: 'Never expose ipcRenderer' },
]

// ---------------------------------------------------------------------------------------------------
// Decisions that tests restate, so that a change to the code alone cannot pass
// ---------------------------------------------------------------------------------------------------

/** docs/plan/01 section 4, item 7: the production policy, as the plan words it. */
export const EXPECTED_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
  "media-src 'self' blob: mediastream:; connect-src 'self'; font-src 'self'; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors 'none'"

/** docs/plan/00-decisions.md, 2026-11-28: "Links externos: so github.com por enquanto". */
export const EXPECTED_EXTERNAL_HOSTS: readonly string[] = ['github.com']

/** docs/plan/01 section 4, item 5: the only permissions a page of the app may use. */
export const EXPECTED_PERMISSIONS: readonly string[] = ['display-capture', 'media']

/** docs/plan/01 section 4, item 18, with the fuse that came after the plan (WasmTrapHandlers). */
export const EXPECTED_RELEASE_FUSES: Readonly<Record<string, boolean>> = {
  RunAsNode: false,
  EnableCookieEncryption: true,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
  LoadBrowserProcessSpecificV8Snapshot: false,
  GrantFileProtocolExtraPrivileges: false,
  WasmTrapHandlers: true,
}

/** docs/plan/01 section 1: the Electron major of the plan. A pin below it is a downgrade. */
export const ELECTRON_BASELINE_MAJOR = 45

// ---------------------------------------------------------------------------------------------------
// Guarded Electron exports: who may touch them (aliases, destructuring and subclasses included)
// ---------------------------------------------------------------------------------------------------

export interface Allowed {
  /** A file, or a folder when it ends with a slash. */
  readonly file: string
  /** `members` rules only: what the file may read from the export. */
  readonly members?: readonly string[]
  readonly reason: string
  /**
   * `members` rules only. The file does not call `shell` itself: it hands the whole object to a
   * narrow interface that it declares (`() => shell` typed `ShellActions`), and the members are then
   * called through that type. The scan holds the file to it: the interface must list exactly
   * `members`, and the object may be handed on `count` times and no more.
   */
  readonly handedOn?: { readonly typeName: string; readonly count: number }
  /**
   * A file that a task of the backlog has not written yet. It is allowed in advance and is not
   * required to exist. Delete the flag when the file lands.
   */
  readonly planned?: true
}

/**
 * `constructor`  `new X`, `extends X` and every other way to get an instance are refused outside
 *                `allowed` (the file may construct, and only `BrowserWindow`). Static members
 *                (`BrowserWindow.getAllWindows()`), `instanceof` and types are fine everywhere.
 * `any-use`      Any value use is refused outside `allowed`.
 * `members`      Only the members named in `allowed` may be read, in the files named there, and the
 *                export may not be passed around or destructured anywhere.
 */
export type ExportMode = 'constructor' | 'any-use' | 'members'

export interface ExportRule {
  readonly export: string
  readonly mode: ExportMode
  readonly allowed: readonly Allowed[]
  /** The checklist items this rule protects. */
  readonly ids: readonly string[]
  readonly why: string
}

const WINDOW_REASON =
  'A window is made by createWindow() in src/main/windows/factory.ts, which pins every webPreference (ARCH-07). eslint.config.js bans `new BrowserWindow` by name, which an import alias, a subclass or a computed member gets around; this does not.'

const FACTORY: Allowed = {
  file: 'src/main/windows/factory.ts',
  reason: 'The window factory: the one place that builds a window (ARCH-07).',
}

const UTILITY_FOLDER: Allowed = {
  file: 'src/main/utility/',
  reason:
    'The utility process spawner (ARCH-13): it owns the MessagePort channel, the restart policy and the log forwarding.',
}

export const EXPORT_RULES: readonly ExportRule[] = [
  {
    export: 'BrowserWindow',
    mode: 'constructor',
    allowed: [FACTORY],
    ids: ['SEC-02', 'SEC-03', 'SEC-04', 'SEC-06', 'SEC-08', 'SEC-09', 'SEC-10', 'SEC-11'],
    why: WINDOW_REASON,
  },
  ...['BaseWindow', 'WebContentsView', 'BrowserView'].map((name): ExportRule => ({
    export: name,
    mode: 'constructor',
    allowed: [],
    ids: ['SEC-02', 'SEC-03', 'SEC-04', 'SEC-06', 'SEC-08', 'SEC-09', 'SEC-10', 'SEC-11'],
    why: `${WINDOW_REASON} KEYREC has no use for ${name}.`,
  })),
  {
    export: 'utilityProcess',
    mode: 'any-use',
    allowed: [UTILITY_FOLDER],
    ids: ['SEC-04'],
    why: 'Utility processes are started by src/main/utility/ only (CHANGE-REQUESTS "From ARCH-13"). A packaged build has the RunAsNode fuse off, so this is also the only way to start one that works.',
  },
  {
    export: 'MessageChannelMain',
    mode: 'any-use',
    allowed: [UTILITY_FOLDER],
    ids: ['SEC-04'],
    why: 'Ports to a utility process are made by src/main/utility/ only (CHANGE-REQUESTS "From ARCH-13").',
  },
  {
    export: 'shell',
    mode: 'members',
    ids: ['SEC-14'],
    why: 'The OS opens what shell is given. A URL from a page goes through openExternalSafely (vetted https only); the links that main writes itself are constants; a file path goes through the paths service.',
    allowed: [
      {
        file: 'src/main/security/navigation.ts',
        members: ['openExternal'],
        reason:
          'openExternalSafely: https, an exact host of EXTERNAL_LINK_HOSTS, no credentials, no port.',
      },
      {
        file: 'src/main/services/permissions.ts',
        members: ['openExternal'],
        reason:
          'The OS privacy pages of ARCH-14, three constants written by main (CHANGE-REQUESTS "From ARCH-14" and "From ARCH-09"). source-policy.test.ts checks that there are three, and navigation.test.ts that nothing else reaches the OS.',
      },
      {
        file: 'src/main/services/paths.ts',
        members: ['openPath', 'showItemInFolder', 'trashItem'],
        reason:
          'PathsService (STO-03): open and reveal only inside the library roots, and trash goes to the OS trash. It reads shell at every call through the ShellActions interface, so that the TEST-02 shell seam sees the calls.',
        handedOn: { typeName: 'ShellActions', count: 1 },
      },
    ],
  },
  {
    export: 'ipcMain',
    mode: 'any-use',
    ids: ['SEC-16'],
    why: 'Every channel is registered by the router, which checks the sender frame, the payload and the response (ARCH-06). An ipcMain.on anywhere else has none of that.',
    allowed: [
      {
        file: 'src/main/ipc/router.ts',
        reason: 'The typed IPC router (ARCH-06).',
      },
    ],
  },
  {
    export: 'ipcRenderer',
    mode: 'any-use',
    ids: ['SEC-19'],
    why: 'ipcRenderer reaches the bridge and goes no further (ARCH-12).',
    allowed: [
      {
        file: 'src/preload/index.ts',
        reason: 'The preload: hands ipcRenderer to createKeyrecBridge and exposes the result.',
      },
    ],
  },
  {
    export: 'contextBridge',
    mode: 'any-use',
    ids: ['SEC-19'],
    why: 'window.keyrec is the one object that the renderer gets.',
    allowed: [
      {
        file: 'src/preload/index.ts',
        reason: 'The preload exposes window.keyrec, once.',
      },
    ],
  },
  {
    export: 'protocol',
    mode: 'any-use',
    ids: ['SEC-01', 'SEC-17'],
    why: 'The app:// scheme is registered once, before ready, and every privilege of a scheme is a security decision.',
    allowed: [
      {
        file: 'src/main/modules/security-protocol.ts',
        reason: 'Registers the app scheme (ARCH-08).',
      },
    ],
  },
]

// ---------------------------------------------------------------------------------------------------
// Guarded methods: called on any object, by name
// ---------------------------------------------------------------------------------------------------

export interface MethodRule {
  readonly methods: readonly string[]
  /** Empty means: nowhere in shipped code. */
  readonly allowed: readonly Allowed[]
  readonly ids: readonly string[]
  readonly why: string
}

export const METHOD_RULES: readonly MethodRule[] = [
  {
    methods: ['setWindowOpenHandler'],
    ids: ['SEC-13'],
    why: 'A webContents keeps one handler and the last one set wins, so a second caller could reopen window.open.',
    allowed: [
      {
        file: 'src/main/security/navigation.ts',
        reason: 'The guards of ARCH-09: deny every new window.',
      },
    ],
  },
  {
    methods: [
      'setPermissionRequestHandler',
      'setPermissionCheckHandler',
      'setDevicePermissionHandler',
    ],
    ids: ['SEC-05'],
    why: 'A session keeps one handler of each kind. Electron approves every permission request without one.',
    allowed: [
      {
        file: 'src/main/security/permissions.ts',
        reason: 'The permission policy of ARCH-10.',
      },
    ],
  },
  {
    methods: ['setDisplayMediaRequestHandler'],
    ids: ['SEC-05'],
    why: 'Who gets a screen stream, and which one, is decided in one place (CAP-05, and the change request of ARCH-10). A second handler replaces the first.',
    allowed: [
      {
        file: 'src/main/capture/display-media.ts',
        reason:
          'The display-media controller of CAP-05: the second gate after the permission policy.',
      },
    ],
  },
  {
    methods: ['onHeadersReceived'],
    ids: ['SEC-07'],
    why: 'webRequest keeps one onHeadersReceived listener per session, and it can rewrite the Content-Security-Policy.',
    allowed: [
      {
        file: 'src/main/security/csp.ts',
        reason: 'The development CSP hook of ARCH-08 (the Vite dev server sends no header).',
      },
    ],
  },
  {
    methods: ['registerSchemesAsPrivileged'],
    ids: ['SEC-17'],
    why: 'It can be called once, and what it grants a scheme (bypassCSP, corsEnabled, service workers...) is a security decision.',
    allowed: [{ file: 'src/main/security/protocol.ts', reason: 'registerAppScheme (ARCH-08).' }],
  },
  {
    methods: ['exposeInMainWorld', 'exposeInIsolatedWorld'],
    ids: ['SEC-19'],
    why: 'window.keyrec is the one object that the page gets, and it is exposed once.',
    allowed: [
      {
        file: 'src/preload/index.ts',
        reason: 'The preload exposes window.keyrec, built from the IPC contract (ARCH-12).',
      },
    ],
  },
  {
    methods: ['loadFile'],
    ids: ['SEC-01', 'SEC-17'],
    why: 'loadFile loads a file:// page: no origin, and no app:// protocol handler to add the Content-Security-Policy.',
    allowed: [],
  },
  {
    methods: [
      'registerFileProtocol',
      'registerStringProtocol',
      'registerBufferProtocol',
      'registerHttpProtocol',
      'registerStreamProtocol',
      'interceptFileProtocol',
      'interceptStringProtocol',
      'interceptBufferProtocol',
      'interceptHttpProtocol',
      'interceptStreamProtocol',
    ],
    ids: ['SEC-01', 'SEC-17'],
    why: 'The deprecated protocol API. The one protocol of the app uses protocol.handle (ARCH-08).',
    allowed: [],
  },
  {
    methods: ['executeJavaScript', 'executeJavaScriptInIsolatedWorld'],
    ids: ['SEC-02', 'SEC-03'],
    why: 'Main never runs code in a page. A page gets data through the bridge.',
    allowed: [],
  },
  {
    methods: ['setPreloads', 'registerPreloadScript', 'registerPreloadScripts'],
    ids: ['SEC-03', 'SEC-19'],
    why: 'The one preload comes from the window factory. An extra preload script has the same reach.',
    allowed: [],
  },
  {
    methods: ['setCertificateVerifyProc'],
    ids: ['SEC-01'],
    why: 'It can switch off certificate checks for every request of a session.',
    allowed: [],
  },
]

// ---------------------------------------------------------------------------------------------------
// child_process (CHANGE-REQUESTS "From CAP-07" and "From ARCH-16")
// ---------------------------------------------------------------------------------------------------

export interface ChildProcessAllowance {
  readonly file: string
  /** The names it may import from child_process. Types are not names. */
  readonly names: readonly string[]
  readonly reason: string
  readonly planned?: true
}

/**
 * Who may start a process. `spawn` with `shell: false` is the only way: `exec` and `execSync` run a
 * shell, and `fork` needs RunAsNode, which the release build has off (utility processes use
 * utilityProcess.fork). A process is started in main from a path that main chose, with an argument
 * list, never from a string that a page could have shaped.
 */
export const CHILD_PROCESS_ALLOWLIST: readonly ChildProcessAllowance[] = [
  {
    file: 'src/main/ffmpeg/service.ts',
    names: ['spawn'],
    reason:
      'FfmpegService (CAP-07) runs the pinned LGPL ffmpeg as a separate process (CHANGE-REQUESTS "From CAP-07").',
  },
  {
    file: 'src/main/transcription/binary.ts',
    names: ['spawn'],
    reason:
      'The whisper-cli backend probe (TRX-07) runs the binary once on a file that is not a model, with a timeout. The change requests did not name this file, but it was in the tree before ARCH-18.',
  },
  {
    file: 'src/main/transcription/whisper-run.ts',
    names: ['spawn'],
    reason:
      'A transcription (TRX-09) runs the bundled whisper-cli on a recording, with the command, arguments, cwd and scrubbed env that binary.ts resolved; on Windows it also runs taskkill to stop the process tree on cancel.',
  },
]

// ---------------------------------------------------------------------------------------------------
// Renderer code has no Electron and no Node
// ---------------------------------------------------------------------------------------------------

/** Code that runs in a page, or in a page and in main: it never imports electron or a Node built-in. */
export const NO_NODE_FOLDERS: readonly string[] = [
  'src/renderer/',
  'src/capture-renderer/',
  'src/overlay/',
  'src/shared/',
]

// ---------------------------------------------------------------------------------------------------
// Switches and preferences that are never set in shipped code
// ---------------------------------------------------------------------------------------------------

/** Chromium switches that weaken the sandbox, the same-origin policy or certificate checks. */
export const DANGEROUS_SWITCHES: readonly string[] = [
  'no-sandbox',
  'disable-setuid-sandbox',
  'disable-gpu-sandbox',
  'disable-namespace-sandbox',
  'disable-web-security',
  'allow-running-insecure-content',
  'allow-file-access-from-files',
  'ignore-certificate-errors',
  'ignore-certificate-errors-spki-list',
  'disable-site-isolation-trials',
  'enable-blink-features',
  'disable-blink-features',
  'remote-debugging-port',
  'remote-debugging-pipe',
  'remote-allow-origins',
  'inspect',
  'inspect-brk',
  'js-flags',
  'unsafely-treat-insecure-origin-as-secure',
]

/** webPreferences (or look-alikes) that must never be given these values anywhere in shipped code. */
export const DANGEROUS_PREFERENCES: readonly {
  readonly name: string
  /** `undefined` means any value. */
  readonly value: boolean | undefined
  readonly id: string
}[] = [
  { name: 'nodeIntegration', value: true, id: 'SEC-02' },
  { name: 'nodeIntegrationInWorker', value: true, id: 'SEC-02' },
  { name: 'nodeIntegrationInSubFrames', value: true, id: 'SEC-02' },
  { name: 'contextIsolation', value: false, id: 'SEC-03' },
  { name: 'sandbox', value: false, id: 'SEC-04' },
  { name: 'webSecurity', value: false, id: 'SEC-06' },
  { name: 'allowRunningInsecureContent', value: true, id: 'SEC-08' },
  { name: 'experimentalFeatures', value: true, id: 'SEC-09' },
  { name: 'enableBlinkFeatures', value: undefined, id: 'SEC-10' },
  { name: 'disableBlinkFeatures', value: undefined, id: 'SEC-10' },
  { name: 'webviewTag', value: true, id: 'SEC-11' },
  { name: 'enableRemoteModule', value: undefined, id: 'SEC-02' },
]
