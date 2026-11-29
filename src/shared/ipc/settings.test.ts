import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  rendererSettingsPatchSchema,
  settingsSchema,
  type ReadonlySettings,
} from '../settingsSchema'
import {
  buildRegistry,
  checkSamples,
  expectedApiKeys,
  type EventOutput,
  type InvokeInput,
  type InvokeOutput,
} from './core'
import * as settingsDomain from './settings'

// The `settings` IPC domain (STO-01). The generic contract suite (TEST-05) will check every domain;
// this is the check for this one with the checker that ARCH-06 ships.

const registry = buildRegistry({ './settings.ts': settingsDomain.contract })

describe('the settings IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './settings.ts': settingsDomain })).toEqual([])
  })

  it('declares get and set, and the event of a change', () => {
    expect([...registry.invoke.keys()]).toEqual(['settings.get', 'settings.set'])
    expect([...registry.events.keys()]).toEqual(['settings.changed'])
  })

  it('gives window.keyrec.settings a get, a set and an onChanged', () => {
    expect(expectedApiKeys(registry)).toEqual({ settings: ['get', 'onChanged', 'set'] })
  })

  it('takes no argument to read, and answers with the whole settings', () => {
    const info = registry.invoke.get('settings.get')

    expect(info?.request.safeParse(undefined).success).toBe(true)
    expect(info?.request.safeParse({}).success).toBe(false)
    expect(info?.response).toBe(settingsSchema)
    expect(info?.response.safeParse(DEFAULT_SETTINGS).success).toBe(true)
  })

  it('takes the patch a page may send to change, and answers with the whole settings', () => {
    const info = registry.invoke.get('settings.set')

    expect(info?.request).toBe(rendererSettingsPatchSchema)
    expect(info?.response).toBe(settingsSchema)
  })

  it('carries the whole settings in its event', () => {
    expect(registry.events.get('settings.changed')?.payload).toBe(settingsSchema)
  })

  it('does not let a page write what only main writes', () => {
    const request = registry.invoke.get('settings.set')?.request

    expect(request?.safeParse({ storage: { outputDir: '/home/ana/Videos' } }).success).toBe(false)
    expect(request?.safeParse({ transcription: { modelsDir: '/home/ana/models' } }).success).toBe(
      false,
    )
    expect(request?.safeParse({ window: { positions: {} } }).success).toBe(false)
    expect(request?.safeParse({ general: { theme: 'dark' } }).success).toBe(true)
  })

  it('types the calls of the page from the schemas', () => {
    expectTypeOf<InvokeInput<'settings.get'>>().toBeVoid()
    expectTypeOf<InvokeOutput<'settings.get'>>().toEqualTypeOf<
      ReturnType<typeof settingsSchema.parse>
    >()
    expectTypeOf<InvokeInput<'settings.set'>>().toExtend<{
      general?: { theme?: 'system' | 'light' | 'dark' }
    }>()
    expectTypeOf<EventOutput<'settings.changed'>['hotkeys']['pause']>().toEqualTypeOf<string>()
    // What main passes to `emit` is the settings the service hands out, read-only.
    expectTypeOf<ReadonlySettings>().toExtend<InvokeOutput<'settings.get'>>()
  })
})
