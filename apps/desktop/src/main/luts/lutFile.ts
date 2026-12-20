// A `.cube` LUT on disk (ADR 0175): read through one descriptor that must be a
// regular file within the cap, then parsed with bounds. Import reads it before
// anything is written; the renderer gets a pooled one parsed, by media id,
// never by a path it names. docs/security.md.
import type { MediaItem, Project } from '../state/model'
import { CUBE_MAX_BYTES, parseCube, type CubeLut, type LutMeta } from '../../shared/look/cube'

export type LutFileRead = { ok: true; lut: CubeLut } | { ok: false; message: string }

/** The file at `path` parsed as a `.cube`, or why not. A device, a FIFO, a
 *  file over 8 MB or one that grows while it is read is refused unread. */
export async function readLutPath(path: string): Promise<LutFileRead> {
  const r = await readCubeFile(path)
  return r.ok ? { ok: true, lut: r.lut } : r
}

/** `readLutPath`, with the file's text beside its table. */
async function readCubeFile(path: string): Promise<{ ok: true; lut: CubeLut; text: string } | { ok: false; message: string }> {
  const { open } = await import('node:fs/promises')
  const { constants } = await import('node:fs')
  // Non-blocking, so opening a FIFO returns at once and is refused below.
  const fh = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const st = await fh.stat()
    if (!st.isFile()) return { ok: false, message: 'the path is not a regular file' }
    if (st.size > CUBE_MAX_BYTES) return { ok: false, message: `the LUT file is ${Math.ceil(st.size / 1048576)} MB; a .cube is limited to ${CUBE_MAX_BYTES / 1048576} MB` }
    // One byte past the size tells a file that grew since the stat.
    const buf = Buffer.alloc(st.size + 1)
    let got = 0
    for (;;) {
      const { bytesRead } = await fh.read(buf, got, buf.length - got, got)
      if (bytesRead === 0) break
      got += bytesRead
      if (got === buf.length) return { ok: false, message: 'the LUT file changed while it was read' }
    }
    const text = buf.subarray(0, got).toString('utf8')
    const parsed = parseCube(text)
    return parsed.ok ? { ok: true, lut: parsed.lut, text } : { ok: false, message: `not a usable .cube LUT (${parsed.message})` }
  } finally {
    await fh.close()
  }
}

/** What the pool records about a parsed table. */
export function lutMetaOf(lut: CubeLut): LutMeta {
  return { dims: lut.dims, size: lut.size, title: lut.title }
}

/** The parsed table of Lut item `mediaId`, or null when there is no such
 *  item or its file is missing, unreadable or no longer a valid `.cube`.
 *  The path is the pool's, never the caller's. */
export async function readPooledLut(
  project: Pick<Project, 'media_pool'> | null, mediaId: string,
  settle?: (item: MediaItem) => Promise<string>,
): Promise<CubeLut | null> {
  const item = project && Object.hasOwn(project.media_pool, mediaId) ? project.media_pool[mediaId] : undefined
  if (!item || item.kind !== 'Lut') return null
  try {
    // A file changed outside LMCut no longer holds this item (ADR 0153): it
    // is not served, so preview and export never draw another grade.
    if (settle && (await settle(item)) !== 'present') return null
    const read = await readLutPath(item.path_abs)
    return read.ok ? read.lut : null
  } catch {
    return null
  }
}

/** The text of Lut item `mediaId`'s file, as `readPooledLut` reads it (the
 *  pool's path, a file that still parses), for the library to carry; null
 *  when there is none. */
export async function readPooledLutText(
  project: Pick<Project, 'media_pool'> | null, mediaId: string,
  settle?: (item: MediaItem) => Promise<string>,
): Promise<string | null> {
  const item = project && Object.hasOwn(project.media_pool, mediaId) ? project.media_pool[mediaId] : undefined
  if (!item || item.kind !== 'Lut') return null
  try {
    if (settle && (await settle(item)) !== 'present') return null
    const read = await readCubeFile(item.path_abs)
    return read.ok ? read.text : null
  } catch {
    return null
  }
}
