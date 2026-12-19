// The bytes of a project's own font (a `Font` pool item), for the renderer to
// register in preview and export. docs/captions.md § Fonts; docs/security.md.
import type { Project } from '../state/model'
import { readFontMeta } from '../../shared/pooledFont'
import { readFontBytes, readFontFile } from './fontFile'

/** The pooled file of Font item `mediaId`, or null when there is no such
 *  item, it is not a well-formed Font item, or its file is missing, not a
 *  regular file, oversized, or no longer reads as the font it recorded. The path is the pool's, never the caller's. */
export async function readPooledFont(project: Pick<Project, 'media_pool'> | null, mediaId: string): Promise<Buffer | null> {
  const item = project?.media_pool[mediaId]
  const meta = item?.kind === 'Font' ? readFontMeta(item.metadata.font) : null
  if (!item || !meta) return null
  try {
    const read = await readFontBytes(item.path_abs)
    if (!read.ok) return null
    // Served only under the family the file itself names: a record pointing
    // at another font must not register it under a borrowed name.
    const font = readFontFile(read.bytes)
    return font.ok && font.font.family === meta.family ? read.bytes : null
  } catch {
    return null
  }
}
