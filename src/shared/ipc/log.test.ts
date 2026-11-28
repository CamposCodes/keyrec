import { describe, expect, it } from 'vitest'
import { rendererErrorReportSchema } from '../errors'
import { buildRegistry, checkSamples, expectedApiKeys } from './core'
import * as logDomain from './log'

// The `log` IPC domain (ARCH-20). The generic contract suite (TEST-05) will check every domain; this
// is the check for this one with the checker that ARCH-06 ships.

describe('the log IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './log.ts': logDomain })).toEqual([])
  })

  it('declares the one invoke channel the renderer uses, and no event', () => {
    const registry = buildRegistry({ './log.ts': logDomain.contract })
    expect([...registry.invoke.keys()]).toEqual(['log.rendererError'])
    expect([...registry.events.keys()]).toEqual([])
    expect(expectedApiKeys(registry)).toEqual({ log: ['rendererError'] })
  })

  it('takes the shared report schema and answers with nothing', () => {
    const info = buildRegistry({ './log.ts': logDomain.contract }).invoke.get('log.rendererError')
    expect(info?.request).toBe(rendererErrorReportSchema)
    expect(info?.response.safeParse(undefined).success).toBe(true)
    expect(info?.response.safeParse({}).success).toBe(false)
  })
})
