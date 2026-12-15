// The output folder as Settings shows it (DESIGN_SPEC 4.8, 2026-12-14): the folder's own name, read
// first, and the folder it is in, as a detail. Both separators are accepted, so a Windows path and a
// POSIX one split the same way; a root keeps its separator ("C:\", "/").

export interface FolderParts {
  /** The last part of the path: the folder itself. */
  readonly name: string
  /** Everything above it, empty for a root. */
  readonly parent: string
}

export function splitFolder(path: string): FolderParts {
  // A root on its own is the name, with nothing above it.
  if (/^(?:[A-Za-z]:)?[\\/]*$/.test(path)) return { name: path, parent: '' }
  const trimmed = path.replace(/(?<=.)[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (cut < 0 || cut === trimmed.length - 1) return { name: trimmed, parent: '' }
  const above = trimmed.slice(0, cut)
  // "/KEYREC" is in "/", and "C:\KEYREC" in "C:\": the root keeps its separator.
  const parent = above === '' || above.endsWith(':') ? trimmed.slice(0, cut + 1) : above
  return { name: trimmed.slice(cut + 1), parent }
}
