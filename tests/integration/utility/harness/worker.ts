import { KeyrecError, type ErrorCode } from '../../../../src/shared/errors'
import { runUtilityProcess } from '../../../../src/utility/runtime'
import { harnessContract } from './contract'

// The test worker (ARCH-13 integration test): a utility process that can be made to misbehave.
// It runs in a real Electron utility process, started by ./main.ts.

runUtilityProcess(harnessContract, {
  handlers: {
    ping: () => ({ pong: true as const, pid: process.pid }),

    logs: ({ path, email }, { log }) => {
      log.debug('a debug line', { step: 1 })
      log.info('an info line', { jobId: 'job-1' })
      log.warn('a warn line', { path })
      log.error('an error line', {
        err: new KeyrecError('CAP_E_DISK', 'the disk is full'),
        code: 'CAP_E_DISK',
        email,
      })
      log.child('deep').info('a nested line')
    },

    print: () => {
      console.log('hello from stdout')
      console.error('hello from stderr')
    },

    explode: () => {
      setTimeout(() => {
        throw new Error('boom from the worker')
      }, 10)
      // The request never answers: the process is gone before it could.
      return new Promise<undefined>(() => undefined)
    },

    quit: ({ code }) => {
      process.exit(code)
    },

    spin: () => {
      // Nothing can run in this process after this line: not a timer, not a message, not a signal handler.
      for (;;) {
        // spin
      }
    },

    waitForAbort: (_payload, { signal, emit }) =>
      new Promise<undefined>((resolve) => {
        signal.addEventListener('abort', () => {
          emit('aborted', { reason: 'signal' })
          resolve(undefined)
        })
      }),

    fail: ({ code }) => {
      throw new KeyrecError(code as ErrorCode, 'the worker says no')
    },
  },
})
