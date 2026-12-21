import fs from 'node:fs'
import path from 'node:path'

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
