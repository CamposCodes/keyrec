import { EventEmitter } from 'node:events'
import { homedir } from 'node:os'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import type { LogMessage } from '../../shared/utility/protocol'
import { createMemoryLogger } from '../log'
import { UtilityLogForwarder, type LogForwardingOptions } from './log-forwarding'

// ARCH-13: what a utility process says reaches the main logger, redacted and rate limited.

function setup(options: LogForwardingOptions = {}, level: 'debug' | 'info' = 'debug') {
  const memory = createMemoryLogger('utility.transcriber', { level })
  let clock = 0
  const forwarder = new UtilityLogForwarder(memory.logger, { now: () => clock, ...options })
  return {
    ...memory,
    forwarder,
    /** Moves the monotonic clock of the rate limits. */
    advance: (ms: number): void => {
      clock += ms
    },
  }
}

function line(message: Partial<LogMessage> = {}): LogMessage {
  return { kind: 'log', level: 'info', scope: '', msg: 'hello', ...message }
}

/** Lets the stream deliver what was written to it. */
async function flushStream(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve)
  })
}

describe('forwarding a log message of the process (route 1)', () => {
  it('writes it to the logger of the process, at its level', () => {
    const { forwarder, records } = setup()
    forwarder.record(line({ level: 'warn', msg: 'model is slow' }))
    forwarder.record(line({ level: 'error', msg: 'it broke' }))
    expect(records.map(({ scope, level, msg }) => ({ scope, level, msg }))).toEqual([
      { scope: 'utility.transcriber', level: 'warn', msg: 'model is slow' },
      { scope: 'utility.transcriber', level: 'error', msg: 'it broke' },
    ])
  })

  it('puts the scope of the message under the scope of the process', () => {
    const { forwarder, records } = setup()
    forwarder.record(line({ scope: 'whisper.stderr' }))
    expect(records[0]?.scope).toBe('utility.transcriber.whisper.stderr')
  })

  it('cleans a scope that could pass for a path or a second line', () => {
    const { forwarder, records } = setup()
    forwarder.record(line({ scope: 'a/b\nc' }))
    expect(records[0]?.scope).toBe('utility.transcriber.a_b_c')
  })

  it('carries the fields as the data of the record', () => {
    const { forwarder, records } = setup()
    forwarder.record(line({ fields: { jobId: 'j1', steps: 4 } }))
    expect(records[0]?.data).toEqual({ jobId: 'j1', steps: 4 })
  })

  it('takes a registered code as the code of the record', () => {
    const { forwarder, records } = setup()
    forwarder.record(line({ level: 'error', fields: { code: 'TRX_E_BAD_OUTPUT' } }))
    expect(records[0]?.code).toBe('TRX_E_BAD_OUTPUT')
  })

  it('keeps a code that is not registered as data, so that it cannot pass for one', () => {
    const { forwarder, records } = setup()
    forwarder.record(line({ fields: { code: 'ENOENT', note: 'x' } }))
    expect(records[0]?.code).toBeUndefined()
    expect(records[0]?.data).toEqual({ childCode: 'ENOENT', note: 'x' })
  })

  it('keeps a code that is not text as data as well', () => {
    const { forwarder, records } = setup()
    forwarder.record(line({ fields: { code: 12 } }))
    expect(records[0]?.code).toBeUndefined()
    expect(records[0]?.data).toEqual({ childCode: 12 })
  })

  it('logs an error that the process sent, with its stack, as the error of the record', () => {
    const { forwarder, records } = setup()
    forwarder.record(
      line({
        level: 'error',
        fields: {
          err: {
            name: 'Error',
            message: 'disk full',
            stack: 'Error: disk full\n    at x',
            code: 'CAP_E_DISK',
          },
        },
      }),
    )
    expect(records[0]?.err).toMatchObject({ name: 'Error', message: 'disk full' })
    // An error that carries a registered code gives the record that code.
    expect(records[0]?.code).toBe('CAP_E_DISK')
  })

  it('has no data to log for a message without fields', () => {
    const { forwarder, records } = setup()
    forwarder.record(line())
    expect(records[0]?.data).toBeUndefined()
  })

  it('redacts what the process sends, as it does everything else the log is given', () => {
    const { forwarder, records } = setup()
    forwarder.record(
      line({
        msg: `opened ${homedir()}/KEYREC/meeting.wav for ann@example.com`,
        fields: { path: `${homedir()}/KEYREC/meeting.wav`, token: 'abc123' },
      }),
    )
    const record = JSON.stringify(records[0])
    expect(record).not.toContain(homedir().replaceAll('\\', '\\\\'))
    expect(record).not.toContain('ann@example.com')
    expect(record).toContain('<email>')
    expect(records[0]?.data).toMatchObject({ token: '<redacted>' })
  })

  it('drops what is below the level of the main log', () => {
    const { forwarder, records } = setup({}, 'info')
    forwarder.record(line({ level: 'debug', msg: 'chatter' }))
    forwarder.record(line({ level: 'info', msg: 'kept' }))
    expect(records.map((record) => record.msg)).toEqual(['kept'])
  })

  describe('rate limit', () => {
    const rate = { records: { burst: 3, perSecond: 1 } }

    it('lets a burst through, then says that it is dropping, once', () => {
      const { forwarder, records } = setup(rate)
      for (let index = 0; index < 8; index += 1)
        forwarder.record(line({ msg: `line ${String(index)}` }))
      expect(records.map((record) => record.msg)).toEqual([
        'line 0',
        'line 1',
        'line 2',
        'Utility process log rate limit reached: log lines are being dropped',
      ])
      expect(records[3]).toMatchObject({ level: 'warn', data: { route: 'records' } })
    })

    it('reports how many were dropped once the flood has eased, and not before 10 s', () => {
      const { forwarder, records, advance } = setup(rate)
      for (let index = 0; index < 8; index += 1) forwarder.record(line())
      // 5 lines were dropped. After 2 s two tokens are back, but the notice is not due yet.
      advance(2_000)
      forwarder.record(line({ msg: 'early' }))
      expect(records.at(-1)?.msg).toBe('early')
      expect(records.filter((record) => record.level === 'warn')).toHaveLength(1)
      // After 10 s since the first notice, the next line that gets through brings the count.
      advance(9_000)
      forwarder.record(line({ msg: 'late' }))
      expect(records.at(-2)).toMatchObject({
        level: 'warn',
        msg: 'Utility process log lines were dropped by the rate limit',
        data: { route: 'records', dropped: 5 },
      })
      expect(records.at(-1)?.msg).toBe('late')
    })

    it('keeps the flood of one route from using the other route up', () => {
      const { forwarder, records } = setup({ records: { burst: 1, perSecond: 1 } })
      for (let index = 0; index < 5; index += 1) forwarder.record(line())
      const stream = new PassThrough()
      forwarder.attach(stream, 'stderr')
      stream.write('a stack frame\n')
      return flushStream().then(() => {
        expect(records.map((record) => record.msg)).toContain('a stack frame')
      })
    })
  })
})

describe('forwarding what the process prints (route 2)', () => {
  it('writes stdout as info and stderr as warn, under their own scopes', async () => {
    const { forwarder, records } = setup()
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    forwarder.attach(stdout, 'stdout')
    forwarder.attach(stderr, 'stderr')
    stdout.write('loaded the model\n')
    stderr.write('Error: boom\n    at run (worker.js:1:1)\n')
    await flushStream()
    expect(records.map(({ scope, level, msg }) => ({ scope, level, msg }))).toEqual([
      { scope: 'utility.transcriber.stdout', level: 'info', msg: 'loaded the model' },
      { scope: 'utility.transcriber.stderr', level: 'warn', msg: 'Error: boom' },
      { scope: 'utility.transcriber.stderr', level: 'warn', msg: '    at run (worker.js:1:1)' },
    ])
  })

  it('joins a line that arrives in pieces, and strips the carriage return of Windows', async () => {
    const { forwarder, records } = setup()
    const stream = new PassThrough()
    forwarder.attach(stream, 'stdout')
    stream.write('first ha')
    stream.write('lf\r\nsecond\r\n')
    await flushStream()
    expect(records.map((record) => record.msg)).toEqual(['first half', 'second'])
  })

  it('decodes a character that a chunk boundary splits', async () => {
    const { forwarder, records } = setup()
    const stream = new PassThrough()
    forwarder.attach(stream, 'stdout')
    const bytes = Buffer.from('transcrição em português\n', 'utf8')
    // Cut in the middle of the two bytes of "ç".
    const cut = bytes.indexOf(0xc3) + 1
    stream.write(bytes.subarray(0, cut))
    stream.write(bytes.subarray(cut))
    await flushStream()
    expect(records.map((record) => record.msg)).toEqual(['transcrição em português'])
  })

  it('skips blank lines', async () => {
    const { forwarder, records } = setup()
    const stream = new PassThrough()
    forwarder.attach(stream, 'stdout')
    stream.write('\n  \r\nreal\n\n')
    await flushStream()
    expect(records.map((record) => record.msg)).toEqual(['real'])
  })

  it('writes the unfinished last line when the stream ends', async () => {
    const { forwarder, records } = setup()
    const stream = new PassThrough()
    forwarder.attach(stream, 'stderr')
    stream.write('no line break at the end')
    stream.end()
    await flushStream()
    expect(records.map((record) => record.msg)).toEqual(['no line break at the end'])
  })

  it('stops listening once detached, after writing what it had', async () => {
    const { forwarder, records } = setup()
    const stream = new PassThrough()
    const detach = forwarder.attach(stream, 'stdout')
    stream.write('complete\npartial')
    await flushStream()
    detach()
    detach()
    stream.write('ignored\n')
    await flushStream()
    expect(records.map((record) => record.msg)).toEqual(['complete', 'partial'])
  })

  it('cuts a line that is too long and marks the cut', async () => {
    const { forwarder, records } = setup({ maxLineLength: 20 })
    const stream = new PassThrough()
    forwarder.attach(stream, 'stdout')
    stream.write(`${'x'.repeat(50)}\n`)
    await flushStream()
    expect(records[0]?.msg).toBe(`${'x'.repeat(19)}…`)
  })

  it('does not hold a line that never ends without limit', async () => {
    const { forwarder, records } = setup({ maxLineLength: 10 })
    const stream = new PassThrough()
    forwarder.attach(stream, 'stdout')
    stream.write('y'.repeat(100))
    await flushStream()
    expect(records).toHaveLength(1)
    expect(records[0]?.msg).toBe(`${'y'.repeat(9)}…`)
  })

  it('redacts a path in a line, as the log does with every message', async () => {
    const { forwarder, records } = setup()
    const stream = new PassThrough()
    forwarder.attach(stream, 'stderr')
    stream.write(`Error: ENOENT ${homedir()}/KEYREC/lost.wav\n`)
    await flushStream()
    expect(records[0]?.msg).not.toContain(homedir())
    expect(records[0]?.msg).toContain('~')
  })

  it('also reads a stream that gives buffers although it was asked for text', async () => {
    const { forwarder, records } = setup()
    const stream = Object.assign(new EventEmitter(), { setEncoding: () => undefined })
    forwarder.attach(stream as unknown as NodeJS.ReadableStream, 'stdout')
    stream.emit('data', Buffer.from('from a buffer\n'))
    await flushStream()
    expect(records.map((record) => record.msg)).toEqual(['from a buffer'])
  })

  it('has nothing to listen to without a stream', () => {
    const { forwarder } = setup()
    const detach = forwarder.attach(null, 'stdout')
    expect(detach).toBeTypeOf('function')
    expect(() => {
      detach()
    }).not.toThrow()
  })

  it('rate limits the lines, and says so once', async () => {
    const { forwarder, records } = setup({ lines: { burst: 2, perSecond: 1 } })
    const stream = new PassThrough()
    forwarder.attach(stream, 'stderr')
    stream.write(Array.from({ length: 6 }, (_, index) => `line ${String(index)}\n`).join(''))
    await flushStream()
    expect(records.map((record) => record.msg)).toEqual([
      'line 0',
      'line 1',
      'Utility process log rate limit reached: log lines are being dropped',
    ])
    expect(records[2]?.data).toEqual({ route: 'lines' })
  })

  it('falls back to a clock of its own when none is given', () => {
    const memory = createMemoryLogger('utility.x')
    const forwarder = new UtilityLogForwarder(memory.logger)
    forwarder.record(line())
    expect(memory.records).toHaveLength(1)
  })
})
