// Inspection of a staged whisper-cli tree (TRX-04): is it complete, for the right CPU, and does it
// depend on anything the user's machine might not have? Windows binaries are read with a small PE
// parser (no tools needed); Linux and macOS use readelf/objdump and otool/lipo/vtool.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { listFiles, run, which } from './build.lib.mjs'
import { libraryFileName, MACOS_DEPLOYMENT_TARGET } from './build.targets.mjs'

// ---------------------------------------------------------------------------------------------
// PE (Windows)

const PE_MACHINES = { 0x8664: 'x64', 0xaa64: 'arm64', 0x14c: 'x86' }

/** Reads the machine type and imported DLL names of a PE file. */
export function parsePe(buffer) {
  if (buffer.length < 0x40 || buffer.readUInt16LE(0) !== 0x5a4d) throw new Error('no MZ header')
  const peOffset = buffer.readUInt32LE(0x3c)
  if (peOffset + 24 > buffer.length || buffer.readUInt32LE(peOffset) !== 0x4550) {
    throw new Error('no PE signature')
  }
  const machineCode = buffer.readUInt16LE(peOffset + 4)
  const sectionCount = buffer.readUInt16LE(peOffset + 6)
  const optionalSize = buffer.readUInt16LE(peOffset + 20)
  const characteristics = buffer.readUInt16LE(peOffset + 22)
  const optional = peOffset + 24
  const magic = buffer.readUInt16LE(optional)
  if (magic !== 0x20b && magic !== 0x10b) throw new Error('unknown optional header')
  const directories = optional + (magic === 0x20b ? 112 : 96)
  const directoryCount = buffer.readUInt32LE(directories - 4)
  const sectionTable = optional + optionalSize
  const sections = []
  for (let index = 0; index < sectionCount; index++) {
    const at = sectionTable + index * 40
    sections.push({
      virtualSize: buffer.readUInt32LE(at + 8),
      virtualAddress: buffer.readUInt32LE(at + 12),
      rawSize: buffer.readUInt32LE(at + 16),
      rawPointer: buffer.readUInt32LE(at + 20),
    })
  }
  const toOffset = (rva) => {
    for (const section of sections) {
      const span = Math.max(section.virtualSize, section.rawSize)
      if (rva >= section.virtualAddress && rva < section.virtualAddress + span) {
        return rva - section.virtualAddress + section.rawPointer
      }
    }
    throw new Error(`RVA 0x${rva.toString(16)} is outside every section`)
  }
  const readName = (rva) => {
    const start = toOffset(rva)
    return buffer.toString('latin1', start, buffer.indexOf(0, start))
  }
  const directoryRva = (index) =>
    index < directoryCount ? buffer.readUInt32LE(directories + index * 8) : 0

  const imports = []
  const importRva = directoryRva(1)
  if (importRva) {
    for (let at = toOffset(importRva); ; at += 20) {
      const nameRva = buffer.readUInt32LE(at + 12)
      if (nameRva === 0) break
      imports.push(readName(nameRva))
    }
  }
  const delayImports = []
  const delayRva = directoryRva(13)
  if (delayRva) {
    for (let at = toOffset(delayRva); ; at += 32) {
      const nameRva = buffer.readUInt32LE(at + 4)
      if (nameRva === 0) break
      delayImports.push(readName(nameRva))
    }
  }
  return {
    machine: PE_MACHINES[machineCode] ?? `0x${machineCode.toString(16)}`,
    isDll: (characteristics & 0x2000) !== 0,
    imports,
    delayImports,
  }
}

const WINDOWS_SYSTEM_DLLS = new Set([
  'kernel32.dll',
  'kernelbase.dll',
  'user32.dll',
  'gdi32.dll',
  'advapi32.dll',
  'shell32.dll',
  'ole32.dll',
  'oleaut32.dll',
  'ws2_32.dll',
  'mswsock.dll',
  'iphlpapi.dll',
  'bcrypt.dll',
  'ncrypt.dll',
  'crypt32.dll',
  'secur32.dll',
  'ntdll.dll',
  'ucrtbase.dll',
  'version.dll',
  'shlwapi.dll',
  'comdlg32.dll',
  'psapi.dll',
  'setupapi.dll',
  'cfgmgr32.dll',
  'userenv.dll',
  'winmm.dll',
  'combase.dll',
  'rpcrt4.dll',
  'powrprof.dll',
  'synchronization.dll',
  'dbghelp.dll',
])
const WINDOWS_API_SET = /^(api|ext)-ms-win-[\w-]+\.dll$/i
/** The Visual C++ runtime: not part of Windows, so it must be linked in or shipped. */
const VC_RUNTIME =
  /^(vcruntime\d+(_\d+)?|msvcp\d+(_\d+)?|vcomp\d+|concrt\d+|msvcr\d+|vccorlib\d+)\.dll$/i

async function inspectWindows({ target, files }) {
  const problems = []
  const vcRuntimeNeeded = new Set()
  const shipped = new Set(files.map((file) => file.rel.toLowerCase()))
  const dependencies = {}
  for (const file of files) {
    if (!/\.(exe|dll)$/i.test(file.rel)) continue
    let pe
    try {
      pe = parsePe(await readFile(file.abs))
    } catch (error) {
      problems.push(`${file.rel}: not a valid PE file (${error.message})`)
      continue
    }
    if (pe.machine !== target.arch)
      problems.push(`${file.rel}: built for ${pe.machine}, not ${target.arch}`)
    const needs = [...new Set([...pe.imports, ...pe.delayImports])]
    dependencies[file.rel] = needs
    for (const name of needs) {
      const lower = name.toLowerCase()
      if (shipped.has(lower) || WINDOWS_SYSTEM_DLLS.has(lower) || WINDOWS_API_SET.test(name))
        continue
      if (lower === 'vulkan-1.dll' && /^ggml-vulkan\.dll$/i.test(file.rel)) continue
      if (VC_RUNTIME.test(name)) vcRuntimeNeeded.add(name)
      else
        problems.push(
          `${file.rel} depends on ${name}, which is neither shipped nor part of Windows`,
        )
    }
  }
  return { problems, vcRuntimeNeeded: [...vcRuntimeNeeded].sort(), dependencies, notes: [] }
}

// ---------------------------------------------------------------------------------------------
// ELF (Linux)

const LINUX_SYSTEM_LIBS = new Set([
  'libc.so.6',
  'libm.so.6',
  'libdl.so.2',
  'libpthread.so.0',
  'librt.so.1',
  'libstdc++.so.6',
  'libgcc_s.so.1',
  'ld-linux-x86-64.so.2',
  'ld-linux-aarch64.so.1',
])

function versionParts(text) {
  return text.split('.').map(Number)
}

function compareVersions(a, b) {
  const left = versionParts(a)
  const right = versionParts(b)
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

function maxVersion(text, prefix) {
  let highest
  for (const match of text.matchAll(new RegExp(`${prefix}_(\\d+(?:\\.\\d+)+)`, 'g'))) {
    if (highest === undefined || compareVersions(match[1], highest) > 0) highest = match[1]
  }
  return highest
}

async function inspectLinux({ target, files }) {
  const problems = []
  const notes = []
  const readelf = which('readelf')
  const objdump = which('objdump')
  if (!readelf || !objdump) {
    return {
      problems: ['readelf and objdump (binutils) are needed to inspect Linux binaries'],
      notes,
    }
  }
  const shipped = new Set(files.map((file) => file.rel))
  const dependencies = {}
  let glibcHighest
  let glibcxxHighest
  const wantedMachine = target.arch === 'arm64' ? /AArch64/ : /X86-64/
  for (const file of files) {
    if (file.rel !== target.entry && !/\.so$/.test(file.rel)) continue
    const header = (await run(readelf, ['-h', file.abs], { capture: true })).stdout
    if (!wantedMachine.test(header))
      problems.push(`${file.rel}: wrong CPU architecture (want ${target.arch})`)
    const dynamic = (await run(readelf, ['-d', file.abs], { capture: true })).stdout
    const needed = [...dynamic.matchAll(/\(NEEDED\)\s+Shared library: \[([^\]]+)\]/g)].map(
      (m) => m[1],
    )
    dependencies[file.rel] = needed
    for (const name of needed) {
      if (shipped.has(name) || LINUX_SYSTEM_LIBS.has(name)) continue
      if (name === 'libvulkan.so.1' && file.rel === 'libggml-vulkan.so') continue
      problems.push(
        `${file.rel} depends on ${name}, which is neither shipped nor in the allowed set`,
      )
    }
    const runpath = /\((?:RUNPATH|RPATH)\)\s+Library (?:runpath|rpath): \[([^\]]*)\]/.exec(dynamic)
    if (!runpath || !runpath[1].split(':').includes('$ORIGIN')) {
      problems.push(`${file.rel}: no $ORIGIN run path (found ${runpath ? runpath[1] : 'none'})`)
    }
    const symbols = (await run(objdump, ['-T', file.abs], { capture: true })).stdout
    const glibc = maxVersion(symbols, 'GLIBC')
    if (glibc && (!glibcHighest || compareVersions(glibc, glibcHighest) > 0)) glibcHighest = glibc
    const glibcxx = maxVersion(symbols, 'GLIBCXX')
    if (glibcxx && (!glibcxxHighest || compareVersions(glibcxx, glibcxxHighest) > 0)) {
      glibcxxHighest = glibcxx
    }
  }
  if (glibcHighest && target.glibcMax && compareVersions(glibcHighest, target.glibcMax) > 0) {
    problems.push(
      `needs glibc ${glibcHighest}, but the floor for this target is ${target.glibcMax}`,
    )
  }
  if (
    glibcxxHighest &&
    target.glibcxxMax &&
    compareVersions(glibcxxHighest, target.glibcxxMax) > 0
  ) {
    problems.push(
      `needs libstdc++ GLIBCXX_${glibcxxHighest}, but the floor for this target is GLIBCXX_${target.glibcxxMax}`,
    )
  }
  notes.push(
    `highest glibc symbol: ${glibcHighest ?? 'none'}; highest GLIBCXX: ${glibcxxHighest ?? 'none'}`,
  )
  return { problems, notes, dependencies, glibc: glibcHighest, glibcxx: glibcxxHighest }
}

// ---------------------------------------------------------------------------------------------
// Mach-O (macOS)

async function inspectMac({ target, files }) {
  const problems = []
  const notes = []
  const otool = which('otool')
  const lipo = which('lipo')
  if (!otool || !lipo) {
    return { problems: ['otool and lipo (Xcode command line tools) are needed on macOS'], notes }
  }
  const vtool = which('vtool')
  const shipped = new Set(files.map((file) => file.rel))
  const wantedArch = target.arch === 'arm64' ? 'arm64' : 'x86_64'
  const dependencies = {}
  for (const file of files) {
    if (file.rel !== target.entry && !/\.(dylib|so)$/.test(file.rel)) continue
    const archs = (await run(lipo, ['-archs', file.abs], { capture: true })).stdout.trim()
    if (archs !== wantedArch)
      problems.push(`${file.rel}: architectures "${archs}", want ${wantedArch}`)
    const listing = (await run(otool, ['-L', file.abs], { capture: true })).stdout
    const needed = listing
      .split('\n')
      .slice(1)
      .map((line) => /^\s+(\S+) \(/.exec(line)?.[1])
      .filter(Boolean)
    dependencies[file.rel] = needed
    for (const name of needed) {
      if (/^\/usr\/lib\/|^\/System\/Library\//.test(name)) continue
      const local = /^@(?:rpath|loader_path|executable_path)\/(.+)$/.exec(name)?.[1]
      if (local && (shipped.has(local) || local === file.rel)) continue
      problems.push(`${file.rel} depends on ${name}, which is neither shipped nor a system library`)
    }
    const commands = (await run(otool, ['-l', file.abs], { capture: true })).stdout
    const rpaths = [...commands.matchAll(/cmd LC_RPATH\s+cmdsize \d+\s+path (\S+)/g)].map(
      (m) => m[1],
    )
    if (file.rel === target.entry && !rpaths.includes('@loader_path')) {
      problems.push(`${file.rel}: no @loader_path run path (found ${rpaths.join(', ') || 'none'})`)
    }
    if (vtool) {
      const build = (await run(vtool, ['-show-build', file.abs], { capture: true, check: false }))
        .stdout
      const minos = /minos (\d+(?:\.\d+)*)/.exec(build)?.[1]
      if (minos && compareVersions(minos, MACOS_DEPLOYMENT_TARGET) > 0) {
        problems.push(`${file.rel}: needs macOS ${minos}, the floor is ${MACOS_DEPLOYMENT_TARGET}`)
      }
      if (file.rel === target.entry) notes.push(`${file.rel}: minimum macOS ${minos ?? 'unknown'}`)
    }
  }
  return { problems, notes, dependencies }
}

// ---------------------------------------------------------------------------------------------
// Backends and completeness

/** What the staged file names say about the backends: { cpu: [...], gpu: [...], blas: [...] }. */
export function describeBackends(fileNames) {
  const stems = fileNames
    .filter((name) => /\.(dll|so|dylib)$/.test(name))
    .map((name) => name.replace(/^lib/, '').replace(/\.(dll|so|dylib)$/, ''))
  const cpu = stems
    .filter((stem) => stem === 'ggml-cpu' || stem.startsWith('ggml-cpu-'))
    .map((stem) => (stem === 'ggml-cpu' ? 'default' : stem.slice('ggml-cpu-'.length)))
    .sort()
  const gpu = []
  if (stems.includes('ggml-vulkan')) gpu.push('vulkan')
  if (stems.includes('ggml-metal')) gpu.push('metal')
  const blas = stems.includes('ggml-blas') ? ['accelerate'] : []
  return { cpu, gpu, blas }
}

/**
 * Checks a staged tree. Returns { files, problems, notes, backends, vcRuntimeNeeded } where an
 * empty `problems` means the tree is fit to ship.
 */
export async function inspectStage({ stageDir, target }) {
  const files = await listFiles(stageDir)
  const names = new Set(files.map((file) => file.rel))
  const problems = []
  const required = [target.entry, ...target.modules.map((stem) => libraryFileName(target, stem))]
  for (const name of required) if (!names.has(name)) problems.push(`missing ${name}`)
  for (const stem of target.gpuModules) {
    const name = libraryFileName(target, stem)
    if (!names.has(name)) problems.push(`missing ${name} (GPU backend)`)
  }
  if (!names.has('LICENSE-whisper.cpp.txt')) problems.push('missing LICENSE-whisper.cpp.txt')

  const platformResult =
    target.platform === 'win32'
      ? await inspectWindows({ stageDir, target, files })
      : target.platform === 'linux'
        ? await inspectLinux({ target, files })
        : await inspectMac({ target, files })
  problems.push(...platformResult.problems)
  return {
    files,
    problems,
    notes: platformResult.notes ?? [],
    dependencies: platformResult.dependencies ?? {},
    vcRuntimeNeeded: platformResult.vcRuntimeNeeded ?? [],
    backends: describeBackends([...names]),
    stageDir: path.resolve(stageDir),
  }
}
