// Build recipe per target (TRX-04). Target keys are Node's `${process.platform}-${process.arch}`.
//
// Scope (docs/plan/00-decisions.md): Vulkan, Metal and CPU only. There is no CUDA in v1.
//
// Shared choices:
//  - GGML_NATIVE=OFF: a CI build must not be tuned to the CI machine's CPU.
//  - GGML_OPENMP=OFF: no libgomp / vcomp140 / Homebrew libomp to ship or to go missing. ggml
//    uses its own thread pool instead.
//  - Windows: static CRT (/MT), so whisper-cli.exe does not need the VC++ redistributable.
//  - Linux and Windows x64 use dynamic backends (GGML_BACKEND_DL) with every CPU variant
//    (GGML_CPU_ALL_VARIANTS), so one archive works on old and new CPUs: the best variant is chosen
//    at start-up. Vulkan is its own module, so a machine without a Vulkan loader falls back to
//    the CPU instead of failing to start the program.
//  - macOS links its backends normally (Metal, Accelerate, CPU), like upstream's own builds.
//  - Unix: CMAKE_PLATFORM_NO_VERSIONED_SONAME drops the libfoo.so.1.0.0 symlink chains, so the
//    archive holds plain files, and the RPATH is relative to the executable.
import path from 'node:path'

/** Minimum macOS for the macOS binaries. Electron 45 supports macOS 13 (Ventura) and up. */
export const MACOS_DEPLOYMENT_TARGET = '13.0'

/** The Linux binaries are built on Ubuntu 22.04 and must not need a newer glibc. */
export const LINUX_GLIBC_MAX = '2.35'

/**
 * ... nor a newer libstdc++ than the one of GCC 12 (GLIBCXX_3.4.30, what Ubuntu 22.04 ships). The
 * Vulkan module needs 3.4.30; everything else only 3.4.29, so a distribution with an older
 * libstdc++ still runs on the CPU backends because the Vulkan module simply fails to load there.
 */
export const LINUX_GLIBCXX_MAX = '3.4.30'

const COMMON_CMAKE = [
  '-DCMAKE_BUILD_TYPE=Release',
  '-DBUILD_SHARED_LIBS=ON',
  '-DWHISPER_BUILD_IS_DEV=OFF',
  '-DWHISPER_BUILD_EXAMPLES=ON',
  '-DWHISPER_BUILD_TESTS=OFF',
  '-DWHISPER_BUILD_SERVER=OFF',
  '-DWHISPER_SDL2=OFF',
  '-DWHISPER_CURL=OFF',
  '-DGGML_NATIVE=OFF',
  '-DGGML_OPENMP=OFF',
  '-DGGML_CCACHE=OFF',
]

const WINDOWS_CMAKE = [
  // The project asks for CMake 3.5 policies, which leave CMP0091 unset; NEW makes the next line work.
  '-DCMAKE_POLICY_DEFAULT_CMP0091=NEW',
  '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded',
]

const LINUX_CMAKE = [
  '-DCMAKE_INSTALL_RPATH=$ORIGIN',
  '-DCMAKE_BUILD_WITH_INSTALL_RPATH=ON',
  '-DCMAKE_PLATFORM_NO_VERSIONED_SONAME=ON',
]

const MACOS_CMAKE = [
  '-DCMAKE_INSTALL_RPATH=@loader_path',
  '-DCMAKE_BUILD_WITH_INSTALL_RPATH=ON',
  '-DCMAKE_PLATFORM_NO_VERSIONED_SONAME=ON',
  `-DCMAKE_OSX_DEPLOYMENT_TARGET=${MACOS_DEPLOYMENT_TARGET}`,
]

const CPU_VARIANTS_X64 = ['x64', 'sse42', 'sandybridge', 'haswell']

/**
 * Fields:
 *  runner       GitHub-hosted runner label (the workflow matrix must agree)
 *  entry        the executable inside the archive
 *  modules      file stems (without lib prefix and extension) that must be present
 *  gpuModules   stems that exist only when the GPU backend was built
 *  vulkan       true when the default build includes Vulkan
 *  cmake        target specific CMake arguments (-DGGML_VULKAN=ON is removed for CPU-only builds)
 */
export const TARGETS = {
  'win32-x64': {
    platform: 'win32',
    arch: 'x64',
    runner: 'windows-2022',
    vcvars: 'x64',
    entry: 'whisper-cli.exe',
    modules: ['whisper', 'ggml', 'ggml-base', ...CPU_VARIANTS_X64.map((v) => `ggml-cpu-${v}`)],
    gpuModules: ['ggml-vulkan'],
    dynamicBackends: true,
    vulkan: true,
    cmake: [
      ...WINDOWS_CMAKE,
      '-DGGML_BACKEND_DL=ON',
      '-DGGML_CPU_ALL_VARIANTS=ON',
      '-DGGML_VULKAN=ON',
    ],
  },
  'win32-arm64': {
    platform: 'win32',
    arch: 'arm64',
    runner: 'windows-11-arm',
    vcvars: 'arm64',
    entry: 'whisper-cli.exe',
    modules: ['whisper', 'ggml', 'ggml-base', 'ggml-cpu'],
    gpuModules: [],
    dynamicBackends: true,
    vulkan: false,
    // Upstream builds this target with clang (MSVC's cl.exe cannot target a portable ARM baseline).
    toolchain: 'clang-windows-arm64',
    cmake: [...WINDOWS_CMAKE, '-DGGML_BACKEND_DL=ON'],
  },
  'darwin-arm64': {
    platform: 'darwin',
    arch: 'arm64',
    runner: 'macos-15',
    entry: 'whisper-cli',
    modules: ['whisper', 'ggml', 'ggml-base', 'ggml-cpu', 'ggml-blas'],
    gpuModules: ['ggml-metal'],
    dynamicBackends: false,
    vulkan: false,
    metal: true,
    cmake: [
      ...MACOS_CMAKE,
      '-DCMAKE_OSX_ARCHITECTURES=arm64',
      '-DGGML_METAL=ON',
      '-DGGML_METAL_EMBED_LIBRARY=ON',
      '-DGGML_ACCELERATE=ON',
    ],
  },
  'darwin-x64': {
    platform: 'darwin',
    arch: 'x64',
    runner: 'macos-15-intel',
    entry: 'whisper-cli',
    modules: ['whisper', 'ggml', 'ggml-base', 'ggml-cpu', 'ggml-blas'],
    gpuModules: [],
    dynamicBackends: false,
    vulkan: false,
    cmake: [
      ...MACOS_CMAKE,
      '-DCMAKE_OSX_ARCHITECTURES=x86_64',
      '-DGGML_METAL=OFF',
      '-DGGML_ACCELERATE=ON',
    ],
  },
  'linux-x64': {
    platform: 'linux',
    arch: 'x64',
    runner: 'ubuntu-24.04',
    container: 'ubuntu:22.04',
    entry: 'whisper-cli',
    modules: ['whisper', 'ggml', 'ggml-base', ...CPU_VARIANTS_X64.map((v) => `ggml-cpu-${v}`)],
    gpuModules: ['ggml-vulkan'],
    dynamicBackends: true,
    vulkan: true,
    glibcMax: LINUX_GLIBC_MAX,
    glibcxxMax: LINUX_GLIBCXX_MAX,
    cmake: [
      ...LINUX_CMAKE,
      '-DGGML_BACKEND_DL=ON',
      '-DGGML_CPU_ALL_VARIANTS=ON',
      '-DGGML_VULKAN=ON',
    ],
  },
  'linux-arm64': {
    platform: 'linux',
    arch: 'arm64',
    runner: 'ubuntu-24.04-arm',
    container: 'ubuntu:22.04',
    entry: 'whisper-cli',
    modules: ['whisper', 'ggml', 'ggml-base', 'ggml-cpu'],
    gpuModules: [],
    dynamicBackends: true,
    vulkan: false,
    glibcMax: LINUX_GLIBC_MAX,
    glibcxxMax: LINUX_GLIBCXX_MAX,
    // Same portable baseline as upstream's Linux arm64 release job (no dotprod, SVE or i8mm).
    cmake: [...LINUX_CMAKE, '-DGGML_BACKEND_DL=ON', '-DGGML_CPU_ARM_ARCH=armv8-a'],
  },
}

export const TARGET_KEYS = Object.keys(TARGETS)

export function hostTargetKey() {
  return `${process.platform}-${process.arch}`
}

export function getTarget(key) {
  const target = TARGETS[key]
  if (!target) {
    throw new Error(`unknown target "${key}" (known: ${TARGET_KEYS.join(', ')})`)
  }
  return { key, ...target }
}

/** File name of a library stem on the target's platform: ggml-base -> ggml-base.dll, libggml-base.so... */
export function libraryFileName(target, stem) {
  if (target.platform === 'win32') return `${stem}.dll`
  if (target.platform === 'darwin') return `lib${stem}.dylib`
  return `lib${stem}.so`
}

/**
 * Backends actually built: "all" keeps the GPU backend, "cpu" drops it (for machines without
 * the Vulkan SDK; the result is a different, CPU-only artifact and is recorded as such).
 */
export function effectiveTarget(target, backends = 'all') {
  if (backends === 'all') return { ...target, backendsRequested: 'all' }
  if (backends !== 'cpu') throw new Error(`--backends must be "all" or "cpu", got "${backends}"`)
  return {
    ...target,
    backendsRequested: 'cpu',
    vulkan: false,
    metal: false,
    gpuModules: [],
    cmake: target.cmake.filter(
      (arg) => arg !== '-DGGML_VULKAN=ON' && !arg.startsWith('-DGGML_METAL'),
    ),
  }
}

/**
 * How the smoke test treats the "vulkan-module-loads" check (--vulkan-smoke):
 *  required  the Vulkan module must load whenever a Vulkan loader exists (the default; the Linux
 *            runner installs a software driver, lavapipe, so it can load there without a GPU)
 *  optional  a module that does not load is only a warning. For runners without a GPU or Vulkan
 *            driver, such as the GitHub Windows runner: vulkan-1.dll is present, but no device can
 *            be created, so ggml-vulkan refuses to load. The CPU checks stay mandatory either way.
 */
export const VULKAN_SMOKE_MODES = ['required', 'optional']

/**
 * Verdict of the "vulkan-module-loads" smoke check: "ok", "skip" (no Vulkan loader on the machine),
 * "warn" (did not load, optional mode) or "fail" (did not load, required mode).
 */
export function vulkanSmokeVerdict({ mode = 'required', loaderPresent, moduleLoaded }) {
  if (!VULKAN_SMOKE_MODES.includes(mode)) {
    throw new Error(`--vulkan-smoke must be ${VULKAN_SMOKE_MODES.join(' or ')}, got "${mode}"`)
  }
  if (!loaderPresent) return { status: 'skip', note: 'no Vulkan loader on this machine' }
  if (moduleLoaded) return { status: 'ok', note: 'the Vulkan loader exists on this machine' }
  if (mode === 'required') {
    return { status: 'fail', note: 'the Vulkan loader exists but the Vulkan module did not load' }
  }
  return {
    status: 'warn',
    note:
      'the Vulkan module did not load (no GPU or Vulkan driver on this machine); ' +
      'it is shipped untested here and the CPU backend checks carry the validation',
  }
}

/** Contents of the CMake toolchain file for clang on Windows arm64 (see TARGETS['win32-arm64']). */
export function windowsArm64ToolchainFile() {
  // Same as ggml's cmake/arm64-windows-llvm.cmake, with a conservative baseline: Armv8.2-A plus
  // dot product and half-precision arithmetic runs on every Windows 11 on Arm device, while the
  // upstream file's -march=armv8.7-a does not (for example Cortex-A76 based Snapdragon 8cx).
  return [
    'set( CMAKE_SYSTEM_NAME Windows )',
    'set( CMAKE_SYSTEM_PROCESSOR arm64 )',
    'set( target arm64-pc-windows-msvc )',
    'set( CMAKE_C_COMPILER clang )',
    'set( CMAKE_CXX_COMPILER clang++ )',
    'set( CMAKE_C_COMPILER_TARGET ${target} )',
    'set( CMAKE_CXX_COMPILER_TARGET ${target} )',
    'set( arch_c_flags "-march=armv8.2-a+fp16+dotprod -fvectorize -ffp-model=fast -fno-finite-math-only" )',
    'set( warn_c_flags "-Wno-format -Wno-unused-variable -Wno-unused-function -Wno-gnu-zero-variadic-macro-arguments" )',
    'set( CMAKE_C_FLAGS_INIT "${arch_c_flags} ${warn_c_flags}" )',
    'set( CMAKE_CXX_FLAGS_INIT "${arch_c_flags} ${warn_c_flags}" )',
    '',
  ].join('\n')
}

/** Full CMake configure argument list for a target. */
export function cmakeConfigureArgs(target, { srcDir, buildDir, toolchainFile }) {
  const args = ['-S', srcDir, '-B', buildDir, '-G', 'Ninja', ...COMMON_CMAKE, ...target.cmake]
  if (target.toolchain === 'clang-windows-arm64') {
    args.push(`-DCMAKE_TOOLCHAIN_FILE=${toolchainFile}`)
  }
  return args
}

/** The VS developer prompt argument for building this target on this machine. */
export function vcvarsArgument(target) {
  if (target.arch === 'arm64') return process.arch === 'arm64' ? 'arm64' : 'x64_arm64'
  return process.arch === 'arm64' ? 'arm64_x64' : 'x64'
}

export function stagePath(workDir, key) {
  return path.join(workDir, 'stage', key)
}
