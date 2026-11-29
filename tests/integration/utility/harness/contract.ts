import { z } from 'zod'
import { defineUtilityContract } from '../../../../src/shared/utility/contract'

// The contract of the test worker (ARCH-13 integration test). It has the requests that the
// transcriber stub must not have in production: ones that crash the process, hang it, or make it
// print. The harness (./main.ts) and the worker (./worker.ts) both import it.

export const harnessContract = defineUtilityContract({
  requests: {
    ping: {
      request: z.void(),
      response: z.strictObject({ pong: z.literal(true), pid: z.number().int() }),
    },
    /** Logs a line at every level, with fields that the main log must redact. */
    logs: {
      request: z.strictObject({ path: z.string(), email: z.string() }),
      response: z.void(),
    },
    /** Prints a line to stdout and one to stderr, with console.log and console.error. */
    print: { request: z.void(), response: z.void() },
    /** Throws an error that nothing catches, a moment later: the process crashes with its stack on stderr. */
    explode: { request: z.void(), response: z.void() },
    /** Ends the process with `process.exit(code)`. */
    quit: { request: z.strictObject({ code: z.number().int() }), response: z.void() },
    /** Blocks the event loop for good: it neither reads its channel nor handles a signal in JavaScript. */
    spin: { request: z.void(), response: z.void() },
    /** Waits until it is aborted, and tells main that it was. */
    waitForAbort: { request: z.void(), response: z.void() },
    /** Throws a KeyrecError with the given registered code. */
    fail: { request: z.strictObject({ code: z.string() }), response: z.void() },
  },
  events: {
    aborted: { payload: z.strictObject({ reason: z.string() }) },
  },
})
