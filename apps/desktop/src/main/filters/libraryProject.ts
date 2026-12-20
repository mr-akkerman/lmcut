// Between a project and the app's filter library (ADR 0177): what a project
// filter or look becomes as a self-contained library entry, and what an entry
// becomes in a project — fresh filter ids, imported LUTs, remapped templates.
import { customFilterId, CUSTOM_KIND_PREFIX, filterStoredSpecs } from '../../shared/filters/contract'
import { LibraryError } from './library'
import type { CustomFilter, EffectTemplate, Look, Project } from '../state/model'
import type { LibraryDraft, LibraryEntry, LibraryFilter, LibraryTemplate } from './library'

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const libraryFilter = (f: CustomFilter): LibraryFilter => copy({ name: f.name, category: f.category, source_wgsl: f.source_wgsl, params: f.params, meta: f.meta })

/** A project filter as a library entry. */
export function draftOfFilter(p: Project, filterId: string): LibraryDraft | null {
  const f = Object.hasOwn(p.filters, filterId) ? p.filters[filterId]! : null
  if (!f) return null
  return { type: 'filter', name: f.name, meta: copy(f.meta), filters: { f0: libraryFilter(f) }, look: null, luts: [] }
}

/** A project look as a library entry, with the filters it uses and the LUTs
 *  it reads (their media ids, in `luts` order, for the caller to read). */
export function draftOfLook(p: Project, lookId: string): { draft: LibraryDraft; lutMedia: string[] } | null {
  const look = Object.hasOwn(p.looks, lookId) ? p.looks[lookId]! : null
  if (!look) return null
  const filterKeys = new Map<string, string>()
  const lutIndex = new Map<string, number>()
  const filters: Record<string, LibraryFilter> = {}
  const lutMedia: string[] = []
  const effects = look.effects.map((t): LibraryTemplate => {
    let kind = t.kind
    const fid = customFilterId(t.kind)
    if (fid !== null) {
      const f = Object.hasOwn(p.filters, fid) ? p.filters[fid]! : null
      if (!f) throw new LibraryError('invalid', `look ${lookId} uses filter ${fid}, which the project does not hold`)
      let key = filterKeys.get(fid)
      if (key === undefined) { key = `f${filterKeys.size}`; filterKeys.set(fid, key); filters[key] = libraryFilter(f) }
      kind = CUSTOM_KIND_PREFIX + key
    }
    // A value under a key the filter no longer declares is ignored where it
    // is; the library keeps only what draws.
    const declared = fid !== null ? filterStoredSpecs(p.filters[fid]!.params) : null
    const params = Object.fromEntries(Object.entries(copy(t.params)).filter(([k]) => !declared || Object.hasOwn(declared, k)))
    const out: LibraryTemplate = { kind, enabled: t.enabled, params }
    if (t.asset) {
      let n = lutIndex.get(t.asset.media_id)
      if (n === undefined) { n = lutMedia.length; lutIndex.set(t.asset.media_id, n); lutMedia.push(t.asset.media_id) }
      out.asset = { lut: n }
    }
    if (t.mask) out.mask = copy(t.mask)
    return out
  })
  const luts = lutMedia.map((id) => ({ name: lutName(p, id) }))
  return { draft: { type: 'look', name: look.name, meta: copy(look.meta), filters, look: { effects }, luts }, lutMedia }
}

/** A LUT's name in the library: its file name without `.cube`, cleaned to a
 *  name the library accepts, or `LUT`. */
function lutName(p: Project, mediaId: string): string {
  const item = Object.hasOwn(p.media_pool, mediaId) ? p.media_pool[mediaId]! : null
  const file = (item?.path_rel ?? item?.path_abs ?? '').split(/[\\/]/).pop() ?? ''
  const clean = file.replace(/\.cube$/i, '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 80).trim()
  return clean || 'LUT'
}

/** What `use_from_library` writes: the entry's filters under fresh ids and its
 *  look with kinds and assets remapped onto them and onto the LUTs imported
 *  as `lutMedia` (entry order). */
export function projectPartsOfEntry(entry: LibraryEntry, lutMedia: readonly string[], mint: () => string): {
  filters: Array<{ id: string; key: string; filter: Omit<CustomFilter, 'revision'> }>
  look: Look | null
} {
  const filters = Object.entries(entry.filters).map(([key, f]) => ({ id: mint(), key, filter: copy(f) }))
  const idOf = new Map(filters.map((f) => [f.key, f.id]))
  if (!entry.look) return { filters, look: null }
  const effects = entry.look.effects.map((t): EffectTemplate => {
    const key = t.kind.startsWith(CUSTOM_KIND_PREFIX) ? t.kind.slice(CUSTOM_KIND_PREFIX.length) : null
    const out: EffectTemplate = { kind: key !== null ? CUSTOM_KIND_PREFIX + idOf.get(key)! : t.kind, enabled: t.enabled, params: copy(t.params) }
    if (t.asset) out.asset = { media_id: lutMedia[t.asset.lut]! }
    if (t.mask) out.mask = copy(t.mask)
    return out
  })
  return { filters, look: { name: entry.name, effects, meta: copy(entry.meta) } }
}
