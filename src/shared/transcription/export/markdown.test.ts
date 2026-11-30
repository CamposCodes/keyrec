import { describe, expect, it } from 'vitest'
import { escapeMarkdown, exportMarkdown, yamlString } from './markdown'
import {
  LABELS_EN,
  LABELS_PT,
  RECORDING_ID,
  makeSegment,
  makeTranscript,
  sampleTranscripts,
} from './transcript.testkit'

// The Markdown exporter (TRX-08): the front matter, the title, the blocks, and the escaping that
// keeps a transcript from turning into markup.

const options = { speakerLabels: LABELS_PT, title: 'Reunião de produto' }

describe('exportMarkdown', () => {
  it('writes the front matter, the title, and a block with a heading for each paragraph', () => {
    const transcript = makeTranscript(
      [
        makeSegment(0, 2000, 'Olá, pessoal.', { speaker: 'me' }),
        makeSegment(2000, 4000, 'Vamos começar.', { speaker: 'me' }),
        makeSegment(10_000, 12_000, 'Tudo bem.', { speaker: 'others' }),
      ],
      { durationMs: 754_000 },
    )

    expect(exportMarkdown(transcript, options)).toBe(
      [
        '---',
        'title: "Reunião de produto"',
        'date: 2026-11-28T14:03:22.000Z',
        'duration: "00:12:34"',
        'model: "base"',
        'language: "pt"',
        '---',
        '',
        '# Reunião de produto',
        '',
        '## [00:00] Eu',
        '',
        'Olá, pessoal. Vamos começar.',
        '',
        '## [00:10] Outros',
        '',
        'Tudo bem.',
        '',
      ].join('\n'),
    )
  })

  it('has a heading with the time alone for a paragraph with no speaker', () => {
    const transcript = makeTranscript([
      makeSegment(0, 2000, 'Um.'),
      makeSegment(65_000, 66_000, 'Dois.'),
    ])

    expect(exportMarkdown(transcript, options)).toContain(
      '\n## [00:00]\n\nUm.\n\n## [01:05]\n\nDois.\n',
    )
  })

  it('shows the hours of a heading once there is an hour', () => {
    const transcript = makeTranscript([makeSegment(3_723_000, 3_725_000, 'Tarde.')])

    expect(exportMarkdown(transcript, options)).toContain('\n## [01:02:03]\n')
  })

  it('writes the labels it is given in the headings, in whatever language', () => {
    const transcript = makeTranscript([makeSegment(0, 2000, 'Hi.', { speaker: 'others' })])

    expect(exportMarkdown(transcript, { speakerLabels: LABELS_EN, title: 'Call' })).toContain(
      '\n## [00:00] Others\n',
    )
  })

  it('quotes every value, so that a language such as Norwegian is not read as "false"', () => {
    const transcript = makeTranscript([], { language: 'no', model: 'tiny.en-q5_1' })
    const markdown = exportMarkdown(transcript, options)

    expect(markdown).toContain('\nmodel: "tiny.en-q5_1"\nlanguage: "no"\n')
    expect(markdown).not.toContain('language: no\n')
  })

  it('says that the text is a translation, after the language', () => {
    const translated = exportMarkdown(makeTranscript([], { translated: true }), options)
    const original = exportMarkdown(makeTranscript([]), options)

    expect(translated).toContain('language: "pt"\ntranslated: true\n---\n')
    expect(original).not.toContain('translated')
  })

  it('is the front matter and the title for a transcript with no speech', () => {
    expect(exportMarkdown(makeTranscript([], { durationMs: 5000 }), options)).toBe(
      [
        '---',
        'title: "Reunião de produto"',
        'date: 2026-11-28T14:03:22.000Z',
        'duration: "00:00:05"',
        'model: "base"',
        'language: "pt"',
        '---',
        '',
        '# Reunião de produto',
        '',
      ].join('\n'),
    )
  })

  it('cleans the title, quotes it for YAML and escapes it for Markdown', () => {
    const markdown = exportMarkdown(makeTranscript([]), {
      speakerLabels: LABELS_PT,
      title: ' Weekly "sync": a\n* b_c ',
    })

    expect(markdown).toContain('\ntitle: "Weekly \\"sync\\": a * b_c"\n')
    expect(markdown).toContain('\n# Weekly "sync": a \\* b_c\n')
  })

  it('takes the id of the recording for a title that is blank', () => {
    const markdown = exportMarkdown(makeTranscript([]), { speakerLabels: LABELS_PT, title: ' \n ' })

    expect(markdown).toContain(`\ntitle: "${RECORDING_ID}"\n`)
    expect(markdown).toContain(`\n# ${RECORDING_ID}\n`)
  })

  it('escapes the text of the paragraphs and the labels in the headings', () => {
    const transcript = makeTranscript([
      makeSegment(0, 2000, '# 1 prioridade e *ênfase*', { speaker: 'me' }),
    ])

    const markdown = exportMarkdown(transcript, {
      speakerLabels: { me: '_A_', others: 'Outros' },
      title: 'T',
    })

    expect(markdown).toContain('\n## [00:00] \\_A\\_\n\n\\# 1 prioridade e \\*ênfase\\*\n')
  })

  it('ends with a line ending, uses LF and has no byte order mark', () => {
    for (const transcript of Object.values(sampleTranscripts())) {
      const markdown = exportMarkdown(transcript, options)

      expect(markdown.endsWith('\n')).toBe(true)
      expect(markdown).not.toContain('\r')
      expect(markdown.startsWith('---\ntitle: ')).toBe(true)
    }
  })
})

describe('escapeMarkdown', () => {
  it.each([
    ['*bold* `code` ~~s~~ ~5', '\\*bold\\* \\`code\\` \\~\\~s\\~\\~ \\~5'],
    ['_italic_ e __bold__', '\\_italic\\_ e \\_\\_bold\\_\\_'],
    ['_start end_ x_ _y a__b', '\\_start end\\_ x\\_ \\_y a\\_\\_b'],
    [
      'snake_case relatorio_final_v2.xlsx 2026_11_28',
      'snake_case relatorio_final_v2.xlsx 2026_11_28',
    ],
    ['https://x.com/a_b/c_d?e=f_g', 'https://x.com/a_b/c_d?e=f_g'],
    ['ação_final e _ação', 'ação_final e \\_ação'],
    ['[link](http://x) e [^1]', '\\[link\\](http://x) e \\[^1\\]'],
    ['C:\\temp', 'C:\\\\temp'],
    ['<b>negrito</b> <!-- <?x', '\\<b>negrito\\</b> \\<!-- \\<?x'],
    ['a < b, <3 e 5<6', 'a < b, <3 e 5<6'],
    ['&copy; &#169; &amp; &x', '\\&copy; \\&#169; \\&amp; &x'],
    ['AT&T R&D & co', 'AT&T R&D & co'],
  ])('writes inline markup as it is: %s', (text, escaped) => {
    expect(escapeMarkdown(text)).toBe(escaped)
  })

  it.each([
    ['# 1 prioridade', '\\# 1 prioridade'],
    ['###### seis', '\\###### seis'],
    ['#', '\\#'],
    ['####### sete', '####### sete'],
    ['#hashtag', '#hashtag'],
    ['> citação', '\\> citação'],
    ['>sem espaço', '\\>sem espaço'],
    ['- item', '\\- item'],
    ['+ item', '\\+ item'],
    ['---', '\\---'],
    ['1. primeiro', '1\\. primeiro'],
    ['12) segundo', '12\\) segundo'],
    ['2026. Foi um ano', '2026\\. Foi um ano'],
    ['1.5 vezes', '1.5 vezes'],
    ['3 vezes', '3 vezes'],
    ['Olá, mundo.', 'Olá, mundo.'],
  ])('writes what starts a block as text: %s', (text, escaped) => {
    expect(escapeMarkdown(text)).toBe(escaped)
  })

  it('does not escape in the middle of a text what only matters at the start', () => {
    expect(escapeMarkdown('veja # 1 e - 2 e 3. fim > x')).toBe('veja # 1 e - 2 e 3. fim > x')
  })
})

describe('yamlString', () => {
  it.each([
    'simple',
    'ação e "aspas" e \\ barra',
    'duas\nlinhas\te tab',
    '12:34',
    'no',
    '\u{85} next line, \u{2028} line sep, \u{2029} paragraph sep, \u{feff} bom',
    '\u{1f600} emoji',
  ])('writes %j so that it reads back as the same text', (text) => {
    const yaml = yamlString(text)

    expect(yaml.startsWith('"')).toBe(true)
    expect(yaml.endsWith('"')).toBe(true)
    // YAML double-quoted scalars and JSON strings take the same escapes.
    expect(JSON.parse(yaml)).toBe(text)
  })

  it('writes the characters that YAML 1.1 reads as line breaks as escapes', () => {
    const yaml = yamlString('a\u{85}b\u{2028}c\u{2029}d\u{feff}e')

    expect(yaml).toBe('"a\\u0085b\\u2028c\\u2029d\\ufeffe"')
    expect(yaml).not.toMatch(/[\u{85}\u{2028}\u{2029}\u{feff}]/u)
  })
})
