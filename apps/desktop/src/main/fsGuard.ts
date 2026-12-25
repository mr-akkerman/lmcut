import fs from 'node:fs'
import path from 'node:path'
import type { DecodeRoute } from '../shared/decode-route'

// Pure path rules for the fs:* IPC guard and the lmcut-media:// protocol
// (see src/main/index.ts), and the local-file check for native decoders.
// No `electron` import so it stays unit-testable under Vitest.

const norm =
  process.platform === 'win32'
    ? (s: string): string => s.toLowerCase() // Windows FS is case-insensitive
    : (s: string): string => s

/**
 * True if `child` is `parent` itself or nested within it. Both are resolved to
 * absolute paths first (so `..` traversal is collapsed) and compared
 * case-insensitively on Windows.
 */
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(norm(path.resolve(parent)), norm(path.resolve(child)))
  // '' → same dir. A rel that climbs out (a leading `..` SEGMENT) or is
  // absolute (a different Windows drive) means `child` is outside `parent`.
  // Note the `+ path.sep`: a name that merely starts with ".." (e.g. "..foo")
  // is a legitimate descendant, not a traversal.
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel))
}

/** True if `child` resolves within ANY of `roots`. */
export function isAllowed(child: string, roots: readonly string[]): boolean {
  return roots.some((root) => isInside(root, child))
}

/**
 * Throws unless `p` names a regular file on a local path: what a native
 * decoder may open. A project file is untrusted, and libavformat opens
 * whatever it is handed — a URL, a Windows UNC share, a FIFO or a device —
 * on the main thread, so a media path from a project is checked here first.
 */
export function assertLocalMediaFile(p: unknown, stat: (p: string) => { isFile(): boolean } = fs.statSync): string {
  if (typeof p !== 'string' || !p || p.includes('\0')) throw new Error('media path must be a non-empty string')
  if (/^[\\/]{2}/.test(p)) throw new Error(`media path is a network share: ${p}`)
  if (!path.isAbsolute(p)) throw new Error(`media path must be absolute: ${p}`)
  let file: boolean
  try { file = stat(p).isFile() } catch { throw new Error(`media file not found: ${p}`) }
  if (!file) throw new Error(`media path is not a regular file: ${p}`)
  return p
}

/** The media-pool fields `addPoolMediaFiles` reads. */
export interface PoolMediaPaths {
  path_abs: string
  conform_path: string | null
  decode_route: DecodeRoute | null
}

/** Files a project's media pool lets `lmcut-media://` serve wherever they
 *  live: each item's source, conform and proxies, and the retime stems the
 *  mixer writes beside a conform (`conformDirs`). Thumbnails and waveforms
 *  travel over IPC, so their folders are not here: a project file naming `/`
 *  as one would otherwise open the whole disk. */
export interface PoolMediaFiles { files: Set<string>; conformDirs: Set<string> }

const fileKey = (p: string): string => norm(path.resolve(p))
const RETIME_STEM = /^retime-[^\\/]*\.vconf$/i

export function emptyPoolMediaFiles(): PoolMediaFiles {
  return { files: new Set(), conformDirs: new Set() }
}

/** Add `pool`'s files to `into`. Adding, not replacing, keeps a path a reader
 *  already opened readable after a background copy moves the item into the
 *  project folder. */
export function addPoolMediaFiles(into: PoolMediaFiles, pool: Readonly<Record<string, PoolMediaPaths>>): PoolMediaFiles {
  const add = (p: unknown) => { if (typeof p === 'string' && path.isAbsolute(p) && !p.includes('\0')) into.files.add(fileKey(p)) }
  for (const item of Object.values(pool)) {
    if (!item || typeof item !== 'object') continue
    add(item.path_abs)
    add(item.conform_path)
    if (typeof item.conform_path === 'string' && path.isAbsolute(item.conform_path) && !item.conform_path.includes('\0')) into.conformDirs.add(fileKey(path.dirname(item.conform_path)))
    const route = item.decode_route
    if (route && typeof route === 'object') {
      if ('quick_proxy' in route) add(route.quick_proxy)
      if ('full_proxy' in route) add(route.full_proxy)
    }
  }
  return into
}

/** How the pool admits `abs`: `named` for a file it names (chosen by the
 *  user or written by the app, so served even through a symlink), `stem` for
 *  a retime stem the mixer writes beside a conform (served only as a regular
 *  file, never a link), else null. */
export function poolAdmits(abs: string, pool: PoolMediaFiles): 'named' | 'stem' | null {
  if (pool.files.has(fileKey(abs))) return 'named'
  return RETIME_STEM.test(path.basename(abs)) && pool.conformDirs.has(fileKey(path.dirname(abs))) ? 'stem' : null
}

/** True if `p` names a network share (`\\host\share`, `//host/share`,
 *  `\\?\UNC\...`): reading it would reach out of the machine. */
export function isNetworkPath(p: string): boolean {
  return /^[\\/]{2}/.test(p)
}

/** True if `a` and `b` name the same path (case-insensitive on Windows). */
export function samePath(a: string, b: string): boolean {
  return fileKey(a) === fileKey(b)
}
