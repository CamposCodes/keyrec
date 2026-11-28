// Shared helpers for the whisper-cli build tooling (TRX-04). Plain ESM, Node >= 24, no packages.
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync } from 'node:fs'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

export { sha256File, sha256Buffer } from '../fetch-whisper.mjs'

export const isWindows = process.platform === 'win32'
export const onGitHub = process.env.GITHUB_ACTIONS === 'true'

export class BuildError extends Error {
  constructor(message) {
    super(message)
    this.name = 'BuildError'
  }
}

// ---------------------------------------------------------------------------------------------
// Logging (GitHub Actions annotations when running there)

function escapeData(text) {
  return String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
}

export function log(message = '') {
  console.log(message)
}

export function warn(message) {
  console.warn(onGitHub ? `::warning::${escapeData(message)}` : `warning: ${message}`)
}

export function errorAnnotation(message) {
  console.error(onGitHub ? `::error::${escapeData(message)}` : `error: ${message}`)
}

export async function group(title, work) {
  if (onGitHub) console.log(`::group::${title}`)
  else console.log(`\n== ${title}`)
  try {
    return await work()
  } finally {
    if (onGitHub) console.log('::endgroup::')
  }
}

export function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`)
}

export function addSummary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`)
  }
}

// ---------------------------------------------------------------------------------------------
// Processes

function quoteArg(arg) {
  return /^[\w@%+=:,./\\-]+$/.test(arg) ? arg : JSON.stringify(arg)
}

function redactText(text, secrets) {
  let out = text
  for (const secret of secrets) if (secret) out = out.replaceAll(secret, '***')
  return out
}

/**
 * Runs a program (no shell). Resolves to { code, stdout, stderr, timedOut } (output only when
 * capture). Rejects when the program cannot start or, with check (default), exits non-zero.
 * `redact` lists secret strings that must not appear in the logged command line or errors.
 * `timeoutMs` kills the program when it runs longer (code -1, timedOut true).
 */
export function run(command, args = [], options = {}) {
  const { cwd, env, capture = false, check = true, redact = [], verbatim = false } = options
  const { timeoutMs } = options
  log(`$ ${redactText([command, ...args].map(quoteArg).join(' '), redact)}`)
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ['ignore', capture ? 'pipe' : 'inherit', capture ? 'pipe' : 'inherit'],
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true
          child.kill('SIGKILL')
        }, timeoutMs)
      : undefined
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr?.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new BuildError(`cannot start ${command}: ${error.message}`))
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      if (check && code !== 0) {
        const tail = redactText(stderr.trim().split('\n').slice(-8).join('\n'), redact)
        reject(
          new BuildError(
            `${command} ${signal ? `was killed by ${signal}` : `exited with code ${code}`}` +
              (tail ? `\n${tail}` : ''),
          ),
        )
      } else {
        resolve({ code: code ?? -1, stdout, stderr, timedOut })
      }
    })
  })
}

/** Finds an executable on PATH (taken from env), or returns undefined. */
export function which(name, env = process.env) {
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
  const extensions = isWindows
    ? ['', ...(env.PATHEXT ?? env.PathExt ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean)]
    : ['']
  for (const dir of (env[pathKey] ?? '').split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const candidate = path.join(dir, name + extension)
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

/** First non-empty line of a program's version banner (stdout or stderr), or 'unavailable'. */
export async function versionLine(command, args, env) {
  try {
    const result = await run(command, args, { env, capture: true, check: false })
    const line = `${result.stdout}\n${result.stderr}`.split(/\r?\n/).find((entry) => entry.trim())
    return line ? line.trim() : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

// ---------------------------------------------------------------------------------------------
// Visual Studio environment (Windows)

/** Parses the output of `set` into an environment object that keeps one key per variable. */
export function parseEnvDump(text, base = {}) {
  const byUpper = new Map()
  for (const [name, value] of Object.entries(base)) byUpper.set(name.toUpperCase(), [name, value])
  for (const line of text.split(/\r?\n/)) {
    const index = line.indexOf('=')
    if (index <= 0) continue
    const name = line.slice(0, index)
    if (name.startsWith('=')) continue
    byUpper.set(name.toUpperCase(), [name, line.slice(index + 1)])
  }
  return Object.fromEntries(byUpper.values())
}

/**
 * Environment of a Visual Studio developer prompt for the given vcvarsall argument ("x64",
 * "arm64", "x64_arm64"). Found with vswhere, like ilammy/msvc-dev-cmd does.
 */
export async function visualStudioEnv(vcvarsArgument) {
  const programFiles = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const vswhere = path.join(programFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  if (!existsSync(vswhere)) throw new BuildError(`vswhere.exe not found at ${vswhere}`)
  const component = vcvarsArgument.endsWith('arm64')
    ? 'Microsoft.VisualStudio.Component.VC.Tools.ARM64'
    : 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64'
  const found = await run(
    vswhere,
    ['-latest', '-products', '*', '-requires', component, '-property', 'installationPath'],
    { capture: true },
  )
  const installation = found.stdout.trim().split(/\r?\n/)[0]
  if (!installation) throw new BuildError(`no Visual Studio installation with ${component}`)
  const vcvars = path.join(installation, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat')
  if (!existsSync(vcvars)) throw new BuildError(`vcvarsall.bat not found in ${installation}`)
  const dump = await run(
    'cmd.exe',
    ['/d', '/s', '/c', `"call "${vcvars}" ${vcvarsArgument} >nul && set"`],
    { capture: true, verbatim: true },
  )
  return parseEnvDump(dump.stdout, process.env)
}

// ---------------------------------------------------------------------------------------------
// Files

export async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'))
}

export async function writeJson(file, value) {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`)
}

/** Every regular file under dir as { rel (posix), abs, size }, sorted by rel. */
export async function listFiles(dir) {
  const found = []
  async function walk(current, prefix) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      const abs = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(abs, rel)
      else if (entry.isFile()) found.push({ rel, abs, size: (await stat(abs)).size })
    }
  }
  await walk(dir, '')
  return found.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}

// ---------------------------------------------------------------------------------------------
// tar.gz writer (ustar). Deterministic: sorted entries, uid/gid 0, fixed mtime, no names of owners.

const BLOCK = 512

function octalField(value, length) {
  return `${value.toString(8).padStart(length - 1, '0')}\0`
}

function splitTarName(name) {
  if (Buffer.byteLength(name) <= 100) return { prefix: '', base: name }
  for (let index = name.lastIndexOf('/'); index > 0; index = name.lastIndexOf('/', index - 1)) {
    const prefix = name.slice(0, index)
    const base = name.slice(index + 1)
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(base) <= 100) return { prefix, base }
  }
  throw new BuildError(`path too long for a tar header: ${name}`)
}

function tarHeader({ name, size, mode, mtime, type }) {
  const { prefix, base } = splitTarName(name)
  const header = Buffer.alloc(BLOCK)
  header.write(base, 0, 100, 'utf8')
  header.write(octalField(mode, 8), 100, 'ascii')
  header.write(octalField(0, 8), 108, 'ascii')
  header.write(octalField(0, 8), 116, 'ascii')
  header.write(octalField(size, 12), 124, 'ascii')
  header.write(octalField(mtime, 12), 136, 'ascii')
  header.write('        ', 148, 'ascii')
  header.write(type, 156, 'ascii')
  header.write('ustar\0', 257, 'ascii')
  header.write('00', 263, 'ascii')
  header.write(prefix, 345, 155, 'utf8')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii')
  return header
}

/**
 * An uncompressed ustar archive from arbitrary entries:
 * [{ name, data (Buffer, default empty), type ('0' file, '5' directory, ...), mode }].
 * The build only emits files and directories; other types exist so that tests can craft the
 * hostile archives the reader in scripts/fetch-whisper.mjs must refuse.
 */
export function tarArchive(entries, mtime) {
  const parts = []
  for (const entry of entries) {
    const data = entry.data ?? Buffer.alloc(0)
    parts.push(
      tarHeader({
        name: entry.name,
        size: data.length,
        mode: entry.mode ?? (entry.type === '5' ? 0o755 : 0o644),
        mtime,
        type: entry.type ?? '0',
      }),
    )
    parts.push(data)
    const padding = (BLOCK - (data.length % BLOCK)) % BLOCK
    if (padding) parts.push(Buffer.alloc(padding))
  }
  parts.push(Buffer.alloc(BLOCK * 2))
  return Buffer.concat(parts)
}

/**
 * Builds a gzip-compressed tar holding `root/` and the given files, all under `root/`.
 * files: [{ rel, data (Buffer), executable (boolean) }] in the order to store them.
 */
export function createTarGz(root, files, mtime) {
  const entries = [{ name: `${root}/`, type: '5', mode: 0o755 }]
  for (const file of files) {
    entries.push({
      name: `${root}/${file.rel}`,
      data: file.data,
      type: '0',
      mode: file.executable ? 0o755 : 0o644,
    })
  }
  return gzipSync(tarArchive(entries, mtime), { level: 9 })
}
