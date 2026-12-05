// The error that crosses the IPC boundary and its decoding (ARCH-06), without zod.
//
// src/shared/ipc/core.ts re-exports both. A renderer imports them from here: core.ts imports zod,
// and zod brings its run-time code-generation probe into a bundle, which the production CSP forbids
// and src/main/security/renderer-build.test.ts rejects. This file lives outside src/shared/ipc/
// because every file there is loaded as an IPC domain.

// `<AREA>_E_<NAME>`, the format of every code in src/shared/errors.ts.
const ENCODED_ERROR = /\b([A-Z][A-Z0-9]*_E_[A-Z0-9_]+): ([\s\S]*)$/

/**
 * An error that crosses the IPC boundary. Electron keeps only `name` and `message` of an error
 * thrown by a handler, so the code is part of the message (`IPC_E_PAYLOAD: settings.set: ...`)
 * and `decodeIpcError` reads it back on the other side.
 */
export class IpcError extends Error {
  readonly code: string
  /** The message without the code prefix. */
  readonly detail: string

  constructor(code: string, detail: string, options?: ErrorOptions) {
    super(`${code}: ${detail}`, options)
    this.name = 'IpcError'
    this.code = code
    this.detail = detail
  }
}

export interface DecodedIpcError {
  readonly code: string
  readonly message: string
}

/**
 * Reads the code out of a rejected `invoke`. Handles the raw `IpcError` message and Electron's
 * wrapping (`Error invoking remote method 'x': IpcError: IPC_E_PAYLOAD: ...`). Returns
 * `undefined` for an error that carries no code.
 */
export function decodeIpcError(error: unknown): DecodedIpcError | undefined {
  let text: string | undefined
  if (error instanceof Error) text = error.message
  else if (typeof error === 'string') text = error
  if (text === undefined) return undefined
  const match = ENCODED_ERROR.exec(text)
  const code = match?.[1]
  const message = match?.[2]
  if (code === undefined || message === undefined) return undefined
  return { code, message }
}
