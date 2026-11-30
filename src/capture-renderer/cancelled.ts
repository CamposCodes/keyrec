/**
 * A step of a prepare that was overtaken by a cancel. Its name is the one the platform gives to an
 * operation that was aborted. It is not a failure: main asked for it, and has already stopped waiting.
 */
export class SessionCancelledError extends Error {
  override readonly name = 'AbortError'

  constructor() {
    super('The capture was cancelled')
  }
}
