// `npm run check:i18n` (PKG-03; .github/workflows/ci.yml runs it): every locale folder must stay in
// step with English. A missing pt-BR key fails the build. The rules are in
// src/shared/i18n/check.ts.
//
//   node scripts/check-i18n.ts [--locales <folder>]
//
// Exit code 0: in step. 1: problems found. 2: the folder or the arguments are unusable.
//
// Node runs this file directly with native type stripping, so it is erasable TypeScript only (no
// enums), relative imports carry their `.ts` extension, and it may only import code that needs no
// bundler (no `import.meta.glob`, no `.vue`).

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { flattenTree } from '../src/shared/i18n/catalog.ts'
import { checkCatalogs, type Problem, type RawCatalogs } from '../src/shared/i18n/check.ts'
import { SOURCE_LOCALE } from '../src/shared/i18n/locales.ts'

const USAGE = 'usage: node scripts/check-i18n.ts [--locales <folder>]'

/** Reads locales/<locale>/<namespace>.json. A file that is not valid JSON becomes a problem. */
function loadLocales(folder: string): { raw: RawCatalogs; problems: Problem[] } {
  const raw = new Map<string, Map<string, unknown>>()
  const problems: Problem[] = []
  const locales = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort()
  for (const locale of locales) {
    const files = new Map<string, unknown>()
    const names = readdirSync(join(folder, locale), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort()
    for (const name of names) {
      const namespace = name.slice(0, -'.json'.length)
      try {
        files.set(
          namespace,
          JSON.parse(readFileSync(join(folder, locale, name), 'utf8')) as unknown,
        )
      } catch (error) {
        files.set(namespace, undefined)
        problems.push({
          code: 'invalid-json',
          locale,
          namespace,
          message: `not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        })
      }
    }
    raw.set(locale, files)
  }
  return { raw, problems }
}

function fileOf(folder: string, problem: Problem): string {
  const path =
    problem.namespace === undefined
      ? join(folder, problem.locale, '/')
      : join(folder, problem.locale, `${problem.namespace}.json`)
  return relative(process.cwd(), path).replaceAll('\\', '/')
}

// GitHub Actions workflow commands: the message and the properties have their own escapes.
const escapeData = (text: string): string =>
  text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
const escapeProperty = (text: string): string =>
  escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C')

function report(folder: string, problems: readonly Problem[]): void {
  for (const problem of problems) {
    const file = fileOf(folder, problem)
    const where = problem.key === undefined ? '' : `${problem.key}: `
    console.error(`${file}: ${where}${problem.message} [${problem.code}]`)
    if (process.env.GITHUB_ACTIONS === 'true') {
      console.log(
        `::error file=${escapeProperty(file)},title=${escapeProperty(`check:i18n (${problem.code})`)}::${escapeData(`${where}${problem.message}`)}`,
      )
    }
  }
  const count = String(problems.length)
  console.error(`check:i18n: ${count} problem${problems.length === 1 ? '' : 's'} found`)
}

function countMessages(raw: RawCatalogs): number {
  let total = 0
  for (const [namespace, content] of raw.get(SOURCE_LOCALE) ?? []) {
    const flat = new Map<string, string>()
    flattenTree(content, namespace, flat)
    total += flat.size
  }
  return total
}

function run(argv: readonly string[]): number {
  let folder = resolve(import.meta.dirname, '..', 'locales')
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? ''
    const value = argv[index + 1]
    if (argument === '--help' || argument === '-h') {
      console.log(USAGE)
      return 0
    } else if (argument === '--locales' && value !== undefined) {
      folder = resolve(value)
      index += 1
    } else if (argument.startsWith('--locales=')) {
      folder = resolve(argument.slice('--locales='.length))
    } else {
      console.error(`check:i18n: unexpected argument "${argument}"\n${USAGE}`)
      return 2
    }
  }

  let loaded: ReturnType<typeof loadLocales>
  try {
    loaded = loadLocales(folder)
  } catch (error) {
    console.error(
      `check:i18n: cannot read ${folder}: ${error instanceof Error ? error.message : String(error)}`,
    )
    return 2
  }

  const problems = [...loaded.problems, ...checkCatalogs(loaded.raw)]
  if (problems.length > 0) {
    report(folder, problems)
    return 1
  }
  const locales = [...loaded.raw.keys()].join(', ')
  console.log(
    `check:i18n: OK, ${locales} are in step (${String(countMessages(loaded.raw))} messages in ${SOURCE_LOCALE})`,
  )
  return 0
}

process.exitCode = run(process.argv.slice(2))
