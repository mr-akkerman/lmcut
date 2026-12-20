// `list_fonts` and the font availability check: every family a Text layer can
// name, by where it comes from. docs/captions.md § Fonts; docs/mcp.md.
import type { MediaItem, Project } from '../state/model'
import { BUNDLED_FONT_FAMILIES, DEFAULT_CAPTION_FONT_FAMILY } from '../../shared/fonts'
import { FONT_LIBRARY, familyLeaves, libraryFamily, weightRange } from '../../shared/fontLibrary'
import { readFontMeta } from '../../shared/pooledFont'

/** Whether a pool item's file is on disk as recorded (poolFiles.ts). */
export type FilePresent = (item: MediaItem) => boolean

/** The project's own fonts: each Font pool item with well-formed faces, and
 *  with `present`, only those whose file is there to draw from. */
export function projectFonts(project: Pick<Project, 'media_pool'>, present?: FilePresent) {
  return Object.values(project.media_pool).flatMap((m) => {
    const font = m.kind === 'Font' && (!present || present(m)) ? readFontMeta(m.metadata.font) : null
    return font ? [{ family: font.family, media_id: m.id, weight: font.weight, italic: font.italic }] : []
  })
}

/** Every family a Text layer can name, by source, in the order a name is
 *  looked up: core, the project's own, the library, installed. `installed`
 *  is null when this host has no scan of the machine's fonts (yet).
 *  `query` keeps the families whose name contains it, case aside. */
export function listFonts(project: Pick<Project, 'media_pool'>, installed: readonly string[] | null, query: string | null) {
  const q = query?.trim().toLowerCase() || null
  const keep = (family: string) => q === null || family.toLowerCase().includes(q)
  const project_fonts = projectFonts(project).filter((f) => keep(f.family))
  return {
    default: DEFAULT_CAPTION_FONT_FAMILY,
    core: BUNDLED_FONT_FAMILIES.filter(keep),
    project: project_fonts,
    library: FONT_LIBRARY.filter((f) => keep(f.family)).map((f) => ({ family: f.family, category: f.category, weight: weightRange(f) })),
    installed: installed === null ? null : [...installed].filter(keep).sort((a, b) => a.localeCompare(b)),
  }
}

/** CSS generic families: the engine always maps them to some face, so a chain
 *  ending in one never draws nothing (it is not portable, which the core
 *  faces are). */
const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'emoji', 'math', 'fangsong'])

/** Whether a chain names a generic family. Only unquoted: a quoted
 *  `"monospace"` is looked up as a face of that literal name. */
function genericIn(value: string): boolean {
  return value.split(',').some((leaf) => GENERIC_FAMILIES.has(leaf.trim().toLowerCase()))
}

/** Whether some family a `font.family` chain names can be drawn here: core,
 *  the project's own fonts (with `present`, those whose file is there), the
 *  library, a CSS generic family, or (when the scan is known) a font installed on this machine. An
 *  unknown installed set counts as available. */
export function fontAvailability(project: Pick<Project, 'media_pool'>, installed: ReadonlySet<string> | null, present?: FilePresent): (value: string) => boolean {
  const core = new Set(BUNDLED_FONT_FAMILIES.map((f) => f.toLowerCase()))
  const own = new Set(projectFonts(project, present).map((f) => f.family.toLowerCase()))
  // A project font whose file is gone: a chain naming it fails the export
  // (docs/captions.md § Fonts), whatever else the chain names.
  const lost = new Set(projectFonts(project).map((f) => f.family.toLowerCase()).filter((f) => !own.has(f) && !core.has(f)))
  return (value) => !familyLeaves(value).some((leaf) => lost.has(leaf.toLowerCase())) && (genericIn(value) || familyLeaves(value).some((leaf) => {
    const key = leaf.toLowerCase()
    return core.has(key) || own.has(key) || libraryFamily(leaf) !== undefined || installed === null || installed.has(key)
  }))
}

/** What `fontAvailability` answers from, as one string for an audit's
 *  revision: the drawable project families and whether this machine's fonts
 *  are scanned, so a file going missing or the scan landing makes it stale. */
export function fontRevision(project: Pick<Project, 'media_pool'>, installed: ReadonlySet<string> | null, present?: FilePresent): string {
  const own = projectFonts(project, present).map((f) => f.family.toLowerCase()).sort()
  return `${installed === null ? 'unscanned' : 'scanned'}\0${own.join('\0')}`
}
