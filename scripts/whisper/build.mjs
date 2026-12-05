#!/usr/bin/env node
// Builds whisper-cli from the pinned whisper.cpp commit (TRX-04). Used by
// .github/workflows/whisper-build.yml and runnable on a developer machine for the host platform.
//
//   node scripts/whisper/build.mjs <command> [options]
//
//   source     fetch the pinned commit and verify commit, tree and version
//   build      configure, compile and stage one target (host platform only)
//   sign       sign the staged binaries (gated: needs certificates, see below)
//   model      download the real test model (SHA-256 from resources/whisper/VERSION.json)
//   smoke      run the staged whisper-cli: --help, test model, and a real transcription. The CPU
//              checks always gate; --vulkan-smoke optional turns a Vulkan module that does not
//              load (a runner without a GPU, such as GitHub's Windows runner) into a warning
//   package    inspect, write MANIFEST.json, create the tar.gz and its checksum fragment
//   aggregate  combine the per-target fragments into SHA256SUMS and binaries.json
//   all        source + build + model + smoke + package for the host platform
//   targets    print the target table as JSON
//
// Run with --help after a command for its options. The recipe per target lives in
// build.targets.mjs. Needs Node >= 24, CMake, Ninja and the platform compiler; Windows also needs
// Visual Studio Build Tools (found with vswhere), and Vulkan targets need the Vulkan SDK.
import { existsSync } from 'node:fs'
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { downloadVerified, FetchError, installTarget, parseManifest } from '../fetch-whisper.mjs'
import { inspectStage } from './build.inspect.mjs'
import {
  addSummary,
  BuildError,
  createTarGz,
  errorAnnotation,
  formatBytes,
  group,
  isWindows,
  listFiles,
  log,
  readJson,
  run,
  setOutput,
  sha256Buffer,
  versionLine,
  visualStudioEnv,
  warn,
  which,
  writeJson,
} from './build.lib.mjs'
import {
  aggregate,
  archiveFragment,
  archiveManifest,
  archiveName,
  fragmentName,
  githubContext,
  hashStagedFiles,
} from './build.manifest.mjs'
import {
  cmakeConfigureArgs,
  effectiveTarget,
  getTarget,
  hostTargetKey,
  stagePath,
  TARGET_KEYS,
  TARGETS,
  vcvarsArgument,
  VULKAN_SMOKE_MODES,
  vulkanSmokeVerdict,
  windowsArm64ToolchainFile,
} from './build.targets.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const PIN_FILE = path.join(REPO_ROOT, 'resources', 'whisper', 'VERSION.json')

/** A GPU or software-Vulkan run that takes longer than this is killed and only warned about. */
const SLOW_RUN_MS = 5 * 60_000

/** The phrase every correct transcription of samples/jfk.wav contains. */
const EXPECTED_PHRASE = /ask not what your country can do for you/i

// ---------------------------------------------------------------------------------------------
// Pin (resources/whisper/VERSION.json, owned by ARCH-01)

const COMMIT_RE = /^[0-9a-f]{40}$/

async function loadPin(file = PIN_FILE) {
  const pin = await readJson(file)
  const source = pin?.whisperCpp
  if (!source || !COMMIT_RE.test(source.commit) || !/^v\d+\.\d+\.\d+$/.test(source.tag)) {
    throw new BuildError(`${file}: whisperCpp.tag and whisperCpp.commit are required`)
  }
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(source.repository ?? '')) {
    throw new BuildError(`${file}: whisperCpp.repository must be a github.com URL`)
  }
  return pin
}

/** The target as it was actually built (a CPU-only build has no GPU module), from build-info.json. */
async function builtTarget(key, workDir) {
  const infoFile = path.join(workDir, 'build-info.json')
  const info = existsSync(infoFile) ? await readJson(infoFile) : null
  if (info && info.target !== key)
    throw new BuildError(`build-info.json is for ${info.target}, not ${key}`)
  return { target: effectiveTarget(getTarget(key), info?.backendsRequested ?? 'all'), info }
}

// ---------------------------------------------------------------------------------------------
// Source

/** Checks that srcDir holds exactly the pinned commit, tree and version. */
async function verifySource(srcDir, pin) {
  const git = (args) => run('git', ['-C', srcDir, ...args], { capture: true })
  const head = (await git(['rev-parse', 'HEAD'])).stdout.trim()
  if (head !== pin.whisperCpp.commit) {
    throw new BuildError(`${srcDir} is at ${head}, but the pin is ${pin.whisperCpp.commit}`)
  }
  const tree = (await git(['rev-parse', 'HEAD^{tree}'])).stdout.trim()
  if (pin.whisperCpp.tree && tree !== pin.whisperCpp.tree) {
    throw new BuildError(`tree ${tree} does not match the pinned tree ${pin.whisperCpp.tree}`)
  }
  const cmakeLists = await readFile(path.join(srcDir, 'CMakeLists.txt'), 'utf8')
  const version = ['MAJOR', 'MINOR', 'PATCH']
    .map((part) => new RegExp(`set\\(WHISPER_VERSION_${part} (\\d+)\\)`).exec(cmakeLists)?.[1])
    .join('.')
  if (`v${version}` !== pin.whisperCpp.tag) {
    throw new BuildError(
      `CMakeLists.txt says whisper.cpp ${version}, the pin says ${pin.whisperCpp.tag}`,
    )
  }
  log(`source ok: ${pin.whisperCpp.tag} ${head} (tree ${tree})`)
}

async function fetchSource({ dest, pin }) {
  const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  if (existsSync(path.join(dest, '.git'))) {
    log(`reusing ${dest}`)
  } else {
    await mkdir(dest, { recursive: true })
    if ((await readdir(dest)).length > 0) throw new BuildError(`${dest} exists and is not empty`)
    const git = (args) => run('git', ['-C', dest, ...args], { env: gitEnv })
    await git(['init', '--quiet'])
    await git(['remote', 'add', 'origin', `${pin.whisperCpp.repository}.git`])
    for (let attempt = 1; ; attempt++) {
      try {
        await git(['fetch', '--quiet', '--depth', '1', 'origin', pin.whisperCpp.commit])
        break
      } catch (error) {
        if (attempt >= 3) throw error
        warn(`git fetch failed (attempt ${attempt}); retrying`)
        await new Promise((resolve) => setTimeout(resolve, 5000 * attempt))
      }
    }
    // LF line endings on every platform: the checkout must not depend on core.autocrlf.
    await git([
      '-c',
      'core.autocrlf=false',
      '-c',
      'advice.detachedHead=false',
      'checkout',
      '--quiet',
      '--detach',
      'FETCH_HEAD',
    ])
  }
  await verifySource(dest, pin)

  // Informational: the commit is the authority, but a moved tag deserves a human look.
  const { tag, commit } = pin.whisperCpp
  const remote = await run(
    'git',
    ['-C', dest, 'ls-remote', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`],
    { env: gitEnv, capture: true, check: false },
  )
  const peeled = new Map(
    remote.stdout
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter((fields) => fields.length === 2)
      .map(([sha, ref]) => [ref, sha]),
  )
  const tagged = peeled.get(`refs/tags/${tag}^{}`) ?? peeled.get(`refs/tags/${tag}`)
  if (tagged && tagged !== commit) {
    warn(`upstream tag ${tag} now points at ${tagged}, not the pinned ${commit}`)
  } else if (!tagged) {
    warn(`could not confirm that upstream tag ${tag} still points at ${commit}`)
  }
}

// ---------------------------------------------------------------------------------------------
// Build

async function buildEnvironment(target) {
  const env = isWindows ? await visualStudioEnv(vcvarsArgument(target)) : { ...process.env }
  delete env.GGML_BACKEND_PATH
  // Recent Linux Vulkan SDK tarballs keep libvulkan under lib/VulkanLoader (their setup-env.sh
  // adds it to CMAKE_PREFIX_PATH); do the same so FindVulkan finds the loader.
  const loader = env.VULKAN_SDK ? path.join(env.VULKAN_SDK, 'lib', 'VulkanLoader') : undefined
  if (target.vulkan && loader && existsSync(loader)) {
    env.CMAKE_PREFIX_PATH = [env.VULKAN_SDK, loader, env.CMAKE_PREFIX_PATH]
      .filter(Boolean)
      .join(path.delimiter)
  }
  // Windows arm64 is built with clang. Runner images have LLVM on PATH, but a developer prompt
  // may not: fall back to the usual install folders.
  if (target.toolchain && !which('clang', env)) {
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
    const programFiles = env.ProgramFiles ?? 'C:\\Program Files'
    const candidates = [
      path.join(programFiles, 'LLVM', 'bin'),
      ...(env.VSINSTALLDIR
        ? [
            path.join(env.VSINSTALLDIR, 'VC', 'Tools', 'Llvm', 'ARM64', 'bin'),
            path.join(env.VSINSTALLDIR, 'VC', 'Tools', 'Llvm', 'bin'),
          ]
        : []),
    ]
    const found = candidates.find((dir) => existsSync(path.join(dir, 'clang.exe')))
    if (found) env[pathKey] = `${found}${path.delimiter}${env[pathKey] ?? ''}`
  }
  return env
}

async function findGlslc(env) {
  const sdk = env.VULKAN_SDK
  const names = isWindows ? ['glslc.exe'] : ['glslc']
  for (const dir of sdk ? [path.join(sdk, 'Bin'), path.join(sdk, 'bin')] : []) {
    for (const name of names) if (existsSync(path.join(dir, name))) return path.join(dir, name)
  }
  return which('glslc', env)
}

async function toolchainInfo(target, env) {
  const info = {
    cmake: await versionLine('cmake', ['--version'], env),
    ninja: await versionLine('ninja', ['--version'], env),
  }
  if (target.vulkan) {
    const glslc = await findGlslc(env)
    info.vulkanSdk = env.VULKAN_SDK ?? 'system packages'
    info.glslc = glslc ? await versionLine(glslc, ['--version'], env) : 'not found'
  }
  return info
}

/** The compiler CMake settled on ("MSVC 19.44.35222.0"), read from the configured build tree. */
async function compilerFromCMake(buildDir) {
  const root = path.join(buildDir, 'CMakeFiles')
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name, 'CMakeCXXCompiler.cmake')
    if (!entry.isDirectory() || !existsSync(file)) continue
    const text = await readFile(file, 'utf8')
    const id = /set\(CMAKE_CXX_COMPILER_ID "([^"]*)"\)/.exec(text)?.[1]
    const version = /set\(CMAKE_CXX_COMPILER_VERSION "([^"]*)"\)/.exec(text)?.[1]
    if (id) return `${id} ${version ?? ''}`.trim()
  }
  return 'unknown'
}

/** Copies the Visual C++ runtime DLLs that the binaries still import (static CRT did not take). */
async function bundleVcRuntime({ target, env, stageDir, names }) {
  const redist = env.VCToolsRedistDir
  if (!redist) throw new BuildError('VCToolsRedistDir is not set; cannot bundle the VC++ runtime')
  const archDir = path.join(redist, target.arch)
  const folders = (await readdir(archDir)).filter((name) =>
    /^Microsoft\.VC\d+\.(CRT|OpenMP)$/i.test(name),
  )
  for (const wanted of names) {
    let copied = false
    for (const folder of folders) {
      const found = (await readdir(path.join(archDir, folder))).find(
        (name) => name.toLowerCase() === wanted.toLowerCase(),
      )
      if (found) {
        await copyFile(path.join(archDir, folder, found), path.join(stageDir, found))
        copied = true
        break
      }
    }
    if (!copied) throw new BuildError(`${wanted} not found under ${archDir}`)
  }
  warn(`static CRT did not remove every runtime import; bundled: ${names.join(', ')}`)
}

async function stageTarget({ target, srcDir, buildDir, stageDir, env }) {
  const binDir = [path.join(buildDir, 'bin'), path.join(buildDir, 'bin', 'Release')].find((dir) =>
    existsSync(path.join(dir, target.entry)),
  )
  if (!binDir) throw new BuildError(`${target.entry} not found under ${path.join(buildDir, 'bin')}`)
  await rm(stageDir, { recursive: true, force: true })
  await mkdir(stageDir, { recursive: true })
  for (const name of await readdir(binDir)) {
    if (name === target.entry || /\.(dll|so|dylib)$/.test(name)) {
      await copyFile(path.join(binDir, name), path.join(stageDir, name))
    }
  }
  await copyFile(path.join(srcDir, 'LICENSE'), path.join(stageDir, 'LICENSE-whisper.cpp.txt'))
  if (!isWindows) await chmod(path.join(stageDir, target.entry), 0o755)

  let inspection = await inspectStage({ stageDir, target })
  let vcRuntime = target.platform === 'win32' ? 'static' : 'not applicable'
  if (inspection.vcRuntimeNeeded.length > 0) {
    await bundleVcRuntime({ target, env, stageDir, names: inspection.vcRuntimeNeeded })
    inspection = await inspectStage({ stageDir, target })
    vcRuntime = 'bundled'
  }
  if (inspection.problems.length > 0) {
    throw new BuildError(
      `the staged tree is not fit to ship:\n- ${inspection.problems.join('\n- ')}`,
    )
  }
  return { inspection, vcRuntime }
}

async function buildTarget({ key, srcDir, workDir, backends, jobs, clean }) {
  const target = effectiveTarget(getTarget(key), backends)
  if (target.platform !== process.platform || target.arch !== process.arch) {
    throw new BuildError(
      `${key} must be built on ${target.platform}/${target.arch}, this is ${hostTargetKey()}`,
    )
  }
  const pin = await loadPin()
  await verifySource(srcDir, pin)
  const buildDir = path.join(workDir, 'build')
  const stageDir = stagePath(workDir, key)
  if (clean) await rm(buildDir, { recursive: true, force: true })
  await mkdir(workDir, { recursive: true })
  // Results of an earlier build in this folder must not describe this one.
  for (const stale of ['build-info.json', 'smoke.json', 'signing.json']) {
    await rm(path.join(workDir, stale), { force: true })
  }

  const env = await buildEnvironment(target)
  for (const tool of ['cmake', 'ninja']) {
    if (!which(tool, env)) throw new BuildError(`${tool} was not found on PATH`)
  }
  if (target.vulkan && !(await findGlslc(env))) {
    throw new BuildError(
      'the Vulkan SDK (glslc) was not found: set VULKAN_SDK or use --backends cpu',
    )
  }
  if (target.toolchain && !which('clang', env)) {
    throw new BuildError('clang was not found on PATH (install LLVM; the runner image has it)')
  }
  const toolchain = await group('Toolchain', () => toolchainInfo(target, env))
  log(JSON.stringify(toolchain, null, 2))

  let toolchainFile
  if (target.toolchain === 'clang-windows-arm64') {
    toolchainFile = path.join(workDir, 'toolchain-win32-arm64.cmake')
    await writeFile(toolchainFile, windowsArm64ToolchainFile())
  }
  const configureArgs = cmakeConfigureArgs(target, { srcDir, buildDir, toolchainFile })
  await group('Configure', () => run('cmake', configureArgs, { env }))
  toolchain.compiler = await compilerFromCMake(buildDir)
  log(`compiler: ${toolchain.compiler}`)
  await group('Compile', () =>
    run('cmake', ['--build', buildDir, '--target', 'whisper-cli', '--parallel', String(jobs)], {
      env,
    }),
  )
  const { inspection, vcRuntime } = await group('Stage', () =>
    stageTarget({ target, srcDir, buildDir, stageDir, env }),
  )
  for (const note of inspection.notes) log(`  ${note}`)

  const info = {
    target: key,
    backendsRequested: target.backendsRequested,
    builtAt: new Date().toISOString(),
    toolchain,
    cmakeArgs: configureArgs.filter((arg) => arg.startsWith('-D')),
    backends: inspection.backends,
    vcRuntime,
    dependencies: inspection.dependencies,
  }
  await writeJson(path.join(workDir, 'build-info.json'), info)
  log(`staged ${inspection.files.length} files in ${stageDir}`)
  log(`backends: ${JSON.stringify(inspection.backends)}`)
  return { stageDir, info }
}

// ---------------------------------------------------------------------------------------------
// Smoke tests

function cleanRunEnvironment() {
  // The run must find its libraries and backends next to the executable, like the packaged app.
  const env = { ...process.env }
  delete env.GGML_BACKEND_PATH
  delete env.LD_LIBRARY_PATH
  delete env.DYLD_LIBRARY_PATH
  delete env.DYLD_FALLBACK_LIBRARY_PATH
  return env
}

function parseTimings(stderr) {
  const total = /total time =\s+([\d.]+) ms/.exec(stderr)?.[1]
  return total ? Number(total) : null
}

function vulkanLoaderPresent() {
  if (isWindows)
    return existsSync(
      path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'vulkan-1.dll'),
    )
  return ['/usr/lib/x86_64-linux-gnu', '/usr/lib/aarch64-linux-gnu', '/usr/lib64', '/usr/lib'].some(
    (dir) => existsSync(path.join(dir, 'libvulkan.so.1')),
  )
}

async function smokeTarget({ key, srcDir, workDir, modelFile, vulkanSmoke = 'required' }) {
  if (!VULKAN_SMOKE_MODES.includes(vulkanSmoke)) {
    throw new BuildError(
      `--vulkan-smoke must be ${VULKAN_SMOKE_MODES.join(' or ')}, got "${vulkanSmoke}"`,
    )
  }
  // With the Vulkan check optional, the real CPU transcription is what proves the binary works.
  if (vulkanSmoke === 'optional' && !modelFile) {
    throw new BuildError(
      '--vulkan-smoke optional needs --model: the real CPU transcription is mandatory',
    )
  }
  const { target } = await builtTarget(key, workDir)
  const stageDir = stagePath(workDir, key)
  const exe = path.join(stageDir, target.entry)
  if (!existsSync(exe)) throw new BuildError(`${exe} does not exist; run the build first`)
  const env = cleanRunEnvironment()
  const cwd = await mkdtemp(path.join(os.tmpdir(), 'keyrec-whisper-smoke-'))
  const sample = path.join(srcDir, 'samples', 'jfk.wav')
  const testModel = path.join(srcDir, 'models', 'for-tests-ggml-tiny.en.bin')
  const threads = String(Math.min(4, os.availableParallelism()))
  const results = {}
  const failures = []
  const record = (name, ok, detail) => {
    results[name] = { ok, ...detail }
    log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${detail?.note ? `: ${detail.note}` : ''}`)
    if (!ok) failures.push(name)
  }
  const execute = (args, dir = exe, extra = {}) =>
    run(dir, args, { env, cwd, capture: true, check: false, ...extra })

  try {
    // 1. The acceptance criterion: --help runs on the runner.
    const help = await execute(['--help'])
    record('help', help.code === 0 && /usage:/i.test(help.stdout + help.stderr), {
      exitCode: help.code,
    })

    // 2. Test model (an empty model from the whisper.cpp tree): the whole pipeline runs without crashing.
    const common = ['-f', sample, '-nt', '-t', threads]
    const tiny = await execute(['-m', testModel, '-ng', ...common])
    const tinyLoaded = /system_info:/.test(tiny.stderr)
    const cpuBackend = /load_backend: loaded CPU backend from/.test(tiny.stderr)
    record(
      'test-model-cpu',
      tiny.code === 0 && tinyLoaded && (!target.dynamicBackends || cpuBackend),
      {
        exitCode: tiny.code,
        note: target.dynamicBackends
          ? `cpu backend module ${cpuBackend ? 'loaded' : 'NOT loaded'}`
          : undefined,
      },
    )

    // 3. Default backend selection (GPU when the machine has one). A CI runner usually has none.
    const gpuRun = await execute(['-m', testModel, ...common], exe, { timeoutMs: SLOW_RUN_MS })
    const used = /whisper_backend_init_gpu: using (\S+) backend/.exec(gpuRun.stderr)?.[1] ?? null
    const vulkanLoaded = /load_backend: loaded Vulkan backend/.test(gpuRun.stderr)
    results['test-model-default'] = {
      ok: gpuRun.code === 0,
      exitCode: gpuRun.code,
      gpuBackend: used,
      vulkanModuleLoaded: vulkanLoaded,
    }
    log(
      `  ${gpuRun.code === 0 ? 'ok  ' : 'WARN'} test-model-default: gpu backend ${used ?? 'none (cpu)'}`,
    )
    if (gpuRun.code !== 0) warn(`${key}: default-backend run exited ${gpuRun.code}`)
    if (target.vulkan && target.gpuModules.length > 0) {
      // --vulkan-smoke optional (the Windows runner, which has no GPU): a module that does not load
      // is a warning, and the validation rests on the CPU checks (test-model-cpu, real-model-cpu and
      // the baseline variant), which stay mandatory. See vulkanSmokeVerdict in build.targets.mjs.
      const verdict = vulkanSmokeVerdict({
        mode: vulkanSmoke,
        loaderPresent: vulkanLoaderPresent(),
        moduleLoaded: vulkanLoaded,
      })
      if (verdict.status === 'skip') {
        log(`  skip vulkan-module-loads: ${verdict.note}`)
      } else if (verdict.status === 'warn') {
        results['vulkan-module-loads'] = { ok: false, required: false, note: verdict.note }
        log(`  WARN vulkan-module-loads: ${verdict.note}`)
        warn(`${key}: ${verdict.note}`)
      } else {
        record('vulkan-module-loads', verdict.status === 'ok', { note: verdict.note })
      }
    }

    // 4. A real transcription with the pinned tiny model: the binary produces correct text.
    if (modelFile) {
      const real = await execute(['-m', modelFile, '-ng', '-l', 'en', ...common])
      const ok = real.code === 0 && EXPECTED_PHRASE.test(real.stdout)
      record('real-model-cpu', ok, {
        exitCode: real.code,
        totalMs: parseTimings(real.stderr),
        text: real.stdout.trim().slice(0, 200),
      })
      const realDefault = await execute(['-m', modelFile, '-l', 'en', ...common], exe, {
        timeoutMs: SLOW_RUN_MS,
      })
      const gpuOk = realDefault.code === 0 && EXPECTED_PHRASE.test(realDefault.stdout)
      results['real-model-default'] = {
        ok: gpuOk,
        gpuBackend:
          /whisper_backend_init_gpu: using (\S+) backend/.exec(realDefault.stderr)?.[1] ?? null,
        totalMs: parseTimings(realDefault.stderr),
      }
      log(`  ${gpuOk ? 'ok  ' : 'WARN'} real-model-default`)
      if (!gpuOk) warn(`${key}: the default-backend transcription differed or failed`)

      // 5. The portable baseline CPU variant on its own: what an old CPU would run.
      if (target.dynamicBackends && target.modules.some((stem) => stem === 'ggml-cpu-x64')) {
        const baselineDir = path.join(cwd, 'baseline')
        await cp(stageDir, baselineDir, { recursive: true })
        for (const name of await readdir(baselineDir)) {
          if (/^(lib)?ggml-cpu-(?!x64\.)/.test(name)) await rm(path.join(baselineDir, name))
        }
        const baseline = await execute(
          ['-m', modelFile, '-ng', '-l', 'en', ...common],
          path.join(baselineDir, target.entry),
        )
        record(
          'real-model-baseline-variant',
          baseline.code === 0 &&
            EXPECTED_PHRASE.test(baseline.stdout) &&
            /loaded CPU backend from .*ggml-cpu-x64/.test(baseline.stderr),
          {
            exitCode: baseline.code,
          },
        )
      }
    } else {
      log('  skip real-model checks: no --model given')
    }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
  await writeJson(path.join(workDir, 'smoke.json'), { target: key, results })
  if (failures.length > 0) throw new BuildError(`smoke test failed: ${failures.join(', ')}`)
  return results
}

// ---------------------------------------------------------------------------------------------
// Signing (GATED, UNTESTED: needs certificates that do not exist yet)

async function findSigntool() {
  const kits = path.join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Windows Kits',
    '10',
    'bin',
  )
  const versions = existsSync(kits)
    ? (await readdir(kits))
        .filter((name) => /^\d/.test(name))
        .sort()
        .reverse()
    : []
  for (const version of versions) {
    const candidate = path.join(kits, version, 'x64', 'signtool.exe')
    if (existsSync(candidate)) return candidate
  }
  return which('signtool')
}

async function signTarget({ key, workDir }) {
  const target = getTarget(key)
  if (target.platform === 'linux') {
    log(
      'Linux binaries carry no code signature; the checksums are signed by the release pipeline (ARCH-17).',
    )
    return { signed: false, method: null }
  }
  const stageDir = stagePath(workDir, key)
  const files = (await listFiles(stageDir)).filter(
    (file) => /\.(exe|dll|so|dylib)$/.test(file.rel) || file.rel === target.entry,
  )
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'keyrec-sign-'))
  try {
    if (target.platform === 'win32') {
      const pfx = process.env.WHISPER_SIGN_PFX_BASE64
      const password = process.env.WHISPER_SIGN_PFX_PASSWORD
      if (!pfx || !password)
        throw new BuildError(
          'signing was requested but WHISPER_SIGN_PFX_BASE64 / WHISPER_SIGN_PFX_PASSWORD are not set',
        )
      const signtool = await findSigntool()
      if (!signtool) throw new BuildError('signtool.exe not found (Windows SDK)')
      const pfxFile = path.join(scratch, 'signing.pfx')
      await writeFile(pfxFile, Buffer.from(pfx, 'base64'), { mode: 0o600 })
      const timestamp = process.env.WHISPER_SIGN_TIMESTAMP_URL ?? 'http://timestamp.digicert.com'
      const paths = files.map((file) => file.abs)
      await run(
        signtool,
        [
          'sign',
          '/fd',
          'SHA256',
          '/tr',
          timestamp,
          '/td',
          'SHA256',
          '/f',
          pfxFile,
          '/p',
          password,
          ...paths,
        ],
        { redact: [password] },
      )
      for (const file of paths) await run(signtool, ['verify', '/pa', file])
      return { signed: true, method: 'authenticode' }
    }
    const identity = process.env.WHISPER_SIGN_IDENTITY
    const p12 = process.env.WHISPER_SIGN_P12_BASE64
    const password = process.env.WHISPER_SIGN_P12_PASSWORD
    if (!identity || !p12 || !password)
      throw new BuildError(
        'signing was requested but WHISPER_SIGN_IDENTITY / WHISPER_SIGN_P12_BASE64 / WHISPER_SIGN_P12_PASSWORD are not set',
      )
    const keychain = path.join(scratch, 'signing.keychain-db')
    const keychainPassword = sha256Buffer(Buffer.from(`${Date.now()}${password}`)).slice(0, 32)
    await writeFile(path.join(scratch, 'signing.p12'), Buffer.from(p12, 'base64'), { mode: 0o600 })
    await run('security', ['create-keychain', '-p', keychainPassword, keychain], {
      redact: [keychainPassword],
    })
    await run('security', ['unlock-keychain', '-p', keychainPassword, keychain], {
      redact: [keychainPassword],
    })
    await run(
      'security',
      [
        'import',
        path.join(scratch, 'signing.p12'),
        '-k',
        keychain,
        '-P',
        password,
        '-T',
        '/usr/bin/codesign',
      ],
      { redact: [password] },
    )
    await run(
      'security',
      [
        'set-key-partition-list',
        '-S',
        'apple-tool:,apple:',
        '-s',
        '-k',
        keychainPassword,
        keychain,
      ],
      { redact: [keychainPassword] },
    )
    await run('security', ['list-keychains', '-d', 'user', '-s', keychain])
    for (const file of files) {
      await run('codesign', [
        '--force',
        '--timestamp',
        '--options',
        'runtime',
        '--keychain',
        keychain,
        '--sign',
        identity,
        file.abs,
      ])
      await run('codesign', ['--verify', '--strict', '--verbose=2', file.abs])
    }
    return { signed: true, method: 'developer-id' }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------------------------
// Package

async function packageTarget({ key, workDir, outDir }) {
  const { target, info } = await builtTarget(key, workDir)
  if (!info)
    throw new BuildError(`${path.join(workDir, 'build-info.json')} is missing; run the build first`)
  const pin = await loadPin()
  const stageDir = stagePath(workDir, key)
  const smoke = existsSync(path.join(workDir, 'smoke.json'))
    ? (await readJson(path.join(workDir, 'smoke.json'))).results
    : null
  const signing = existsSync(path.join(workDir, 'signing.json'))
    ? await readJson(path.join(workDir, 'signing.json'))
    : { signed: false, method: null }

  // Signing may have changed the binaries since `build`: inspect again, then hash.
  const inspection = await inspectStage({ stageDir, target })
  if (inspection.problems.length > 0) {
    throw new BuildError(
      `the staged tree is not fit to ship:\n- ${inspection.problems.join('\n- ')}`,
    )
  }
  const staged = inspection.files.filter((file) => file.rel !== 'MANIFEST.json')
  const hashed = await hashStagedFiles(staged)
  const build = {
    builtAt: info.builtAt,
    backendsRequested: info.backendsRequested,
    github: githubContext(),
    toolchain: info.toolchain,
    cmakeArgs: info.cmakeArgs,
    backends: inspection.backends,
    vcRuntime: info.vcRuntime,
    smoke,
  }
  const manifest = archiveManifest({ target, pin, files: hashed, build, signing })
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)

  const entries = []
  for (const file of staged) {
    entries.push({
      rel: file.rel,
      data: await readFile(file.abs),
      executable: file.rel === target.entry || /\.(so|dylib)$/.test(file.rel),
    })
  }
  entries.push({ rel: 'MANIFEST.json', data: manifestBytes, executable: false })
  entries.sort((a, b) => (a.rel < b.rel ? -1 : 1))
  const mtime = Math.floor(Date.parse(pin.whisperCpp.commitDate) / 1000)
  const archive = createTarGz(key, entries, Number.isFinite(mtime) ? mtime : 0)

  await mkdir(outDir, { recursive: true })
  const name = archiveName(pin.whisperCpp.tag, key)
  await writeFile(path.join(outDir, name), archive)
  const sha256 = sha256Buffer(archive)
  const fragment = archiveFragment({
    target,
    pin,
    archive: name,
    bytes: archive.length,
    sha256,
    files: hashed,
    build,
    signing,
  })
  await writeJson(path.join(outDir, fragmentName(pin.whisperCpp.tag, key)), fragment)

  // The consumer must accept what the producer made: install it with the real fetch code and run it.
  await verifyInstallable({ key, pin, fragment, outDir, target })

  log(`${name}: ${formatBytes(archive.length)}, sha256 ${sha256}`)
  addSummary(
    [
      '| target | archive | size | sha256 | gpu backend | signature |',
      '| --- | --- | --- | --- | --- | --- |',
      `| ${key} | \`${name}\` | ${formatBytes(archive.length)} | \`${sha256}\` | ${inspection.backends.gpu.join(', ') || 'cpu only'} | ${signing.signed ? signing.method : 'unsigned'} |`,
    ].join('\n'),
  )
  return fragment
}

async function verifyInstallable({ key, pin, fragment, outDir, target }) {
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'keyrec-whisper-install-'))
  try {
    const manifest = parseManifest({
      schemaVersion: 1,
      component: 'whisper-cli',
      whisperCpp: pin.whisperCpp,
      release: { repository: 'local/local', tag: 'local', baseUrl: 'https://example.invalid/' },
      targets: { [key]: fragment },
    })
    const status = await installTarget({ manifest, key, outDir: scratch, source: outDir })
    const exe = path.join(scratch, key, target.entry)
    const help = await run(exe, ['--help'], {
      env: cleanRunEnvironment(),
      capture: true,
      check: false,
    })
    if (status !== 'installed' || help.code !== 0) {
      throw new BuildError(
        `the archive does not install and run cleanly (${status}, exit ${help.code})`,
      )
    }
    log(
      '  the archive installs with scripts/fetch-whisper.mjs and the installed whisper-cli --help runs',
    )
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------------------------
// Model

async function fetchModel({ dest, pin }) {
  const model = pin.models?.spotCheck?.[0]
  if (!model || !pin.models.urlTemplate)
    throw new BuildError('VERSION.json has no models.spotCheck / urlTemplate')
  await mkdir(dest, { recursive: true })
  const file = path.join(dest, model.file)
  if (existsSync(file)) {
    const buffer = await readFile(file)
    if (buffer.length === model.bytes && sha256Buffer(buffer) === model.sha256) {
      log(`model ok: ${file}`)
      return file
    }
  }
  const buffer = await downloadVerified(pin.models.urlTemplate.replace('<file>', model.file), model)
  await writeFile(file, buffer)
  log(`model ok: ${file} (sha256 ${model.sha256})`)
  return file
}

// ---------------------------------------------------------------------------------------------
// CLI

const COMMON_OPTIONS = {
  target: { type: 'string' },
  src: { type: 'string' },
  work: { type: 'string' },
  out: { type: 'string' },
  backends: { type: 'string', default: 'all' },
  'vulkan-smoke': { type: 'string', default: 'required' },
  jobs: { type: 'string' },
  model: { type: 'string' },
  clean: { type: 'boolean', default: false },
  'no-model': { type: 'boolean', default: false },
  'allow-partial': { type: 'boolean', default: false },
  repository: { type: 'string' },
  'release-tag': { type: 'string' },
  in: { type: 'string' },
  dest: { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
}

function resolveContext(values) {
  const key = values.target ?? hostTargetKey()
  if (!TARGETS[key])
    throw new BuildError(`unknown target "${key}" (known: ${TARGET_KEYS.join(', ')})`)
  const base = values.work
    ? path.resolve(values.work)
    : path.join(os.tmpdir(), 'keyrec-whisper', key)
  return {
    key,
    workDir: base,
    srcDir: path.resolve(values.src ?? path.join(base, 'src')),
    outDir: path.resolve(values.out ?? path.join(base, 'dist')),
    backends: values.backends,
    jobs: Number(values.jobs ?? os.availableParallelism()),
    clean: values.clean,
    modelFile: values.model ? path.resolve(values.model) : undefined,
    vulkanSmoke: values['vulkan-smoke'],
  }
}

const USAGE = `Usage: node scripts/whisper/build.mjs <command> [options]

Commands: source, build, sign, model, smoke, package, aggregate, all, targets
Options:  --target <key>      ${TARGET_KEYS.join(' | ')} (default: this machine)
          --work <dir>        scratch folder (default: <tmp>/keyrec-whisper/<target>)
          --src <dir>         whisper.cpp checkout (default: <work>/src; fetched by "source"/"all")
          --out <dir>         where package writes archives (default: <work>/dist)
          --backends <all|cpu>  "cpu" drops the GPU backend, for machines without the Vulkan SDK
          --model <file>      real model for smoke (see "model"); --no-model skips it in "all"
          --vulkan-smoke <${VULKAN_SMOKE_MODES.join('|')}>  "optional" turns a Vulkan module that does
                              not load (no GPU) into a warning; the CPU checks stay mandatory
          --jobs <n>          parallel compile jobs
          --clean             delete the build folder first
          aggregate: --in <dir> --out <dir> --repository <owner/repo> --release-tag <tag>
                     [--allow-partial]  accept missing targets and --backends cpu test builds
          model/source: --dest <dir>
`

export async function main(argv) {
  const [command, ...rest] = argv
  if (!command || command === '--help' || command === '-h') {
    log(USAGE)
    return 0
  }
  const { values } = parseArgs({ args: rest, options: COMMON_OPTIONS, allowPositionals: false })
  if (values.help) {
    log(USAGE)
    return 0
  }

  switch (command) {
    case 'targets': {
      log(
        JSON.stringify(
          Object.fromEntries(
            Object.entries(TARGETS).map(([key, t]) => [
              key,
              {
                runner: t.runner,
                container: t.container ?? null,
                vulkan: t.vulkan,
                metal: Boolean(t.metal),
              },
            ]),
          ),
          null,
          2,
        ),
      )
      return 0
    }
    case 'source': {
      const context = resolveContext(values)
      await fetchSource({ dest: path.resolve(values.dest ?? context.srcDir), pin: await loadPin() })
      return 0
    }
    case 'model': {
      const context = resolveContext(values)
      const file = await fetchModel({
        dest: path.resolve(values.dest ?? path.join(context.workDir, 'models')),
        pin: await loadPin(),
      })
      setOutput('model', file)
      return 0
    }
    case 'build': {
      const context = resolveContext(values)
      await buildTarget(context)
      return 0
    }
    case 'sign': {
      const context = resolveContext(values)
      const result = await signTarget(context)
      await mkdir(context.workDir, { recursive: true })
      await writeJson(path.join(context.workDir, 'signing.json'), result)
      return 0
    }
    case 'smoke': {
      const context = resolveContext(values)
      await smokeTarget(context)
      return 0
    }
    case 'package': {
      const context = resolveContext(values)
      await packageTarget(context)
      return 0
    }
    case 'aggregate': {
      if (!values.in || !values.out || !values.repository || !values['release-tag']) {
        throw new BuildError('aggregate needs --in, --out, --repository and --release-tag')
      }
      const { binaries, missing } = await aggregate({
        inDir: path.resolve(values.in),
        outDir: path.resolve(values.out),
        repository: values.repository,
        releaseTag: values['release-tag'],
        allowPartial: values['allow-partial'],
      })
      for (const [key, entry] of Object.entries(binaries.targets)) {
        log(`${key}: ${entry.archive} ${formatBytes(entry.bytes)} ${entry.sha256}`)
      }
      if (missing.length > 0) warn(`partial release, missing: ${missing.join(', ')}`)
      return 0
    }
    case 'all': {
      const context = resolveContext(values)
      const pin = await loadPin()
      await group('Source', () => fetchSource({ dest: context.srcDir, pin }))
      await buildTarget(context)
      let modelFile = context.modelFile
      if (!modelFile && !values['no-model']) {
        modelFile = await group('Model', () =>
          fetchModel({ dest: path.join(context.workDir, 'models'), pin }),
        )
      }
      await group('Smoke tests', () => smokeTarget({ ...context, modelFile }))
      await group('Package', () => packageTarget(context))
      return 0
    }
    default:
      throw new BuildError(`unknown command "${command}"\n\n${USAGE}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      if (error instanceof BuildError || error instanceof FetchError) {
        errorAnnotation(error.message)
      } else if (error?.code?.startsWith?.('ERR_PARSE_ARGS')) {
        errorAnnotation(`${error.message}\n\n${USAGE}`)
      } else {
        console.error(error)
      }
      process.exitCode = error instanceof BuildError || error instanceof FetchError ? 1 : 2
    },
  )
}
