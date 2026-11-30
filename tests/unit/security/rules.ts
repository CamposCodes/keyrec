import { isAllowedPath, type ModuleScan, type ModuleUse } from './scan'
import type { ExportRule, MethodRule } from './policy'

// How an allowlist of policy.ts is held against the output of the scanner. It is its own file so that
// rules.test.ts can feed it made-up files: the real tree passes, and a pass of a rule that cannot fail
// would mean nothing.

/** What a rule needs to know about a file. */
export interface FileFacts {
  readonly path: string
  /** What the file does with what `electron` gives out. */
  readonly electron?: ModuleScan | undefined
  /** Where the file reads a member with one of these names. */
  members?(
    wanted: ReadonlySet<string>,
  ): readonly { readonly line: number; readonly code: string; readonly name: string }[]
}

export function at(path: string, found: { readonly line: number; readonly code: string }): string {
  return `${path}:${String(found.line)}  ${found.code}`
}

/** Whether `use` of the exported value breaks `rule` in the file at `path`. */
export function isViolation(rule: ExportRule, path: string, use: ModuleUse): boolean {
  const allowed = rule.allowed.find((entry) => isAllowedPath(entry, path))
  switch (rule.mode) {
    case 'constructor': {
      const makesOne =
        use.kind === 'construct' ||
        use.kind === 'extends' ||
        use.kind === 'call' ||
        use.kind === 'escape' ||
        use.kind === 'dynamic-member'
      // The one door: the file that is named may construct, and do nothing else with the class.
      return makesOne && !(allowed !== undefined && use.kind === 'construct')
    }
    case 'any-use':
      return allowed === undefined
    case 'members':
      if (allowed === undefined) return true
      // A file that hands the object to a narrow interface (see `Allowed.handedOn`) escapes once, and
      // the test of that entry holds it to the count and to the interface.
      if (use.kind === 'escape' && allowed.handedOn !== undefined) return false
      return use.kind !== 'member' || !(allowed.members ?? []).includes(use.member ?? '')
  }
}

/** One line for every use of the export that `rule` does not allow, over all of `files`. */
export function exportViolations(rule: ExportRule, files: readonly FileFacts[]): string[] {
  const found: string[] = []
  for (const file of files) {
    for (const use of file.electron?.uses ?? []) {
      if (use.export === rule.export && isViolation(rule, file.path, use)) {
        const how = `${use.kind}${use.member === undefined ? '' : ` .${use.member}`}`
        found.push(`${at(file.path, use)}  [${how}]`)
      }
    }
  }
  return found
}

/** One line for every read of a guarded method, in a file that is not allowed to read it. */
export function methodViolations(rule: MethodRule, files: readonly FileFacts[]): string[] {
  const wanted = new Set(rule.methods)
  const found: string[] = []
  for (const file of files) {
    if (rule.allowed.some((entry) => isAllowedPath(entry, file.path))) continue
    for (const reference of file.members?.(wanted) ?? []) {
      found.push(`${at(file.path, reference)}  [${reference.name}]`)
    }
  }
  return found
}
