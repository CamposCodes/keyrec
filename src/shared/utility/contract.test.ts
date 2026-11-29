import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import {
  defineUtilityContract,
  isUtilityContract,
  type EventInput,
  type EventPayload,
  type RequestInput,
  type RequestName,
  type RequestParsed,
  type RequestResult,
  type ResponseInput,
} from './contract'

const contract = defineUtilityContract({
  requests: {
    ping: {
      request: z.strictObject({ echo: z.string() }).optional(),
      response: z.strictObject({ pong: z.literal(true) }),
    },
    count: {
      // A schema with a default: the caller may leave `limit` out, the handler always has it.
      request: z.strictObject({ limit: z.number().default(10) }),
      response: z.strictObject({ total: z.number() }),
    },
  },
  events: {
    progress: { payload: z.strictObject({ pct: z.number().int() }) },
  },
})

describe('defineUtilityContract', () => {
  it('returns a frozen, branded contract with its messages', () => {
    expect(contract.kind).toBe('utility-contract')
    expect(Object.keys(contract.requests)).toEqual(['ping', 'count'])
    expect(Object.keys(contract.events)).toEqual(['progress'])
    expect(Object.isFrozen(contract)).toBe(true)
  })

  it('treats a section that is left out as empty', () => {
    expect(defineUtilityContract({})).toEqual({
      kind: 'utility-contract',
      requests: {},
      events: {},
    })
    const eventsOnly = defineUtilityContract({ events: { ready: { payload: z.void() } } })
    expect(eventsOnly.requests).toEqual({})
    expect(Object.keys(eventsOnly.events)).toEqual(['ready'])
  })

  it.each([
    'Ping',
    'ping-pong',
    'ping pong',
    '__proto__',
    'constructor!',
    '',
    '1ping',
    'x'.repeat(65),
  ])('refuses %j as a request name', (name) => {
    const requests = { [name]: { request: z.void(), response: z.void() } }
    expect(() => defineUtilityContract({ requests })).toThrow(/is not a valid request name/)
  })

  it('refuses a bad event name and says which section it was in', () => {
    const events = { 'not valid': { payload: z.void() } }
    expect(() => defineUtilityContract({ events })).toThrow(/is not a valid event name/)
  })

  it('accepts lowerCamelCase names with digits', () => {
    const named = defineUtilityContract({
      requests: { loadModel2: { request: z.void(), response: z.void() } },
    })
    expect(Object.keys(named.requests)).toEqual(['loadModel2'])
  })
})

describe('isUtilityContract', () => {
  it('accepts what defineUtilityContract returns', () => {
    expect(isUtilityContract(contract)).toBe(true)
  })

  it.each([
    ['null', null],
    ['a string', 'contract'],
    ['an empty object', {}],
    ['a wrong kind', { kind: 'ipc-contract', requests: {}, events: {} }],
    ['no requests', { kind: 'utility-contract', events: {} }],
    ['null requests', { kind: 'utility-contract', requests: null, events: {} }],
    ['no events', { kind: 'utility-contract', requests: {} }],
    ['null events', { kind: 'utility-contract', requests: {}, events: null }],
  ])('refuses %s', (_label, value) => {
    expect(isUtilityContract(value)).toBe(false)
  })
})

describe('the types derived from a contract', () => {
  type C = typeof contract

  it('name the requests and the events', () => {
    expectTypeOf<RequestName<C>>().toEqualTypeOf<'ping' | 'count'>()
  })

  it('separate what a caller passes from what the handler receives', () => {
    // The caller may leave `limit` out; the handler never sees it missing.
    expectTypeOf<RequestInput<C, 'count'>>().toEqualTypeOf<{ limit?: number | undefined }>()
    expectTypeOf<RequestParsed<C, 'count'>>().toEqualTypeOf<{ limit: number }>()
    expectTypeOf<RequestInput<C, 'ping'>>().toEqualTypeOf<{ echo: string } | undefined>()
  })

  it('type the response and the event payload', () => {
    expectTypeOf<RequestResult<C, 'ping'>>().toEqualTypeOf<{ pong: true }>()
    expectTypeOf<ResponseInput<C, 'count'>>().toEqualTypeOf<{ total: number }>()
    expectTypeOf<EventInput<C, 'progress'>>().toEqualTypeOf<{ pct: number }>()
    expectTypeOf<EventPayload<C, 'progress'>>().toEqualTypeOf<{ pct: number }>()
  })
})
