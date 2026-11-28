// Checksum manifests for the whisper-cli archives (TRX-04).
//
// Three files describe a build, from the inside out:
//  - <target>/MANIFEST.json  inside each archive: provenance and the SHA-256 of every other file.
//  - whisper-cli-<tag>-<target>.manifest.json  next to each archive: that plus the archive's own hash.
//  - binaries.json and SHA256SUMS  for the whole release; binaries.json is what
//    scripts/fetch-whisper.mjs trusts once it is committed to resources/whisper/.
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { BuildError, readJson, sha256File, writeJson } from './build.lib.mjs'
import { TARGET_KEYS } from './build.targets.mjs'

export const ARCHIVE_ROOT_MANIFEST = 'MANIFEST.json'

export function archiveName(tag, key) {
  return `whisper-cli-${tag}-${key}.tar.gz`
}

export function fragmentName(tag, key) {
  return `whisper-cli-${tag}-${key}.manifest.json`
}

/** [{ path, bytes, sha256 }] for the given staged files, without the archive's own MANIFEST.json. */
export async function hashStagedFiles(files) {
  const hashed = []
  for (const file of files) {
    if (file.rel === ARCHIVE_ROOT_MANIFEST) continue
    hashed.push({ path: file.rel, bytes: file.size, sha256: await sha256File(file.abs) })
  }
  return hashed
}

/** Where this build ran, from the GitHub Actions environment (null outside it). */
export function githubContext(env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true') return null
  return {
    repository: env.GITHUB_REPOSITORY ?? null,
    workflow: env.GITHUB_WORKFLOW ?? null,
    runId: env.GITHUB_RUN_ID ?? null,
    runAttempt: env.GITHUB_RUN_ATTEMPT ?? null,
    sha: env.GITHUB_SHA ?? null,
    ref: env.GITHUB_REF ?? null,
    runnerImage: env.ImageOS ? `${env.ImageOS} ${env.ImageVersion ?? ''}`.trim() : null,
  }
}

/** Contents of <target>/MANIFEST.json. */
export function archiveManifest({ target, pin, files, build, signing }) {
  return {
    schemaVersion: 1,
    component: 'whisper-cli',
    target: target.key,
    entry: target.entry,
    whisperCpp: {
      tag: pin.whisperCpp.tag,
      commit: pin.whisperCpp.commit,
      tree: pin.whisperCpp.tree,
      repository: pin.whisperCpp.repository,
    },
    build,
    signing,
    files,
  }
}

/** Contents of the per-archive fragment that `aggregate` reads. */
export function archiveFragment({ target, pin, archive, bytes, sha256, files, build, signing }) {
  return {
    schemaVersion: 1,
    component: 'whisper-cli',
    target: target.key,
    archive,
    bytes,
    sha256,
    entry: target.entry,
    whisperCpp: {
      tag: pin.whisperCpp.tag,
      commit: pin.whisperCpp.commit,
      tree: pin.whisperCpp.tree,
    },
    backends: build.backends,
    backendsRequested: build.backendsRequested,
    vcRuntime: build.vcRuntime,
    signed: signing.signed,
    files,
  }
}

async function findFragments(dir) {
  const found = []
  async function walk(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile() && entry.name.endsWith('.manifest.json')) found.push(full)
    }
  }
  await walk(dir)
  return found.sort()
}

/**
 * Combines the per-target fragments found under inDir into outDir: the archives, SHA256SUMS and
 * binaries.json. Every archive is re-hashed and compared with its fragment.
 */
export async function aggregate({ inDir, outDir, repository, releaseTag, allowPartial = false }) {
  // These end up in a download URL and in `gh release create`: no options, no path tricks.
  if (!/^[A-Za-z0-9-]+\/(?!\.{1,2}$)[\w.-]+$/.test(repository)) {
    throw new BuildError(`invalid repository ${JSON.stringify(repository)} (want owner/name)`)
  }
  if (!/^[A-Za-z0-9][\w.-]*$/.test(releaseTag)) {
    throw new BuildError(`invalid release tag ${JSON.stringify(releaseTag)}`)
  }
  const fragments = []
  for (const file of await findFragments(inDir)) {
    const fragment = await readJson(file)
    if (fragment?.component === 'whisper-cli' && fragment.archive)
      fragments.push({ file, fragment })
  }
  if (fragments.length === 0) throw new BuildError(`no whisper-cli manifests found under ${inDir}`)

  const byTarget = new Map()
  for (const entry of fragments) {
    if (byTarget.has(entry.fragment.target)) {
      throw new BuildError(`two manifests for ${entry.fragment.target}`)
    }
    byTarget.set(entry.fragment.target, entry)
  }
  const cpuOnly = fragments.filter(({ fragment }) => fragment.backendsRequested === 'cpu')
  if (cpuOnly.length > 0 && !allowPartial) {
    const names = cpuOnly.map(({ fragment }) => fragment.target).join(', ')
    throw new BuildError(`${names} built with --backends cpu (a local test build, not a release)`)
  }
  const missing = TARGET_KEYS.filter((key) => !byTarget.has(key))
  if (missing.length > 0 && !allowPartial) {
    throw new BuildError(`missing targets: ${missing.join(', ')} (use --allow-partial to ignore)`)
  }

  const first = fragments[0].fragment
  await mkdir(outDir, { recursive: true })
  const targets = {}
  const sums = []
  for (const key of TARGET_KEYS) {
    const entry = byTarget.get(key)
    if (!entry) continue
    const { fragment, file } = entry
    if (
      fragment.whisperCpp.commit !== first.whisperCpp.commit ||
      fragment.whisperCpp.tag !== first.whisperCpp.tag
    ) {
      throw new BuildError(`${key} was built from a different whisper.cpp than the other targets`)
    }
    const archivePath = path.join(path.dirname(file), fragment.archive)
    const actual = await sha256File(archivePath)
    if (actual !== fragment.sha256) {
      throw new BuildError(`${fragment.archive}: SHA-256 ${actual} differs from its manifest`)
    }
    await copyFile(archivePath, path.join(outDir, fragment.archive))
    sums.push({ archive: fragment.archive, sha256: fragment.sha256 })
    targets[key] = {
      archive: fragment.archive,
      bytes: fragment.bytes,
      sha256: fragment.sha256,
      entry: fragment.entry,
      backends: fragment.backends,
      signed: fragment.signed,
      files: fragment.files,
    }
  }

  const baseUrl = `https://github.com/${repository}/releases/download/${releaseTag}/`
  const binaries = {
    schemaVersion: 1,
    component: 'whisper-cli',
    whisperCpp: first.whisperCpp,
    release: { repository, tag: releaseTag, baseUrl },
    generatedAt: new Date().toISOString(),
    targets,
  }
  await writeJson(path.join(outDir, 'binaries.json'), binaries)
  sums.sort((a, b) => (a.archive < b.archive ? -1 : 1))
  await writeFile(
    path.join(outDir, 'SHA256SUMS'),
    sums.map((entry) => `${entry.sha256}  ${entry.archive}\n`).join(''),
  )
  return { binaries, sums, missing }
}
