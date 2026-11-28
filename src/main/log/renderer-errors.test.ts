import { describe, expect, it } from 'vitest'
import {
  buildRendererErrorReport,
  KeyrecError,
  type RendererErrorReport,
} from '../../shared/errors'
import { createMemoryLogger } from './logger'
import { createRedactor } from './redact'
import { RendererErrorIntake, TokenBucket } from './renderer-errors'
import type { LogRecord } from './types'

describe('TokenBucket', () => {
  it('lets a burst through, then refills with time', () => {
    let now = 0
    const bucket = new TokenBucket(3, 2, () => now) // burst 3, 2 per second
    expect([bucket.tryTake(), bucket.tryTake(), bucket.tryTake(), bucket.tryTake()]).toEqual([
      true,
      true,
      true,
      false,
    ])
    now = 400 // 0.8 of a token: not enough
    expect(bucket.tryTake()).toBe(false)
    now = 500 // 1.0
    expect(bucket.tryTake()).toBe(true)
    expect(bucket.tryTake()).toBe(false)
  })

  it('never holds more than its capacity, however long it was idle', () => {
    let now = 0
    const bucket = new TokenBucket(2, 100, () => now)
    expect(bucket.tryTake()).toBe(true)
    now = 3_600_000
    expect([bucket.tryTake(), bucket.tryTake(), bucket.tryTake()]).toEqual([true, true, false])
  })

  it('gives no credit for a clock that goes backwards, and counts from the new time afterwards', () => {
    // The default clock is monotonic, so this is a guard, not a case that happens.
    let now = 1_000
    const bucket = new TokenBucket(1, 1, () => now)
    expect(bucket.tryTake()).toBe(true)
    now = 0 // jumped back: no credit
    expect(bucket.tryTake()).toBe(false)
    now = 500 // half a second after the jump
    expect(bucket.tryTake()).toBe(false)
    now = 1_000 // a full second after the jump
    expect(bucket.tryTake()).toBe(true)
  })

  it('works on the real monotonic clock by default', () => {
    const bucket = new TokenBucket(1, 1)
    expect(bucket.tryTake()).toBe(true)
    expect(bucket.tryTake()).toBe(false)
  })
})

describe('RendererErrorIntake', () => {
  const baseReport: RendererErrorReport = {
    kind: 'error',
    name: 'TypeError',
    message: 'x is not a function',
  }

  function setup(options?: { burst?: number; perSecond?: number }) {
    let now = 0
    const memory = createMemoryLogger('renderer', {
      redactor: createRedactor({ caseInsensitive: false, usernames: ['ann'] }),
    })
    const intake = new RendererErrorIntake(memory.logger, { ...options, now: () => now })
    return {
      intake,
      records: memory.records,
      advance: (ms: number) => {
        now += ms
      },
    }
  }

  it('logs a report as an error with the stack, the position and where it came from', () => {
    const { intake, records } = setup()
    intake.report(
      {
        kind: 'error',
        name: 'TypeError',
        message: 'x is not a function',
        stack: 'TypeError: x is not a function\n    at f (/home/ann/app/index.js:1:2)',
        source: 'app://keyrec/assets/index.js',
        line: 12,
        column: 34,
        page: '/index.html',
      },
      { webContentsId: 7, url: 'app://keyrec/index.html' },
    )
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      level: 'error',
      scope: 'renderer',
      msg: 'Uncaught error in the renderer',
      err: {
        name: 'TypeError',
        message: 'x is not a function',
        stack: 'TypeError: x is not a function\n    at f (~/app/index.js:1:2)',
      },
      data: {
        kind: 'error',
        source: 'app://keyrec/assets/index.js',
        line: 12,
        column: 34,
        page: '/index.html',
        webContentsId: 7,
        url: 'app://keyrec/index.html',
      },
    })
  })

  it('words the message by kind and carries a registered code to the record', () => {
    const { intake, records } = setup()
    intake.report({ ...baseReport, kind: 'unhandledrejection', code: 'CAP_E_DISK' })
    intake.report({ ...baseReport, kind: 'vue', info: 'setup function' })
    expect(records.map((record) => record.msg)).toEqual([
      'Unhandled promise rejection in the renderer',
      'Vue error in the renderer',
    ])
    expect(records[0]?.code).toBe('CAP_E_DISK')
    expect(records[1]).not.toHaveProperty('code')
    expect(records[1]?.data).toEqual({ kind: 'vue', info: 'setup function' })
  })

  it('leaves out every field a report does not have', () => {
    const { intake, records } = setup()
    intake.report(baseReport)
    expect(records[0]?.data).toEqual({ kind: 'error' })
    expect(records[0]?.err).toEqual({ name: 'TypeError', message: 'x is not a function' })
  })

  it('redacts what the renderer sends, which is untrusted text', () => {
    const { intake, records } = setup()
    intake.report({
      ...baseReport,
      message: 'failed for ann@example.com at /home/ann/a.wav',
      source: 'file:///home/ann/app/index.js',
    })
    const written = JSON.stringify(records)
    expect(written).not.toMatch(/ann@example|\/home\/ann/)
    expect(records[0]?.err).toMatchObject({ message: 'failed for <email> at ~/a.wav' })
  })

  it('takes a report built from a real KeyrecError', () => {
    const { intake, records } = setup()
    intake.report(buildRendererErrorReport('unhandledrejection', new KeyrecError('STO_E_DB_OPEN')))
    expect(records[0]).toMatchObject({ code: 'STO_E_DB_OPEN', err: { name: 'KeyrecError' } })
  })

  it('logs a console error that main saw, with the page it came from', () => {
    const { intake, records } = setup()
    intake.consoleError(
      "Refused to load the script 'https://evil.example/x.js' because it violates the Content Security Policy",
      'app://keyrec/index.html',
      3,
      { webContentsId: 2, url: 'app://keyrec/index.html' },
    )
    expect(records[0]).toMatchObject({
      level: 'error',
      msg: 'Console error in the renderer',
      data: {
        message: expect.stringContaining('Content Security Policy') as string,
        source: 'app://keyrec/index.html',
        line: 3,
        webContentsId: 2,
      },
    })
    intake.consoleError('no source', '', 0)
    expect(records[1]?.data).toEqual({ message: 'no source', line: 0 })
  })

  describe('rate limit', () => {
    it('lets a burst through, says once that it is dropping, and counts what it dropped', () => {
      const { intake, records, advance } = setup({ burst: 3, perSecond: 1 })
      for (let index = 0; index < 10; index += 1) {
        intake.report({ ...baseReport, message: `error ${String(index)}` })
      }
      expect(records.map((record) => record.msg)).toEqual([
        'Uncaught error in the renderer',
        'Uncaught error in the renderer',
        'Uncaught error in the renderer',
        'Renderer log rate limit reached: records are being dropped',
      ])
      expect(records[3]?.level).toBe('warn')

      // A token is back, but a notice was written a second ago: the record goes through, the
      // count of what was dropped is kept for the next notice.
      advance(1_000)
      intake.report({ ...baseReport, message: 'a second later' })
      expect(records.slice(4).map((record) => record.msg)).toEqual([
        'Uncaught error in the renderer',
      ])

      advance(10_000)
      intake.report({ ...baseReport, message: 'ten seconds later' })
      expect(records.slice(5).map((record) => record.msg)).toEqual([
        'Renderer log records were dropped by the rate limit',
        'Uncaught error in the renderer',
      ])
      expect(records[5]?.data).toEqual({ dropped: 7 })
      expect(records[6]?.err).toMatchObject({ message: 'ten seconds later' })
    })

    it('writes few notices during a flood that goes on, not one around every record', () => {
      // 100 reports a second for 30 seconds, against a limit of 10 a second.
      const { intake, records, advance } = setup({ burst: 3, perSecond: 10 })
      for (let index = 0; index < 3_000; index += 1) {
        advance(10)
        // Different errors: identical ones are counted, not written (see the next describe).
        intake.report({ ...baseReport, message: `error ${String(index)}` })
      }
      const errors = records.filter((record) => record.level === 'error')
      const notices = records.filter((record) => record.level === 'warn')
      expect(errors.length).toBeGreaterThan(250)
      expect(errors.length).toBeLessThan(350)
      // One when it started, and one report of the total each ten seconds.
      expect(notices.length).toBeLessThanOrEqual(4)
      const reported = notices.reduce((sum, notice) => {
        const data = notice.data as { dropped?: number } | undefined
        return sum + (data?.dropped ?? 0)
      }, 0)
      // The notices count what was dropped before them, and never more than there was.
      expect(reported).toBeGreaterThan(0)
      expect(errors.length + reported).toBeLessThanOrEqual(3_000)
    })

    it('shares one budget between the IPC route and the console route', () => {
      const { intake, records } = setup({ burst: 2, perSecond: 0.001 })
      intake.report({ ...baseReport, message: 'one' })
      intake.consoleError('two', 'x', 1)
      intake.report({ ...baseReport, message: 'three' })
      intake.consoleError('four', 'x', 1)
      expect(records.filter((record) => record.level === 'error')).toHaveLength(2)
    })

    it('does not let a flood grow the number of records without bound', () => {
      const { intake, records } = setup({ burst: 30, perSecond: 10 })
      for (let index = 0; index < 100_000; index += 1) {
        intake.report({ ...baseReport, message: `error ${String(index)}` })
      }
      // 30 records of the burst and one notice, however many calls there were.
      expect(records).toHaveLength(31)
    })

    it('sustains 2 records a second by default, so a flood cannot flush the log in minutes', () => {
      let now = 0
      const memory = createMemoryLogger('renderer')
      const intake = new RendererErrorIntake(memory.logger, { now: () => now })
      // 100 different errors a second for a minute.
      for (let index = 0; index < 6_000; index += 1) {
        now += 10
        intake.report({ ...baseReport, message: `error ${String(index)}` })
      }
      const errors = memory.records.filter((record) => record.level === 'error')
      // The burst of 30, then 2 a second.
      expect(errors.length).toBeGreaterThanOrEqual(30 + 2 * 59)
      expect(errors.length).toBeLessThanOrEqual(30 + 2 * 60 + 1)
    })
  })

  describe('repeated errors', () => {
    function errors(records: readonly LogRecord[]): LogRecord[] {
      return records.filter((record) => record.level === 'error')
    }

    it('writes an error that keeps repeating once, and counts the repeats', () => {
      const { intake, records, advance } = setup()
      for (let index = 0; index < 1_000; index += 1) intake.report(baseReport)
      expect(errors(records)).toHaveLength(1)
      expect(records).toHaveLength(1) // and no rate-limit notice: repeats cost nothing
      expect(errors(records)[0]?.data).toEqual({ kind: 'error' })

      advance(61_000)
      intake.report(baseReport)
      expect(errors(records)).toHaveLength(2)
      expect(errors(records)[1]?.data).toEqual({ kind: 'error', suppressed: 999 })

      // Not counted twice: the count restarts after it was reported.
      for (let index = 0; index < 5; index += 1) intake.report(baseReport)
      advance(61_000)
      intake.report(baseReport)
      expect(errors(records)[2]?.data).toEqual({ kind: 'error', suppressed: 5 })
    })

    it('does not spend the rate limit on repeats', () => {
      const { intake, records } = setup({ burst: 4, perSecond: 0.001 })
      for (let index = 0; index < 100; index += 1) intake.report(baseReport)
      for (const message of ['a', 'b', 'c']) intake.report({ ...baseReport, message })
      expect(errors(records)).toHaveLength(4)
      expect(records).toHaveLength(4) // no notice
    })

    it('tells errors apart by kind, name, message and position', () => {
      const { intake, records } = setup()
      const variants: RendererErrorReport[] = [
        baseReport,
        { ...baseReport, kind: 'vue' },
        { ...baseReport, name: 'RangeError' },
        { ...baseReport, message: 'another message' },
        { ...baseReport, source: 'app://keyrec/a.js', line: 1, column: 1 },
        { ...baseReport, source: 'app://keyrec/a.js', line: 1, column: 2 },
      ]
      for (const variant of variants) intake.report(variant)
      for (const variant of variants) intake.report(variant) // all repeats now
      expect(errors(records)).toHaveLength(variants.length)
    })

    it('applies to console errors too, with their own key', () => {
      const { intake, records } = setup()
      for (let index = 0; index < 10; index += 1) intake.consoleError('Refused to load', 'a.js', 3)
      intake.consoleError('Refused to load', 'a.js', 4) // another line
      intake.consoleError('Refused to load', 'b.js', 3) // another source
      expect(errors(records)).toHaveLength(3)
    })

    it('forgets the oldest error after 50 different ones', () => {
      const { intake, records } = setup({ burst: 1_000 })
      for (let index = 0; index < 51; index += 1) {
        intake.report({ ...baseReport, message: `error ${String(index)}` })
      }
      expect(errors(records)).toHaveLength(51)
      intake.report({ ...baseReport, message: 'error 50' }) // the newest: still remembered
      expect(errors(records)).toHaveLength(51)
      intake.report({ ...baseReport, message: 'error 0' }) // the oldest: forgotten
      expect(errors(records)).toHaveLength(52)
    })

    it('does not count an error that the rate limit dropped as written', () => {
      const { intake, records, advance } = setup({ burst: 1, perSecond: 1 })
      intake.report({ ...baseReport, message: 'first' })
      intake.report({ ...baseReport, message: 'second' }) // dropped: no token left
      expect(errors(records)).toHaveLength(1)
      advance(1_000)
      intake.report({ ...baseReport, message: 'second' }) // not suppressed as a repeat of itself
      expect(errors(records)).toHaveLength(2)
      expect(errors(records)[1]?.err).toMatchObject({ message: 'second' })
    })
  })
})
