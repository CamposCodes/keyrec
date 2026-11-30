import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTypeBuffer, findTypeahead, TYPEAHEAD_RESET_MS } from './typeahead.ts'

// UI-12: the type-ahead that Menu and Select share.

const LABELS = ['Auto-detect', 'English', 'Português', 'Español', 'Árabe', null, 'Alemão']

describe('findTypeahead', () => {
  it('goes to the first entry after the current one that starts with the letter', () => {
    expect(findTypeahead(LABELS, 'e', 0)).toBe(1)
    expect(findTypeahead(LABELS, 'p', 0)).toBe(2)
    expect(findTypeahead(LABELS, 'p', 3)).toBe(2)
  })

  it('walks through the entries that share a letter, and wraps', () => {
    // E: English, Español
    expect(findTypeahead(LABELS, 'e', -1)).toBe(1)
    expect(findTypeahead(LABELS, 'e', 1)).toBe(3)
    expect(findTypeahead(LABELS, 'e', 3)).toBe(1)
  })

  it('treats a letter pressed again and again as the same letter, not as a word', () => {
    expect(findTypeahead(LABELS, 'ee', 1)).toBe(3)
    expect(findTypeahead(LABELS, 'eee', 3)).toBe(1)
  })

  it('narrows down with several letters, from the current entry on (which may be the match)', () => {
    expect(findTypeahead(LABELS, 'es', 3)).toBe(3)
    expect(findTypeahead(LABELS, 'es', 0)).toBe(3)
    expect(findTypeahead(LABELS, 'en', 0)).toBe(1)
    expect(findTypeahead(LABELS, 'por', 0)).toBe(2)
  })

  it('ignores case and accents: a finds Árabe and Alemão, and the accent can be typed or not', () => {
    expect(findTypeahead(LABELS, 'a', 0)).toBe(4)
    expect(findTypeahead(LABELS, 'a', 4)).toBe(6)
    expect(findTypeahead(LABELS, 'al', 0)).toBe(6)
    expect(findTypeahead(LABELS, 'AL', 0)).toBe(6)
    expect(findTypeahead(LABELS, 'ár', 0)).toBe(4)
  })

  it('skips the entries that cannot be chosen (null)', () => {
    expect(findTypeahead(['One', null, 'Two'], 't', -1)).toBe(2)
    expect(findTypeahead([null, null], 'a', -1)).toBe(-1)
  })

  it('says -1 when nothing matches, and for nothing typed', () => {
    expect(findTypeahead(LABELS, 'x', 0)).toBe(-1)
    expect(findTypeahead(LABELS, '', 0)).toBe(-1)
    expect(findTypeahead([], 'a', -1)).toBe(-1)
  })
})

describe('createTypeBuffer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('collects the letters typed in quick succession, in lower case', () => {
    const buffer = createTypeBuffer()

    expect(buffer.add('P')).toBe('p')
    vi.advanceTimersByTime(TYPEAHEAD_RESET_MS - 1)
    expect(buffer.add('o')).toBe('po')
    vi.advanceTimersByTime(TYPEAHEAD_RESET_MS - 1)
    expect(buffer.add('R')).toBe('por')
  })

  it('starts again after half a second of silence', () => {
    const buffer = createTypeBuffer()
    buffer.add('p')

    vi.advanceTimersByTime(TYPEAHEAD_RESET_MS)

    expect(buffer.add('e')).toBe('e')
  })

  it('forgets everything on clear, and leaves no timer behind', () => {
    const buffer = createTypeBuffer()
    buffer.add('p')

    buffer.clear()

    expect(vi.getTimerCount()).toBe(0)
    expect(buffer.add('e')).toBe('e')
  })
})
