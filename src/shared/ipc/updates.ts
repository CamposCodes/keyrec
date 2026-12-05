import { z } from 'zod'
import { UPDATE_CHANNELS } from '../settingsSchema'
import { defineContract, defineSamples } from './core'

// The `updates` IPC domain (PKG-06): what the About panel of the settings (DESIGN_SPEC, Settings >
// Sobre) needs from the updater, src/main/services/updater.ts. Handlers:
// src/main/ipc/handlers/updates.ts.
//
//   updates.getStatus   the status now, for the first paint of the panel
//   updates.check       look for an update now (CHECK NOW); answers once the check is over
//   updates.download    download the update that was found (when `updates.autoDownload` is off)
//   updates.install     restart into the downloaded update ("Restart to update"). Refused while a
//                       recording session is active: the answer says why, it does not throw
//   updates.changed     event: every change of the status, broadcast to the app pages
//
// The channel and the automatic download are settings (`updates.channel`, `updates.autoDownload`),
// changed with `settings.set` like every other setting; main follows them.
//
// Nothing here throws a domain error: every refusal is an answer (`ok: false` and a reason), so the
// panel can say what happened without a new error code.

/** Where the update stands. `disabled`: a test build or a run from source, which never update. */
export const UPDATE_PHASES = [
  'disabled',
  'idle',
  'checking',
  'available',
  'not-available',
  'downloading',
  'downloaded',
  'error',
] as const
export type UpdatePhase = (typeof UPDATE_PHASES)[number]

/**
 * `in-app`: the app downloads and installs (Windows, Linux). `manual`: the app only says that a new
 * version exists and links to its release page (macOS, where an unsigned app cannot update itself).
 */
export const UPDATE_INSTALL_MODES = ['in-app', 'manual'] as const
export type UpdateInstallMode = (typeof UPDATE_INSTALL_MODES)[number]

/** `network`: no connection to GitHub. `failed`: anything else (no release yet, a bad file). */
export const UPDATE_ERROR_KINDS = ['network', 'failed'] as const
export type UpdateErrorKind = (typeof UPDATE_ERROR_KINDS)[number]

/** Why `updates.install` did not restart the app. */
export const UPDATE_INSTALL_REFUSALS = ['disabled', 'manual', 'not-downloaded', 'busy'] as const
export type UpdateInstallRefusal = (typeof UPDATE_INSTALL_REFUSALS)[number]

const versionSchema = z.string().min(1).max(64)

export const updateStatusSchema = z.strictObject({
  phase: z.enum(UPDATE_PHASES),
  channel: z.enum(UPDATE_CHANNELS),
  currentVersion: versionSchema,
  /** The version found, once a check found one. */
  version: versionSchema.nullable(),
  /** Download progress, 0 to 100, while downloading. */
  percent: z.number().min(0).max(100).nullable(),
  installMode: z.enum(UPDATE_INSTALL_MODES),
  /** A recording session is active, so an install would be refused right now. */
  blocked: z.boolean(),
  error: z.enum(UPDATE_ERROR_KINDS).nullable(),
  /** Epoch milliseconds of the last check that finished. */
  checkedAt: z.number().int().nonnegative().nullable(),
  /** The GitHub release page of `version`, built by main. Only ever github.com. */
  releaseUrl: z
    .url({ protocol: /^https$/, hostname: /^github\.com$/ })
    .max(256)
    .nullable(),
})
export type UpdateStatus = z.infer<typeof updateStatusSchema>

export const updateInstallResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({ ok: z.literal(false), reason: z.enum(UPDATE_INSTALL_REFUSALS) }),
])
export type UpdateInstallResult = z.infer<typeof updateInstallResultSchema>

export const contract = defineContract({
  invoke: {
    'updates.getStatus': { request: z.void(), response: updateStatusSchema },
    'updates.check': { request: z.void(), response: updateStatusSchema },
    'updates.download': { request: z.void(), response: updateStatusSchema },
    'updates.install': { request: z.void(), response: updateInstallResultSchema },
  },
  events: {
    'updates.changed': { payload: updateStatusSchema },
  },
})

// Contract-suite hooks (docs/plan/05 section 6).
const idle: UpdateStatus = {
  phase: 'idle',
  channel: 'stable',
  currentVersion: '0.1.0',
  version: null,
  percent: null,
  installMode: 'in-app',
  blocked: false,
  error: null,
  checkedAt: null,
  releaseUrl: null,
}
const downloading: UpdateStatus = {
  ...idle,
  phase: 'downloading',
  channel: 'beta',
  version: '0.2.0-beta.1',
  percent: 42.5,
  checkedAt: 1_765_000_000_000,
  releaseUrl: 'https://github.com/CamposCodes/keyrec/releases/tag/v0.2.0-beta.1',
}

export const samples = defineSamples(contract, {
  'updates.getStatus': { valid: [undefined], invalid: [null, 1, {}, 'status'] },
  'updates.check': { valid: [undefined], invalid: [null, 1, {}, true] },
  'updates.download': { valid: [undefined], invalid: [null, 1, {}, 'now'] },
  'updates.install': { valid: [undefined], invalid: [null, 1, {}, { force: true }] },
  'updates.changed': {
    valid: [
      idle,
      downloading,
      { ...downloading, phase: 'downloaded', percent: 100, blocked: true },
      {
        ...idle,
        phase: 'available',
        installMode: 'manual',
        version: '0.2.0',
        releaseUrl: 'https://github.com/CamposCodes/keyrec/releases/tag/v0.2.0',
      },
      { ...idle, phase: 'error', error: 'network', checkedAt: 0 },
      { ...idle, phase: 'disabled' },
    ],
    invalid: [
      undefined,
      null,
      {},
      { ...idle, phase: 'installing' },
      { ...idle, channel: 'nightly' },
      { ...idle, percent: 101 },
      { ...idle, percent: -1 },
      { ...idle, error: 'ENOTFOUND' },
      { ...idle, releaseUrl: 'https://example.com/keyrec' },
      { ...idle, releaseUrl: 'http://github.com/CamposCodes/keyrec' },
      { ...idle, releaseUrl: 'ftp://github.com/CamposCodes/keyrec' },
      { ...idle, currentVersion: '' },
      { ...idle, extra: 1 },
    ],
  },
})

declare module './core' {
  interface IpcContracts {
    updates: typeof contract
  }
}
