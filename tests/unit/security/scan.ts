import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { NOT_SCANNED } from './policy'

// The scanner behind the source policy of ARCH-18 (source-policy.test.ts). It reads the TypeScript
// syntax tree of every file that ships in the app and answers what the code does with a module, by
// name and not by spelling.
//
// Why a syntax tree, when eslint.config.js already bans `new BrowserWindow` and `utilityProcess.fork`.
// Those two rules are `no-restricted-syntax` selectors, which match the text of an identifier, and so
// they miss every way of reaching the same class under another name:
//
//   import { BrowserWindow as Win } from 'electron'; new Win()         an import alias
//   const Win = BrowserWindow; new Win()                               an assignment alias
//   const { BrowserWindow: Win } = require('electron')                 a destructured rename
//   class Mine extends BrowserWindow {}; new Mine()                    a subclass
//   new electron['BrowserWindow']()   utilityProcess['fork'](path)     a computed member
//   const { fork } = utilityProcess; fork(path)                        a detached method
//   utilityProcess.fork.call(null, path)   Reflect.construct(Win, [])  call, apply and construct
//   new (BrowserWindow as never)()                                     a type assertion round the callee
//
// This scanner follows a name from where Electron gives it out (an import, a `require`, an
// `import()`, a destructuring) through aliases and subclasses, and reports every use of it: what the
// code does with the value (`construct`, `extends`, `member`, `call`, `escape`...), and not what it
// called it. It does not resolve scopes: a parameter that shadows an imported name counts as the
// import, which can only make it stricter.
//
// It reads code, it never runs it, and it takes no dependency that package.json does not have
// (`typescript` is a devDependency).

export const ROOT = resolve(import.meta.dirname, '..', '..', '..')

/** A path from the repository root, with forward slashes on every OS. */
export function toPosix(absolute: string): string {
  return relative(ROOT, absolute).split(sep).join('/')
}

export interface SourceText {
  readonly path: string
  readonly text: string
}

const CODE_FILE = /\.[cm]?[jt]s$/u
const TEST_CODE_OR_TYPES = /(?:\.(?:test|spec|testkit)\.[cm]?[jt]s|\.d\.[cm]?ts)$/u

function walk(directory: string, into: string[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') walk(full, into)
    } else {
      into.push(full)
    }
  }
}

/** Whether the scans look at `path` at all: not test code, not a declaration file, not NOT_SCANNED. */
export function isShipped(path: string): boolean {
  return (
    !TEST_CODE_OR_TYPES.test(path) && !NOT_SCANNED.some((entry) => path.startsWith(entry.prefix))
  )
}

function listFiles(folder: string, wanted: RegExp): SourceText[] {
  const files: string[] = []
  walk(join(ROOT, folder), files)
  return files
    .map(toPosix)
    .filter((path) => wanted.test(path) && isShipped(path))
    .sort()
    .map((path) => ({ path, text: readFileSync(join(ROOT, path), 'utf8') }))
}

/** Every script of the app: src/** with tests, test support and src/main/testing left out. */
export function shippedSources(): SourceText[] {
  return listFiles('src', CODE_FILE)
}

/** The single-file components of the app. */
export function shippedVueFiles(): SourceText[] {
  return listFiles('src', /\.vue$/u)
}

/** The code of the `<script>` blocks of a single-file component. */
export function scriptOfVue(text: string): string {
  return [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gu)]
    .map((m) => m[1] ?? '')
    .join('\n')
}

/** Whether `path` is the file `allowed.file`, or inside it when that ends with a slash. */
export function isAllowedPath(allowed: { readonly file: string }, path: string): boolean {
  return allowed.file.endsWith('/') ? path.startsWith(allowed.file) : path === allowed.file
}

/** A parsed file. Tests take it from `parseSource` and hand it back to the functions below. */
export type SyntaxTree = ts.SourceFile

export function parseSource(path: string, text: string): SyntaxTree {
  const kind = /\.[cm]?js$/u.test(path) ? ts.ScriptKind.JS : ts.ScriptKind.TS
  return ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true, kind)
}

/**
 * How many syntax errors the parser found in the file, or `undefined` when this version of TypeScript
 * does not say (the list is not part of its public API, so a change there must not read as "none").
 */
export function syntaxErrorCount(source: ts.SourceFile): number | undefined {
  const diagnostics: unknown = Reflect.get(source, 'parseDiagnostics')
  return Array.isArray(diagnostics) ? diagnostics.length : undefined
}

export function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
}

/** The first line of `node`, for a message. */
export function excerpt(source: ts.SourceFile, node: ts.Node): string {
  const first = node.getText(source).split('\n')[0] ?? ''
  const line = first.trim()
  return line.length > 90 ? `${line.slice(0, 89)}...` : line
}

// ---------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------

type Wrapper =
  | ts.ParenthesizedExpression
  | ts.AsExpression
  | ts.NonNullExpression
  | ts.SatisfiesExpression
  | ts.TypeAssertion
  | ts.AwaitExpression

/** Parentheses, `as`, `!`, `satisfies`, `<T>x` and `await`: they change no value. */
function isWrapper(node: ts.Node): node is Wrapper {
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isAwaitExpression(node)
  )
}

function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression
  while (isWrapper(current)) current = current.expression
  return current
}

/** `node`, or the outermost wrapper round it (`(node as never)`): what the surrounding code sees. */
function outermost(node: ts.Node): ts.Node {
  let current = node
  while (isWrapper(current.parent) && current.parent.expression === current)
    current = current.parent
  return current
}

function nameText(name: ts.Node | undefined): string | undefined {
  if (name === undefined) return undefined
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteralLike(name) ||
    ts.isNumericLiteral(name) ||
    ts.isPrivateIdentifier(name)
  ) {
    return name.text
  }
  return undefined
}

/** The key of `x['key']` when it is written out. In `x[key]` it is a variable, so it has none. */
function literalKey(expression: ts.Expression): string | undefined {
  return ts.isStringLiteralLike(expression) || ts.isNumericLiteral(expression)
    ? expression.text
    : undefined
}

/** `x.name`, or `x['name']`. A computed name that is not a literal has none. */
function memberNameOf(
  access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
): string | undefined {
  return ts.isPropertyAccessExpression(access)
    ? access.name.text
    : literalKey(access.argumentExpression)
}

function extendsOf(declaration: ts.ClassLikeDeclaration): ts.Expression | undefined {
  const clause = declaration.heritageClauses?.find(
    (candidate) => candidate.token === ts.SyntaxKind.ExtendsKeyword,
  )
  return clause?.types[0]?.expression
}

// ---------------------------------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------------------------------

export interface ImportRecord {
  readonly specifier: string
  /**
   * What is taken from the module: the names that were imported or destructured, `default`, or `*`
   * for the whole module. A type-only import has none.
   */
  readonly names: readonly string[]
  /** `export { x } from 'module'` and `export * from 'module'`: what the file hands on to others. */
  readonly reexport: boolean
  readonly line: number
}

function loadedSpecifier(call: ts.CallExpression): string | undefined {
  const [first] = call.arguments
  if (first === undefined || !ts.isStringLiteralLike(first)) return undefined
  const isLoad =
    call.expression.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(call.expression) && call.expression.text === 'require')
  return isLoad ? first.text : undefined
}

function destructuredNames(call: ts.CallExpression): string[] {
  const holder = outermost(call)
  const parent = holder.parent
  if (
    ts.isVariableDeclaration(parent) &&
    parent.initializer === holder &&
    ts.isObjectBindingPattern(parent.name)
  ) {
    return parent.name.elements.map((element) =>
      element.dotDotDotToken === undefined
        ? (nameText(element.propertyName ?? element.name) ?? '*')
        : '*',
    )
  }
  return ['*']
}

/** Every module that the file imports, re-exports or loads with `require` or `import()`. */
export function importsOf(source: ts.SourceFile): ImportRecord[] {
  const found: ImportRecord[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const clause = node.importClause
      const names: string[] = []
      if (clause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) {
        if (clause?.name !== undefined) names.push('default')
        const bindings = clause?.namedBindings
        if (bindings !== undefined && ts.isNamespaceImport(bindings)) names.push('*')
        if (bindings !== undefined && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            if (!element.isTypeOnly) names.push((element.propertyName ?? element.name).text)
          }
        }
        // `import 'electron'` takes nothing, but it still runs the module.
        if (clause === undefined) names.push('*')
      }
      found.push({
        specifier: node.moduleSpecifier.text,
        names,
        reexport: false,
        line: lineOf(source, node),
      })
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      if (ts.isStringLiteralLike(node.moduleSpecifier) && !node.isTypeOnly) {
        const clause = node.exportClause
        const names =
          clause !== undefined && ts.isNamedExports(clause)
            ? clause.elements
                .filter((element) => !element.isTypeOnly)
                .map((element) => (element.propertyName ?? element.name).text)
            : ['*']
        found.push({
          specifier: node.moduleSpecifier.text,
          names,
          reexport: true,
          line: lineOf(source, node),
        })
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression) &&
      !node.isTypeOnly
    ) {
      found.push({
        specifier: node.moduleReference.expression.text,
        names: ['*'],
        reexport: false,
        line: lineOf(source, node),
      })
    } else if (ts.isCallExpression(node)) {
      const specifier = loadedSpecifier(node)
      if (specifier !== undefined) {
        found.push({
          specifier,
          names: destructuredNames(node),
          reexport: false,
          line: lineOf(source, node),
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

// ---------------------------------------------------------------------------------------------------
// What the code does with what a module gives out
// ---------------------------------------------------------------------------------------------------

/**
 * What a use of a value does with it.
 *
 *   construct     `new X(...)`
 *   extends       `class Mine extends X`
 *   member        `X.name` or `X['name']`: `member` says which
 *   dynamic-member `X[expression]`: the member cannot be known
 *   call          `X(...)`
 *   instanceof    `value instanceof X`
 *   typeof        `typeof X`
 *   alias         `const Y = X`: Y is followed from here on
 *   destructure   `const { a } = X`: the members are taken out of sight
 *   escape        anything else: passed on, returned, stored, exported
 */
export type UseKind =
  | 'construct'
  | 'extends'
  | 'member'
  | 'dynamic-member'
  | 'call'
  | 'instanceof'
  | 'typeof'
  | 'alias'
  | 'destructure'
  | 'escape'

export interface ModuleUse {
  /**
   * What is held: the name that the module exports (`BrowserWindow`, `shell`), whatever the code
   * calls it. `*` for a member that is not a literal (`electron[name]`).
   */
  readonly export: string
  readonly kind: UseKind
  /** For `member`: which member. */
  readonly member?: string
  readonly line: number
  readonly code: string
  /** The expression that holds the value, for a rule that needs to look at its surroundings. */
  readonly node: ts.Node
}

export interface ModuleScan {
  readonly uses: readonly ModuleUse[]
  /** The module object itself, passed or stored where this scanner cannot follow it. */
  readonly moduleEscapes: readonly { readonly line: number; readonly code: string }[]
}

type Held = { readonly type: 'module' } | { readonly type: 'export'; readonly name: string }

interface Bindings {
  /** Local names that hold the whole module. */
  readonly namespaces: Set<string>
  /** Local name to the export that it holds. */
  readonly names: Map<string, string>
}

function isModuleLoad(call: ts.CallExpression, modules: ReadonlySet<string>): boolean {
  const specifier = loadedSpecifier(call)
  return specifier !== undefined && modules.has(specifier)
}

function held(
  expression: ts.Expression,
  bindings: Bindings,
  modules: ReadonlySet<string>,
): Held | undefined {
  const inner = unwrap(expression)
  if (ts.isIdentifier(inner)) {
    if (bindings.namespaces.has(inner.text)) return { type: 'module' }
    const name = bindings.names.get(inner.text)
    return name === undefined ? undefined : { type: 'export', name }
  }
  if (ts.isCallExpression(inner))
    return isModuleLoad(inner, modules) ? { type: 'module' } : undefined
  if (ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner)) {
    if (held(inner.expression, bindings, modules)?.type !== 'module') return undefined
    const member = memberNameOf(inner)
    return member === undefined ? undefined : { type: 'export', name: member }
  }
  if (ts.isClassExpression(inner)) {
    const base = extendsOf(inner)
    const baseHeld = base === undefined ? undefined : held(base, bindings, modules)
    return baseHeld?.type === 'export' ? baseHeld : undefined
  }
  return undefined
}

function collectBindings(source: ts.SourceFile, modules: ReadonlySet<string>): Bindings {
  const bindings: Bindings = { namespaces: new Set(), names: new Map() }
  let changed = true
  const addNamespace = (local: string): void => {
    if (!bindings.namespaces.has(local)) {
      bindings.namespaces.add(local)
      changed = true
    }
  }
  const addName = (local: string, exported: string): void => {
    if (exported === 'default') {
      addNamespace(local)
    } else if (bindings.names.get(local) !== exported) {
      bindings.names.set(local, exported)
      changed = true
    }
  }
  const bind = (target: ts.BindingName, value: Held | undefined): void => {
    if (value === undefined) return
    if (ts.isIdentifier(target)) {
      if (value.type === 'module') addNamespace(target.text)
      else addName(target.text, value.name)
      return
    }
    // `const { A, B: C, ...rest } = electron`. Taking members out of an export (`const { fork } =
    // utilityProcess`) is not followed here: the use of `utilityProcess` itself is reported.
    if (ts.isObjectBindingPattern(target) && value.type === 'module') {
      for (const element of target.elements) {
        if (!ts.isIdentifier(element.name)) continue
        if (element.dotDotDotToken !== undefined) addNamespace(element.name.text)
        else addName(element.name.text, nameText(element.propertyName) ?? element.name.text)
      }
    }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const clause = node.importClause
      if (
        modules.has(node.moduleSpecifier.text) &&
        clause?.phaseModifier !== ts.SyntaxKind.TypeKeyword
      ) {
        if (clause?.name !== undefined) addNamespace(clause.name.text)
        const named = clause?.namedBindings
        if (named !== undefined && ts.isNamespaceImport(named)) addNamespace(named.name.text)
        if (named !== undefined && ts.isNamedImports(named)) {
          for (const element of named.elements) {
            if (!element.isTypeOnly)
              addName(element.name.text, (element.propertyName ?? element.name).text)
          }
        }
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression) &&
      modules.has(node.moduleReference.expression.text)
    ) {
      addNamespace(node.name.text)
    } else if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      bind(node.name, held(node.initializer, bindings, modules))
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    ) {
      bind(node.left, held(node.right, bindings, modules))
    } else if (ts.isClassDeclaration(node) && node.name !== undefined) {
      const base = extendsOf(node)
      const baseHeld = base === undefined ? undefined : held(base, bindings, modules)
      if (baseHeld?.type === 'export') addName(node.name.text, baseHeld.name)
    }
    ts.forEachChild(node, visit)
  }
  // An alias can be declared before the class it extends is seen, so the walk repeats until nothing
  // new is found. Chains of aliases are short.
  for (let pass = 0; changed && pass < 8; pass += 1) {
    changed = false
    visit(source)
  }
  return bindings
}

/** `class A extends X`, as opposed to `interface A extends X` and `implements X`, which are types. */
function isClassExtends(node: ts.ExpressionWithTypeArguments): boolean {
  const clause = node.parent
  return (
    ts.isHeritageClause(clause) &&
    clause.token === ts.SyntaxKind.ExtendsKeyword &&
    ts.isClassLike(clause.parent)
  )
}

/** Whether the identifier stands for a value, and not for a declaration, a key or a type. */
function isReference(id: ts.Identifier): boolean {
  const parent = id.parent
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === id
  if (ts.isQualifiedName(parent)) return false
  if (ts.isExportSpecifier(parent)) {
    const declaration = parent.parent.parent
    if (declaration.moduleSpecifier !== undefined || parent.isTypeOnly || declaration.isTypeOnly) {
      return false
    }
    return (parent.propertyName ?? parent.name) === id
  }
  if (ts.isShorthandPropertyAssignment(parent)) return true
  if (ts.isBindingElement(parent)) return parent.initializer === id
  if (ts.isTypeNode(parent)) {
    // `class A extends X` is a value, although the syntax tree files it under a type node.
    return (
      ts.isExpressionWithTypeArguments(parent) && parent.expression === id && isClassExtends(parent)
    )
  }
  if (Reflect.get(parent, 'name') === id) return false
  if (Reflect.get(parent, 'propertyName') === id) return false
  return true
}

interface Classified {
  readonly kind: UseKind
  readonly member?: string
}

function isExportedDeclaration(declaration: ts.VariableDeclaration): boolean {
  const statement = declaration.parent.parent
  return (
    ts.isVariableStatement(statement) &&
    (statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ??
      false)
  )
}

/** What the code does with the value that `use` evaluates to. */
function classify(use: ts.Node): Classified {
  const current = outermost(use)
  const parent = current.parent
  if (ts.isNewExpression(parent) && parent.expression === current) return { kind: 'construct' }
  if (ts.isCallExpression(parent) && parent.expression === current) return { kind: 'call' }
  if (ts.isPropertyAccessExpression(parent) && parent.expression === current) {
    return { kind: 'member', member: parent.name.text }
  }
  if (ts.isElementAccessExpression(parent) && parent.expression === current) {
    const member = literalKey(parent.argumentExpression)
    return member === undefined ? { kind: 'dynamic-member' } : { kind: 'member', member }
  }
  if (ts.isTypeOfExpression(parent)) return { kind: 'typeof' }
  if (ts.isVariableDeclaration(parent) && parent.initializer === current) {
    // `export const Win = BrowserWindow` hands the alias to every module that imports it, and no
    // scan of another file would know what `Win` is.
    if (isExportedDeclaration(parent)) return { kind: 'escape' }
    return { kind: ts.isObjectBindingPattern(parent.name) ? 'destructure' : 'alias' }
  }
  if (ts.isBinaryExpression(parent)) {
    if (parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword && parent.right === current) {
      return { kind: 'instanceof' }
    }
    if (
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      parent.right === current &&
      ts.isIdentifier(parent.left)
    ) {
      return { kind: 'alias' }
    }
  }
  if (ts.isExpressionWithTypeArguments(parent) && isClassExtends(parent)) return { kind: 'extends' }
  return { kind: 'escape' }
}

/**
 * Every use of what `modules` (for example `electron`) gives out: through an import, a `require`, an
 * `import()`, a destructuring, an alias or a subclass. See the top of this file.
 */
export function scanModuleUses(source: ts.SourceFile, modules: readonly string[]): ModuleScan {
  const moduleSet = new Set(modules)
  const bindings = collectBindings(source, moduleSet)
  const uses: ModuleUse[] = []
  const moduleEscapes: { line: number; code: string }[] = []

  const record = (node: ts.Node, exported: string, how: Classified): void => {
    uses.push({
      export: exported,
      kind: how.kind,
      ...(how.member === undefined ? {} : { member: how.member }),
      line: lineOf(source, node),
      code: excerpt(source, node),
      node,
    })
  }

  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && isReference(node)) {
      const exported = bindings.names.get(node.text)
      if (exported !== undefined) {
        record(node, exported, classify(node))
      } else if (bindings.namespaces.has(node.text)) {
        // `electron.shell` is seen at the member access, an alias is followed, anything else is an escape.
        const how = classify(node)
        const consumed =
          how.kind === 'member' ||
          how.kind === 'dynamic-member' ||
          how.kind === 'alias' ||
          how.kind === 'destructure' ||
          how.kind === 'typeof'
        if (!consumed) {
          moduleEscapes.push({ line: lineOf(source, node), code: excerpt(source, node) })
        }
      }
    } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      if (held(node.expression, bindings, moduleSet)?.type === 'module') {
        const member = memberNameOf(node)
        if (member === undefined) record(node, '*', { kind: 'dynamic-member' })
        else record(node, member, classify(node))
      }
    } else if (ts.isCallExpression(node) && isModuleLoad(node, moduleSet)) {
      // `require('electron')` or `import('electron')` that nothing takes a name from.
      const how = classify(node)
      const consumed =
        how.kind === 'member' ||
        how.kind === 'dynamic-member' ||
        how.kind === 'alias' ||
        how.kind === 'destructure'
      if (!consumed) {
        moduleEscapes.push({ line: lineOf(source, node), code: excerpt(source, node) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { uses, moduleEscapes }
}

/**
 * The options argument of the call that `use` is the callee of: `shell` is what the object literal
 * says, `not-literal` when the options are a variable (the setting cannot be seen), `none` when there
 * are no options. Only for a use of kind `call`.
 */
export function callOptionsShell(
  use: ModuleUse,
  optionsIndex: number,
): 'false' | 'true' | 'other' | 'missing' | 'not-literal' | 'none' | 'not-a-call' {
  const callee = outermost(use.node)
  const call = callee.parent
  if (!ts.isCallExpression(call) || call.expression !== callee) return 'not-a-call'
  const options = call.arguments[optionsIndex]
  if (options === undefined) return 'none'
  const literal = unwrap(options)
  if (!ts.isObjectLiteralExpression(literal)) return 'not-literal'
  for (const property of literal.properties) {
    if (ts.isSpreadAssignment(property)) return 'not-literal'
    if (nameText(property.name) !== 'shell') continue
    if (!ts.isPropertyAssignment(property)) return 'other'
    if (property.initializer.kind === ts.SyntaxKind.FalseKeyword) return 'false'
    if (property.initializer.kind === ts.SyntaxKind.TrueKeyword) return 'true'
    return 'other'
  }
  return 'missing'
}

// ---------------------------------------------------------------------------------------------------
// Other things that the policy looks for
// ---------------------------------------------------------------------------------------------------

export interface Located {
  readonly line: number
  readonly code: string
}

/**
 * Where a member with one of these names is read, whatever object it is read from: `x.name`,
 * `x['name']`, and `const { name } = x`. A method that an interface or a type declares is not a read.
 */
export function memberReferences(
  source: ts.SourceFile,
  wanted: ReadonlySet<string>,
): (Located & { readonly name: string })[] {
  const found: (Located & { name: string })[] = []
  const add = (node: ts.Node, name: string): void => {
    found.push({ name, line: lineOf(source, node), code: excerpt(source, node) })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && wanted.has(node.name.text)) {
      add(node, node.name.text)
    } else if (ts.isElementAccessExpression(node)) {
      const name = literalKey(node.argumentExpression)
      if (name !== undefined && wanted.has(name)) add(node, name)
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const name = nameText(node.propertyName ?? node.name)
      if (name !== undefined && wanted.has(name)) add(node, name)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** Where a method with this name is called, and whether its first argument is written out as text. */
export function callsOf(
  source: ts.SourceFile,
  method: string,
): (Located & { readonly firstArgument: 'text' | 'other' | 'none' })[] {
  const found: (Located & { firstArgument: 'text' | 'other' | 'none' })[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const name =
        ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)
          ? memberNameOf(callee)
          : undefined
      if (name === method) {
        const [first] = node.arguments
        found.push({
          line: lineOf(source, node),
          code: excerpt(source, node),
          firstArgument:
            first === undefined
              ? 'none'
              : ts.isStringLiteralLike(unwrap(first)) || ts.isTemplateExpression(unwrap(first))
                ? 'text'
                : 'other',
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** String literals (and template literals with no substitution) that `wanted` accepts. */
export function stringLiterals(
  source: ts.SourceFile,
  wanted: (text: string) => boolean,
): (Located & { readonly text: string })[] {
  const found: (Located & { text: string })[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) && wanted(node.text)) {
      found.push({ text: node.text, line: lineOf(source, node), code: excerpt(source, node) })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

export type LiteralValue = 'true' | 'false' | 'other'

/** `{ name: true }` and `{ name: false }` in an object literal, for the names in `wanted`. */
export function propertyAssignments(
  source: ts.SourceFile,
  wanted: ReadonlySet<string>,
): (Located & { readonly name: string; readonly value: LiteralValue })[] {
  const found: (Located & { name: string; value: LiteralValue })[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node)) {
      const name = nameText(node.name)
      if (name !== undefined && wanted.has(name)) {
        const value: LiteralValue =
          node.initializer.kind === ts.SyntaxKind.TrueKeyword
            ? 'true'
            : node.initializer.kind === ts.SyntaxKind.FalseKeyword
              ? 'false'
              : 'other'
        found.push({ name, value, line: lineOf(source, node), code: excerpt(source, node) })
      }
    } else if (ts.isShorthandPropertyAssignment(node) && wanted.has(node.name.text)) {
      found.push({
        name: node.name.text,
        value: 'other',
        line: lineOf(source, node),
        code: excerpt(source, node),
      })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

export interface TestCall {
  /** `describe` for a suite, `it` for `it`, `test` and `suite` alike. */
  readonly kind: 'describe' | 'it'
  /** What follows the name: `describe.skip.each(...)` has `skip` and `each`. */
  readonly modifiers: readonly string[]
  /** The title as it is written in the file, quotes and template parts included. */
  readonly title: string
  readonly line: number
}

const TEST_ROOTS: Readonly<Record<string, 'describe' | 'it'>> = {
  describe: 'describe',
  suite: 'describe',
  it: 'it',
  test: 'it',
}

/** Every `describe`, `it` and `test` call of a test file, with its modifiers (`skip`, `each`, ...). */
export function testCalls(source: SyntaxTree): TestCall[] {
  const found: TestCall[] = []
  const visit = (node: ts.Node): void => {
    // `it.each(table)('title', fn)` is a call of a call. The title belongs to the outer one, and the
    // inner one (`it.each(table)`, whose first argument is the table) is not a test.
    const isHead =
      node !== source && ts.isCallExpression(node.parent) && node.parent.expression === node
    if (ts.isCallExpression(node) && !isHead) {
      let callee: ts.Expression = node.expression
      if (ts.isCallExpression(callee)) callee = callee.expression
      const modifiers: string[] = []
      while (ts.isPropertyAccessExpression(callee)) {
        modifiers.unshift(callee.name.text)
        callee = callee.expression
      }
      const kind = ts.isIdentifier(callee) ? TEST_ROOTS[callee.text] : undefined
      const [title] = node.arguments
      if (kind !== undefined && title !== undefined) {
        found.push({ kind, modifiers, title: title.getText(source), line: lineOf(source, node) })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** The member names of `interface Name { ... }` declared in the file, sorted, or `undefined`. */
export function interfaceMembers(source: SyntaxTree, name: string): string[] | undefined {
  for (const statement of source.statements) {
    if (ts.isInterfaceDeclaration(statement) && statement.name.text === name) {
      return statement.members
        .map((member) => nameText(member.name))
        .filter((member): member is string => member !== undefined)
        .sort()
    }
  }
  return undefined
}

/** The callee of each call statement at the top level of the file, in order: `app.enableSandbox`. */
export function topLevelCalls(source: ts.SourceFile): string[] {
  const callees: string[] = []
  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement)) continue
    let expression = statement.expression
    while (ts.isVoidExpression(expression) || isWrapper(expression))
      expression = expression.expression
    if (ts.isCallExpression(expression)) callees.push(expression.expression.getText(source))
  }
  return callees
}

/**
 * Where `variable` is read from an object (`process.env.NAME`), and whether `import.meta.env.DEV` is
 * mentioned in the same function before the read. A production build replaces `import.meta.env.DEV`
 * with `false`, which is what makes a variable that is read only behind it unreachable.
 */
export function environmentReads(
  source: ts.SourceFile,
  variable: string,
): { readonly line: number; readonly guarded: boolean }[] {
  const reads: { line: number; guarded: boolean }[] = []
  const visit = (node: ts.Node): void => {
    const isRead =
      (ts.isPropertyAccessExpression(node) && node.name.text === variable) ||
      (ts.isElementAccessExpression(node) && literalKey(node.argumentExpression) === variable)
    if (isRead) {
      let container: ts.Node = source
      for (let up: ts.Node = node.parent; up.kind !== ts.SyntaxKind.SourceFile; up = up.parent) {
        if (ts.isFunctionLike(up)) {
          container = up
          break
        }
      }
      const before = source.text.slice(container.getStart(source), node.getStart(source))
      reads.push({ line: lineOf(source, node), guarded: before.includes('import.meta.env.DEV') })
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return reads
}
