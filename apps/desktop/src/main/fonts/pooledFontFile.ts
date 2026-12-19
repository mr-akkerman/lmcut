// The bytes of a project's own font (a `Font` pool item), for the renderer to
// register in preview and export. docs/captions.md § Fonts; docs/security.md.
import { readFile, stat } from 'node:fs/promises'
import type { Project } from '../state/model'
import { readFontMeta } from '../../shared/pooledFont'
import { FONT_FILE_MAX_BYTES, readFontFile } from './fontFile'

/** The pooled file of Font item `mediaId`, or null when there is no such
 *  item, it is not a well-formed Font item, or its file is missing, oversized
 *  or no longer reads as a font. The path is the pool's, never the caller's. */
export async function readPooledFont(project: Pick<Project, 'media_pool'> | null, mediaId: string): Promise<Buffer | null> {
  const item = project?.media_pool[mediaId]
  if (!item || item.kind !== 'Font' || !readFontMeta(item.metadata.font)) return null
  try {
    if ((await stat(item.path_abs)).size > FONT_FILE_MAX_BYTES) return null
    const bytes = await readFile(item.path_abs)
    return readFontFile(bytes).ok ? bytes : null
  } catch {
    return null
  }
}
