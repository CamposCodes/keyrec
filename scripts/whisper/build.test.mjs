// Tests for the whisper-cli build tooling and scripts/fetch-whisper.mjs (TRX-04).
// Run with: node --test scripts/whisper/build.test.mjs   (plain node:test, no packages).
// They need no compiler and no network. The real build is exercised by the workflow.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import {
  extractTarGz,
  FetchError,
  installTarget,
  isInstalled,
  parseManifest,
  sha256Buffer,
} from '../fetch-whisper.mjs'
import { describeBackends, inspectStage, parsePe } from './build.inspect.mjs'
import { createTarGz, tarArchive } from './build.lib.mjs'
import { aggregate } from './build.manifest.mjs'
import {
  cmakeConfigureArgs,
  effectiveTarget,
  getTarget,
  TARGET_KEYS,
  TARGETS,
  vulkanSmokeVerdict,
  windowsArm64ToolchainFile,
} from './build.targets.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const COMMIT = 'a'.repeat(40)
const MTIME = 1_700_000_000

let scratch
before(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), 'keyrec-whisper-test-'))
})
after(async () => {
  await rm(scratch, { recursive: true, force: true })
})

let counter = 0
async function freshDir(name) {
  const dir = path.join(scratch, `${name}-${counter++}`)
  await mkdir(dir, { recursive: true })
  return dir
}

/** A legitimate archive for a target plus the manifest entry that describes it. */
function fixture(key, files) {
  const entries = Object.entries(files).map(([rel, text]) => ({
    rel,
    data: Buffer.from(text),
    executable: rel === 'whisper-cli',
  }))
  const archive = createTarGz(key, entries, MTIME)
  return {
    archive,
    name: `whisper-cli-v1.9.6-${key}.tar.gz`,
    entry: {
      archive: `whisper-cli-v1.9.6-${key}.tar.gz`,
      bytes: archive.length,
      sha256: sha256Buffer(archive),
      entry: 'whisper-cli',
      files: entries.map((entry) => ({
        path: entry.rel,
        bytes: entry.data.length,
        sha256: sha256Buffer(entry.data),
      })),
    },
  }
}

function manifestOf(targets, overrides = {}) {
  return {
    schemaVersion: 1,
    component: 'whisper-cli',
    whisperCpp: { tag: 'v1.9.6', commit: COMMIT },
    release: { repository: 'owner/repo', tag: 'whisper-v1.9.6-r1', baseUrl: 'https://x.invalid/' },
    targets,
    ...overrides,
  }
}

const GOOD_FILES = {
  'whisper-cli': 'exe',
  'libwhisper.so': 'lib one',
  'libggml-cpu-x64.so': 'cpu module',
  'LICENSE-whisper.cpp.txt': 'MIT',
}

describe('tar.gz writer and reader', () => {
  it('extracts exactly what was written', async () => {
    const { archive } = fixture('linux-x64', GOOD_FILES)
    const dest = await freshDir('roundtrip')
    const files = await extractTarGz(archive, dest, 'linux-x64')
    assert.deepEqual(
      files.map((file) => file.path),
      Object.keys(GOOD_FILES).sort(),
    )
    assert.equal(await readFile(path.join(dest, 'libwhisper.so'), 'utf8'), 'lib one')
  })

  it('is deterministic', () => {
    assert.deepEqual(
      fixture('linux-x64', GOOD_FILES).archive,
      fixture('linux-x64', GOOD_FILES).archive,
    )
  })

  it('stores long paths with the ustar prefix field', async () => {
    const deep = `${'d'.repeat(60)}/${'e'.repeat(60)}/file.txt`
    const archive = createTarGz('linux-x64', [{ rel: deep, data: Buffer.from('x') }], MTIME)
    const files = await extractTarGz(archive, await freshDir('long'), 'linux-x64')
    assert.equal(files[0].path, deep)
  })
})

describe('the tar.gz reader refuses hostile archives', () => {
  const extract = async (entries) => {
    const archive = gzipSync(tarArchive(entries, MTIME))
    return extractTarGz(archive, await freshDir('hostile'), 'linux-x64')
  }
  const dir = { name: 'linux-x64/', type: '5' }
  const file = (name, data = 'x') => ({ name, data: Buffer.from(data) })

  it('accepts a minimal well-formed archive', async () => {
    assert.equal((await extract([dir, file('linux-x64/a')])).length, 1)
  })
  it('rejects ../ traversal', async () => {
    await assert.rejects(extract([dir, file('linux-x64/../evil')]), FetchError)
  })
  it('rejects absolute paths and drive letters', async () => {
    await assert.rejects(extract([dir, file('/etc/passwd')]), FetchError)
    await assert.rejects(extract([dir, file('C:/Windows/evil.dll')]), FetchError)
  })
  it('rejects backslashes', async () => {
    await assert.rejects(extract([dir, file('linux-x64/..\\evil')]), FetchError)
  })
  it('rejects entries outside the target folder', async () => {
    await assert.rejects(extract([dir, file('other/a')]), FetchError)
  })
  it('rejects symlinks, hard links and devices', async () => {
    for (const type of ['2', '1', '3', '4', '6']) {
      await assert.rejects(extract([dir, { name: 'linux-x64/link', type }]), FetchError, type)
    }
  })
  it('rejects PAX headers', async () => {
    await assert.rejects(extract([dir, { ...file('linux-x64/pax'), type: 'x' }]), FetchError)
  })
  it('rejects duplicate entries', async () => {
    await assert.rejects(extract([dir, file('linux-x64/a'), file('linux-x64/a')]), FetchError)
  })
  it('rejects a corrupt header checksum', async () => {
    const tar = tarArchive([dir, file('linux-x64/a')], MTIME)
    tar[600] ^= 0xff
    await assert.rejects(
      extractTarGz(gzipSync(tar), await freshDir('corrupt'), 'linux-x64'),
      FetchError,
    )
  })
  it('rejects a truncated archive', async () => {
    const tar = tarArchive([dir, file('linux-x64/a', 'y'.repeat(2000))], MTIME)
    await assert.rejects(
      extractTarGz(gzipSync(tar.subarray(0, 900)), await freshDir('cut'), 'linux-x64'),
      FetchError,
    )
  })
  it('rejects data that is not gzip', async () => {
    await assert.rejects(
      extractTarGz(Buffer.from('not an archive'), await freshDir('plain'), 'linux-x64'),
      FetchError,
    )
  })
})

describe('binaries.json validation', () => {
  const good = () => manifestOf({ 'linux-x64': fixture('linux-x64', GOOD_FILES).entry })
  const mutate = (change) => {
    const manifest = good()
    change(manifest)
    return manifest
  }

  it('accepts a well-formed manifest', () => {
    assert.equal(parseManifest(good()).whisperCpp.commit, COMMIT)
  })
  it('rejects a bad checksum', () => {
    assert.throws(
      () =>
        parseManifest(
          mutate((m) => {
            m.targets['linux-x64'].sha256 = 'XYZ'
          }),
        ),
      FetchError,
    )
  })
  it('rejects a file path that escapes the target folder', () => {
    assert.throws(
      () =>
        parseManifest(
          mutate((m) => {
            m.targets['linux-x64'].files[1].path = '../evil'
          }),
        ),
      FetchError,
    )
  })
  it('rejects an unknown target', () => {
    assert.throws(
      () =>
        parseManifest(
          mutate((m) => {
            m.targets['plan9-mips'] = m.targets['linux-x64']
          }),
        ),
      FetchError,
    )
  })
  it('rejects an entry that is not in the file list', () => {
    assert.throws(
      () =>
        parseManifest(
          mutate((m) => {
            m.targets['linux-x64'].entry = 'missing'
          }),
        ),
      FetchError,
    )
  })
  it('rejects a plain http base URL and a bad commit', () => {
    assert.throws(
      () =>
        parseManifest(
          mutate((m) => {
            m.release.baseUrl = 'http://x.invalid/'
          }),
        ),
      FetchError,
    )
    assert.throws(
      () =>
        parseManifest(
          mutate((m) => {
            m.whisperCpp.commit = 'HEAD'
          }),
        ),
      FetchError,
    )
  })
  it('rejects an archive name with a path in it', () => {
    assert.throws(
      () =>
        parseManifest(
          mutate((m) => {
            m.targets['linux-x64'].archive = '../x.tar.gz'
          }),
        ),
      FetchError,
    )
  })
})

describe('installTarget (the checks of npm run fetch:whisper)', () => {
  async function release(files = GOOD_FILES) {
    const source = await freshDir('release')
    const built = fixture('linux-x64', files)
    await writeFile(path.join(source, built.name), built.archive)
    return { source, built, manifest: parseManifest(manifestOf({ 'linux-x64': built.entry })) }
  }

  it('installs, verifies and is idempotent', async () => {
    const { source, manifest } = await release()
    const out = await freshDir('install')
    const args = { manifest, key: 'linux-x64', outDir: out, source }
    assert.equal(await installTarget(args), 'installed')
    assert.equal(await readFile(path.join(out, 'linux-x64', 'whisper-cli'), 'utf8'), 'exe')
    assert.equal(await isInstalled(manifest, 'linux-x64', out), true)
    assert.equal(await installTarget(args), 'up-to-date')
  })

  it('repairs a modified installation', async () => {
    const { source, manifest } = await release()
    const out = await freshDir('repair')
    const args = { manifest, key: 'linux-x64', outDir: out, source }
    await installTarget(args)
    await writeFile(path.join(out, 'linux-x64', 'libwhisper.so'), 'tampered')
    assert.equal(await isInstalled(manifest, 'linux-x64', out), false)
    assert.equal(await installTarget(args), 'installed')
    assert.equal(await readFile(path.join(out, 'linux-x64', 'libwhisper.so'), 'utf8'), 'lib one')
  })

  it('refuses an archive whose SHA-256 differs and installs nothing', async () => {
    const { source, built, manifest } = await release()
    const damaged = Buffer.from(built.archive)
    damaged[damaged.length >> 1] ^= 0xff
    await writeFile(path.join(source, built.name), damaged)
    const out = await freshDir('mismatch')
    await assert.rejects(
      installTarget({ manifest, key: 'linux-x64', outDir: out, source }),
      /SHA-256 mismatch/,
    )
    await assert.rejects(readFile(path.join(out, 'linux-x64', 'whisper-cli')), { code: 'ENOENT' })
  })

  it('refuses an archive with the right hash but other contents than the manifest lists', async () => {
    // The manifest was generated for a different file set, then the archive hash was "fixed" too.
    const listed = fixture('linux-x64', GOOD_FILES)
    const swapped = fixture('linux-x64', { ...GOOD_FILES, 'libwhisper.so': 'evil lib' })
    const source = await freshDir('swapped')
    await writeFile(path.join(source, swapped.name), swapped.archive)
    const manifest = parseManifest(
      manifestOf({
        'linux-x64': {
          ...listed.entry,
          bytes: swapped.archive.length,
          sha256: sha256Buffer(swapped.archive),
        },
      }),
    )
    const out = await freshDir('swapped-out')
    await assert.rejects(
      installTarget({ manifest, key: 'linux-x64', outDir: out, source }),
      /differs from the manifest/,
    )
  })

  it('refuses an extra file even when the archive hash matches', async () => {
    const listed = fixture('linux-x64', GOOD_FILES)
    const extra = fixture('linux-x64', { ...GOOD_FILES, 'implant.so': 'x' })
    const source = await freshDir('extra')
    await writeFile(path.join(source, extra.name), extra.archive)
    const manifest = parseManifest(
      manifestOf({
        'linux-x64': {
          ...listed.entry,
          bytes: extra.archive.length,
          sha256: sha256Buffer(extra.archive),
        },
      }),
    )
    await assert.rejects(
      installTarget({ manifest, key: 'linux-x64', outDir: await freshDir('extra-out'), source }),
      /unexpected file implant\.so/,
    )
  })

  it('refuses a path traversal archive even when its hash is the one in the manifest', async () => {
    const evil = gzipSync(
      tarArchive(
        [
          { name: 'linux-x64/', type: '5' },
          { name: 'linux-x64/../../escaped.txt', data: Buffer.from('x') },
        ],
        MTIME,
      ),
    )
    const source = await freshDir('traversal')
    await writeFile(path.join(source, 'whisper-cli-v1.9.6-linux-x64.tar.gz'), evil)
    const manifest = parseManifest(
      manifestOf({
        'linux-x64': {
          archive: 'whisper-cli-v1.9.6-linux-x64.tar.gz',
          bytes: evil.length,
          sha256: sha256Buffer(evil),
          entry: 'whisper-cli',
          files: [{ path: 'whisper-cli', bytes: 1, sha256: '0'.repeat(64) }],
        },
      }),
    )
    const out = await freshDir('traversal-out')
    await assert.rejects(
      installTarget({ manifest, key: 'linux-x64', outDir: out, source }),
      /unsafe archive entry/,
    )
    await assert.rejects(readFile(path.join(out, '..', 'escaped.txt')), { code: 'ENOENT' })
  })

  it('refuses an archive that belongs to another target', async () => {
    const win = fixture('win32-x64', { 'whisper-cli': 'exe' })
    const source = await freshDir('wrong-target')
    // Same bytes, filed under the linux name: the root folder inside says win32-x64.
    await writeFile(path.join(source, 'whisper-cli-v1.9.6-linux-x64.tar.gz'), win.archive)
    const manifest = parseManifest(
      manifestOf({
        'linux-x64': { ...win.entry, archive: 'whisper-cli-v1.9.6-linux-x64.tar.gz' },
      }),
    )
    await assert.rejects(
      installTarget({ manifest, key: 'linux-x64', outDir: await freshDir('wt-out'), source }),
      /outside linux-x64/,
    )
  })
})

/** A minimal PE32+ file with an import table and an optional delay-load table. */
function syntheticPe({ machine = 0x8664, imports = [], delayImports = [] }) {
  const buffer = Buffer.alloc(0x600)
  const peOffset = 0x40
  const optional = peOffset + 24
  const optionalSize = 240
  const sectionTable = optional + optionalSize
  const rawPointer = 0x200
  const virtualAddress = 0x1000
  buffer.writeUInt16LE(0x5a4d, 0)
  buffer.writeUInt32LE(peOffset, 0x3c)
  buffer.writeUInt32LE(0x4550, peOffset)
  buffer.writeUInt16LE(machine, peOffset + 4)
  buffer.writeUInt16LE(1, peOffset + 6)
  buffer.writeUInt16LE(optionalSize, peOffset + 20)
  buffer.writeUInt16LE(0x2000, peOffset + 22)
  buffer.writeUInt16LE(0x20b, optional)
  buffer.writeUInt32LE(16, optional + 108)
  buffer.write('.idata', sectionTable, 'ascii')
  buffer.writeUInt32LE(0x400, sectionTable + 8)
  buffer.writeUInt32LE(virtualAddress, sectionTable + 12)
  buffer.writeUInt32LE(0x400, sectionTable + 16)
  buffer.writeUInt32LE(rawPointer, sectionTable + 20)
  let cursor = rawPointer
  const importsAt = cursor
  cursor += (imports.length + 1) * 20
  const delayAt = cursor
  cursor += (delayImports.length + 1) * 32
  const nameRva = (name) => {
    const at = cursor
    buffer.write(`${name}\0`, at, 'latin1')
    cursor += name.length + 1
    return virtualAddress + (at - rawPointer)
  }
  imports.forEach((name, index) => buffer.writeUInt32LE(nameRva(name), importsAt + index * 20 + 12))
  delayImports.forEach((name, index) => {
    buffer.writeUInt32LE(1, delayAt + index * 32)
    buffer.writeUInt32LE(nameRva(name), delayAt + index * 32 + 4)
  })
  const directories = optional + 112
  if (imports.length > 0)
    buffer.writeUInt32LE(virtualAddress + importsAt - rawPointer, directories + 8)
  if (delayImports.length > 0) {
    buffer.writeUInt32LE(virtualAddress + delayAt - rawPointer, directories + 13 * 8)
  }
  return buffer
}

describe('PE parser', () => {
  it('reads the machine type and the imported DLLs', () => {
    const pe = parsePe(syntheticPe({ imports: ['KERNEL32.dll', 'VCRUNTIME140.dll'] }))
    assert.equal(pe.machine, 'x64')
    assert.equal(pe.isDll, true)
    assert.deepEqual(pe.imports, ['KERNEL32.dll', 'VCRUNTIME140.dll'])
    assert.deepEqual(pe.delayImports, [])
  })
  it('reads delay-load imports and arm64', () => {
    const pe = parsePe(syntheticPe({ machine: 0xaa64, delayImports: ['vulkan-1.dll'] }))
    assert.equal(pe.machine, 'arm64')
    assert.deepEqual(pe.delayImports, ['vulkan-1.dll'])
  })
  it('handles a file without an import table', () => {
    assert.deepEqual(parsePe(syntheticPe({})).imports, [])
  })
  it('rejects files that are not PE', () => {
    assert.throws(() => parsePe(Buffer.from('hello')), /MZ/)
    assert.throws(() => parsePe(Buffer.alloc(0x200)), /MZ/)
  })
})

describe('inspectStage on Windows binaries', () => {
  const target = effectiveTarget(getTarget('win32-x64'), 'cpu')
  const modules = [
    'whisper.dll',
    'ggml.dll',
    'ggml-base.dll',
    'ggml-cpu-x64.dll',
    'ggml-cpu-sse42.dll',
    'ggml-cpu-sandybridge.dll',
    'ggml-cpu-haswell.dll',
  ]

  /** A staged tree of synthetic PE files; `extra` maps a file name to its imports. */
  async function stage({ extra = {}, omit = [], machine = 0x8664 } = {}) {
    const dir = await freshDir('stage')
    const imports = (name) =>
      extra[name] ??
      (name === 'whisper-cli.exe' ? ['whisper.dll', 'KERNEL32.dll'] : ['KERNEL32.dll'])
    for (const name of ['whisper-cli.exe', ...modules]) {
      if (omit.includes(name)) continue
      await writeFile(path.join(dir, name), syntheticPe({ machine, imports: imports(name) }))
    }
    await writeFile(path.join(dir, 'LICENSE-whisper.cpp.txt'), 'MIT')
    return dir
  }

  it('passes a complete, self-contained tree', async () => {
    const result = await inspectStage({ stageDir: await stage(), target })
    assert.deepEqual(result.problems, [])
    assert.deepEqual(result.vcRuntimeNeeded, [])
    assert.deepEqual(result.backends.cpu, ['haswell', 'sandybridge', 'sse42', 'x64'])
  })
  it('reports missing files', async () => {
    const result = await inspectStage({
      stageDir: await stage({ omit: ['ggml-cpu-x64.dll'] }),
      target,
    })
    assert.deepEqual(result.problems, ['missing ggml-cpu-x64.dll'])
  })
  it('reports the VC++ runtime separately so the build can bundle it', async () => {
    const result = await inspectStage({
      stageDir: await stage({
        extra: { 'ggml.dll': ['KERNEL32.dll', 'VCRUNTIME140.dll', 'MSVCP140.dll'] },
      }),
      target,
    })
    assert.deepEqual(result.problems, [])
    assert.deepEqual(result.vcRuntimeNeeded, ['MSVCP140.dll', 'VCRUNTIME140.dll'])
  })
  it('rejects a dependency that is neither shipped nor part of Windows', async () => {
    const result = await inspectStage({
      stageDir: await stage({ extra: { 'ggml-base.dll': ['KERNEL32.dll', 'libgomp-1.dll'] } }),
      target,
    })
    assert.equal(result.problems.length, 1)
    assert.match(result.problems[0], /ggml-base\.dll depends on libgomp-1\.dll/)
  })
  it('allows the system Vulkan loader only for the Vulkan module', async () => {
    const full = getTarget('win32-x64')
    const dir = await stage({ extra: { 'ggml-vulkan.dll': ['KERNEL32.dll', 'vulkan-1.dll'] } })
    await writeFile(
      path.join(dir, 'ggml-vulkan.dll'),
      syntheticPe({ imports: ['KERNEL32.dll', 'vulkan-1.dll'] }),
    )
    assert.deepEqual((await inspectStage({ stageDir: dir, target: full })).problems, [])
    await writeFile(path.join(dir, 'ggml.dll'), syntheticPe({ imports: ['vulkan-1.dll'] }))
    const bad = await inspectStage({ stageDir: dir, target: full })
    assert.match(bad.problems.join('; '), /ggml\.dll depends on vulkan-1\.dll/)
  })
  it('rejects binaries built for another CPU', async () => {
    const result = await inspectStage({ stageDir: await stage({ machine: 0xaa64 }), target })
    assert.ok(result.problems.length >= 8)
    assert.match(result.problems[0], /built for arm64, not x64/)
  })
})

describe('backend names', () => {
  it('lists CPU variants and GPU modules from file names', () => {
    const win = describeBackends([
      'whisper-cli.exe',
      'whisper.dll',
      'ggml-cpu-x64.dll',
      'ggml-cpu-haswell.dll',
      'ggml-vulkan.dll',
    ])
    assert.deepEqual(win, { cpu: ['haswell', 'x64'], gpu: ['vulkan'], blas: [] })
    const mac = describeBackends(['libggml-cpu.dylib', 'libggml-metal.dylib', 'libggml-blas.dylib'])
    assert.deepEqual(mac, { cpu: ['default'], gpu: ['metal'], blas: ['accelerate'] })
  })
})

describe('build recipes', () => {
  it('cover the six desktop targets', () => {
    assert.deepEqual(TARGET_KEYS.sort(), [
      'darwin-arm64',
      'darwin-x64',
      'linux-arm64',
      'linux-x64',
      'win32-arm64',
      'win32-x64',
    ])
  })
  it('contain no CUDA (docs/plan/00-decisions.md: CUDA is out of v1)', () => {
    for (const key of TARGET_KEYS) {
      const args = cmakeConfigureArgs(getTarget(key), {
        srcDir: 'src',
        buildDir: 'build',
        toolchainFile: 'toolchain.cmake',
      })
      assert.equal(
        args.some((arg) => /cuda|cublas/i.test(arg)),
        false,
        key,
      )
    }
  })
  it('enable Vulkan on Windows and Linux x64 only, and Metal on Apple Silicon only', () => {
    const vulkan = TARGET_KEYS.filter((key) => TARGETS[key].cmake.includes('-DGGML_VULKAN=ON'))
    assert.deepEqual(vulkan.sort(), ['linux-x64', 'win32-x64'])
    const metal = TARGET_KEYS.filter((key) => TARGETS[key].cmake.includes('-DGGML_METAL=ON'))
    assert.deepEqual(metal, ['darwin-arm64'])
  })
  it('never tune the build to the CI machine and never need OpenMP', () => {
    for (const key of TARGET_KEYS) {
      const args = cmakeConfigureArgs(getTarget(key), {
        srcDir: 's',
        buildDir: 'b',
        toolchainFile: 't',
      })
      assert.ok(args.includes('-DGGML_NATIVE=OFF'), key)
      assert.ok(args.includes('-DGGML_OPENMP=OFF'), key)
    }
  })
  it('link the Windows C runtime statically', () => {
    for (const key of ['win32-x64', 'win32-arm64']) {
      assert.ok(TARGETS[key].cmake.includes('-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded'), key)
    }
  })
  it('drop the GPU backend for CPU-only builds', () => {
    const cpu = effectiveTarget(getTarget('win32-x64'), 'cpu')
    assert.equal(cpu.cmake.includes('-DGGML_VULKAN=ON'), false)
    assert.deepEqual(cpu.gpuModules, [])
    const mac = effectiveTarget(getTarget('darwin-arm64'), 'cpu')
    assert.equal(
      mac.cmake.some((arg) => arg.startsWith('-DGGML_METAL')),
      false,
    )
    assert.throws(() => effectiveTarget(getTarget('win32-x64'), 'gpu'), /backends/)
  })
  it('use a conservative Arm baseline on Windows arm64', () => {
    const toolchain = windowsArm64ToolchainFile()
    assert.match(toolchain, /armv8\.2-a\+fp16\+dotprod/)
    assert.doesNotMatch(toolchain, /armv8\.7/)
  })
})

describe('vulkan smoke verdict', () => {
  it('passes when the module loads and skips without a Vulkan loader, in either mode', () => {
    for (const mode of ['required', 'optional']) {
      const loaded = vulkanSmokeVerdict({ mode, loaderPresent: true, moduleLoaded: true })
      assert.equal(loaded.status, 'ok', mode)
      const absent = vulkanSmokeVerdict({ mode, loaderPresent: false, moduleLoaded: false })
      assert.equal(absent.status, 'skip', mode)
    }
  })
  it('fails a module that does not load in required mode (the default)', () => {
    assert.equal(vulkanSmokeVerdict({ loaderPresent: true, moduleLoaded: false }).status, 'fail')
  })
  it('only warns in optional mode, pointing at the CPU checks', () => {
    const verdict = vulkanSmokeVerdict({
      mode: 'optional',
      loaderPresent: true,
      moduleLoaded: false,
    })
    assert.equal(verdict.status, 'warn')
    assert.match(verdict.note, /CPU backend checks/)
  })
  it('rejects an unknown mode', () => {
    assert.throws(
      () => vulkanSmokeVerdict({ mode: 'off', loaderPresent: true, moduleLoaded: false }),
      /--vulkan-smoke/,
    )
  })
})

describe('aggregate', () => {
  async function fragments(keys, commit = COMMIT) {
    const dir = await freshDir('aggregate-in')
    for (const key of keys) {
      const built = fixture(key, { 'whisper-cli': key })
      const sub = path.join(dir, `whisper-cli-${key}`)
      await mkdir(sub)
      await writeFile(path.join(sub, built.name), built.archive)
      await writeFile(
        path.join(sub, `whisper-cli-v1.9.6-${key}.manifest.json`),
        JSON.stringify({
          schemaVersion: 1,
          component: 'whisper-cli',
          target: key,
          whisperCpp: { tag: 'v1.9.6', commit, tree: 'b'.repeat(40) },
          backends: { cpu: ['x64'], gpu: [], blas: [] },
          signed: false,
          ...built.entry,
        }),
      )
    }
    return dir
  }

  it('writes SHA256SUMS and a binaries.json that the installer accepts', async () => {
    const inDir = await fragments(['linux-x64', 'win32-x64'])
    const outDir = await freshDir('aggregate-out')
    const { binaries } = await aggregate({
      inDir,
      outDir,
      repository: 'owner/repo',
      releaseTag: 'whisper-v1.9.6-r1',
      allowPartial: true,
    })
    const sums = (await readFile(path.join(outDir, 'SHA256SUMS'), 'utf8')).trim().split('\n')
    assert.equal(sums.length, 2)
    for (const line of sums)
      assert.match(line, /^[0-9a-f]{64} {2}whisper-cli-v1\.9\.6-[a-z0-9-]+\.tar\.gz$/)
    const written = JSON.parse(await readFile(path.join(outDir, 'binaries.json'), 'utf8'))
    assert.deepEqual(Object.keys(written.targets).sort(), ['linux-x64', 'win32-x64'])
    assert.equal(
      parseManifest(written).release.baseUrl,
      'https://github.com/owner/repo/releases/download/whisper-v1.9.6-r1/',
    )
    assert.equal(binaries.whisperCpp.commit, COMMIT)
  })

  it('requires all six targets unless told otherwise', async () => {
    const inDir = await fragments(['linux-x64'])
    await assert.rejects(
      aggregate({
        inDir,
        outDir: await freshDir('agg-missing'),
        repository: 'o/r',
        releaseTag: 't',
      }),
      /missing targets/,
    )
  })

  it('refuses targets built from different whisper.cpp commits', async () => {
    const inDir = await fragments(['linux-x64'])
    const other = await fragments(['win32-x64'], 'c'.repeat(40))
    const combined = await freshDir('agg-mixed')
    for (const source of [inDir, other]) {
      const { cp } = await import('node:fs/promises')
      await cp(source, combined, { recursive: true })
    }
    await assert.rejects(
      aggregate({
        inDir: combined,
        outDir: await freshDir('agg-mixed-out'),
        repository: 'o/r',
        releaseTag: 't',
        allowPartial: true,
      }),
      /different whisper\.cpp/,
    )
  })

  it('refuses an archive that no longer matches its manifest', async () => {
    const inDir = await fragments(['linux-x64'])
    await writeFile(
      path.join(inDir, 'whisper-cli-linux-x64', 'whisper-cli-v1.9.6-linux-x64.tar.gz'),
      Buffer.from('replaced'),
    )
    await assert.rejects(
      aggregate({
        inDir,
        outDir: await freshDir('agg-bad'),
        repository: 'o/r',
        releaseTag: 't',
        allowPartial: true,
      }),
      /differs from its manifest/,
    )
  })

  it('refuses a CPU-only test build unless partial releases are allowed', async () => {
    const inDir = await fragments(['linux-x64'])
    const file = path.join(
      inDir,
      'whisper-cli-linux-x64',
      'whisper-cli-v1.9.6-linux-x64.manifest.json',
    )
    const fragment = JSON.parse(await readFile(file, 'utf8'))
    await writeFile(file, JSON.stringify({ ...fragment, backendsRequested: 'cpu' }))
    await assert.rejects(
      aggregate({
        inDir,
        outDir: await freshDir('agg-cpu'),
        repository: 'o/r',
        releaseTag: 't',
      }),
      /--backends cpu/,
    )
    const { binaries } = await aggregate({
      inDir,
      outDir: await freshDir('agg-cpu-ok'),
      repository: 'o/r',
      releaseTag: 't',
      allowPartial: true,
    })
    assert.deepEqual(Object.keys(binaries.targets), ['linux-x64'])
  })

  it('rejects a release tag or repository that could act as an option or a path', async () => {
    const inDir = await fragments(['linux-x64'])
    for (const releaseTag of ['--draft', '../x', 'a b', '']) {
      await assert.rejects(
        aggregate({
          inDir,
          outDir: await freshDir('agg-tag'),
          repository: 'o/r',
          releaseTag,
          allowPartial: true,
        }),
        /invalid release tag/,
        releaseTag,
      )
    }
    await assert.rejects(
      aggregate({
        inDir,
        outDir: await freshDir('agg-repo'),
        repository: '../r',
        releaseTag: 't',
        allowPartial: true,
      }),
      /invalid repository/,
    )
  })
})

describe('whisper-build.yml', () => {
  const workflowPath = path.resolve(here, '..', '..', '.github', 'workflows', 'whisper-build.yml')

  it('pins every action by commit SHA with a version comment', async () => {
    const text = await readFile(workflowPath, 'utf8')
    const uses = [...text.matchAll(/^\s*(?:- )?uses:\s*(\S+)(.*)$/gm)]
    assert.ok(uses.length >= 6)
    for (const [, action, rest] of uses) {
      assert.match(action, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, action)
      assert.match(rest, /#\s*v\d+\.\d+\.\d+/, action)
    }
  })

  it('lists the same targets and runners as the build recipes', async () => {
    const text = await readFile(workflowPath, 'utf8')
    const matrix = Object.fromEntries(
      [...text.matchAll(/- target: (\S+)\n\s+runner: (\S+)/g)].map((match) => [match[1], match[2]]),
    )
    assert.deepEqual(
      matrix,
      Object.fromEntries(TARGET_KEYS.map((key) => [key, TARGETS[key].runner])),
    )
    for (const key of TARGET_KEYS) {
      const container = TARGETS[key].container
      if (container) assert.match(text, new RegExp(`container: ${container}@sha256:[0-9a-f]{64}`))
    }
  })

  it('uses container-safe paths in the build job', async () => {
    const text = await readFile(workflowPath, 'utf8')
    const job = text.slice(text.indexOf('\n  build:\n'), text.indexOf('\n  aggregate:\n'))
    const code = job
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n')
    // In the Linux containers ${{ runner.temp }} is the host path, not the mounted one.
    assert.doesNotMatch(code, /\$\{\{\s*(runner\.temp|github\.workspace)\s*\}\}/)
    assert.match(code, /--out whisper-dist\b/)
    assert.match(code, /path: whisper-dist\/\*/)
  })

  it('makes the Vulkan smoke check optional on win32-x64 only', async () => {
    const text = await readFile(workflowPath, 'utf8')
    const optional = [
      ...text.matchAll(/- target: (\S+)\n(?:[ \t]+[^-\s][^\n]*\n)*?[ \t]+vulkan_smoke: optional/g),
    ]
    assert.deepEqual(
      optional.map((match) => match[1]),
      ['win32-x64'],
    )
    assert.match(text, /--vulkan-smoke \$\{\{ matrix\.vulkan_smoke \|\| 'required' \}\}/)
  })

  it('has empty workflow permissions and a gated, default-off signing step', async () => {
    const text = await readFile(workflowPath, 'utf8')
    assert.match(text, /^permissions: \{\}$/m)
    assert.match(
      text,
      /- name: Sign \(gated, skipped by default\)\n\s+if: \$\{\{ inputs\.sign == true/,
    )
    assert.match(text, /sign:\n\s+description: [^\n]+\n\s+type: boolean\n\s+default: false/)
  })
})
