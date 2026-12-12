import { z } from 'zod'
import { TEST_SEAM_MARKER } from './marker'
import { validStubMode, type StubTool } from './seams/binaries'
import { parseFault } from './seams/faults'
import { isAcceleratorValid } from './seams/hotkeys'
import { isLoopbackHost } from './seams/network'

// The configuration of a test run (docs/plan/05-test-strategy.md, section 5.2). The harness writes it
// as JSON to a file and starts the app with `KEYREC_TEST_CONFIG=<that file>`. Without the variable
// nothing in src/main/testing does anything. The TypeScript type is `TestConfig` (what a test writes,
// every field optional); `parseTestConfig` checks the JSON and gives `ResolvedTestConfig`.
//
//   test.use({ testConfig: { permissions: { screen: 'denied', mic: 'granted' } } })
//   test.use({ testConfig: { binaries: { whisper: 'slow' }, faults: ['enospc@chunk:5'] } })
//
// A seam is on in every test run, with the defaults described in its own file, because a run that
// forgot to configure one must still never open a dialog, a browser or a real hotkey. Each can be
// switched off with `false` (`binaries: false` runs the real ffmpeg and whisper-cli). A key that this
// file does not know is an error, so that a misspelt option does not silently do nothing.

export const PERMISSION_STATUS_VALUES = [
  'granted',
  'denied',
  'not-determined',
  'restricted',
  'unknown',
] as const
export type TestPermissionStatus = (typeof PERMISSION_STATUS_VALUES)[number]

const statusSchema = z.enum(PERMISSION_STATUS_VALUES)

/** A status that holds, or one that changes after the service has read it `afterPolls` times. */
const permissionPlanSchema = z.union([
  statusSchema,
  z.strictObject({
    initial: statusSchema,
    then: statusSchema,
    afterPolls: z.int().min(1).max(100_000),
  }),
])
export type PermissionPlan = z.infer<typeof permissionPlanSchema>

const stubSelectionSchema = z.union([
  z.string().min(1),
  z.strictObject({
    mode: z.string().min(1).optional(),
    env: z.record(z.string(), z.string()).optional(),
  }),
])
export type StubSelection = z.infer<typeof stubSelectionSchema>

const nonEmpty = z.string().min(1)

/** `false` switches a seam off; an object configures it. */
function seam<T extends z.ZodType>(shape: T) {
  return z.union([z.literal(false), shape]).optional()
}

const binariesSchema = z
  .strictObject({
    whisper: stubSelectionSchema.optional(),
    ffmpeg: stubSelectionSchema.optional(),
    ffprobe: stubSelectionSchema.optional(),
    /** Where the stubs append one line per run (STUB_CALLS_FILE). Default: `<userData>/stub-calls.jsonl`. */
    callsFile: nonEmpty.optional(),
    /** Where the stub scripts are. Default: `<app>/tests/fixtures/bin`. */
    stubsDir: nonEmpty.optional(),
  })
  .superRefine((value, context) => {
    const tools: readonly [StubTool, StubSelection | undefined][] = [
      ['whisper-cli', value.whisper],
      ['ffmpeg', value.ffmpeg],
      ['ffprobe', value.ffprobe],
    ]
    for (const [tool, selection] of tools) {
      const mode = typeof selection === 'string' ? selection : selection?.mode
      if (mode === undefined) continue
      const problem = validStubMode(tool, mode)
      if (problem !== undefined) {
        context.addIssue({
          code: 'custom',
          path: [tool === 'whisper-cli' ? 'whisper' : tool],
          message: problem,
        })
      }
    }
  })

const permissionsSchema = z.strictObject({
  /**
   * The platform the permission service behaves as. Default `darwin`: the permissions that can be
   * missing are macOS's, and a scenario such as "screen recording denied" has to read the same on
   * all three CI runners.
   */
  platform: z.enum(['darwin', 'win32', 'linux']).optional(),
  screen: permissionPlanSchema.optional(),
  mic: permissionPlanSchema.optional(),
  /** Another spelling of `mic`, the word the service uses. Give one of them. */
  microphone: permissionPlanSchema.optional(),
  /** What the macOS microphone dialog answers when the app shows it. Default `allow`. */
  microphonePrompt: z.enum(['allow', 'deny']).optional(),
})

const sourcesSchema = z.strictObject({
  /** Fake screens. Default 2. */
  screens: z.int().min(0).max(8).optional(),
  /** Fake windows. Default 3. */
  windows: z.int().min(0).max(16).optional(),
})

const capabilitiesSchema = z.strictObject({
  /** The OS the capture probe believes it runs on. */
  platform: z.enum(['darwin', 'win32', 'linux']).optional(),
  /** `process.getSystemVersion()`, such as `14.2.1`. Only macOS reads it. */
  systemVersion: nonEmpty.optional(),
  /** The whole environment of the probe (not laid over the real one): XDG_SESSION_TYPE, DISPLAY... */
  env: z.record(z.string(), z.string()).optional(),
  /** Chromium switches by name, such as `enable-features`. */
  commandLineSwitches: z.record(z.string(), z.string()).optional(),
})

const faultsSchema = z.array(
  z.string().superRefine((text, context) => {
    try {
      parseFault(text)
    } catch (error) {
      context.addIssue({
        code: 'custom',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }),
)

const clockSchema = z.strictObject({
  /** Timers of the main process run this many times faster (a countdown of 3 s at 10 takes 0.3 s). */
  speed: z.number().min(0.01).max(10_000).optional(),
})

const dialogsSchema = z.strictObject({
  /** Where a save dialog "saves". Default `<userData>/test-dialogs`. */
  dir: nonEmpty.optional(),
  save: z.strictObject({ cancel: z.boolean().optional() }).optional(),
  open: z
    .strictObject({ cancel: z.boolean().optional(), paths: z.array(nonEmpty).optional() })
    .optional(),
  message: z
    .strictObject({
      response: z.int().min(0).max(32).optional(),
      checkboxChecked: z.boolean().optional(),
    })
    .optional(),
})

const hotkeysSchema = z.strictObject({
  /** Accelerators that another program "already owns": `register` returns false for them. */
  conflicts: z
    .array(z.string().refine(isAcceleratorValid, { error: 'is not a valid Electron accelerator' }))
    .optional(),
})

const loopbackUrl = z.string().superRefine((text, context) => {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    context.addIssue({ code: 'custom', message: 'is not a URL' })
    return
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    context.addIssue({ code: 'custom', message: 'must be an http or https URL' })
  } else if (!isLoopbackHost(url.hostname)) {
    // The seam exists to keep traffic on this machine. A remote target would defeat it.
    context.addIssue({
      code: 'custom',
      message: 'must point at this machine (127.0.0.1, ::1 or localhost)',
    })
  }
})

const networkSchema = z.strictObject({
  /** Where the model downloads go: the fixture HTTP server. Hugging Face hosts are mapped to it. */
  modelBaseUrl: loopbackUrl.optional(),
  /** More host-to-server mappings, host name to base URL. */
  redirects: z.record(nonEmpty, loopbackUrl).optional(),
  /** Hosts that may be reached for real. Default none: only this machine is reachable. */
  allow: z.array(nonEmpty).optional(),
})

const mediaSchema = z.strictObject({
  /** Default `<app>/tests/fixtures/media/tone-1k-minus20dbfs-48k.wav`, when that file exists. */
  audioFile: nonEmpty.optional(),
  /** Default `<app>/tests/fixtures/media/bars-640x360-30.y4m`, when that file exists. */
  videoFile: nonEmpty.optional(),
})

export const testConfigSchema = z.strictObject({
  /** The profile of this run. Needed unless the app is started with `--user-data-dir`. */
  userDataDir: nonEmpty.optional(),
  /** Chromium's fake camera and microphone (`false`: the real devices). */
  media: seam(mediaSchema),
  binaries: seam(binariesSchema),
  permissions: seam(permissionsSchema),
  sources: seam(sourcesSchema),
  /** Off unless this section is there: the real probe only reads, and does no harm. */
  capabilities: seam(capabilitiesSchema),
  /** `enospc@chunk:N`, `statfs:free=50MB`, `trackEnded@2000`, `ffmpegFail:remux`, `stopTimeout`. */
  faults: faultsSchema.optional(),
  clock: seam(clockSchema),
  dialogs: seam(dialogsSchema),
  shell: seam(z.strictObject({})),
  hotkeys: seam(hotkeysSchema),
  tray: seam(z.strictObject({})),
  network: seam(networkSchema),
  /**
   * The first-run model screen of Windows and Linux (DESIGN_SPEC 4.9). `model: 'skip'` (the
   * default) starts in Idle as if a model were there; `'ask'` shows the screen whatever is
   * installed; `false` switches the seam off: the app reads the models folder, as in a release.
   */
  firstRun: seam(z.strictObject({ model: z.enum(['skip', 'ask']).optional() })),
  /**
   * The OS language list that main reads for the `system` app language (the tray and the dialogs).
   * The fixtures pass the test's `locale`, so main speaks what `--lang` gives the pages.
   */
  systemLanguages: z.array(nonEmpty).min(1).optional(),
})

/** What a test writes: every field optional. */
export type TestConfig = z.input<typeof testConfigSchema>
/** What the seams read, after the checks. */
export type ResolvedTestConfig = z.output<typeof testConfigSchema>

export class TestConfigError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(`${TEST_SEAM_MARKER}: ${message}`, options)
    this.name = 'TestConfigError'
  }
}

type Issue = z.core.$ZodIssue

/**
 * One line per problem. A seam is `false` or an object, so a mistake inside it reaches zod as a failed
 * union with a bare "Invalid input": the lines of the object's own branch are used instead, with
 * their full path (`permissions.screen`).
 */
function describeIssues(issues: readonly Issue[], base: readonly PropertyKey[] = []): string[] {
  const lines: string[] = []
  for (const issue of issues) {
    const path = [...base, ...issue.path]
    if (issue.code === 'invalid_union') {
      // The branch that only says "expected false" belongs to the `false` of a switched-off seam.
      const branches = issue.errors.filter(
        (branch) => !branch.every((entry) => entry.code === 'invalid_value'),
      )
      if (branches.length > 0) {
        for (const branch of branches) lines.push(...describeIssues(branch, path))
        continue
      }
    }
    lines.push(`  ${path.length === 0 ? '(root)' : path.map(String).join('.')}: ${issue.message}`)
  }
  return lines
}

/** Checks the JSON of a test config. Throws a `TestConfigError` that names every problem. */
export function parseTestConfig(raw: unknown, source = 'the test config'): ResolvedTestConfig {
  const result = testConfigSchema.safeParse(raw)
  if (result.success) return result.data
  const problems = describeIssues(result.error.issues).join('\n')
  throw new TestConfigError(`${source} is not valid:\n${problems}`)
}
