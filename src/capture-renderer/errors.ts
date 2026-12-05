import type { ErrorCode } from '../shared/errors-core'

// The errors of the capture page: the codes it raises, `CaptureError` (the `KeyrecError` of the page,
// which also says whether a screen request was refused) and the readers of a thrown value. The
// report of an uncaught error and its forwarding to the main log are those of
// src/shared/errors-core.ts (`installRendererErrorForwarding`), which has no zod: boot.ts uses them
// as they are. This file used to repeat them, because src/shared/errors.ts builds zod schemas at load
// time and zod's run-time code-generation probe is refused by the production CSP and by the renderer
// build scan; the split of errors.ts into errors-core.ts (CHANGE-REQUESTS, "From CAP-06") ended that.
// src/main/capture/capture-page.test.ts checks that nothing the page imports leads to zod.

/**
 * The codes that this page raises. `satisfies` makes the compiler check each against the registry of
 * src/shared/errors.ts, so that a code that is renamed or removed there breaks the build here.
 */
export const PAGE_ERROR_CODES = [
  'CAP_E_PERMISSION_SCREEN',
  'CAP_E_PERMISSION_MIC',
  'CAP_E_STREAM',
  'CAP_E_ENCODER',
] as const satisfies readonly ErrorCode[]

export type PageErrorCode = (typeof PAGE_ERROR_CODES)[number]

const PAGE_CODES: ReadonlySet<unknown> = new Set(PAGE_ERROR_CODES)

/**
 * An error that carries a registered code, as `KeyrecError` of src/shared/errors.ts does, down to its
 * name: in a report to the main log it reads the same.
 */
export class CaptureError extends Error {
  override readonly name = 'KeyrecError'
  readonly code: PageErrorCode
  /**
   * The screen request ended in an `AbortError`: main's handler refused it, or the person cancelled
   * the picker of a Wayland portal. The reply carries it as `refused` (src/shared/ipc/recorder.ts).
   */
  readonly refused: boolean

  constructor(
    code: PageErrorCode,
    message: string,
    options: { readonly cause?: unknown; readonly refused?: boolean } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.code = code
    this.refused = options.refused === true
  }
}

/** Whether a thrown value is a screen request that was refused (see `CaptureError.refused`). Never throws. */
export function isRefusal(value: unknown): boolean {
  try {
    return (
      typeof value === 'object' && value !== null && 'refused' in value && value.refused === true
    )
  } catch {
    return false
  }
}

/**
 * The code on a thrown value, if it is one that this page raises. It does not rely on `instanceof`,
 * and it never throws: a getter that throws, or a revoked proxy, is no code.
 */
export function errorCodeOf(value: unknown): PageErrorCode | undefined {
  try {
    if (typeof value !== 'object' || value === null || !('code' in value)) return undefined
    const { code } = value
    return PAGE_CODES.has(code) ? (code as PageErrorCode) : undefined
  } catch {
    return undefined
  }
}
