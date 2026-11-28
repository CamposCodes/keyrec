import * as nodeFs from 'node:fs'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeyrecError } from '../../shared/errors'
import { createLogger, createMemoryLogger, defaultHub, environmentRedactor, LogHub } from './logger'
import { createRedactor } from './redact'
import { RotatingFile, type RotatingFileSystem } from './rotating-file'
import { ConsoleSink, FileSink, formatConsoleLine, formatJsonLine, MemorySink } from './sinks'
import type { LogRecord, LogSink } from './types'

const NOW = new Date('2026-11-27T12:00:00.123Z')
const fixedClock = (): Date => NOW

function recordingSink(): LogSink & { records: LogRecord[]; closed: number } {
  const sink = {
    records: [] as LogRecord[],
    closed: 0,
    write(record: LogRecord) {
      sink.records.push(record)
    },
    close() {
      sink.closed += 1
    },
  }
  return sink
}

describe('LogHub: records', () => {
  it('writes the time, level, scope and message, and nothing else, when there are no fields', () => {
    const { logger, records } = createMemoryLogger('capture', { now: fixedClock })
    logger.info('recording started')
    expect(records).toEqual([
      { ts: '2026-11-27T12:00:00.123Z', level: 'info', scope: 'capture', msg: 'recording started' },
    ])
    expect(Object.keys(records[0] ?? {})).toEqual(['ts', 'level', 'scope', 'msg'])
  })

  it('puts the code, the error and the other fields in their own places', () => {
    const { logger, records } = createMemoryLogger('capture', { now: fixedClock })
    const error = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    logger.error('chunk write failed', { code: 'CAP_E_DISK', err: error, index: 4, bytes: 12 })
    const [record] = records
    expect(record?.level).toBe('error')
    expect(record?.code).toBe('CAP_E_DISK')
    expect(record?.err).toMatchObject({
      name: 'Error',
      message: 'ENOSPC: no space left on device',
      code: 'ENOSPC',
    })
    expect(record?.data).toEqual({ index: 4, bytes: 12 })
    expect(Object.keys(record ?? {})).toEqual([
      'ts',
      'level',
      'scope',
      'msg',
      'code',
      'err',
      'data',
    ])
  })

  it('takes the code from a KeyrecError, and lets an explicit code win', () => {
    const { logger, records } = createMemoryLogger()
    const error = new KeyrecError('TRX_E_BAD_OUTPUT')
    logger.error('transcription failed', { err: error })
    logger.error('transcription failed', { err: error, code: 'TRX_E_WHISPER_FAILED' })
    logger.error('plain error', { err: new Error('x') })
    expect(records.map((record) => record.code)).toEqual([
      'TRX_E_BAD_OUTPUT',
      'TRX_E_WHISPER_FAILED',
      undefined,
    ])
  })

  it('omits data when no field is left over, and err when none is given', () => {
    const { logger, records } = createMemoryLogger()
    logger.warn('only a code', { code: 'STO_E_SETTINGS_CORRUPT' })
    expect(records[0]).not.toHaveProperty('data')
    expect(records[0]).not.toHaveProperty('err')
  })

  it('redacts the message, the fields and the error before any sink sees them', () => {
    const redactor = createRedactor({
      caseInsensitive: false,
      roots: [{ path: '/home/ann', label: '~' }],
      usernames: ['ann'],
    })
    const { logger, records } = createMemoryLogger('x', { redactor })
    const error = new Error('open /home/ann/a.wav failed for ann@example.com')
    logger.error('could not read /home/ann/b.wav', {
      err: error,
      file: '/home/ann/c.wav',
      token: 'secret',
      text: 'what somebody said',
    })
    const written = JSON.stringify(records)
    expect(written).not.toMatch(/ann@example|\/home\/ann|secret|somebody said/)
    expect(records[0]?.msg).toBe('could not read ~/b.wav')
    expect(records[0]?.data).toEqual({ file: '~/c.wav', token: '<redacted>', text: '<omitted>' })
  })

  it('keeps one record on one line even when the text has line breaks', () => {
    const { logger, records } = createMemoryLogger()
    logger.info('line one\nline two\r\n{"fake":"record"}', { note: 'a\nb' })
    const line = formatJsonLine(records[0] as LogRecord)
    expect(line.endsWith('\n')).toBe(true)
    expect(line.slice(0, -1)).not.toContain('\n')
    expect(JSON.parse(line)).toMatchObject({ msg: 'line one\nline two\r\n{"fake":"record"}' })
  })
})

describe('LogHub: levels and scopes', () => {
  it('drops records below the level, and `setLevel` takes effect for existing loggers', () => {
    const hub = new LogHub({ level: 'warn' })
    const sink = recordingSink()
    hub.addSink(sink)
    const logger = hub.logger('x')
    logger.debug('d')
    logger.info('i')
    logger.warn('w')
    logger.error('e')
    expect(sink.records.map((record) => record.msg)).toEqual(['w', 'e'])

    hub.setLevel('debug')
    expect(hub.getLevel()).toBe('debug')
    logger.debug('d2')
    expect(sink.records.map((record) => record.msg)).toEqual(['w', 'e', 'd2'])
  })

  it('does no work for a record below the level', () => {
    const now = vi.fn(fixedClock)
    const redactor = createRedactor({ caseInsensitive: false })
    const redactString = vi.spyOn(redactor, 'string')
    const redactValue = vi.spyOn(redactor, 'value')
    const hub = new LogHub({ level: 'error', now, redactor })
    hub.addSink(recordingSink())
    hub.logger('x').debug('skipped', { big: 'x'.repeat(10_000), err: new Error('skipped') })
    expect(now).not.toHaveBeenCalled()
    expect(redactString).not.toHaveBeenCalled()
    expect(redactValue).not.toHaveBeenCalled()
  })

  it('names child scopes after their parent', () => {
    const { logger, records } = createMemoryLogger('capture')
    const child = logger.child('chunk-writer')
    expect(child.scope).toBe('capture.chunk-writer')
    expect(child.child('fsync').scope).toBe('capture.chunk-writer.fsync')
    child.info('hi')
    expect(records[0]?.scope).toBe('capture.chunk-writer')
  })

  it('applies a redactor that is set after the logger was created', () => {
    const hub = new LogHub({ redactor: createRedactor({ caseInsensitive: false }) })
    const sink = recordingSink()
    hub.addSink(sink)
    const logger = hub.logger('x')
    logger.info('/srv/clients/acme/a.webm')
    hub.getRedactor().addRoot({ path: '/srv/clients/acme', label: '<recordings>' })
    logger.info('/srv/clients/acme/a.webm')
    hub.setRedactor(createRedactor({ caseInsensitive: false, usernames: ['acme'] }))
    logger.info('/srv/clients/acme/a.webm')
    expect(sink.records.map((record) => record.msg)).toEqual([
      '/srv/clients/acme/a.webm',
      '<recordings>/a.webm',
      '/srv/clients/<user>/a.webm',
    ])
  })
})

describe('LogHub: sinks', () => {
  it('keeps records until a sink exists, then gives every sink all of them in order', () => {
    const hub = new LogHub()
    const logger = hub.logger('boot')
    logger.info('one')
    logger.info('two')
    const a = recordingSink()
    const b = recordingSink()
    hub.addSinks([a, b])
    logger.info('three')
    expect(a.records.map((record) => record.msg)).toEqual(['one', 'two', 'three'])
    expect(b.records.map((record) => record.msg)).toEqual(['one', 'two', 'three'])
  })

  it('keeps only the newest records while it waits', () => {
    const hub = new LogHub({ pendingLimit: 2 })
    const logger = hub.logger('boot')
    for (const text of ['1', '2', '3', '4']) logger.info(text)
    const sink = recordingSink()
    hub.addSink(sink)
    expect(sink.records.map((record) => record.msg)).toEqual(['3', '4'])
  })

  it('does not hand the waiting records to nobody', () => {
    const hub = new LogHub()
    hub.logger('boot').info('kept')
    hub.addSinks([])
    const sink = recordingSink()
    hub.addSink(sink)
    expect(sink.records.map((record) => record.msg)).toEqual(['kept'])
  })

  it('does not replay old records to a sink that joins later', () => {
    const hub = new LogHub()
    const first = recordingSink()
    hub.addSink(first)
    hub.logger('x').info('before')
    const late = recordingSink()
    hub.addSink(late)
    hub.logger('x').info('after')
    expect(first.records).toHaveLength(2)
    expect(late.records.map((record) => record.msg)).toEqual(['after'])
  })

  it('survives a sink that throws, and still serves the others', () => {
    const hub = new LogHub()
    const healthy = recordingSink()
    hub.addSinks([
      {
        write() {
          throw new Error('disk on fire')
        },
      },
      healthy,
    ])
    expect(() => {
      hub.logger('x').error('still logged')
    }).not.toThrow()
    expect(healthy.records).toHaveLength(1)
  })

  it('detaches and closes sinks, and buffers again when none is left', () => {
    const hub = new LogHub()
    const sink = recordingSink()
    const detach = hub.addSink(sink)
    hub.logger('x').info('one')
    detach()
    detach() // a second call is harmless
    expect(sink.closed).toBe(1)
    hub.logger('x').info('two')
    expect(sink.records).toHaveLength(1)

    const next = recordingSink()
    hub.addSink(next)
    expect(next.records.map((record) => record.msg)).toEqual(['two'])
  })

  it('closes every sink on close(), even when one fails to close', () => {
    const hub = new LogHub()
    const healthy = recordingSink()
    hub.addSinks([
      {
        write: () => undefined,
        close() {
          throw new Error('cannot close')
        },
      },
      healthy,
    ])
    expect(() => {
      hub.close()
    }).not.toThrow()
    expect(healthy.closed).toBe(1)
  })

  it('never throws, whatever a call site passes', () => {
    const hub = new LogHub({
      now: () => {
        throw new Error('clock broke')
      },
    })
    const sink = recordingSink()
    hub.addSink(sink)
    expect(() => {
      hub.logger('x').info('no clock')
    }).not.toThrow()
    expect(sink.records).toHaveLength(0)

    const { logger, records } = createMemoryLogger()
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(() => {
      logger.info('hostile', { proxy, cyclic, big: 10n, sym: Symbol('s'), err: proxy })
    }).not.toThrow()
    expect(records).toHaveLength(1)
    expect(() => JSON.stringify(records)).not.toThrow()
  })
})

describe('the default hub', () => {
  afterEach(() => {
    defaultHub.setLevel('info')
  })

  it('is what createLogger writes to', () => {
    defaultHub.setLevel('debug')
    const sink = recordingSink()
    const detach = defaultHub.addSink(sink)
    try {
      createLogger('ipc').child('router').warn('hello')
    } finally {
      detach()
    }
    expect(sink.records.at(-1)).toMatchObject({ scope: 'ipc.router', level: 'warn', msg: 'hello' })
  })
})

describe('environmentRedactor', () => {
  const redactor = environmentRedactor()

  it.skipIf(homedir().length < 4)('hides the home folder of this machine', () => {
    const path = join(homedir(), 'Videos', 'KEYREC', 'a.webm')
    expect(redactor.string(path)).toBe(['~', 'Videos', 'KEYREC', 'a.webm'].join(sep))
  })

  it.skipIf(userInfo().username.length < 3)('hides the account name of this machine', () => {
    expect(redactor.string(`signed in as ${userInfo().username}`)).toBe('signed in as <user>')
  })

  it.skipIf(tmpdir().length < 4)('shows the temp folder as <temp>', () => {
    // The temp folder usually sits in the home folder, and the longer folder wins.
    expect(redactor.string(join(tmpdir(), 'keyrec', 'x.wav'))).toBe(
      ['<temp>', 'keyrec', 'x.wav'].join(sep),
    )
  })
})

describe('sinks', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'keyrec-sinks-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('FileSink writes one JSON object per line that reads back', () => {
    const file = new RotatingFile({ dir })
    const hub = new LogHub({ now: fixedClock })
    hub.addSink(new FileSink(file))
    hub.logger('capture').info('a', { n: 1 })
    hub.logger('capture').error('b', { code: 'CAP_E_DISK' })
    hub.close()
    const lines = readFileSync(join(dir, 'keyrec.log'), 'utf8').split('\n')
    expect(lines.at(-1)).toBe('')
    expect(lines.slice(0, -1).map((text) => JSON.parse(text) as unknown)).toEqual([
      { ts: '2026-11-27T12:00:00.123Z', level: 'info', scope: 'capture', msg: 'a', data: { n: 1 } },
      {
        ts: '2026-11-27T12:00:00.123Z',
        level: 'error',
        scope: 'capture',
        msg: 'b',
        code: 'CAP_E_DISK',
      },
    ])
  })

  it('FileSink says so in the log when lines were lost, once the disk takes writes again', () => {
    let full = true
    const writeSync = (fd: number, data: string): number => {
      if (full) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
      return nodeFs.writeSync(fd, data)
    }
    const fs = { ...nodeFs, writeSync } as unknown as RotatingFileSystem
    const sink = new FileSink(new RotatingFile({ dir, fs }))
    const hub = new LogHub({ now: fixedClock })
    hub.addSink(sink)
    const logger = hub.logger('x')

    logger.info('lost 1')
    logger.info('lost 2')
    logger.info('lost 3')
    full = false
    logger.info('first after')
    logger.info('second after')
    hub.close()

    const records = readFileSync(join(dir, 'keyrec.log'), 'utf8')
      .trim()
      .split('\n')
      .map((text) => JSON.parse(text) as LogRecord)
    expect(records.map((record) => record.msg)).toEqual([
      'Log lines were lost because the log file could not be written',
      'first after',
      'second after',
    ])
    expect(records[0]).toMatchObject({ level: 'warn', scope: 'log', data: { lost: 3 } })
  })

  it('FileSink falls back to a bare record when one cannot be serialized', () => {
    const record = {
      ts: NOW.toISOString(),
      level: 'info',
      scope: 'x',
      msg: 'm',
      data: { n: 1n },
    } as unknown as LogRecord
    expect(JSON.parse(formatJsonLine(record))).toEqual({
      ts: NOW.toISOString(),
      level: 'info',
      scope: 'x',
      msg: 'A log record could not be serialized',
    })
  })

  describe('ConsoleSink', () => {
    const target = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    beforeEach(() => {
      for (const method of Object.values(target)) method.mockClear()
    })

    it('prints each level with the matching console method', () => {
      const hub = new LogHub({ level: 'debug', now: fixedClock })
      hub.addSink(new ConsoleSink(target))
      const logger = hub.logger('x')
      logger.debug('d')
      logger.info('i')
      logger.warn('w')
      logger.error('e')
      expect(target.debug).toHaveBeenCalledExactlyOnceWith('12:00:00.123 DEBUG [x] d')
      expect(target.info).toHaveBeenCalledExactlyOnceWith('12:00:00.123 INFO  [x] i')
      expect(target.warn).toHaveBeenCalledExactlyOnceWith('12:00:00.123 WARN  [x] w')
      expect(target.error).toHaveBeenCalledExactlyOnceWith('12:00:00.123 ERROR [x] e')
    })

    it('prints the code, the fields, the stack and the cause chain', () => {
      const { logger, records } = createMemoryLogger('capture', { now: fixedClock })
      const cause = new Error('ENOSPC')
      const error = new KeyrecError('CAP_E_DISK', 'write failed', { cause })
      logger.error('chunk failed', { err: error, index: 4 })
      const text = formatConsoleLine(records[0] as LogRecord)
      const [first, ...rest] = text.split('\n')
      expect(first).toBe('12:00:00.123 ERROR [capture] chunk failed (CAP_E_DISK) {"index":4}')
      expect(rest.join('\n')).toContain('KeyrecError: write failed')
      expect(rest.join('\n')).toContain('Caused by: Error: ENOSPC')
    })

    it('describes an error that has no stack, or is not an object', () => {
      const base = { ts: NOW.toISOString(), level: 'error', scope: 's', msg: 'm' } as const
      expect(formatConsoleLine({ ...base, err: { name: 'Oops', message: 'bad' } })).toBe(
        '12:00:00.123 ERROR [s] m\nOops: bad',
      )
      expect(formatConsoleLine({ ...base, err: 'just text' })).toBe(
        '12:00:00.123 ERROR [s] m\njust text',
      )
      expect(formatConsoleLine({ ...base, err: {} })).toBe('12:00:00.123 ERROR [s] m\nError: ')
    })
  })

  it('MemorySink keeps the newest records within its limit and drains', () => {
    const sink = new MemorySink(2)
    const hub = new LogHub()
    hub.addSink(sink)
    for (const text of ['a', 'b', 'c']) hub.logger('x').info(text)
    expect(sink.records.map((record) => record.msg)).toEqual(['b', 'c'])
    expect(sink.drain().map((record) => record.msg)).toEqual(['b', 'c'])
    expect(sink.records).toHaveLength(0)
  })
})
