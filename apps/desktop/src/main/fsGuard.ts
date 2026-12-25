import fs from 'node:fs'
import path from 'node:path'
import type { DecodeRoute } from '../shared/decode-route'

// Pure path-containment logic for the fs:* IPC guard (see src/main/index.ts).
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

/** The media-pool fields `poolMediaFiles` reads. */
export interface PoolMediaPaths {
  path_abs: string
  conform_path: string | null
  waveform_path: string | null
  thumbnails_dir: string | null
  decode_route: DecodeRoute
}

/** What a project's media pool lets `lmcut-media://` serve: each item's
 *  source and derivatives as files, and its thumbnail folder as a root. */
export interface PoolMediaFiles { files: ReadonlySet<string>; dirs: readonly string[] }

const fileKey = (p: string): string => norm(path.resolve(p))

export function poolMediaFiles(pool: Readonly<Record<string, PoolMediaPaths>>): PoolMediaFiles {
  const files = new Set<string>()
  const dirs: string[] = []
  const add = (p: string | null | undefined) => { if (typeof p === 'string' && path.isAbsolute(p)) files.add(fileKey(p)) }
  for (const item of Object.values(pool)) {
    add(item.path_abs)
    add(item.conform_path)
    add(item.waveform_path)
    const route = item.decode_route
    if ('quick_proxy' in route) add(route.quick_proxy)
    if ('full_proxy' in route) add(route.full_proxy)
    if (typeof item.thumbnails_dir === 'string' && path.isAbsolute(item.thumbnails_dir)) dirs.push(item.thumbnails_dir)
  }
  return { files, dirs }
}

/** True if `lmcut-media://` may serve `abs`: it lies under an app root or a
 *  pool thumbnail folder, or is one of the pool's files. */
export function mediaReadAllowed(abs: string, roots: readonly string[], pool: PoolMediaFiles): boolean {
  return isAllowed(abs, roots) || pool.files.has(fileKey(abs)) || isAllowed(abs, pool.dirs)
}

/** True if `a` and `b` name the same path (case-insensitive on Windows). */
export function samePath(a: string, b: string): boolean {
  return fileKey(a) === fileKey(b)
}
