import { z } from 'zod'
import {
  ERROR_CODE_TUPLE,
  REPORT_LIMITS,
  RENDERER_ERROR_KINDS,
  type RendererErrorReport,
} from './errors-core'

// Shared error-code registry (ARCH-20): the zod schemas, plus everything of
// src/shared/errors-core.ts. Main, preload, the scripts and the tests import from here. A renderer
// imports from errors-core.ts instead, so that zod stays out of its bundle (see the header there).
//
// This file is imported by scripts that run under Node's native type stripping
// (scripts/test/error-code-coverage.ts), so it must stay free of Node and Electron imports and use
// erasable TypeScript only: no enums, namespaces or parameter properties.

export * from './errors-core'

/** zod schema for a registered code. Use it in IPC contracts that carry an error code. */
export const errorCodeSchema = z.enum(ERROR_CODE_TUPLE)

export const rendererErrorReportSchema = z.strictObject({
  kind: z.enum(RENDERER_ERROR_KINDS),
  /** Constructor name of the thrown value, for example `TypeError`. */
  name: z.string().max(REPORT_LIMITS.name),
  message: z.string().max(REPORT_LIMITS.message),
  stack: z.string().max(REPORT_LIMITS.stack).optional(),
  /** Set when the renderer threw a `KeyrecError` or an error that carries a registered code. */
  code: errorCodeSchema.optional(),
  /** Script URL of an `error` event. */
  source: z.string().max(REPORT_LIMITS.source).optional(),
  line: z.number().int().min(0).max(REPORT_LIMITS.position).optional(),
  column: z.number().int().min(0).max(REPORT_LIMITS.position).optional(),
  /** Vue's `info` string (for example `setup function`) or a component name. */
  info: z.string().max(REPORT_LIMITS.info).optional(),
  /** Which page sent the report: `location.pathname`, for example `/capture.html`. */
  page: z.string().max(REPORT_LIMITS.page).optional(),
}) satisfies z.ZodType<RendererErrorReport>

// The interface in errors-core.ts and the schema describe the same report: each must accept the other.
type SchemaReport = z.infer<typeof rendererErrorReportSchema>
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Assert<T extends true> = T
export type RendererReportShapesMatch = Assert<Same<SchemaReport, RendererErrorReport>>
