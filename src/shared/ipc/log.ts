import { z } from 'zod'
import { rendererErrorReportSchema } from '../errors'
import { defineContract, defineSamples } from './core'

// The `log` IPC domain (ARCH-20): how a renderer's errors reach the log file in main. A renderer
// cannot write files, so it reports an error and main logs it, after redaction and behind a rate
// limit (src/main/log/renderer-errors.ts). The handler is src/main/ipc/handlers/log.ts.
//
// The renderer side: installRendererErrorForwarding in src/shared/errors.ts catches uncaught
// errors and unhandled rejections and calls `window.keyrec.log.rendererError(report)`.

export const contract = defineContract({
  invoke: {
    // A notification, so it answers with nothing (docs: "a notification from the renderer is an
    // invoke that returns z.void()").
    'log.rendererError': { request: rendererErrorReportSchema, response: z.void() },
  },
})

export const samples = defineSamples(contract, {
  'log.rendererError': {
    valid: [
      { kind: 'error', name: 'TypeError', message: 'x is not a function' },
      {
        kind: 'unhandledrejection',
        name: 'KeyrecError',
        message: 'Writing the recording to disk failed (disk full or I/O error)',
        stack: 'KeyrecError: ...\n    at record (app://keyrec/assets/index.js:1:1)',
        code: 'CAP_E_DISK',
        source: 'app://keyrec/assets/index.js',
        line: 1,
        column: 1,
        info: 'setup function',
        page: '/index.html',
      },
      { kind: 'vue', name: 'NonError', message: 'render failed', info: 'render function' },
    ],
    invalid: [
      undefined,
      null,
      'TypeError: x is not a function',
      {},
      { kind: 'error', name: 'Error' },
      { kind: 'console', name: 'Error', message: 'x' },
      { kind: 'error', name: 'Error', message: 'x', level: 'info' },
      { kind: 'error', name: 'Error', message: 'x'.repeat(2_001) },
      { kind: 'error', name: 'Error', message: 'x', code: 'CAP_E_NOT_A_CODE' },
      { kind: 'error', name: 'Error', message: 'x', line: -1 },
    ],
  },
})

declare module './core' {
  interface IpcContracts {
    log: typeof contract
  }
}
