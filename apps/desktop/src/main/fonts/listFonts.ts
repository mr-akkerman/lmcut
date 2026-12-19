// `list_fonts` and the font availability check: every family a Text layer can
// name, by where it comes from. docs/captions.md § Fonts; docs/mcp.md.
import type { Project } from '../state/model'
import { BUNDLED_FONT_FAMILIES, DEFAULT_CAPTION_FONT_FAMILY } from '../../shared/fonts'
import { FONT_LIBRARY, familyLeaves, libraryFamily, weightRange } from '../../shared/fontLibrary'
import { readFontMeta } from '../../shared/pooledFont'

/** The project's own fonts: each Font pool item with well-formed faces. */
export function projectFonts(project: Pick<Project, 'media_pool'>) {
  return Object.values(project.media_pool).flatMap((m) => {
    const font = m.kind === 'Font' ? readFontMeta(m.metadata.font) : null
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

/** Whether some family a `font.family` chain names can be drawn here: core,
 *  the project's own fonts, the library, or (when the scan is known) a font
 *  installed on this machine. An unknown installed set counts as available. */
export function fontAvailability(project: Pick<Project, 'media_pool'>, installed: ReadonlySet<string> | null): (value: string) => boolean {
  const core = new Set(BUNDLED_FONT_FAMILIES.map((f) => f.toLowerCase()))
  const own = new Set(projectFonts(project).map((f) => f.family.toLowerCase()))
  return (value) => familyLeaves(value).some((leaf) => {
    const key = leaf.toLowerCase()
    return core.has(key) || own.has(key) || libraryFamily(leaf) !== undefined || installed === null || installed.has(key)
  })
}
