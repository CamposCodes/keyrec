import { describe, expect, it } from 'vitest'
import { buildRuns, findMatches, foldText, uncertainRanges } from './transcriptSearch.ts'

// UI-12: the search of the transcript and the marks that it and the confidence draw. Plain text in,
// ranges and runs out.

describe('foldText', () => {
  it('makes lower case and takes the accents off, one folded unit for each letter', () => {
    const { folded, from, to } = foldText('Reunião ÁRABE')

    expect(folded).toBe('reuniao arabe')
    expect(from).toHaveLength(folded.length)
    expect(from.slice(0, 3)).toEqual([0, 1, 2])
    expect(to.slice(0, 3)).toEqual([1, 2, 3])
  })

  it('says where each folded unit came from in the original text', () => {
    const { from, to } = foldText('Cão')

    expect(from).toEqual([0, 1, 2])
    expect(to).toEqual([1, 2, 3])
  })

  it('keeps a letter and the combining mark after it together, so that a match never splits them', () => {
    // "e" followed by U+0301, which is "é" written in two pieces.
    const { folded, from, to } = foldText('café!')

    expect(folded).toBe('cafe!')
    expect(from).toEqual([0, 1, 2, 3, 5])
    // The "e" ends after its mark, at 5.
    expect(to).toEqual([1, 2, 3, 5, 6])
  })

  it('does not cut a character that is two code units long', () => {
    const { folded, from, to } = foldText('a😀b')

    expect(folded).toBe('a😀b')
    // The emoji is two units of the folded text, both from the same character.
    expect(from).toEqual([0, 1, 1, 3])
    expect(to).toEqual([1, 3, 3, 4])
  })

  it('drops a combining mark that has no letter in front of it', () => {
    const { folded } = foldText('́a')

    expect(folded).toBe('a')
  })

  it('is empty for no text', () => {
    expect(foldText('')).toEqual({ folded: '', from: [], to: [] })
  })
})

describe('findMatches', () => {
  it('finds every place the query occurs, as ranges of the text', () => {
    expect(findMatches('o lançamento do lançamento', 'lançamento')).toEqual([
      [2, 12],
      [16, 26],
    ])
  })

  it('ignores case and accents on both sides', () => {
    expect(findMatches('A reunião começa', 'reuniao')).toEqual([[2, 9]])
    expect(findMatches('A reuniao começa', 'REUNIÃO')).toEqual([[2, 9]])
    expect(findMatches('Árabe', 'arabe')).toEqual([[0, 5]])
  })

  it('maps the match back to the original text when it is written with combining marks', () => {
    expect(findMatches('réunion', 'reunion')).toEqual([[0, 8]])
  })

  it('finds a part of a word, and a phrase with a space in it', () => {
    expect(findMatches('vamos começar agora', 'meçar a')).toEqual([[8, 15]])
    expect(findMatches('vamos começar', 'omeç')).toEqual([[7, 11]])
  })

  it('does not overlap the matches it finds', () => {
    expect(findMatches('aaaa', 'aa')).toEqual([
      [0, 2],
      [2, 4],
    ])
    expect(findMatches('aaa', 'aa')).toEqual([[0, 2]])
  })

  it('finds nothing for an empty query, a query of spaces, or a word that is not there', () => {
    expect(findMatches('texto', '')).toEqual([])
    expect(findMatches('texto', '   ')).toEqual([])
    expect(findMatches('texto', 'outro')).toEqual([])
  })

  it('trims the query, so that a space typed by habit does not hide a match', () => {
    expect(findMatches('bom dia', ' dia ')).toEqual([[4, 7]])
  })

  it('finds nothing in an empty text', () => {
    expect(findMatches('', 'a')).toEqual([])
  })
})

describe('uncertainRanges', () => {
  const words = (...entries: [string, number][]) => entries.map(([text, p]) => ({ text, p }))

  it('gives the ranges of the words whose probability is under the threshold', () => {
    const text = 'O primeiro ponto é o lançamento'

    expect(
      uncertainRanges(text, words(['O', 0.9], ['primeiro', 0.9], ['lançamento', 0.31]), 0.5),
    ).toEqual([[21, 31]])
  })

  it('does not count a word at exactly the threshold as unsure', () => {
    expect(uncertainRanges('bom dia', words(['bom', 0.5], ['dia', 0.49]), 0.5)).toEqual([[4, 7]])
  })

  it('looks for the words in order, so that a word said twice is marked where it is', () => {
    const text = 'sim sim sim'

    expect(uncertainRanges(text, words(['sim', 0.9], ['sim', 0.2], ['sim', 0.9]), 0.5)).toEqual([
      [4, 7],
    ])
  })

  it('leaves out a word that cannot be found in the text, and goes on', () => {
    expect(uncertainRanges('bom dia', words(['xyz', 0.1], ['dia', 0.2]), 0.5)).toEqual([[4, 7]])
  })

  it('has no ranges for a segment without words, or with none that is unsure', () => {
    expect(uncertainRanges('bom dia', undefined, 0.5)).toEqual([])
    expect(uncertainRanges('bom dia', [], 0.5)).toEqual([])
    expect(uncertainRanges('bom dia', words(['bom', 0.9], ['dia', 0.9]), 0.5)).toEqual([])
  })

  it('takes the threshold that it is given', () => {
    expect(uncertainRanges('bom dia', words(['bom', 0.7], ['dia', 0.9]), 0.8)).toEqual([[0, 3]])
  })
})

describe('buildRuns', () => {
  it('is one plain run when nothing is marked', () => {
    expect(buildRuns('bom dia', [], [])).toEqual([
      { text: 'bom dia', hit: false, uncertain: false },
    ])
  })

  it('cuts the text at the edges of a match', () => {
    expect(buildRuns('bom dia a todos', [[4, 7]], [])).toEqual([
      { text: 'bom ', hit: false, uncertain: false },
      { text: 'dia', hit: true, uncertain: false },
      { text: ' a todos', hit: false, uncertain: false },
    ])
  })

  it('marks an unsure word', () => {
    expect(buildRuns('o lançamento é hoje', [], [[2, 12]])).toEqual([
      { text: 'o ', hit: false, uncertain: false },
      { text: 'lançamento', hit: false, uncertain: true },
      { text: ' é hoje', hit: false, uncertain: false },
    ])
  })

  it('splits a run where a match and an unsure word overlap, so that no run is half of either', () => {
    // "lançamento" is unsure (2 to 12), and the search found "çamen" inside it (5 to 10).
    expect(buildRuns('o lançamento é hoje', [[5, 10]], [[2, 12]])).toEqual([
      { text: 'o ', hit: false, uncertain: false },
      { text: 'lan', hit: false, uncertain: true },
      { text: 'çamen', hit: true, uncertain: true },
      { text: 'to', hit: false, uncertain: true },
      { text: ' é hoje', hit: false, uncertain: false },
    ])
  })

  it('joins neighbours that look alike', () => {
    expect(
      buildRuns(
        'abcdef',
        [
          [0, 2],
          [2, 4],
        ],
        [],
      ),
    ).toEqual([
      { text: 'abcd', hit: true, uncertain: false },
      { text: 'ef', hit: false, uncertain: false },
    ])
  })

  it('keeps the whole text, in order, whatever the ranges are', () => {
    const text = 'a reunião de planejamento do trimestre'
    const runs = buildRuns(
      text,
      [
        [2, 9],
        [20, 25],
      ],
      [
        [5, 15],
        [30, 38],
      ],
    )

    expect(runs.map((run) => run.text).join('')).toBe(text)
  })

  it('clamps a range that reaches past the text, and ignores an empty one', () => {
    expect(buildRuns('abc', [[1, 99]], [])).toEqual([
      { text: 'a', hit: false, uncertain: false },
      { text: 'bc', hit: true, uncertain: false },
    ])
    expect(buildRuns('abc', [[1, 1]], [])).toEqual([{ text: 'abc', hit: false, uncertain: false }])
  })

  it('has no runs for no text', () => {
    expect(buildRuns('', [], [])).toEqual([])
  })
})
