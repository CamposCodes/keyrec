import { describe, expect, it, vi } from 'vitest'

// ARCH-13: the entry of the transcriber stub only wires the contract to the handlers. The runtime
// is replaced here, because the real one needs `process.parentPort`, which exists only inside an
// Electron utility process (tests/integration/utility runs it there).
const runUtilityProcess = vi.hoisted(() => vi.fn())
vi.mock('../runtime', () => ({ runUtilityProcess }))

import { transcriberContract } from './contract'

describe('the transcriber entry', () => {
  it('runs the transcriber contract with its handlers when it is loaded', async () => {
    expect(runUtilityProcess).not.toHaveBeenCalled()
    await import('./index')
    expect(runUtilityProcess).toHaveBeenCalledTimes(1)
    const [contract, options] = runUtilityProcess.mock.calls[0] as [
      unknown,
      { handlers: Record<string, unknown> },
    ]
    expect(contract).toBe(transcriberContract)
    expect(Object.keys(options.handlers).sort()).toEqual(['ping', 'transcribe', 'work'])
    expect(options.handlers.ping).toBeTypeOf('function')
    expect(options.handlers.work).toBeTypeOf('function')
    expect(options.handlers.transcribe).toBeTypeOf('function')
  })
})
